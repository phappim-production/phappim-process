-- ใบเสร็จของค่าใช้จ่าย: ยอดรวม/ไม่รวม VAT (เก็บต้นทุนก่อน VAT เหมือนเดิม) · เลขที่ใบ · รูป · กันบันทึกใบเดิมซ้ำ · หมวดอื่น ๆ ตั้งชื่อรายการเองได้
-- add_job_expense รับค่าเพิ่ม หน้าเว็บรุ่นเดิมเรียกต่อได้

alter table public.job_expenses add column if not exists receipt_no text check (char_length(receipt_no) <= 40);
alter table public.job_expenses add column if not exists receipt_path text;
alter table public.job_expenses add column if not exists receipt_amount numeric(12,2);
alter table public.job_expenses add column if not exists vat_included boolean;
create index if not exists job_expenses_receipt_path_idx on public.job_expenses (receipt_path) where receipt_path is not null;

create or replace function private.receipt_key(p_no text) returns text
language sql immutable set search_path = '' as $$
  select nullif(upper(translate(regexp_replace(coalesce(p_no, ''), '[[:space:]-]', '', 'g'), '๐๑๒๓๔๕๖๗๘๙', '0123456789')), '')
$$;

-- เลขสั้นอย่าง "12" ซ้ำกันข้ามร้านเป็นเรื่องปกติ จึงต้องเป็นร้านเดียวกันด้วย · เลขยาวเตือนแม้ชื่อร้านพิมพ์ไม่เหมือนกัน
create or replace function private.receipt_uses(p_receipt_no text, p_payee text, p_receipt_path text)
returns table (job_no text, payee text, amount numeric, spent_on date)
language sql stable security definer set search_path = '' as $$
  with want as (
    select private.receipt_key(p_receipt_no) as no, nullif(lower(regexp_replace(coalesce(p_payee, ''), '[[:space:]]', '', 'g')), '') as payee
  )
  select j.confirmation_no, e.payee, coalesce(e.receipt_amount, e.amount), e.spent_on
  from public.job_expenses e join public.jobs j on j.id = e.job_id cross join want w
  where e.voided_at is null and (e.receipt_path = p_receipt_path
    or (private.receipt_key(e.receipt_no) = w.no and (char_length(w.no) >= 6 or w.payee is null or e.payee is null
      or lower(regexp_replace(e.payee, '[[:space:]]', '', 'g')) = w.payee)))
  order by e.id desc limit 5
$$;

create or replace function public.expense_receipt_uses(p_receipt_no text default null, p_payee text default null, p_receipt_path text default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_role('admin', 'purchasing');
  return (select coalesce(jsonb_agg(jsonb_build_object('job', u.job_no, 'payee', u.payee, 'amount', u.amount, 'spentOn', u.spent_on)), '[]'::jsonb)
          from private.receipt_uses(p_receipt_no, p_payee, p_receipt_path) u);
end $$;

drop function if exists public.add_job_expense(uuid, text, numeric, date, text, text, bigint, bigint, uuid);
create or replace function public.add_job_expense(p_job uuid, p_category text, p_amount numeric, p_spent_on date,
  p_payee text default null, p_note text default null, p_run bigint default null, p_material bigint default null, p_request uuid default null,
  p_vat_included boolean default null, p_receipt_no text default null, p_receipt_path text default null, p_receipt_shared boolean default false, p_item text default null)
returns bigint
language plpgsql security definer set search_path = '' as $$
declare v_id bigint; v_prev text; v_item text := nullif(btrim(coalesce(p_item, '')), ''); v_payee text := nullif(btrim(coalesce(p_payee, '')), '');
  v_note text := nullif(btrim(coalesce(p_note, '')), ''); v_today date := (now() at time zone 'Asia/Bangkok')::date; r public.outsource_runs; m public.job_materials;
  v_receipt text := nullif(btrim(coalesce(p_receipt_no, '')), ''); v_net numeric; v_used text;
begin
  perform private.require_role('admin', 'purchasing');
  v_prev := private.claim_request(p_request, 'add_job_expense');
  if v_prev is not null then return nullif(v_prev, '')::bigint; end if;
  perform 1 from public.jobs where id = p_job for update;
  if not found then raise exception 'ไม่พบงานนี้' using errcode = 'P0002'; end if;
  if p_category is null or p_category not in ('outsource', 'film', 'material', 'shipping', 'labor', 'other') then
    raise exception 'เลือกหมวดค่าใช้จ่าย' using errcode = '23514';
  end if;
  if p_amount is null or p_amount < 0 or p_amount = 'NaN' then raise exception 'ใส่จำนวนเงิน (0 ขึ้นไป)' using errcode = '23514'; end if;
  if p_amount > 100000000 then raise exception 'จำนวนเงินสูงเกินไป (ไม่เกิน 100 ล้านบาท) · ตรวจตัวเลขอีกครั้ง' using errcode = '23514'; end if;
  if round(p_amount, 2) <> p_amount then raise exception 'จำนวนเงินมีทศนิยมได้ไม่เกิน 2 ตำแหน่ง' using errcode = '23514'; end if;
  v_net := case when p_vat_included then round(p_amount * 100 / 107, 2) else p_amount end;
  if char_length(v_receipt) > 40 then raise exception 'เลขที่ใบเสร็จยาวเกิน 40 ตัวอักษร' using errcode = '23514'; end if;
  if p_receipt_path is not null and (p_receipt_path !~ '^expense-receipts/[A-Za-z0-9]{1,64}\.(jpg|png|webp)$' or not private.mockup_uploaded(p_receipt_path)) then
    raise exception 'รูปใบเสร็จยังอัปโหลดไม่สำเร็จ ให้เลือกรูปใหม่อีกครั้ง' using errcode = '23514';
  end if;
  if p_spent_on is null then raise exception 'เลือกวันที่จ่าย' using errcode = '23514'; end if;
  if p_spent_on > v_today then raise exception 'วันที่จ่ายต้องไม่เกินวันนี้' using errcode = '23514'; end if;
  if p_spent_on < v_today - 730 then raise exception 'วันที่จ่ายย้อนหลังได้ไม่เกิน 2 ปี' using errcode = '23514'; end if;
  if char_length(v_payee) > 80 then raise exception 'ชื่อผู้รับเงินยาวเกิน 80 ตัวอักษร' using errcode = '23514'; end if;
  if char_length(v_note) > 200 then raise exception 'หมายเหตุยาวเกิน 200 ตัวอักษร' using errcode = '23514'; end if;
  if v_item is not null and p_category <> 'other' then raise exception 'ตั้งชื่อรายการเองได้เฉพาะหมวดอื่น ๆ' using errcode = '23514'; end if;
  if char_length(v_item) > 80 then raise exception 'ชื่อรายการยาวเกิน 80 ตัวอักษร' using errcode = '23514'; end if;
  if p_category = 'other' and v_item is null and v_note is null then raise exception 'หมวดอื่น ๆ ต้องใส่ชื่อรายการว่าเป็นค่าอะไร' using errcode = '23514'; end if;

  if p_run is not null then
    select * into r from public.outsource_runs where id = p_run and job_id = p_job;
    if not found then raise exception 'ไม่พบรอบส่งบริษัทนอกนี้ในงาน · โหลดหน้าใหม่' using errcode = 'P0002'; end if;
    if p_category <> 'outsource' then raise exception 'รอบส่งบริษัทนอกใช้ได้กับหมวดจ้างบริษัทนอกเท่านั้น' using errcode = '23514'; end if;
    if exists (select 1 from public.job_expenses where outsource_run_id = p_run and voided_at is null) then
      raise exception 'รอบส่งนี้ใส่ค่าจ้างแล้ว · ถ้าจ่ายเพิ่ม ให้กดบันทึกค่าใช้จ่ายเป็นรายการใหม่' using errcode = 'P0001';
    end if;
    v_item := private.outsource_label(r.stations);
    v_payee := coalesce(v_payee, (select left(name, 80) from public.vendors where id = r.vendor_id));
  end if;
  if p_material is not null then
    select * into m from public.job_materials where id = p_material and job_id = p_job;
    if not found then raise exception 'ไม่พบวัตถุดิบนี้ในงาน · โหลดหน้าใหม่' using errcode = 'P0002'; end if;
    if p_category <> 'material' then raise exception 'วัตถุดิบในรายการใช้ได้กับหมวดวัตถุดิบเท่านั้น' using errcode = '23514'; end if;
    if m.stock_item_id is not null then raise exception '"%" เบิกจากสต็อก ราคาคิดจากหน้าสต็อกแล้ว', m.name using errcode = 'P0001'; end if;
    if exists (select 1 from public.purchase_order_lines l join public.purchase_orders po on po.id = l.po_id
               where l.material_id = m.id and po.status <> 'cancelled') then
      raise exception '"%" อยู่ในใบจัดซื้อแล้ว · ใส่ราคาที่ใบจัดซื้อ', m.name using errcode = 'P0001';
    end if;
    if exists (select 1 from public.job_expenses where material_id = p_material and voided_at is null) then
      raise exception '"%" ใส่ราคาแล้ว · โหลดหน้าใหม่', m.name using errcode = 'P0001';
    end if;
    v_item := left(m.name, 200);
  end if;

  if v_receipt is not null or p_receipt_path is not null then
    perform pg_advisory_xact_lock(hashtext('job_expense_receipt'));
    if not coalesce(p_receipt_shared, false) then
      select u.job_no into v_used from private.receipt_uses(v_receipt, v_payee, p_receipt_path) u limit 1;
      if found then
        raise exception 'ใบเสร็จนี้บันทึกไว้แล้วที่งาน % · ถ้าใบเดียวแบ่งหลายงาน ให้กดยืนยันก่อนบันทึก', v_used using errcode = 'P0001';
      end if;
    end if;
  end if;
  insert into public.job_expenses (job_id, category, item, amount, spent_on, payee, note, outsource_run_id, material_id, receipt_no, receipt_path, receipt_amount, vat_included)
    values (p_job, p_category, v_item, v_net, p_spent_on, v_payee, v_note, p_run, p_material, v_receipt, p_receipt_path, p_amount, p_vat_included)
    returning id into v_id;
  perform private.finish_request(p_request, v_id::text);
  return v_id;
end $$;

-- เหมือน 20261231160000 เพิ่ม: จัดซื้ออัปโหลดรูปใบเสร็จได้ (โฟลเดอร์ expense-receipts)
create or replace function private.check_file_upload(p_kind text, p_path text, p_size bigint, p_type text) returns void
language plpgsql stable security definer set search_path = '' as $$
declare err text;
begin
  if private.my_role() is null then
    raise exception 'บัญชีนี้ถูกปิดหรือยังไม่ได้ล็อกอิน ให้ล็อกอินใหม่หรือแจ้งเจ้าของระบบ' using errcode = '42501';
  end if;
  if p_kind = 'station_photos' then
    perform private.require_role('supervisor', 'qc');
    if coalesce(p_type, '') <> 'image/jpeg' then
      raise exception 'รูปจากสถานีต้องเป็นไฟล์ JPG' using errcode = '23514';
    end if;
    err := private.station_photo_upload_error(p_path);
    if err is not null then
      raise exception '%', err using errcode = case when err like 'รูป%' then '23514' else '42501' end;
    end if;
  else
    if p_kind = 'mockups' and coalesce(p_path, '') like 'develop-orders/%' then
      perform private.require_role('admin', 'manager', 'production');
    elsif p_kind = 'mockups' and coalesce(p_path, '') like 'expense-receipts/%' then
      perform private.require_role('admin', 'purchasing');
    else
      perform private.require_role('admin');
    end if;
    if p_kind = 'confirmations' then
      if coalesce(p_path, '') !~ '^[A-Za-z0-9_-]{1,200}/[A-Za-z0-9]{1,64}\.(pdf|jpg|png|webp)$'
         or coalesce(p_type, '') <> ('{"pdf":"application/pdf","jpg":"image/jpeg","png":"image/png","webp":"image/webp"}'::jsonb ->> substring(p_path from '\.([a-z]+)$')) then
        raise exception 'ไฟล์ใบยืนยันต้องเป็น PDF หรือรูป (JPG / PNG / WEBP)' using errcode = '23514';
      end if;
    elsif p_kind = 'mockups' then
      if coalesce(p_path, '') !~ '^[A-Za-z0-9_-]{1,200}/(sheet/)?[A-Za-z0-9]{1,64}\.(jpg|png|webp)$'
         or coalesce(p_type, '') <> ('{"jpg":"image/jpeg","png":"image/png","webp":"image/webp"}'::jsonb ->> substring(p_path from '\.([a-z]+)$')) then
        raise exception 'รูปม็อคอัพต้องเป็นไฟล์ภาพ (JPG / PNG / WEBP)' using errcode = '23514';
      end if;
    else
      raise exception 'ไม่รู้จักประเภทไฟล์ %', p_kind using errcode = '23514';
    end if;
  end if;
  if coalesce(p_size, 0) <= 0 then
    raise exception 'ไฟล์ว่างเปล่า ให้เลือกไฟล์ใหม่' using errcode = '23514';
  end if;
  if p_size > 20 * 1024 * 1024 then
    raise exception 'ไฟล์ใหญ่เกิน 20 MB ให้ย่อไฟล์ก่อน' using errcode = '23514';
  end if;
end $$;
revoke all on function private.check_file_upload(text, text, bigint, text) from public, anon;

-- เหมือน 20261231160000 เพิ่ม: รูปใบเสร็จ (RLS ของ job_expenses กรองว่าใครเปิดได้)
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
        or exists (select 1 from public.job_placements jp where jp.logo_paths @> array[p])
        or exists (select 1 from public.develop_orders o where o.photos @> array[p] or o.result_photos @> array[p])
        or exists (select 1 from public.job_expenses e where e.receipt_path = p)
        or private.my_file_upload(p_kind, p)))
      or (p_kind = 'station_photos' and not private.staff_without_station() and (
        exists (select 1 from public.station_checks c where c.photos @> array[p])
        or private.my_file_upload(p_kind, p))));
end $$;

-- ที่เก็บสำรองของ Supabase (ใช้เมื่อปิด R2) ให้สิทธิ์เหมือน Worker
do $$
begin
  if to_regclass('storage.objects') is not null then
    execute 'drop policy if exists mockups_upload on storage.objects';
    execute $p$create policy mockups_upload on storage.objects for insert to authenticated
      with check (bucket_id = 'mockups' and ((select private.my_role()) in ('admin', 'owner')
        or (name like 'develop-orders/%' and (select private.my_role()) in ('manager', 'production'))
        or (name like 'expense-receipts/%' and (select private.my_role()) = 'purchasing')))$p$;
    execute 'drop policy if exists mockups_read on storage.objects';
    execute $p$create policy mockups_read on storage.objects for select to authenticated
      using (bucket_id = 'mockups' and (select private.my_role()) is not null
        and (name not like 'stock-bills/%' or (select private.my_role()) in ('owner', 'manager', 'admin'))
        and (name not like 'expense-receipts/%' or (select private.my_role()) in ('owner', 'manager', 'admin', 'purchasing')))$p$;
  end if;
end $$;

revoke all on function private.receipt_key(text), private.receipt_uses(text, text, text) from public, anon, authenticated;
revoke all on function public.add_job_expense(uuid, text, numeric, date, text, text, bigint, bigint, uuid, boolean, text, text, boolean, text),
  public.expense_receipt_uses(text, text, text), public.file_read_allowed(text, text[]) from public, anon;
grant execute on function public.add_job_expense(uuid, text, numeric, date, text, text, bigint, bigint, uuid, boolean, text, text, boolean, text),
  public.expense_receipt_uses(text, text, text), public.file_read_allowed(text, text[]) to authenticated;
