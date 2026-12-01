-- สต็อกเฟส 2: รูปบิลรับเข้า (เห็นเฉพาะเจ้าของ ผู้บริหาร แอดมิน) · ผูกรายการเช็ควัตถุดิบรอผลิตกับของในสต็อก (ดูยอด ไม่ตัด)
-- เบิกและยกเลิกการเบิกเป็นของฝ่ายผลิต (เจ้าของทำได้ทุกอย่าง) · แอดมินรับเข้า

-- บิลใบเดียวใช้กับหลายรายการรับเข้าได้ (ร้านเดียวส่งผ้า + กระดาษ) · ลบ = ซ่อน ไม่ลบแถว ให้ตามย้อนหลังได้
create table if not exists public.stock_move_photos (
  id         bigint generated always as identity primary key,
  move_id    bigint not null references public.stock_moves(id),
  path       text not null,
  by         uuid references auth.users(id),
  at         timestamptz not null default now(),
  removed_at timestamptz,
  removed_by uuid references auth.users(id)
);
create unique index if not exists stock_move_photos_live_key on public.stock_move_photos (move_id, path) where removed_at is null;
create index if not exists stock_move_photos_path_idx on public.stock_move_photos (path) where removed_at is null;
create index if not exists stock_move_photos_by_idx on public.stock_move_photos (by);
create index if not exists stock_move_photos_removed_by_idx on public.stock_move_photos (removed_by);
alter table public.stock_move_photos enable row level security;
drop policy if exists stock_move_photos_read on public.stock_move_photos;
create policy stock_move_photos_read on public.stock_move_photos for select to authenticated
  using (coalesce((select private.my_role()) in ('owner', 'manager', 'admin'), false));
revoke all on public.stock_move_photos from anon, authenticated;
grant select on public.stock_move_photos to authenticated;

alter table public.job_materials add column if not exists stock_item_id bigint references public.stock_items(id);
create index if not exists job_materials_stock_item_idx on public.job_materials (stock_item_id) where stock_item_id is not null;

-- รูปบิลอยู่ในโฟลเดอร์ stock-bills ของที่เก็บรูปม็อคอัพ (แอดมินอัปโหลดได้อยู่แล้ว ไม่ต้องแก้ Worker)
create or replace function public.add_stock_photos(p_move bigint, p_paths text[]) returns void
language plpgsql security definer set search_path = '' as $$
declare m public.stock_moves; p text; added int := 0;
begin
  perform private.require_role('admin');
  select * into m from public.stock_moves where id = p_move;
  if not found then raise exception 'ไม่พบรายการนี้ · โหลดหน้าใหม่' using errcode = 'P0002'; end if;
  if m.type <> 'receive' then raise exception 'แนบรูปบิลได้เฉพาะรายการรับเข้า' using errcode = 'P0001'; end if;
  perform private.stock_lock(m.item_id);
  if exists (select 1 from public.stock_moves where void_of = p_move) then
    raise exception 'รายการรับเข้านี้ถูกยกเลิกแล้ว · แนบรูปบิลไม่ได้' using errcode = 'P0001';
  end if;
  if coalesce(cardinality(p_paths), 0) = 0 then raise exception 'เลือกรูปบิลอย่างน้อย 1 รูป' using errcode = '23514'; end if;
  foreach p in array p_paths loop
    if coalesce(p, '') !~ '^stock-bills/[A-Za-z0-9]{1,64}\.(jpg|png|webp)$' or not private.mockup_uploaded(p) then
      raise exception 'รูปบิลยังอัปโหลดไม่สำเร็จ ให้เลือกรูปใหม่อีกครั้ง' using errcode = '23514';
    end if;
    insert into public.stock_move_photos (move_id, path, by) values (p_move, p, auth.uid())
    on conflict (move_id, path) where removed_at is null do nothing;
    if found then added := added + 1; end if;
  end loop;
  if (select count(*) from public.stock_move_photos where move_id = p_move and removed_at is null) > 6 then
    raise exception 'รูปบิลไม่เกิน 6 รูปต่อรายการ · ลบรูปที่ซ้ำออกก่อน' using errcode = '23514';
  end if;
  if added = 0 then raise exception 'รูปนี้แนบไว้แล้ว' using errcode = 'P0001'; end if;
end $$;

create or replace function public.remove_stock_photo(p_id bigint) returns void
language plpgsql security definer set search_path = '' as $$
declare ph public.stock_move_photos;
begin
  perform private.require_role('admin');
  select * into ph from public.stock_move_photos where id = p_id for update;
  if not found or ph.removed_at is not null then raise exception 'รูปนี้ถูกลบไปแล้ว · โหลดหน้าใหม่' using errcode = 'P0001'; end if;
  update public.stock_move_photos set removed_at = now(), removed_by = auth.uid() where id = p_id;
end $$;

-- ดูยอดในสต็อกจากเช็คลิสต์ได้ แต่ไม่ตัดสต็อก (ฝ่ายผลิตเป็นคนเบิกที่หน้าสต็อก)
create or replace function public.link_material_stock(p_material_id bigint, p_item bigint) returns void
language plpgsql security definer set search_path = '' as $$
declare m public.job_materials; j public.jobs; i public.stock_items;
begin
  perform private.require_role('admin');
  select * into m from public.job_materials where id = p_material_id;
  if not found then raise exception 'ไม่พบรายการวัตถุดิบ' using errcode = 'P0002'; end if;
  j := private.lock_job(m.job_id);
  if j.phase = 'cancelled' then raise exception 'งานนี้ถูกยกเลิกแล้ว' using errcode = 'P0001'; end if;
  if j.phase <> 'materials' then perform private.stale('งานนี้ปล่อยเข้าไลน์การผลิตแล้ว'); end if;
  if p_item is not null then
    select * into i from public.stock_items where id = p_item;
    if not found then raise exception 'ไม่พบรายการนี้ในสต็อก · โหลดหน้าใหม่' using errcode = 'P0002'; end if;
    if not i.active then raise exception 'รายการนี้ปิดใช้แล้ว · เลือกรายการอื่น' using errcode = 'P0001'; end if;
  end if;
  if m.stock_item_id is not distinct from p_item then return; end if;
  update public.job_materials set stock_item_id = p_item where id = p_material_id;
  perform private.log(j.id, 'material_stock_linked', 'materials', null, jsonb_build_object('material_id', p_material_id,
    'name', m.name, 'item', case when p_item is null then null else private.stock_label(i) end));
end $$;

revoke all on function public.add_stock_photos(bigint, text[]), public.remove_stock_photo(bigint),
  public.link_material_stock(bigint, bigint) from public, anon;
grant execute on function public.add_stock_photos(bigint, text[]), public.remove_stock_photo(bigint),
  public.link_material_stock(bigint, bigint) to authenticated;

-- เหมือน 20261222000000 เปลี่ยน: เบิกได้เฉพาะฝ่ายผลิต
create or replace function public.issue_stock(p_item bigint, p_qty numeric, p_job uuid default null, p_reason text default null,
  p_note text default null) returns bigint
language plpgsql security definer set search_path = '' as $$
declare i public.stock_items; j public.jobs; v_qty numeric; v_id bigint; v_reason text := btrim(coalesce(p_reason, ''));
begin
  perform private.require_role('production');
  i := private.stock_lock(p_item);
  if not i.active then raise exception 'รายการนี้ปิดใช้แล้ว' using errcode = 'P0001'; end if;
  v_qty := private.stock_qty(p_qty, case i.kind when 'paper' then 'เมตรที่เบิก ' else 'หลาที่เบิก ' end);
  if v_qty > i.on_hand then
    raise exception 'ยอดคงเหลือไม่พอ: เหลือ % % · ถ้าของจริงมีมากกว่านี้ ให้นับสต็อกใหม่ก่อน',
      private.stock_num(i.on_hand), private.stock_unit(i.kind) using errcode = 'P0001';
  end if;
  if char_length(v_reason) > 120 then raise exception 'เหตุผลยาวเกิน 120 ตัวอักษร' using errcode = '23514'; end if;
  if char_length(btrim(coalesce(p_note, ''))) > 300 then raise exception 'หมายเหตุยาวเกิน 300 ตัวอักษร' using errcode = '23514'; end if;
  if p_job is null then
    if v_reason = '' then raise exception 'เลือกเลขงาน หรือใส่เหตุผลที่เบิก (เช่น ทดสอบเครื่อง ของเสีย)' using errcode = '23514'; end if;
  else
    select * into j from public.jobs where id = p_job;
    if not found then raise exception 'ไม่พบงานนี้ · ค้นเลขงานใหม่' using errcode = 'P0002'; end if;
    if j.phase = 'cancelled' then raise exception 'งานนี้ถูกยกเลิกแล้ว · เลือกงานอื่น หรือเบิกโดยไม่ระบุงานพร้อมเหตุผล' using errcode = 'P0001'; end if;
  end if;
  v_id := private.stock_apply(i, 'issue', -v_qty, null, p_job, v_reason, null, p_note, null);
  if p_job is not null then
    perform private.log(p_job, 'stock_issued', j.phase, null, jsonb_build_object('move_id', v_id, 'item', private.stock_label(i),
      'qty', v_qty, 'unit', private.stock_unit(i.kind)));
  end if;
  return v_id;
end $$;

-- เหมือน 20261222000000 เปลี่ยน: ยกเลิกเบิก = ฝ่ายผลิต · ยกเลิกรับเข้า = แอดมิน
create or replace function public.void_stock_move(p_move bigint, p_reason text) returns bigint
language plpgsql security definer set search_path = '' as $$
declare m public.stock_moves; i public.stock_items; j public.jobs; v_id bigint; v_reason text := btrim(coalesce(p_reason, ''));
begin
  perform private.require_role('admin', 'production');
  select * into m from public.stock_moves where id = p_move;
  if not found then raise exception 'ไม่พบรายการนี้ · โหลดหน้าใหม่' using errcode = 'P0002'; end if;
  if m.type = 'count' then raise exception 'การนับยกเลิกไม่ได้ · นับใหม่อีกครั้งแทน' using errcode = 'P0001'; end if;
  if m.type = 'void' then raise exception 'รายการนี้เป็นการยกเลิกอยู่แล้ว' using errcode = 'P0001'; end if;
  if m.type = 'receive' then perform private.require_role('admin'); else perform private.require_role('production'); end if;
  if v_reason = '' then raise exception 'ใส่เหตุผลที่ยกเลิก เช่น ใส่จำนวนผิด' using errcode = '23514'; end if;
  if char_length(v_reason) > 120 then raise exception 'เหตุผลยาวเกิน 120 ตัวอักษร' using errcode = '23514'; end if;
  i := private.stock_lock(m.item_id);
  if not i.active then raise exception 'รายการนี้ปิดใช้แล้ว · เปิดใช้ก่อนยกเลิกรายการ' using errcode = 'P0001'; end if;
  if exists (select 1 from public.stock_moves where void_of = p_move) then
    raise exception 'รายการนี้ถูกยกเลิกไปแล้ว · โหลดหน้าใหม่' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.stock_moves where item_id = m.item_id and type = 'count' and id > p_move) then
    raise exception 'นับสต็อกหลังรายการนี้แล้ว ยอดถูกแก้ไปแล้ว · ถ้ายังไม่ตรงให้นับใหม่' using errcode = 'P0001';
  end if;
  if i.on_hand - m.qty < 0 then
    raise exception 'ยกเลิกไม่ได้ เพราะเหลือแค่ % % (ของถูกเบิกไปแล้ว) · นับสต็อกใหม่แทน',
      private.stock_num(i.on_hand), private.stock_unit(i.kind) using errcode = 'P0001';
  end if;
  v_id := private.stock_apply(i, 'void', -m.qty, null, m.job_id, v_reason, null, null, p_move);
  if m.job_id is not null then
    select * into j from public.jobs where id = m.job_id;
    perform private.log(m.job_id, 'stock_issue_voided', j.phase, null, jsonb_build_object('move_id', p_move,
      'item', private.stock_label(i), 'qty', m.qty * -1, 'unit', private.stock_unit(i.kind), 'reason', v_reason));
  end if;
  return v_id;
end $$;

-- เหมือน 20261218000000 เพิ่ม: รูปบิลรับเข้า (ตาราง stock_move_photos กรองสิทธิ์ด้วย RLS เพราะฟังก์ชันนี้ security invoker)
create or replace function public.file_read_allowed(p_kind text, p_paths text[]) returns text[]
language plpgsql stable security invoker set search_path = '' as $$
begin
  if private.my_role() is null then
    raise exception 'บัญชีนี้ถูกปิดหรือยังไม่ได้ล็อกอิน ให้ล็อกอินใหม่หรือแจ้งเจ้าของระบบ' using errcode = '42501';
  end if;
  return (
    select coalesce(array_agg(distinct p), '{}')
    from unnest(p_paths[1:200]) p
    where (p_kind = 'confirmations' and (
        exists (select 1 from public.jobs j where j.confirmation_pdf_path = p)
        or private.my_file_upload(p_kind, p)))
      or (p_kind = 'mockups' and (
        exists (select 1 from public.jobs j where j.mockup_path = p)
        or exists (select 1 from public.jobs j where j.customer_signature_path = p)
        or exists (select 1 from public.jobs j where j.approver_signature_path = p)
        or exists (select 1 from public.jobs j where j.spec -> 'mockups' @> jsonb_build_array(jsonb_build_object('path', p)))
        or exists (select 1 from public.mockup_views v where v.image_path = p)
        or exists (select 1 from public.job_material_photos m where m.path = p)
        or exists (select 1 from public.stock_move_photos s where s.path = p and s.removed_at is null)
        or exists (select 1 from public.confirmation_drafts d where d.data ->> 'mockup_path' = p)
        or exists (select 1 from public.confirmation_drafts d where d.data -> 'mockups' @> jsonb_build_array(jsonb_build_object('path', p)))
        or private.my_file_upload(p_kind, p)))
      or (p_kind = 'station_photos' and not private.staff_without_station() and (
        exists (select 1 from public.station_checks c where c.photos @> array[p])
        or private.my_file_upload(p_kind, p))));
end $$;

-- ที่เก็บสำรองของ Supabase (ใช้เมื่อปิด R2): บิลมีราคา เปิดได้เฉพาะเจ้าของ ผู้บริหาร แอดมิน · ไฟล์อื่นเหมือนเดิม
do $$
begin
  if to_regclass('storage.objects') is not null then
    execute 'drop policy if exists mockups_read on storage.objects';
    execute $p$create policy mockups_read on storage.objects for select to authenticated
      using (bucket_id = 'mockups' and (select private.my_role()) is not null
        and (name not like 'stock-bills/%' or (select private.my_role()) in ('owner', 'manager', 'admin')))$p$;
  end if;
end $$;
