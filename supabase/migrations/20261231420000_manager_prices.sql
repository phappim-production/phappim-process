-- ผู้บริหารใส่ราคาได้ทุกที่ที่มีราคา: ใบจัดซื้อ · ค่าใช้จ่ายของงาน (รวมรูปใบเสร็จ) · ราคาสต็อก
-- สั่งซื้อ รับของ และจัดการรายการสต็อกยังเป็นของบทบาทเดิม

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
  if p_price < 0 then raise exception 'ราคาต้องเป็น 0 ขึ้นไป' using errcode = '23514'; end if;
  if p_price > 100000000 then raise exception 'ราคาสูงเกินไป (ไม่เกิน 100 ล้านบาท) · ตรวจตัวเลขอีกครั้ง' using errcode = '23514'; end if;
  insert into public.purchase_order_prices (line_id, price) values (p_line, round(p_price, 2))
    on conflict (line_id) do update set price = excluded.price, set_by = auth.uid(), set_at = now();
end $$;

create or replace function public.add_job_expense(p_job uuid, p_category text, p_amount numeric, p_spent_on date,
  p_payee text default null, p_note text default null, p_run bigint default null, p_material bigint default null, p_request uuid default null,
  p_vat_included boolean default null, p_receipt_no text default null, p_receipt_path text default null, p_receipt_shared boolean default false, p_item text default null)
returns bigint
language plpgsql security definer set search_path = '' as $$
declare v_id bigint; v_prev text; v_item text := nullif(btrim(coalesce(p_item, '')), ''); v_payee text := nullif(btrim(coalesce(p_payee, '')), '');
  v_note text := nullif(btrim(coalesce(p_note, '')), ''); v_today date := (now() at time zone 'Asia/Bangkok')::date; r public.outsource_runs; m public.job_materials;
  v_receipt text := nullif(btrim(coalesce(p_receipt_no, '')), ''); v_net numeric; v_used text;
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

create or replace function public.void_job_expense(p_expense bigint, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare e public.job_expenses; v_reason text := btrim(coalesce(p_reason, ''));
begin
  perform private.require_role('admin', 'purchasing', 'manager');
  select * into e from public.job_expenses where id = p_expense for update;
  if not found then raise exception 'ไม่พบค่าใช้จ่ายนี้ · โหลดหน้าใหม่' using errcode = 'P0002'; end if;
  if e.voided_at is not null then perform private.stale('ค่าใช้จ่ายนี้ถูกยกเลิกไปแล้ว'); end if;
  if v_reason = '' then raise exception 'ใส่เหตุผลที่ยกเลิก เช่น ใส่จำนวนเงินผิด' using errcode = '23514'; end if;
  if char_length(v_reason) > 200 then raise exception 'เหตุผลยาวเกิน 200 ตัวอักษร' using errcode = '23514'; end if;
  update public.job_expenses set voided_at = now(), voided_by = auth.uid(), void_reason = v_reason where id = p_expense;
end $$;

create or replace function public.expense_receipt_uses(p_receipt_no text default null, p_payee text default null, p_receipt_path text default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_role('admin', 'purchasing', 'manager');
  return (select coalesce(jsonb_agg(jsonb_build_object('job', u.job_no, 'payee', u.payee, 'amount', u.amount, 'spentOn', u.spent_on)), '[]'::jsonb)
          from private.receipt_uses(p_receipt_no, p_payee, p_receipt_path) u);
end $$;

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
      perform private.require_role('admin', 'purchasing', 'manager');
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

create or replace function public.set_stock_cost(p_move bigint, p_unit_price numeric, p_supplier text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare m public.stock_moves; i public.stock_items; v_name text := btrim(coalesce(p_supplier, '')); v_supplier bigint;
begin
  perform private.require_role('admin', 'manager');
  select * into m from public.stock_moves where id = p_move;
  if not found then raise exception 'ไม่พบรายการนี้ · โหลดหน้าใหม่' using errcode = 'P0002'; end if;
  if m.type <> 'receive' and not private.stock_opening_count(m) then
    raise exception 'ใส่ราคาได้เฉพาะรายการรับเข้า และยอดตั้งต้นที่นับก่อนรับเข้าครั้งแรก' using errcode = 'P0001';
  end if;
  i := private.stock_lock(m.item_id);
  if exists (select 1 from public.stock_moves where void_of = p_move) then
    raise exception 'รายการรับเข้านี้ถูกยกเลิกแล้ว · ไม่ต้องใส่ราคา' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.stock_costs where move_id = p_move) then
    raise exception 'รายการนี้มีราคาแล้ว · ถ้าราคาผิด ให้กดแก้ราคา' using errcode = 'P0001';
  end if;
  if p_unit_price is null or p_unit_price < 0 or p_unit_price > 9999999 or round(p_unit_price, 2) <> p_unit_price then
    raise exception 'ใส่ราคาต่อ% (บาท · ทศนิยมไม่เกิน 2 ตำแหน่ง)', private.stock_price_unit(m, i.kind) using errcode = '23514';
  end if;
  if m.supplier_id is null and m.type = 'receive' then
    if v_name = '' then raise exception 'ใส่ชื่อร้านที่ซื้อ' using errcode = '23514'; end if;
    if char_length(v_name) > 100 then raise exception 'ชื่อร้านยาวเกิน 100 ตัวอักษร' using errcode = '23514'; end if;
    v_supplier := private.stock_supplier(v_name);
  end if;
  insert into public.stock_costs (move_id, unit_price, supplier_id, priced_by, priced_at) values (p_move, p_unit_price, v_supplier, auth.uid(), now());
end $$;

create or replace function public.fix_stock_cost(p_move bigint, p_unit_price numeric, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare m public.stock_moves; i public.stock_items; v_old numeric; v_reason text := btrim(coalesce(p_reason, ''));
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

create or replace function public.stock_opening_unpriced() returns table (move_id bigint, item_id bigint, qty numeric, by uuid, at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  perform private.require_role('admin', 'manager');
  return query
  select m.id, m.item_id, m.qty, m.by, m.at
  from public.stock_moves m
  where private.stock_opening_count(m) and not exists (select 1 from public.stock_costs c where c.move_id = m.id)
    and exists (select 1 from public.stock_moves u where u.item_id = m.item_id and u.type = 'issue' and u.job_id is not null and u.id > m.id)
    and not exists (select 1 from public.stock_moves r where r.item_id = m.item_id and r.type = 'receive'
      and not exists (select 1 from public.stock_moves v where v.void_of = r.id))
  order by m.id;
end $$;

do $$
begin
  if to_regclass('storage.objects') is not null then
    execute 'drop policy if exists mockups_upload on storage.objects';
    execute $p$create policy mockups_upload on storage.objects for insert to authenticated
      with check (bucket_id = 'mockups' and ((select private.my_role()) in ('admin', 'owner')
        or (name like 'develop-orders/%' and (select private.my_role()) in ('manager', 'production'))
        or (name like 'expense-receipts/%' and (select private.my_role()) in ('purchasing', 'manager'))))$p$;
  end if;
end $$;
