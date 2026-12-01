-- สต็อกเฟส 3: ถุงแพ็ค (นับเป็นใบ · รับเป็นแพ็ค · จำนวนเต็ม) · คืนของตามรายการเบิก · รายงานใช้ต่องาน + ต้นทุนเฉลี่ยถ่วงน้ำหนัก
-- roll_m = จำนวนหน่วยฐานต่อหน่วยที่รับ (กระดาษ: เมตรต่อม้วน · ถุง: ใบต่อแพ็ค)

alter table public.stock_items drop constraint if exists stock_items_kind_check;
alter table public.stock_items add constraint stock_items_kind_check check (kind in ('paper', 'fabric', 'bag'));
alter table public.stock_items drop constraint if exists stock_items_check;
alter table public.stock_items drop constraint if exists stock_items_pack_check;
alter table public.stock_items add constraint stock_items_pack_check check ((kind in ('paper', 'bag')) = (roll_m is not null));

alter table public.stock_moves drop constraint if exists stock_moves_type_check;
alter table public.stock_moves add constraint stock_moves_type_check check (type in ('count', 'receive', 'issue', 'return', 'void'));
alter table public.stock_moves add column if not exists return_of bigint references public.stock_moves(id);
create index if not exists stock_moves_return_idx on public.stock_moves (return_of) where return_of is not null;

create or replace function private.stock_unit(p_kind text) returns text
language sql immutable set search_path = '' as $$
  select case p_kind when 'fabric' then 'หลา' when 'bag' then 'ใบ' else 'เมตร' end
$$;

create or replace function private.stock_pack_unit(p_kind text) returns text
language sql immutable set search_path = '' as $$
  select case p_kind when 'paper' then 'ม้วน' when 'bag' then 'แพ็ค' end
$$;

-- ถุงนับเป็นใบ ทศนิยมไม่ได้
create or replace function private.stock_whole(p_kind text, p numeric, p_what text) returns void
language plpgsql immutable set search_path = '' as $$
begin
  if p_kind = 'bag' and p is not null and p <> trunc(p) then
    raise exception '%ของถุงต้องเป็นจำนวนเต็ม (นับเป็นใบ)', p_what using errcode = '23514';
  end if;
end $$;

drop function if exists private.stock_apply(public.stock_items, text, numeric, int, uuid, text, bigint, text, bigint);
create or replace function private.stock_apply(i public.stock_items, p_type text, p_qty numeric, p_rolls int, p_job uuid,
  p_reason text, p_supplier bigint, p_note text, p_void_of bigint, p_return_of bigint default null) returns bigint
language plpgsql security definer set search_path = '' as $$
declare v_id bigint; v_balance numeric := i.on_hand + p_qty;
begin
  insert into public.stock_moves (item_id, type, qty, balance, rolls, job_id, reason, supplier_id, note, void_of, return_of, by)
  values (i.id, p_type, p_qty, v_balance, p_rolls, p_job, nullif(btrim(p_reason), ''), p_supplier,
          nullif(btrim(p_note), ''), p_void_of, p_return_of, auth.uid())
  returning id into v_id;
  update public.stock_items set on_hand = v_balance, moved_at = now(),
    counted_at = case when p_type = 'count' then now() else counted_at end
  where id = i.id;
  perform private.stock_alert(i.id, i.on_hand, v_id::text, i.moved_at is null);
  return v_id;
end $$;

revoke all on function private.stock_unit(text), private.stock_pack_unit(text), private.stock_whole(text, numeric, text),
  private.stock_apply(public.stock_items, text, numeric, int, uuid, text, bigint, text, bigint, bigint) from public, anon, authenticated;

-- เหมือน 20261222000000 เพิ่ม: ถุงแพ็ค (ใบต่อแพ็ค · จำนวนเต็ม)
create or replace function public.save_stock_item(p_id bigint, p_kind text, p_name text, p_variant text default '',
  p_roll_m numeric default null, p_reorder_at numeric default 0, p_active boolean default true) returns bigint
language plpgsql security definer set search_path = '' as $$
declare i public.stock_items; v_id bigint; v_name text := btrim(coalesce(p_name, '')); v_variant text := btrim(coalesce(p_variant, ''));
  v_roll numeric;
begin
  perform private.require_role('admin', 'production');
  if p_kind is null or p_kind not in ('paper', 'fabric', 'bag') then
    raise exception 'เลือกชนิดของ: ผ้า กระดาษ หรือ ถุงแพ็ค' using errcode = '23514';
  end if;
  if v_name = '' then
    raise exception '%', case p_kind when 'fabric' then 'ใส่ชื่อผ้า เช่น ไมโครเรียบ' when 'bag' then 'ใส่ชื่อถุง เช่น ถุงแพ็ค 1:1' else 'ใส่ชื่อกระดาษ เช่น กระดาษซับลิเมชั่น 100 แกรม' end using errcode = '23514';
  end if;
  if char_length(v_name) > 80 then raise exception 'ชื่อยาวเกิน 80 ตัวอักษร · ย่อให้สั้นลง' using errcode = '23514'; end if;
  if char_length(v_variant) > 40 then
    raise exception '%ยาวเกิน 40 ตัวอักษร', case p_kind when 'fabric' then 'สี' when 'bag' then 'ขนาด' else 'หน้ากว้าง' end using errcode = '23514';
  end if;
  if p_kind = 'paper' then
    v_roll := private.stock_qty(p_roll_m, 'เมตรต่อม้วน ');
    if v_roll > 100000 then raise exception 'ความยาวต่อม้วนมากเกินไป · ตรวจตัวเลขอีกครั้ง' using errcode = '23514'; end if;
  elsif p_kind = 'bag' then
    v_roll := private.stock_qty(p_roll_m, 'ใบต่อแพ็ค ');
    if v_roll <> trunc(v_roll) or v_roll > 100000 then raise exception 'จำนวนใบต่อแพ็คต้องเป็นจำนวนเต็ม ไม่เกิน 100,000' using errcode = '23514'; end if;
  end if;
  if p_reorder_at is null or p_reorder_at < 0 then raise exception 'จุดสั่งซื้อต้องเป็น 0 ขึ้นไป (0 = ไม่เตือน)' using errcode = '23514'; end if;
  if p_reorder_at > 9999999 or round(p_reorder_at, 2) <> p_reorder_at then
    raise exception 'จุดสั่งซื้อไม่ถูกต้อง · ใส่ตัวเลข ทศนิยมไม่เกิน 2 ตำแหน่ง' using errcode = '23514';
  end if;
  perform private.stock_whole(p_kind, p_reorder_at, 'จุดสั่งซื้อ');
  if exists (select 1 from public.stock_items s where s.kind = p_kind and lower(s.name) = lower(v_name)
               and lower(s.variant) = lower(v_variant) and s.id is distinct from p_id) then
    raise exception 'มี "%" ในสต็อกแล้ว · เลือกรายการเดิม หรือเปิดใช้อีกครั้ง', v_name || case when v_variant <> '' then ' · ' || v_variant else '' end
      using errcode = '23505';
  end if;
  if p_id is null then
    if not coalesce(p_active, true) then raise exception 'รายการใหม่ต้องเปิดใช้' using errcode = '23514'; end if;
    begin
      insert into public.stock_items (kind, name, variant, roll_m, reorder_at)
      values (p_kind, v_name, v_variant, v_roll, p_reorder_at)
      returning id into v_id;
    exception when unique_violation then
      raise exception 'มี "%" ในสต็อกแล้ว · โหลดหน้าใหม่แล้วเลือกรายการเดิม', v_name || case when v_variant <> '' then ' · ' || v_variant else '' end
        using errcode = '23505';
    end;
    return v_id;
  end if;
  i := private.stock_lock(p_id);
  if i.kind <> p_kind then raise exception 'เปลี่ยนชนิดของไม่ได้ · เพิ่มเป็นรายการใหม่แทน' using errcode = '23514'; end if;
  if not coalesce(p_active, true) and i.on_hand > 0 then
    raise exception 'ยังมีของเหลือ % % · นับสต็อกเป็น 0 ก่อนปิดใช้', private.stock_num(i.on_hand), private.stock_unit(i.kind) using errcode = 'P0001';
  end if;
  begin
    update public.stock_items set name = v_name, variant = v_variant, roll_m = v_roll, reorder_at = p_reorder_at,
      active = coalesce(p_active, true)
    where id = p_id;
  exception when unique_violation then
    raise exception 'มี "%" ในสต็อกแล้ว · ใช้ชื่ออื่น', v_name || case when v_variant <> '' then ' · ' || v_variant else '' end
      using errcode = '23505';
  end;
  -- ยกจุดสั่งซื้อขึ้นจนของที่มีอยู่ต่ำกว่าจุดใหม่ = เตือนเหมือนเบิกลงถึงจุด
  if coalesce(p_active, true) and i.moved_at is not null and i.on_hand > 0 and (i.reorder_at = 0 or i.on_hand > i.reorder_at) then
    perform private.stock_alert(p_id, p_reorder_at + 1, 'reorder:' || (extract(epoch from clock_timestamp()) * 1000)::bigint);
  end if;
  return p_id;
end $$;

create or replace function public.count_stock(p_item bigint, p_qty numeric, p_note text default null) returns bigint
language plpgsql security definer set search_path = '' as $$
declare i public.stock_items;
begin
  perform private.require_role('admin', 'production');
  i := private.stock_lock(p_item);
  if not i.active then raise exception 'รายการนี้ปิดใช้แล้ว · เปิดใช้ก่อนนับ' using errcode = 'P0001'; end if;
  if p_qty is null or p_qty < 0 then raise exception 'ใส่ยอดที่นับได้ (0 ขึ้นไป)' using errcode = '23514'; end if;
  if p_qty > 9999999 or round(p_qty, 2) <> p_qty then
    raise exception 'ยอดที่นับไม่ถูกต้อง · ใส่ตัวเลข ทศนิยมไม่เกิน 2 ตำแหน่ง' using errcode = '23514';
  end if;
  perform private.stock_whole(i.kind, p_qty, 'ยอดที่นับได้');
  if char_length(btrim(coalesce(p_note, ''))) > 300 then raise exception 'หมายเหตุยาวเกิน 300 ตัวอักษร' using errcode = '23514'; end if;
  return private.stock_apply(i, 'count', p_qty - i.on_hand, null, null, null, null, p_note, null);
end $$;

-- เหมือน 20261222000000 เพิ่ม: ถุงรับเป็นแพ็ค ราคาต่อแพ็ค
create or replace function public.receive_stock(p_item bigint, p_qty numeric, p_rolls int, p_supplier text,
  p_unit_price numeric, p_note text default null) returns bigint
language plpgsql security definer set search_path = '' as $$
declare i public.stock_items; v_qty numeric; v_supplier bigint; v_name text := btrim(coalesce(p_supplier, '')); v_id bigint;
begin
  perform private.require_role('admin');
  i := private.stock_lock(p_item);
  if not i.active then raise exception 'รายการนี้ปิดใช้แล้ว · เปิดใช้ก่อนรับเข้า' using errcode = 'P0001'; end if;
  if i.kind in ('paper', 'bag') then
    if p_rolls is null or p_rolls <= 0 then raise exception 'ใส่จำนวน%ที่รับ (1 ขึ้นไป)', private.stock_pack_unit(i.kind) using errcode = '23514'; end if;
    if p_rolls > 10000 then raise exception 'จำนวน%มากเกินไป · ตรวจตัวเลขอีกครั้ง', private.stock_pack_unit(i.kind) using errcode = '23514'; end if;
    v_qty := p_rolls * i.roll_m;
  else
    if p_rolls is not null then raise exception 'ผ้ารับเป็นหลา ไม่ใช่ม้วน' using errcode = '23514'; end if;
    v_qty := private.stock_qty(p_qty, 'หลาที่รับ ');
  end if;
  if i.on_hand + v_qty > 9999999 then raise exception 'ยอดคงเหลือจะมากเกินไป · ตรวจตัวเลขอีกครั้ง' using errcode = '23514'; end if;
  if v_name = '' then raise exception 'ใส่ชื่อร้านที่ซื้อ' using errcode = '23514'; end if;
  if char_length(v_name) > 100 then raise exception 'ชื่อร้านยาวเกิน 100 ตัวอักษร' using errcode = '23514'; end if;
  if p_unit_price is null or p_unit_price < 0 or p_unit_price > 9999999 or round(p_unit_price, 2) <> p_unit_price then
    raise exception 'ใส่ราคาต่อ% (บาท · ทศนิยมไม่เกิน 2 ตำแหน่ง)', coalesce(private.stock_pack_unit(i.kind), 'หลา') using errcode = '23514';
  end if;
  if char_length(btrim(coalesce(p_note, ''))) > 300 then raise exception 'หมายเหตุยาวเกิน 300 ตัวอักษร' using errcode = '23514'; end if;
  -- บริษัทรับงานภายนอกที่ปิดไว้ใช้ชื่อซ้ำได้ แต่ไม่เปิดกลับเข้ารายการส่งออก
  select id into v_supplier from public.vendors where lower(name) = lower(v_name) order by active desc, id limit 1;
  if v_supplier is null then
    insert into public.vendors (name, kind) values (v_name, 'supplier')
    on conflict (name) do update set kind = public.vendors.kind
    returning id into v_supplier;
  else
    update public.vendors set active = true where id = v_supplier and not active and kind = 'supplier';
  end if;
  v_id := private.stock_apply(i, 'receive', v_qty, case when i.kind in ('paper', 'bag') then p_rolls end, null, null, v_supplier, p_note, null);
  insert into public.stock_costs (move_id, unit_price) values (v_id, p_unit_price);
  return v_id;
end $$;

-- เหมือน 20261223000000 เพิ่ม: ถุงเบิกเป็นใบ (จำนวนเต็ม)
create or replace function public.issue_stock(p_item bigint, p_qty numeric, p_job uuid default null, p_reason text default null,
  p_note text default null) returns bigint
language plpgsql security definer set search_path = '' as $$
declare i public.stock_items; j public.jobs; v_qty numeric; v_id bigint; v_reason text := btrim(coalesce(p_reason, ''));
begin
  perform private.require_role('production');
  i := private.stock_lock(p_item);
  if not i.active then raise exception 'รายการนี้ปิดใช้แล้ว' using errcode = 'P0001'; end if;
  v_qty := private.stock_qty(p_qty, private.stock_unit(i.kind) || 'ที่เบิก ');
  perform private.stock_whole(i.kind, v_qty, 'จำนวนที่เบิก');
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

-- เหมือน 20261223000000 เพิ่ม: ยกเลิกรายการคืน · เบิกที่มีการคืนแล้วยกเลิกไม่ได้ (ไม่งั้นยอดกลับซ้ำ)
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
  -- ตรวจหลังล็อก: รายการคืนที่กำลังบันทึกพร้อมกันจะเห็นแล้ว
  if m.type = 'issue' and exists (select 1 from public.stock_moves r where r.return_of = p_move and not exists (select 1 from public.stock_moves v where v.void_of = r.id)) then
    raise exception 'รายการเบิกนี้มีการคืนของแล้ว · ยกเลิกรายการคืนก่อน แล้วค่อยยกเลิกการเบิก' using errcode = 'P0001';
  end if;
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
    perform private.log(m.job_id, case m.type when 'return' then 'stock_return_voided' else 'stock_issue_voided' end, j.phase, null, jsonb_build_object('move_id', p_move,
      'item', private.stock_label(i), 'qty', abs(m.qty), 'unit', private.stock_unit(i.kind), 'reason', v_reason));
  end if;
  return v_id;
end $$;

-- คืนของที่เบิกเกิน (เบิกเต็มม้วน / แพ็คแล้วใช้ไม่หมด) · คืนได้ไม่เกินที่เบิกหักที่คืนแล้ว · ยอดใช้ของงานลดตาม
create or replace function public.return_stock(p_issue bigint, p_qty numeric, p_note text default null) returns bigint
language plpgsql security definer set search_path = '' as $$
declare m public.stock_moves; i public.stock_items; j public.jobs; v_qty numeric; v_back numeric; v_left numeric; v_id bigint;
begin
  perform private.require_role('production');
  select * into m from public.stock_moves where id = p_issue;
  if not found then raise exception 'ไม่พบรายการนี้ · โหลดหน้าใหม่' using errcode = 'P0002'; end if;
  if m.type <> 'issue' then raise exception 'คืนของได้เฉพาะรายการเบิก' using errcode = 'P0001'; end if;
  i := private.stock_lock(m.item_id);
  if not i.active then raise exception 'รายการนี้ปิดใช้แล้ว · เปิดใช้ก่อนคืนของ' using errcode = 'P0001'; end if;
  if exists (select 1 from public.stock_moves where void_of = p_issue) then
    raise exception 'รายการเบิกนี้ถูกยกเลิกแล้ว คืนของไม่ได้' using errcode = 'P0001';
  end if;
  v_qty := private.stock_qty(p_qty, private.stock_unit(i.kind) || 'ที่คืน ');
  perform private.stock_whole(i.kind, v_qty, 'จำนวนที่คืน');
  select coalesce(sum(r.qty), 0) into v_back from public.stock_moves r
    where r.return_of = p_issue and not exists (select 1 from public.stock_moves v where v.void_of = r.id);
  v_left := -m.qty - v_back;
  if v_qty > v_left then
    raise exception 'คืนได้ไม่เกิน % % (เบิก % · คืนแล้ว %)', private.stock_num(v_left), private.stock_unit(i.kind),
      private.stock_num(-m.qty), private.stock_num(v_back) using errcode = 'P0001';
  end if;
  if i.on_hand + v_qty > 9999999 then raise exception 'ยอดคงเหลือจะมากเกินไป · ตรวจตัวเลขอีกครั้ง' using errcode = '23514'; end if;
  if char_length(btrim(coalesce(p_note, ''))) > 300 then raise exception 'หมายเหตุยาวเกิน 300 ตัวอักษร' using errcode = '23514'; end if;
  v_id := private.stock_apply(i, 'return', v_qty, null, m.job_id, null, null, p_note, null, p_issue);
  if m.job_id is not null then
    select * into j from public.jobs where id = m.job_id;
    perform private.log(m.job_id, 'stock_returned', j.phase, null, jsonb_build_object('move_id', v_id, 'issue_id', p_issue,
      'item', private.stock_label(i), 'qty', v_qty, 'unit', private.stock_unit(i.kind)));
  end if;
  return v_id;
end $$;

-- ใช้ต่องาน = เบิก − คืน (± ยกเลิก) · ต้นทุนต่อหน่วย = ราคารับเข้าเฉลี่ยถ่วงตามจำนวน (ไม่นับรับเข้าที่ยกเลิก)
-- p_job = งานเดียว (ไม่สนช่วงวันที่) · ไม่ส่ง = ทุกงานที่มีรายการในช่วงวันที่ (วันไทย)
create or replace function public.stock_usage(p_from date default null, p_to date default null, p_job uuid default null)
returns table (job_id uuid, confirmation_no text, customer_name text, job_name text, item_id bigint, item text, kind text,
  unit text, qty numeric, unit_cost numeric, cost numeric)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  perform private.require_role('admin', 'manager');
  if p_job is null and (p_from is null or p_to is null) then raise exception 'เลือกช่วงวันที่' using errcode = '23514'; end if;
  if p_job is null and p_to < p_from then raise exception 'วันที่สิ้นสุดต้องไม่ก่อนวันเริ่ม' using errcode = '23514'; end if;
  return query
  with costs as (
    select m.item_id, sum(c.unit_price * coalesce(m.rolls, m.qty)) / nullif(sum(m.qty), 0) as per_unit
    from public.stock_moves m join public.stock_costs c on c.move_id = m.id
    where m.type = 'receive' and not exists (select 1 from public.stock_moves v where v.void_of = m.id)
    group by m.item_id
  ), used as (
    select m.job_id, m.item_id, -sum(m.qty) as qty
    from public.stock_moves m
    where m.job_id is not null and m.type in ('issue', 'return', 'void')
      and (p_job is not null and m.job_id = p_job
        or p_job is null and (m.at at time zone 'Asia/Bangkok')::date between p_from and p_to)
    group by m.job_id, m.item_id
  )
  select u.job_id, j.confirmation_no, j.customer_name, j.job_name, s.id, private.stock_label(s), s.kind, private.stock_unit(s.kind),
    u.qty, round(c.per_unit, 4), round(u.qty * c.per_unit, 2)
  from used u
  join public.jobs j on j.id = u.job_id
  join public.stock_items s on s.id = u.item_id
  left join costs c on c.item_id = u.item_id
  where u.qty <> 0
  order by j.confirmation_no, private.stock_label(s);
end $$;

revoke all on function public.return_stock(bigint, numeric, text), public.stock_usage(date, date, uuid) from public, anon;
grant execute on function public.return_stock(bigint, numeric, text), public.stock_usage(date, date, uuid) to authenticated;

-- เหมือน 20261222000000 เพิ่ม: รายการคืนของก็แก้ที่หน้าสต็อก
create or replace function public.correct_event(p_job uuid, p_event_id bigint, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare e public.events;
begin
  perform private.require_role('supervisor');
  perform 1 from public.jobs where id = p_job for update;
  if not found then raise exception 'ไม่พบงานนี้' using errcode = 'P0002'; end if;
  select * into e from public.events where id = p_event_id and job_id = p_job;
  if not found then raise exception 'ไม่พบรายการที่ต้องการแก้' using errcode = 'P0002'; end if;
  if e.type in ('stock_issued', 'stock_issue_voided', 'stock_returned', 'stock_return_voided') then
    raise exception 'รายการเบิกวัตถุดิบแก้ที่หน้าสต็อก · กด "ยกเลิกรายการ" ในแท็บประวัติ' using errcode = 'P0001';
  end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'ต้องระบุเหตุผลการแก้ไข' using errcode = '23514'; end if;
  perform private.log(p_job, 'correction', e.phase, e.station_code,
    jsonb_build_object('event_id', p_event_id, 'event_type', e.type, 'reason', trim(p_reason)));
end $$;
