-- QC ดูสต็อก นับ เบิก คืน และยกเลิกเบิกได้เหมือนฝ่ายผลิต · ไม่เห็นราคา/รูปบิล · ไม่รับเข้า ไม่เพิ่ม/แก้รายการ
-- พนักงานสถานี (staff) ยังใช้สต็อกไม่ได้

create or replace function private.stock_reader() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(private.my_role() in ('owner', 'manager', 'admin', 'production', 'supervisor', 'qc'), false)
$$;

create or replace function private.require_stock_role(variadic p_roles text[]) returns text
language plpgsql stable security definer set search_path = '' as $$
begin
  -- require_role ปล่อย staff ผ่านเมื่อรายการมี qc · สต็อกให้เฉพาะบทบาท QC
  if private.my_role() = 'staff' then
    raise exception 'บทบาทของคุณ (staff) ทำขั้นนี้ไม่ได้' using errcode = '42501';
  end if;
  return private.require_role(variadic p_roles);
end $$;
revoke all on function private.require_stock_role(text[]) from public, anon;

create or replace function public.count_stock(p_item bigint, p_qty numeric, p_note text default null) returns bigint
language plpgsql security definer set search_path = '' as $$
declare i public.stock_items;
begin
  perform private.require_stock_role('admin', 'production', 'qc');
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

create or replace function public.issue_stock(p_item bigint, p_qty numeric, p_job uuid default null, p_reason text default null,
  p_note text default null) returns bigint
language plpgsql security definer set search_path = '' as $$
declare i public.stock_items; j public.jobs; v_qty numeric; v_id bigint; v_reason text := btrim(coalesce(p_reason, ''));
begin
  perform private.require_stock_role('production', 'qc');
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

create or replace function public.void_stock_move(p_move bigint, p_reason text) returns bigint
language plpgsql security definer set search_path = '' as $$
declare m public.stock_moves; i public.stock_items; j public.jobs; v_id bigint; v_reason text := btrim(coalesce(p_reason, ''));
begin
  perform private.require_stock_role('admin', 'production', 'qc');
  select * into m from public.stock_moves where id = p_move;
  if not found then raise exception 'ไม่พบรายการนี้ · โหลดหน้าใหม่' using errcode = 'P0002'; end if;
  if m.type = 'count' then raise exception 'การนับยกเลิกไม่ได้ · นับใหม่อีกครั้งแทน' using errcode = 'P0001'; end if;
  if m.type = 'void' then raise exception 'รายการนี้เป็นการยกเลิกอยู่แล้ว' using errcode = 'P0001'; end if;
  if m.type = 'receive' then perform private.require_role('admin'); else perform private.require_stock_role('production', 'qc'); end if;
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

create or replace function public.return_stock(p_issue bigint, p_qty numeric, p_note text default null) returns bigint
language plpgsql security definer set search_path = '' as $$
declare m public.stock_moves; i public.stock_items; j public.jobs; v_qty numeric; v_back numeric; v_left numeric; v_id bigint;
begin
  perform private.require_stock_role('production', 'qc');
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
