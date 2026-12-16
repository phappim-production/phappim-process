-- ต้นทุนงาน: บอกงานที่ยังไม่นับจำนวนหลังตัด · จับเลขใบเสร็จซ้ำที่เขียนต่างกัน · ไม่รับข้อความว่างแฝงและราคาเกิน 2 ตำแหน่ง · เบิกของแล้วเลิกตัดสต็อกไม่ได้
-- หน้าเว็บรุ่นเดิมใช้ต่อได้

create or replace function private.clean_text(p_text text) returns text
language sql immutable set search_path = '' as $$
  select case when regexp_replace(p_text, '[\s\u00a0\u00ad\u200b-\u200f\u2060-\u2064\ufeff]', '', 'g') <> ''
    then btrim(regexp_replace(p_text, '[\s\u00a0\u200b\u2060\ufeff]+', ' ', 'g')) end
$$;
revoke all on function private.clean_text(text) from public, anon, authenticated;

create or replace function private.receipt_key(p_no text) returns text
language sql immutable set search_path = '' as $$
  select nullif(upper(translate(regexp_replace(normalize(coalesce(p_no, ''), NFKC), '[\s\u0021-\u002f\u003a-\u0040\u005b-\u0060\u007b-\u007e\u00ad\u2000-\u206f\u2212\ufeff]', '', 'g'), '๐๑๒๓๔๕๖๗๘๙', '0123456789')), '')
$$;

create or replace function public.set_po_price(p_line bigint, p_price numeric) returns void
language plpgsql security definer set search_path = '' as $$
declare l public.purchase_order_lines; po public.purchase_orders;
begin
  perform private.require_role('purchasing', 'admin', 'manager');
  select * into l from public.purchase_order_lines where id = p_line;
  if not found then perform private.stale('รายการนี้ถูกแก้จากเครื่องอื่น'); end if;
  po := private.po_lock(l.po_id, true);
  select * into l from public.purchase_order_lines where id = p_line;
  if not found then perform private.stale('รายการนี้ถูกแก้จากเครื่องอื่น'); end if;
  if po.status = 'cancelled' then perform private.stale('ใบ ' || po.doc_no || ' ถูกยกเลิกแล้ว'); end if;
  if p_price is null then
    delete from public.purchase_order_prices where line_id = p_line;
    return;
  end if;
  if p_price < 0 or p_price = 'NaN' then raise exception 'ราคาต้องเป็น 0 ขึ้นไป' using errcode = '23514'; end if;
  if p_price > 100000000 then raise exception 'ราคาสูงเกินไป (ไม่เกิน 100 ล้านบาท) · ตรวจตัวเลขอีกครั้ง' using errcode = '23514'; end if;
  if round(p_price, 2) <> p_price then raise exception 'ราคามีทศนิยมได้ไม่เกิน 2 ตำแหน่ง' using errcode = '23514'; end if;
  insert into public.purchase_order_prices (line_id, price) values (p_line, p_price)
    on conflict (line_id) do update set price = excluded.price, set_by = auth.uid(), set_at = now();
end $$;

create or replace function public.add_job_expense(p_job uuid, p_category text, p_amount numeric, p_spent_on date,
  p_payee text default null, p_note text default null, p_run bigint default null, p_material bigint default null, p_request uuid default null,
  p_vat_included boolean default null, p_receipt_no text default null, p_receipt_path text default null, p_receipt_shared boolean default false, p_item text default null, p_payer text default null)
returns bigint
language plpgsql security definer set search_path = '' as $$
declare v_id bigint; v_prev text; v_item text := private.clean_text(p_item); v_payee text := private.clean_text(p_payee);
  v_note text := private.clean_text(p_note); v_today date := (now() at time zone 'Asia/Bangkok')::date; r public.outsource_runs; m public.job_materials;
  v_receipt text := private.clean_text(p_receipt_no); v_net numeric; v_used text; v_payer text := private.clean_text(p_payer);
begin
  perform private.require_role('admin', 'purchasing', 'manager');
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
  if char_length(v_payer) > 80 then raise exception 'ชื่อผู้โอนยาวเกิน 80 ตัวอักษร' using errcode = '23514'; end if;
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
  insert into public.job_expenses (job_id, category, item, amount, spent_on, payee, note, outsource_run_id, material_id, receipt_no, receipt_path, receipt_amount, vat_included, payer)
    values (p_job, p_category, v_item, v_net, p_spent_on, v_payee, v_note, p_run, p_material, v_receipt, p_receipt_path, p_amount, p_vat_included, v_payer)
    returning id into v_id;
  perform private.finish_request(p_request, v_id::text);
  return v_id;
end $$;

create or replace function public.void_job_expense(p_expense bigint, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare e public.job_expenses; v_reason text := coalesce(private.clean_text(p_reason), '');
begin
  perform private.require_role('admin', 'purchasing', 'manager');
  select * into e from public.job_expenses where id = p_expense for update;
  if not found then raise exception 'ไม่พบค่าใช้จ่ายนี้ · โหลดหน้าใหม่' using errcode = 'P0002'; end if;
  if e.voided_at is not null then perform private.stale('ค่าใช้จ่ายนี้ถูกยกเลิกไปแล้ว'); end if;
  if v_reason = '' then raise exception 'ใส่เหตุผลที่ยกเลิก เช่น ใส่จำนวนเงินผิด' using errcode = '23514'; end if;
  if char_length(v_reason) > 200 then raise exception 'เหตุผลยาวเกิน 200 ตัวอักษร' using errcode = '23514'; end if;
  update public.job_expenses set voided_at = now(), voided_by = auth.uid(), void_reason = v_reason where id = p_expense;
end $$;

create or replace function public.fix_stock_cost(p_move bigint, p_unit_price numeric, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare m public.stock_moves; i public.stock_items; v_old numeric; v_reason text := coalesce(private.clean_text(p_reason), '');
begin
  perform private.require_role('admin', 'manager');
  select * into m from public.stock_moves where id = p_move;
  if not found then raise exception 'ไม่พบรายการนี้ · โหลดหน้าใหม่' using errcode = 'P0002'; end if;
  i := private.stock_lock(m.item_id);
  if exists (select 1 from public.stock_moves where void_of = p_move) then
    raise exception 'รายการรับเข้านี้ถูกยกเลิกแล้ว · ไม่ต้องแก้ราคา' using errcode = 'P0001';
  end if;
  select unit_price into v_old from public.stock_costs where move_id = p_move for update;
  if not found then raise exception 'รายการนี้ยังไม่มีราคา · กดใส่ราคาแทน' using errcode = 'P0001'; end if;
  if p_unit_price is null or p_unit_price < 0 or p_unit_price > 9999999 or round(p_unit_price, 2) <> p_unit_price then
    raise exception 'ใส่ราคาต่อ% (บาท · ทศนิยมไม่เกิน 2 ตำแหน่ง)', private.stock_price_unit(m, i.kind) using errcode = '23514';
  end if;
  if p_unit_price = v_old then raise exception 'ราคานี้เท่าเดิมอยู่แล้ว' using errcode = '23514'; end if;
  if v_reason = '' then raise exception 'ใส่เหตุผลที่แก้ราคา เช่น พิมพ์ผิด' using errcode = '23514'; end if;
  if char_length(v_reason) > 200 then raise exception 'เหตุผลยาวเกิน 200 ตัวอักษร' using errcode = '23514'; end if;
  insert into public.stock_cost_fixes (move_id, old_price, new_price, reason) values (p_move, v_old, p_unit_price, v_reason);
  perform set_config('pp142.fix_stock_cost', p_move::text, true);
  update public.stock_costs set unit_price = p_unit_price where move_id = p_move;
  perform set_config('pp142.fix_stock_cost', '', true);
end $$;

create or replace function public.set_material_stock(p_material_id bigint, p_item bigint, p_qty numeric) returns void
language plpgsql security definer set search_path = '' as $$
declare m public.job_materials; j public.jobs; i public.stock_items; v_name text; v_out numeric;
begin
  perform private.require_role('admin');
  select * into m from public.job_materials where id = p_material_id;
  if not found then perform private.stale('รายการนี้ถูกลบไปแล้ว'); end if;
  perform 1 from public.stock_items where id = p_item for key share;
  j := private.lock_job(m.job_id);
  select * into m from public.job_materials where id = p_material_id;
  if not found then perform private.stale('รายการนี้ถูกลบไปแล้ว'); end if;
  if j.phase = 'cancelled' then raise exception 'งานนี้ถูกยกเลิกแล้ว' using errcode = 'P0001'; end if;
  if j.phase <> 'materials' then perform private.stale('งานนี้ปล่อยเข้าไลน์การผลิตแล้ว แก้รายการวัตถุดิบไม่ได้'); end if;
  if p_item is null then
    if m.stock_item_id is null then return; end if;
    select coalesce(-sum(x.qty), 0) into v_out from public.stock_moves x
      where x.job_id = m.job_id and x.item_id = m.stock_item_id and x.type in ('issue', 'return', 'void');
    if v_out > 0 then
      select * into i from public.stock_items where id = m.stock_item_id;
      raise exception 'เบิก "%" ให้งานนี้ไปแล้ว % % · คืนของเข้าสต็อกก่อน แล้วค่อยเลิกตัดสต็อก', private.stock_label(i), private.stock_num(v_out), private.stock_unit(i.kind) using errcode = 'P0001';
    end if;
    update public.job_materials set stock_item_id = null, stock_qty = null, from_stock = false where id = p_material_id;
    perform private.log(j.id, 'material_stock_linked', 'materials', null, jsonb_build_object('material_id', p_material_id,
      'name', m.name, 'item', null));
    return;
  end if;
  i := private.material_stock_item(p_item, p_qty);
  if m.stock_item_id is not distinct from p_item and m.stock_qty is not distinct from p_qty then return; end if;
  if exists (select 1 from public.job_materials x where x.job_id = m.job_id and x.stock_item_id = p_item and x.id <> p_material_id) then
    raise exception '"%" อยู่ในรายการอื่นของงานนี้แล้ว · แก้จำนวนที่รายการนั้น', private.stock_label(i) using errcode = '23514';
  end if;
  v_name := m.name;
  -- รายการที่เพิ่มจากสต็อกใช้ชื่อของในสต็อก · เปลี่ยนของ = เปลี่ยนชื่อตาม ไม่งั้นชื่อกับของที่ตัดไม่ตรงกัน
  if m.from_stock and m.stock_item_id is distinct from p_item then
    v_name := left(private.stock_label(i), 80);
    if exists (select 1 from public.job_materials x where x.job_id = m.job_id and x.id <> p_material_id and lower(btrim(x.name)) = lower(v_name)) then
      raise exception 'มีรายการชื่อ "%" ในงานนี้แล้ว · แก้ที่รายการนั้น หรือลบรายการนั้นก่อน', v_name using errcode = '23514';
    end if;
  end if;
  update public.job_materials set stock_item_id = p_item, stock_qty = p_qty, name = v_name where id = p_material_id;
  perform private.log(j.id, 'material_stock_linked', 'materials', null, jsonb_build_object('material_id', p_material_id,
    'name', v_name, 'item', private.stock_label(i), 'qty', p_qty, 'unit', private.stock_unit(i.kind)));
end $$;

create or replace function public.job_costs(p_scope text default null, p_from date default null, p_to date default null, p_job uuid default null)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_jobs uuid[];
begin
  perform private.require_role('manager');
  if p_job is not null then
    v_jobs := array[p_job];
  else
    if p_scope is null or p_scope not in ('done', 'active', 'cancelled') then raise exception 'เลือกกลุ่มงาน' using errcode = '23514'; end if;
    if p_scope <> 'active' then
      if p_from is null or p_to is null then raise exception 'เลือกช่วงวันที่' using errcode = '23514'; end if;
      if p_to < p_from then raise exception 'วันที่สิ้นสุดต้องไม่ก่อนวันเริ่ม' using errcode = '23514'; end if;
      if p_to - p_from > 366 then raise exception 'เลือกช่วงวันที่ไม่เกิน 1 ปี' using errcode = '23514'; end if;
    end if;
    select coalesce(array_agg(j.id), '{}') into v_jobs from public.jobs j
    where case p_scope
      when 'done' then j.phase = 'done' and (j.finished_at at time zone 'Asia/Bangkok')::date between p_from and p_to
      when 'cancelled' then j.phase = 'cancelled' and exists (select 1 from public.events e where e.job_id = j.id and e.type = 'job_cancelled'
        and (e.at at time zone 'Asia/Bangkok')::date between p_from and p_to)
      else j.phase not in ('done', 'cancelled') end;
  end if;
  return (
    with lines as (
      select l.job_id, jsonb_agg(jsonb_build_object('source', l.source, 'category', l.category, 'ref', l.ref, 'item', l.item, 'detail', l.detail,
        'qty', l.qty, 'unit', l.unit, 'amount', l.amount, 'estimated', l.estimated, 'at', l.at) order by l.source, l.at, l.ref) as list
      from private.job_cost_lines(v_jobs) l group by l.job_id
    )
    select coalesce(jsonb_agg(jsonb_build_object('id', j.id, 'no', j.confirmation_no, 'customer', j.customer_name, 'job', j.job_name,
      'product', j.product_type_code, 'qty', j.qty, 'unit', j.unit, 'phase', j.phase, 'qty_pending', private.cut_count_pending(j), 'develop', j.develop, 'finished_at', j.finished_at,
      'split_from', (select e.payload->>'parent' from public.events e where e.job_id = j.id and e.type = 'job_split_from' order by e.id limit 1),
      'split_to', (select coalesce(jsonb_agg(e.payload->>'child' order by e.id), '[]'::jsonb) from public.events e where e.job_id = j.id and e.type = 'job_split'),
      'lines', coalesce(l.list, '[]'::jsonb)) order by j.confirmation_no, j.id), '[]'::jsonb)
    from public.jobs j left join lines l on l.job_id = j.id where j.id = any (v_jobs));
end $$;
