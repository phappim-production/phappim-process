-- ค่าใช้จ่ายของงานเก็บชื่อผู้โอนได้ (อ่านจากสลิปหรือพิมพ์เอง)
alter table public.job_expenses add column if not exists payer text check (char_length(payer) <= 80);

drop function if exists public.add_job_expense(uuid, text, numeric, date, text, text, bigint, bigint, uuid, boolean, text, text, boolean, text);
create or replace function public.add_job_expense(p_job uuid, p_category text, p_amount numeric, p_spent_on date,
  p_payee text default null, p_note text default null, p_run bigint default null, p_material bigint default null, p_request uuid default null,
  p_vat_included boolean default null, p_receipt_no text default null, p_receipt_path text default null, p_receipt_shared boolean default false, p_item text default null, p_payer text default null)
returns bigint
language plpgsql security definer set search_path = '' as $$
declare v_id bigint; v_prev text; v_item text := nullif(btrim(coalesce(p_item, '')), ''); v_payee text := nullif(btrim(coalesce(p_payee, '')), '');
  v_note text := nullif(btrim(coalesce(p_note, '')), ''); v_today date := (now() at time zone 'Asia/Bangkok')::date; r public.outsource_runs; m public.job_materials;
  v_receipt text := nullif(btrim(coalesce(p_receipt_no, '')), ''); v_net numeric; v_used text; v_payer text := nullif(btrim(coalesce(p_payer, '')), '');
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
revoke all on function public.add_job_expense(uuid, text, numeric, date, text, text, bigint, bigint, uuid, boolean, text, text, boolean, text, text) from public, anon;
grant execute on function public.add_job_expense(uuid, text, numeric, date, text, text, bigint, bigint, uuid, boolean, text, text, boolean, text, text) to authenticated;
