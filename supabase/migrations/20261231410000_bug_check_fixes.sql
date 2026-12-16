-- แก้บั๊กที่พบจากการตรวจทั้งระบบ: ค่าใช้จ่ายที่หายหรือนับซ้ำ · กดบันทึกสต็อกซ้ำตอนเน็ตช้า · ใบแก้ของงานตัดจนผ้าหมด · ใบงานบริการที่ยังไม่เลือกแบบงาน
-- ฟังก์ชันสต็อกเพิ่มช่องรหัสคำขอท้ายสุด หน้าเว็บรุ่นเดิมเรียกได้เหมือนเดิม


drop function if exists public.receive_stock(bigint, numeric, int, text, numeric, text);
drop function if exists public.issue_stock(bigint, numeric, uuid, text, text);
drop function if exists public.return_stock(bigint, numeric, text);

create or replace function public.receive_stock(p_item bigint, p_qty numeric, p_rolls int, p_supplier text,
  p_unit_price numeric, p_note text default null, p_request uuid default null) returns bigint
language plpgsql security definer set search_path = '' as $$
declare i public.stock_items; k public.stock_kinds; v_qty numeric; v_supplier bigint; v_name text := btrim(coalesce(p_supplier, '')); v_id bigint;
  v_admin boolean; v_prev text;
begin
  perform private.require_stock_role('admin', 'production', 'qc');
  v_prev := private.claim_request(p_request, 'receive_stock');
  if v_prev is not null then return nullif(v_prev, '')::bigint; end if;
  v_admin := private.my_role() in ('admin', 'owner');
  i := private.stock_lock(p_item);
  select * into k from public.stock_kinds where code = i.kind;
  if not i.active then raise exception 'รายการนี้ปิดใช้แล้ว · เปิดใช้ก่อนรับเข้า' using errcode = 'P0001'; end if;
  if k.pack_unit is not null then
    if p_rolls is null or p_rolls <= 0 then raise exception 'ใส่จำนวน%ที่รับ (1 ขึ้นไป)', k.pack_unit using errcode = '23514'; end if;
    if p_rolls > 10000 then raise exception 'จำนวน%มากเกินไป · ตรวจตัวเลขอีกครั้ง', k.pack_unit using errcode = '23514'; end if;
    v_qty := p_rolls * i.roll_m;
  else
    if p_rolls is not null then raise exception '%รับเป็น% ไม่ใช่แพ็ค', coalesce(k.short, k.name), k.unit using errcode = '23514'; end if;
    v_qty := private.stock_qty(p_qty, k.unit || 'ที่รับ ');
    perform private.stock_whole(i.kind, v_qty, 'จำนวนที่รับ');
  end if;
  if i.on_hand + v_qty > 9999999 then raise exception 'ยอดคงเหลือจะมากเกินไป · ตรวจตัวเลขอีกครั้ง' using errcode = '23514'; end if;
  if v_name = '' and v_admin then raise exception 'ใส่ชื่อร้านที่ซื้อ' using errcode = '23514'; end if;
  if char_length(v_name) > 100 then raise exception 'ชื่อร้านยาวเกิน 100 ตัวอักษร' using errcode = '23514'; end if;
  if p_unit_price is not null and not v_admin then
    raise exception 'ราคาให้แอดมินใส่ทีหลัง · เว้นช่องราคาไว้' using errcode = '42501';
  end if;
  if v_admin and (p_unit_price is null or p_unit_price < 0 or p_unit_price > 9999999 or round(p_unit_price, 2) <> p_unit_price) then
    raise exception 'ใส่ราคาต่อ% (บาท · ทศนิยมไม่เกิน 2 ตำแหน่ง)', coalesce(k.pack_unit, k.unit) using errcode = '23514';
  end if;
  if char_length(btrim(coalesce(p_note, ''))) > 300 then raise exception 'หมายเหตุยาวเกิน 300 ตัวอักษร' using errcode = '23514'; end if;
  if v_name <> '' then v_supplier := private.stock_supplier(v_name); end if;
  v_id := private.stock_apply(i, 'receive', v_qty, case when k.pack_unit is not null then p_rolls end, null, null, v_supplier, p_note, null);
  if p_unit_price is not null then
    insert into public.stock_costs (move_id, unit_price, priced_by, priced_at) values (v_id, p_unit_price, auth.uid(), now());
  end if;
  update public.stock_items set ordered_at = null, order_eta = null, order_note = null, ordered_by = null
  where id = i.id and ordered_at is not null;
  perform private.finish_request(p_request, v_id::text);
  return v_id;
end $$;

create or replace function public.issue_stock(p_item bigint, p_qty numeric, p_job uuid default null, p_reason text default null,
  p_note text default null, p_request uuid default null) returns bigint
language plpgsql security definer set search_path = '' as $$
declare i public.stock_items; j public.jobs; v_qty numeric; v_id bigint; v_reason text := btrim(coalesce(p_reason, '')); v_prev text;
begin
  perform private.require_stock_role('production', 'qc');
  v_prev := private.claim_request(p_request, 'issue_stock');
  if v_prev is not null then return nullif(v_prev, '')::bigint; end if;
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
  perform private.finish_request(p_request, v_id::text);
  return v_id;
end $$;

create or replace function public.return_stock(p_issue bigint, p_qty numeric, p_note text default null, p_request uuid default null) returns bigint
language plpgsql security definer set search_path = '' as $$
declare m public.stock_moves; i public.stock_items; j public.jobs; v_qty numeric; v_back numeric; v_left numeric; v_id bigint; v_prev text;
begin
  perform private.require_stock_role('production', 'qc');
  v_prev := private.claim_request(p_request, 'return_stock');
  if v_prev is not null then return nullif(v_prev, '')::bigint; end if;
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
  perform private.finish_request(p_request, v_id::text);
  return v_id;
end $$;

revoke all on function public.receive_stock(bigint, numeric, int, text, numeric, text, uuid), public.issue_stock(bigint, numeric, uuid, text, text, uuid),
  public.return_stock(bigint, numeric, text, uuid) from public, anon;
grant execute on function public.receive_stock(bigint, numeric, int, text, numeric, text, uuid), public.issue_stock(bigint, numeric, uuid, text, text, uuid),
  public.return_stock(bigint, numeric, text, uuid) to authenticated;

create or replace function private.stock_used(p_jobs uuid[], p_from date, p_to date)
returns table (job_id uuid, item_id bigint, qty numeric, cost numeric, estimated boolean)
language sql stable security definer set search_path = '' as $$
  select m.job_id, m.item_id, -sum(m.qty), -sum(m.qty * c.per_unit), bool_or(c.estimated)
  from public.stock_moves m cross join lateral private.stock_move_cost(m.id) c
  where m.job_id is not null and m.type in ('issue', 'return', 'void')
    and (p_jobs is null or m.job_id = any (p_jobs))
    and (p_from is null or (m.at at time zone 'Asia/Bangkok')::date between p_from and p_to)
  group by m.job_id, m.item_id
  having sum(m.qty) <> 0 or round(sum(m.qty * c.per_unit), 2) <> 0
$$;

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
  select u.job_id, j.confirmation_no, j.customer_name, j.job_name, s.id, private.stock_label(s), s.kind, private.stock_unit(s.kind),
    u.qty, round(u.cost / nullif(u.qty, 0), 4), round(u.cost, 2)
  from private.stock_used(case when p_job is not null then array[p_job] end,
    case when p_job is null then p_from end, case when p_job is null then p_to end) u
  join public.jobs j on j.id = u.job_id
  join public.stock_items s on s.id = u.item_id
  order by j.confirmation_no, private.stock_label(s);
end $$;

create or replace function private.job_cost_lines(p_jobs uuid[])
returns table (job_id uuid, source text, category text, ref bigint, item text, detail text, qty numeric, unit text,
  amount numeric, estimated boolean, at timestamptz)
language sql stable security definer set search_path = '' as $$
  select u.job_id, 'stock', 'material', u.item_id, private.stock_label(s), null, u.qty, private.stock_unit(s.kind), round(u.cost, 2),
    u.estimated and u.cost is not null, null::timestamptz
  from private.stock_used(p_jobs, null, null) u join public.stock_items s on s.id = u.item_id
  union all
  select po.job_id, 'po', 'material', l.id, l.name, concat_ws(' · ', po.doc_no, po.supplier), l.qty, l.unit, p.price, false, coalesce(po.ordered_at, m.checked_at)
  from public.purchase_orders po
  join public.jobs j on j.id = po.job_id
  join public.purchase_order_lines l on l.po_id = po.id
  left join public.purchase_order_prices p on p.line_id = l.id
  left join public.job_materials m on m.id = l.material_id
  where po.job_id = any (p_jobs) and (po.status = 'ordered' or (po.status = 'pending' and (m.checked_at is not null or j.phase = 'done')))
    and not (p.price is null and exists (select 1 from public.job_expenses e where e.material_id = l.material_id and e.voided_at is null))
  union all
  select e.job_id, 'expense', e.category, e.id, e.item, concat_ws(' · ', e.payee, e.note), null, null, e.amount, false, e.spent_on::timestamp at time zone 'Asia/Bangkok'
  from public.job_expenses e where e.job_id = any (p_jobs) and e.voided_at is null
  union all
  select r.job_id, 'outsource', 'outsource', r.id, private.outsource_label(r.stations), v.name, r.qty, j.unit, null, false, r.sent_at
  from public.outsource_runs r join public.vendors v on v.id = r.vendor_id join public.jobs j on j.id = r.job_id
  where r.job_id = any (p_jobs) and not exists (select 1 from public.job_expenses e where e.outsource_run_id = r.id and e.voided_at is null)
  union all
  select j.id, 'film', 'film', null, 'ฟิล์ม', null, null, null, null, false, f.received_at
  from public.jobs j
  cross join lateral (select coalesce(j.dtf_film_received_at, (select min(m.checked_at) from public.job_materials m
    where m.job_id = j.id and m.key = private.film_key(j.route_code))) as received_at) f
  where j.id = any (p_jobs) and private.uses_film(j.route_code) and f.received_at is not null
    and private.service_kind(j.spec) is distinct from 'dtf:customer'
    and not exists (select 1 from public.job_expenses e where e.job_id = j.id and e.category = 'film' and e.voided_at is null)
    -- งานที่แบ่งออกมาหลังสั่งฟิล์ม ค่าฟิล์มอยู่ที่ใบเดิม
    and not exists (select 1 from public.events e where e.job_id = j.id and e.type = 'job_split_from' and e.at >= least(j.dtf_film_ordered_at, f.received_at))
  union all
  select m.job_id, 'material', 'material', m.id, m.name, null, null, null, null, false, m.checked_at
  from public.job_materials m join public.jobs j on j.id = m.job_id
  -- งานเสร็จแล้วติ๊กรับของย้อนหลังไม่ได้ ถ้าไม่นับ งานจะขึ้นว่าราคาครบทั้งที่ขาดค่าของ
  where m.job_id = any (p_jobs) and (m.checked_at is not null or j.phase = 'done') and m.key is null and m.stock_item_id is null
    and not exists (select 1 from public.purchase_order_lines l join public.purchase_orders po on po.id = l.po_id
                    where l.material_id = m.id and po.status <> 'cancelled')
    and not exists (select 1 from public.job_expenses e where e.material_id = m.id and e.voided_at is null)
$$;

create or replace function private.po_check_lines(p_job uuid, p_lines jsonb, p_po bigint) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  it jsonb; m public.job_materials; v_out jsonb := '[]'::jsonb; v_seen bigint[] := '{}';
  v_id bigint; v_qty numeric; v_unit text; v_note text; v_other text;
begin
  if jsonb_typeof(p_lines) is distinct from 'array' or jsonb_array_length(p_lines) = 0 then
    raise exception 'เลือกวัตถุดิบที่จะซื้ออย่างน้อย 1 รายการ' using errcode = '23514';
  end if;
  if jsonb_array_length(p_lines) > 30 then
    raise exception 'ใบจัดซื้อ 1 ใบไม่เกิน 30 รายการ' using errcode = '23514';
  end if;
  for it in select value from jsonb_array_elements(p_lines) loop
    v_id := case when jsonb_typeof(it->'material_id') = 'number' and it->>'material_id' ~ '^[0-9]{1,15}$' then (it->>'material_id')::bigint end;
    select * into m from public.job_materials where id = v_id and job_id = p_job;
    if not found then
      raise exception 'มีรายการวัตถุดิบที่ถูกลบหรือไม่ใช่ของงานนี้ · โหลดหน้าใหม่แล้วเลือกอีกครั้ง' using errcode = 'P0001';
    end if;
    if v_id = any (v_seen) then raise exception 'เลือก "%" ซ้ำ', m.name using errcode = '23514'; end if;
    v_seen := v_seen || v_id;
    if m.key is not null then
      raise exception '"%" เช็คในรายการวัตถุดิบตามขั้นตอนฟิล์มเดิม ไม่ต้องออกใบจัดซื้อ', m.name using errcode = '23514';
    end if;
    if m.stock_item_id is not null then
      raise exception '"%" เบิกจากสต็อก ไม่ต้องซื้อ · ถ้าสต็อกไม่พอให้สั่งที่หน้าสต็อก', m.name using errcode = '23514';
    end if;
    if m.checked_at is not null and not exists (select 1 from public.purchase_order_lines x where x.po_id = p_po and x.material_id = v_id) then
      raise exception '"%" ติ๊กว่าได้รับแล้ว ไม่ต้องซื้อ', m.name using errcode = '23514';
    end if;
    select po.doc_no into v_other
      from public.purchase_order_lines l join public.purchase_orders po on po.id = l.po_id
      where l.material_id = v_id and po.status <> 'cancelled' and po.id is distinct from p_po limit 1;
    if v_other is not null then
      raise exception '"%" อยู่ในใบจัดซื้อ % แล้ว', m.name, v_other using errcode = '23514';
    end if;
    if exists (select 1 from public.job_expenses e where e.material_id = v_id and e.voided_at is null)
       and not exists (select 1 from public.purchase_order_lines x where x.po_id = p_po and x.material_id = v_id) then
      raise exception '"%" ใส่ราคาในค่าใช้จ่ายของงานแล้ว · ถ้าจะออกใบจัดซื้อ ให้แอดมินหรือจัดซื้อยกเลิกค่าใช้จ่ายนั้นก่อน', m.name using errcode = 'P0001';
    end if;
    begin
      v_qty := (it->>'qty')::numeric;
    exception when others then v_qty := null;
    end;
    if v_qty is null or v_qty <= 0 then
      raise exception 'ใส่จำนวนที่จะซื้อของ "%" (มากกว่า 0)', m.name using errcode = '23514';
    end if;
    if v_qty > 1000000 then raise exception 'จำนวนของ "%" มากเกินไป', m.name using errcode = '23514'; end if;
    v_unit := private.po_text(it->>'unit', 20);
    if v_unit is null then raise exception 'ใส่หน่วยของ "%" เช่น หลา ม้วน ชิ้น', m.name using errcode = '23514'; end if;
    v_note := private.po_text(it->>'note', 200);
    v_out := v_out || jsonb_build_object('material_id', v_id, 'name', m.name, 'qty', v_qty, 'unit', v_unit, 'note', v_note);
  end loop;
  return v_out;
end $$;

create or replace function public.update_purchase_order(p_po bigint, p_lines jsonb, p_supplier text default null, p_note text default null)
returns void
language plpgsql security definer set search_path = '' as $$
declare po public.purchase_orders; v_lines jsonb; j public.jobs; v_prices jsonb;
begin
  perform private.require_role('admin', 'production');
  po := private.po_lock(p_po);
  if po.status <> 'pending' then
    raise exception 'ใบ % % แล้ว แก้รายการไม่ได้', po.doc_no, case po.status when 'ordered' then 'สั่งซื้อ' else 'ยกเลิก' end using errcode = 'P0001';
  end if;
  v_lines := private.po_check_lines(po.job_id, p_lines, po.id);
  select coalesce(jsonb_object_agg(l.material_id::text, jsonb_build_object('qty', l.qty, 'unit', l.unit, 'price', p.price, 'by', p.set_by, 'at', p.set_at)), '{}') into v_prices
    from public.purchase_order_lines l join public.purchase_order_prices p on p.line_id = l.id where l.po_id = po.id and l.material_id is not null;
  delete from public.purchase_order_lines where po_id = po.id;
  perform private.po_write_lines(po.id, v_lines);
  insert into public.purchase_order_prices (line_id, price, set_by, set_at)
    select l.id, (v_prices->l.material_id::text->>'price')::numeric, (v_prices->l.material_id::text->>'by')::uuid,
           (v_prices->l.material_id::text->>'at')::timestamptz
    from public.purchase_order_lines l
    -- ราคาเป็นราคารวมของจำนวนนั้น จำนวนหรือหน่วยเปลี่ยนแล้วใช้ต่อไม่ได้
    where l.po_id = po.id and (v_prices->l.material_id::text->>'qty')::numeric = l.qty and v_prices->l.material_id::text->>'unit' = l.unit;
  update public.purchase_orders set supplier = private.po_text(p_supplier, 80), note = private.po_text(p_note, 300), updated_at = now() where id = po.id;
  select * into j from public.jobs where id = po.job_id;
  perform private.log(po.job_id, 'po_updated', j.phase, null,
    jsonb_build_object('doc_no', po.doc_no, 'items', (select jsonb_agg(x->>'name') from jsonb_array_elements(v_lines) x)));
end $$;

create or replace function public.revise_job_spec(
  p_job uuid, p_spec jsonb, p_rev int, p_customer_name text, p_job_name text,
  p_qty int, p_spare_qty int, p_due_date date, p_needs_sample boolean, p_changes text[] default '{}'
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  j public.jobs; v_spec jsonb; v_no text; passed int; summary text[] := '{}'; labels text[];
  sheet public.mockup_sheets; stale int := 0; v_job_name text;
  family uuid[]; v_root uuid; parts text[]; family_qty int; split boolean; m public.jobs; v_rework int;
  v_cut_all boolean := private.spec_cut_all(p_spec); v_counted_at timestamptz;
  volatile_keys constant text[] := array['mockup_path', 'mockup', 'imgs', 'from_job', 'revise_job', 'changes', 'job_img', 'pickOpen', 'summary', 'app', 'v', 'base_rev', 'sent_sig', 'sys', 'base_token', 'rev_token'];
begin
  perform private.require_role('admin');
  -- ล็อกเดียวกับ split_job: ไม่ให้มีส่วนใหม่เกิดระหว่างหาครอบครัวงาน แล้วค้างสเปกเก่า
  perform pg_advisory_xact_lock(hashtext('pp142.job_queue'));
  v_root := private.split_root(p_job);
  if v_root <> p_job then
    select * into j from public.jobs where id = v_root;
    if j.phase = 'cancelled' then
      raise exception 'งานแม่ % ถูกยกเลิกแล้ว แก้ใบของส่วนที่แบ่งไม่ได้ · ถ้าลูกค้าแก้สเปก ให้รับเป็นใบใหม่', j.confirmation_no
        using errcode = 'P0001';
    end if;
    p_job := v_root;
  end if;
  select * into j from public.jobs where id = p_job for update;
  if not found then raise exception 'ไม่พบงานนี้' using errcode = 'P0002'; end if;
  if j.phase = 'cancelled' then raise exception 'งานนี้ถูกยกเลิกแล้ว แก้ใบยืนยันไม่ได้' using errcode = 'P0001'; end if;

  if p_spec is null or jsonb_typeof(p_spec) <> 'object' or jsonb_typeof(p_spec->'h') is distinct from 'object'
     or jsonb_typeof(p_spec->'p') is distinct from 'object' or jsonb_typeof(p_spec->'product') is distinct from 'string' then
    raise exception 'ข้อมูลใบยืนยันไม่ถูกต้อง ให้กดบันทึกจากฟอร์มใบยืนยันการผลิต' using errcode = '22023';
  end if;
  v_no := trim(coalesce(p_spec->'h'->>'doc_no', ''));
  if v_no <> j.confirmation_no then
    raise exception 'เลขที่ใบในฟอร์ม (%) ไม่ตรงกับงาน % · แก้เลขที่ใบกลับเป็น % แล้วบันทึกอีกครั้ง', v_no, j.confirmation_no, j.confirmation_no
      using errcode = '23514';
  end if;
  if private.spec_product(p_spec) is distinct from j.product_type_code then
    raise exception 'เปลี่ยนชนิดสินค้าหลังรับงานไม่ได้ · ถ้าลูกค้าเปลี่ยนสินค้า ให้ผู้บริหารยกเลิกงานนี้แล้วรับใบใหม่' using errcode = '23514';
  end if;
  if p_needs_sample is distinct from j.needs_sample then
    raise exception 'งานนี้รับเข้าแบบ% เปลี่ยนในใบแก้ไม่ได้ · เลือก "ขึ้นตัวอย่าง" ในฟอร์มให้ตรงกับงาน',
      case when j.needs_sample then 'ขึ้นตัวอย่าง' else 'ไม่ขึ้นตัวอย่าง' end using errcode = '23514';
  end if;
  if p_spec->'h' ? 'sample' and ((p_spec->'h'->>'sample') ~ 'Develop') is distinct from j.develop then
    raise exception 'งานนี้รับเข้าแบบ% เปลี่ยนในใบแก้ไม่ได้ · เลือก "ขึ้นตัวอย่าง" ในฟอร์มให้ตรงกับงาน',
      case when j.develop then 'งาน Develop (จบที่ตัวอย่าง)' else 'ผลิตจริง' end using errcode = '23514';
  end if;
  if private.sample_credit(p_spec) <> private.sample_credit(j.spec) then
    raise exception 'เปลี่ยน "หักจากออร์เดอร์" หรือจำนวนตัวอย่างที่หักจากออร์เดอร์ หลังรับงานไม่ได้ (ระบบใช้นับยอด QC) · แก้กลับเป็น % แล้วบันทึกอีกครั้ง',
      case when private.sample_credit(j.spec) = 0 then '"แยกจากออร์เดอร์"' else format('"หักจากออร์เดอร์" %s ชิ้น', private.sample_credit(j.spec)) end
      using errcode = '23514';
  end if;
  if coalesce(p_rev, 0) < 1 then
    raise exception 'ใส่ "แก้ไขครั้งที่" ในฟอร์มก่อนบันทึกการแก้ (ใบแรกที่รับงานคือครั้งที่ 0)' using errcode = '23514';
  end if;
  -- ฟอร์มส่งเลขครั้งที่แก้ของงานตอนเปิดใบมา · มีใบแก้ใหม่กว่าบันทึกหลังจากนั้น = ใบนี้จะทับการแก้ล่าสุดเงียบๆ
  if p_spec->>'base_rev' ~ '^[0-9]+$' and (p_spec->>'base_rev')::int <> j.confirmation_rev then
    raise exception 'มีการบันทึกใบแก้ไขครั้งที่ % ของงาน % หลังจากเปิดใบนี้ · ปิดฟอร์มนี้ แล้วกด "แก้ใบยืนยัน" ที่งานเพื่อเปิดใบล่าสุดแล้วแก้ใหม่',
      j.confirmation_rev, j.confirmation_no using errcode = 'P0001';
  end if;
  -- ใบแก้เลขครั้งเดิมบันทึกซ้ำได้ จึงเทียบรหัสของสเปกที่เปิดมาด้วย · ไม่มีรหัส = ฟอร์ม/ไฟล์เก่า ใช้กฎเลขครั้งอย่างเดียว
  if p_spec ? 'base_token' and coalesce(p_spec->>'base_token', '') <> coalesce(j.spec->>'rev_token', '') then
    raise exception 'ใบแก้ของงาน % ถูกบันทึกไปแล้วหลังจากเปิดใบนี้ (จากแท็บอื่น หรือจากฟอร์มนี้เอง) · ปิดฟอร์มนี้ แล้วกด "แก้ใบยืนยัน" ที่งานเพื่อเปิดใบล่าสุดแล้วแก้ใหม่',
      j.confirmation_no using errcode = 'P0001';
  end if;
  if p_rev < j.confirmation_rev then
    raise exception 'งานนี้บันทึกใบแก้ไขครั้งที่ % ไว้แล้ว · ใส่ "แก้ไขครั้งที่" เป็น % ขึ้นไป', j.confirmation_rev, j.confirmation_rev
      using errcode = '23514';
  end if;
  if coalesce(trim(p_customer_name), '') = '' then raise exception 'ต้องระบุชื่อลูกค้า' using errcode = '23514'; end if;
  if coalesce(p_spare_qty, 0) < 0 then raise exception 'จำนวนเผื่อเสียติดลบไม่ได้' using errcode = '23514'; end if;
  if p_due_date is null then raise exception 'ต้องระบุกำหนดส่ง' using errcode = '23514'; end if;

  select array_agg(f.id order by x.confirmation_no), array_agg(x.confirmation_no order by x.confirmation_no), sum(x.qty)
    into family, parts, family_qty
    from private.split_family(p_job) f(id) join public.jobs x on x.id = f.id;
  split := cardinality(family) > 1;
  perform 1 from public.jobs where id = any(family) for update;

  -- นับหลังตัดแล้ว = ใช้ยอดที่นับได้ (ใบแก้ยังว่างหรือเป็นยอดประมาณ) · ยังไม่นับ = ใบแก้ใส่ยอดประมาณหรือเว้นว่างได้
  if v_cut_all and j.count_after_cut and j.cut_counted_at is not null then
    p_qty := case when split then family_qty else j.qty end;
    v_counted_at := j.cut_counted_at;
  elsif v_cut_all then
    if not j.count_after_cut and (split or j.phase = 'done' or exists (select 1 from public.qc_results q where q.job_id = p_job)) then
      raise exception 'งาน % ผ่าน QC หรือแบ่งงานไปแล้ว เปลี่ยนเป็น "ตัดจนผ้าลูกค้าหมด" ไม่ได้ · เอาติ๊กออกแล้วใส่จำนวนจริง', j.confirmation_no
        using errcode = '23514';
    end if;
    if coalesce(p_qty, 0) < 0 then raise exception 'จำนวนโดยประมาณติดลบไม่ได้ (ไม่ทราบให้เว้นว่าง)' using errcode = '23514'; end if;
    p_qty := coalesce(p_qty, 0);
  elsif coalesce(p_qty, 0) <= 0 then
    raise exception 'จำนวนต้องมากกว่า 0' using errcode = '23514';
  end if;

  if split and p_qty <> family_qty then
    raise exception 'งาน % ถูกแบ่งเป็น % แล้ว (รวม % ชิ้น) เปลี่ยนจำนวนในใบแก้ไม่ได้ · ใส่จำนวนในฟอร์มกลับเป็น % แล้วบันทึกอีกครั้ง · ถ้าลูกค้าสั่งเพิ่มให้รับเป็นงานใหม่',
      j.confirmation_no, array_to_string(parts, ', '), family_qty, family_qty using errcode = '23514';
  end if;
  if not split and p_qty <> j.qty and j.phase = 'done' then
    raise exception 'งาน % ผลิตเสร็จแล้ว เปลี่ยนจำนวนไม่ได้ · ถ้าลูกค้าสั่งเพิ่มให้รับเป็นงานใหม่', j.confirmation_no using errcode = 'P0001';
  end if;
  passed := coalesce((select sum(q.passed) from public.qc_results q where q.job_id = p_job), 0);
  if not split and p_qty < passed and not (v_cut_all and v_counted_at is null) then
    raise exception 'QC ผ่านไปแล้ว % ชิ้น ลดจำนวนต่ำกว่านี้ไม่ได้', passed using errcode = '23514';
  end if;
  -- ที่ QC จำนวนส่งแก้เป็นประวัติของรอบที่กลับมาแล้ว จึงตรวจเฉพาะตอนงานยังอยู่สถานีแก้
  if not split and p_qty < j.qty and j.is_rework and j.rework_qty > p_qty - passed
     and private.station_at(j.route_code, j.station_seq) is distinct from 'qc_pack' then
    if p_qty - passed < 1 then
      raise exception 'งาน % กำลังแก้ % ชิ้น (QC ผ่านแล้ว % ชิ้น) ลดจำนวนเหลือ % ไม่ได้ เพราะไม่เหลือชิ้นที่กำลังแก้ · ใส่จำนวนอย่างน้อย % หรือให้งานแก้กลับถึง QC ก่อนแล้วบันทึกใบแก้อีกครั้ง',
        j.confirmation_no, j.rework_qty, passed, p_qty, passed + 1 using errcode = '23514';
    end if;
    v_rework := p_qty - passed;
  end if;

  v_spec := p_spec - volatile_keys;
  v_job_name := coalesce(nullif(trim(p_job_name), ''), j.job_name);
  if (j.spec - volatile_keys) = v_spec and p_rev = j.confirmation_rev and trim(p_customer_name) = j.customer_name
     and v_job_name = j.job_name and (split or p_qty = j.qty) and coalesce(p_spare_qty, 0) = j.spare_qty and p_due_date = j.due_date
     and v_cut_all = j.count_after_cut then
    return jsonb_build_object('changed', false);
  end if;

  if not split and (p_qty <> j.qty or v_cut_all <> j.count_after_cut) then
    summary := summary || format('จำนวน %s → %s',
      case when private.cut_count_pending(j) then private.job_qty_text(j.qty, j.unit, true) else j.qty::text end,
      case when v_cut_all and v_counted_at is null then private.job_qty_text(p_qty, j.unit, true) else p_qty::text end);
  end if;
  if v_rework is not null then summary := summary || format('จำนวนส่งแก้ %s → %s', j.rework_qty, v_rework); end if;
  if coalesce(p_spare_qty, 0) <> j.spare_qty then summary := summary || format('เผื่อเสีย %s → %s', j.spare_qty, coalesce(p_spare_qty, 0)); end if;
  if p_due_date <> j.due_date then
    summary := summary || format('กำหนดส่ง %s → %s', private.thai_date(j.due_date), private.thai_date(p_due_date));
  end if;
  if trim(p_customer_name) <> j.customer_name then summary := summary || 'ชื่อลูกค้า'::text; end if;
  if v_job_name <> j.job_name then summary := summary || 'ชื่องาน'::text; end if;
  select coalesce(array_agg(l order by n), '{}') into labels from (
    select distinct on (l) left(trim(c), 80) as l, n from unnest(coalesce(p_changes, '{}')) with ordinality as t(c, n)
    where trim(coalesce(c, '')) <> '' order by l, n
  ) x;
  labels := labels[1:40];
  v_spec := v_spec || jsonb_build_object('rev_token', gen_random_uuid()::text);

  update public.jobs set spec = v_spec, confirmation_rev = p_rev, customer_name = trim(p_customer_name), job_name = v_job_name,
    qty = case when split then qty else p_qty end, rework_qty = coalesce(v_rework, rework_qty), spare_qty = coalesce(p_spare_qty, 0), due_date = p_due_date,
    count_after_cut = v_cut_all, cut_counted_at = v_counted_at
    where id = p_job;
  update public.jobs set spec = v_spec, confirmation_rev = p_rev, customer_name = trim(p_customer_name), job_name = v_job_name,
    due_date = p_due_date, count_after_cut = count_after_cut and v_cut_all
    where id = any(family) and id <> p_job and phase <> 'cancelled';

  select * into sheet from public.mockup_sheets where job_id = p_job and status = 'approved' order by rev desc limit 1;
  if found then
    select count(*) into stale from public.mockup_callouts c
      where c.sheet_id = sheet.id and c.spec_ref is not null
        and c.ref_value is distinct from private.mockup_ref_value(v_spec, c.spec_ref);
  end if;

  for m in select * from public.jobs where id = any(family) and (id = p_job or phase <> 'cancelled') loop
    perform private.log(m.id, 'spec_revised', m.phase, private.station_at(m.route_code, m.station_seq), jsonb_build_object(
      'rev_from', j.confirmation_rev, 'rev', p_rev, 'summary', to_jsonb(summary), 'fields', to_jsonb(labels),
      'qty_from', case when m.id = p_job then j.qty else m.qty end, 'qty_to', m.qty, 'due_from', j.due_date, 'due_to', p_due_date,
      'spare_from', case when m.id = p_job then j.spare_qty else m.spare_qty end, 'spare_to', m.spare_qty,
      'renamed', to_jsonb(array_remove(array[case when trim(p_customer_name) <> j.customer_name then 'ชื่อลูกค้า' end,
                                           case when v_job_name <> j.job_name then 'ชื่องาน' end], null)),
      'mockup_rev', case when m.id = p_job then sheet.rev end, 'mockup_stale', case when m.id = p_job then stale else 0 end,
      'parts', case when split then to_jsonb(parts) end));
  end loop;

  begin
    perform private.inbox_emit('spec_revised', j.id, 'revise:' || j.id || ':' || p_rev || ':' || extract(epoch from clock_timestamp()),
      format('แก้ใบยืนยัน %s ครั้งที่ %s', j.confirmation_no, p_rev),
      concat_ws(' · ', trim(p_customer_name), v_job_name,
        case when split then 'ใช้กับทุกส่วนที่แบ่ง: ' || array_to_string(parts, ', ') end,
        nullif(array_to_string(summary, ' · '), ''),
        case when cardinality(labels) > 0 then 'ช่องที่แก้: ' || array_to_string(labels[1:8], ', ')
          || case when cardinality(labels) > 8 then format(' และอีก %s ช่อง', cardinality(labels) - 8) else '' end end,
        case when stale > 0 then format('ม็อคอัพกำกับสเปกฉบับ %s ยังเป็นค่าเก่า %s จุด รอแอดมินทำฉบับใหม่', sheet.rev, stale) end,
        'ผลิตตามสเปกใหม่ในรายละเอียดงาน'),
      array['admin', 'production', 'supervisor', 'qc', 'manager']);
  exception when others then
    perform private.inbox_log_error('revise_job_spec', sqlerrm);
  end;

  return jsonb_build_object('changed', true, 'rev', p_rev, 'mockup_rev', sheet.rev, 'mockup_stale', stale,
    'parts', case when split then to_jsonb(parts) end);
end $$;

create or replace function public.receive_job(
  p_confirmation_no text, p_customer_name text, p_job_name text, p_product_type_code text,
  p_qty int, p_unit text, p_due_date date, p_route_code text, p_confirmation_pdf_path text,
  p_spare_qty int default 0, p_confirmation_rev int default 0, p_spec jsonb default '{}',
  p_needs_sample boolean default true, p_develop boolean default false
) returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_pdf text; v_mockup text; v_cut_all boolean := private.spec_cut_all(p_spec);
begin
  if private.my_role() in ('production', 'supervisor') then
    raise exception 'แอดมินเป็นคนส่งงานเข้าโรงงาน ให้แจ้งแอดมินส่งใบยืนยันเข้าระบบ' using errcode = '42501';
  end if;
  perform private.require_role('admin');
  v_pdf := nullif(trim(p_confirmation_pdf_path), '');
  if v_pdf is not null then
    perform private.check_confirmation_pdf(v_pdf);
  end if;
  if coalesce(trim(p_confirmation_no), '') = '' then raise exception 'ต้องระบุเลขที่ใบยืนยัน' using errcode = '23514'; end if;
  if coalesce(trim(p_customer_name), '') = '' then raise exception 'ต้องระบุชื่อลูกค้า' using errcode = '23514'; end if;
  if v_cut_all then
    if coalesce(p_qty, 0) < 0 then raise exception 'จำนวนโดยประมาณติดลบไม่ได้ (ไม่ทราบให้เว้นว่าง)' using errcode = '23514'; end if;
  elsif coalesce(p_qty, 0) <= 0 then raise exception 'จำนวนต้องมากกว่า 0' using errcode = '23514';
  end if;
  if p_due_date is null then raise exception 'ต้องระบุกำหนดส่ง' using errcode = '23514'; end if;
  if coalesce(p_spare_qty, 0) < 0 then raise exception 'จำนวนเผื่อเสียติดลบไม่ได้' using errcode = '23514'; end if;
  if p_needs_sample is null then
    raise exception 'ต้องเลือกว่างานนี้ขึ้นตัวอย่างหรือไม่ (ตามที่ตกลงกับลูกค้าในใบยืนยัน)' using errcode = '23514';
  end if;
  if coalesce(p_develop, false) and not p_needs_sample then
    raise exception 'งาน Develop ต้องขึ้นตัวอย่าง · เลือก "ขึ้นตัวอย่าง (งาน Develop)"' using errcode = '23514';
  end if;
  if not exists (select 1 from public.routes where code = p_route_code and active) then
    raise exception 'ไม่พบเส้นทางผลิต %', p_route_code using errcode = '23503';
  end if;
  if not exists (select 1 from public.product_types where code = p_product_type_code) then
    raise exception 'ไม่พบประเภทสินค้า %', p_product_type_code using errcode = '23503';
  end if;
  if p_spec ->> 'product' = 'svc_print' and coalesce(p_spec -> 'p' -> 'svc_print' ->> 'print_output', '') not in ('ส่งกระดาษให้ลูกค้า (ลูกค้ารีดเอง)', 'พิมพ์แล้วรีดลงผ้าของลูกค้า') then
    raise exception 'ใบนี้ยังไม่ได้เลือก "ลูกค้าได้อะไรกลับ" · เปิดในฟอร์มใบยืนยัน เลือกแล้วบันทึกเข้าระบบใหม่' using errcode = '23514';
  end if;
  if p_spec ->> 'product' = 'svc_dtf' and coalesce(p_spec -> 'p' -> 'svc_dtf' ->> 'film_source', '') not in ('โรงงานสั่งฟิล์ม', 'ลูกค้าส่งฟิล์มมาเอง') then
    raise exception 'ใบนี้ยังไม่ได้เลือกว่าใครจัดหาฟิล์ม DTF · เปิดในฟอร์มใบยืนยัน เลือกแล้วบันทึกเข้าระบบใหม่' using errcode = '23514';
  end if;
  perform private.free_cancelled_no(trim(p_confirmation_no));

  -- รูปหาย/ผิดชนิด/ไม่ใช่ของใบนี้ = ส่งงานเข้าได้โดยไม่มีรูป ไม่ให้รูปขวางการรับงาน
  select nullif(trim(d.data->>'mockup_path'), '') into v_mockup
  from public.confirmation_drafts d where d.confirmation_no = trim(p_confirmation_no) and d.status = 'draft';
  if v_mockup is not null and (lower(v_mockup) !~ '\.(jpe?g|png|webp)$' or not private.mockup_uploaded(v_mockup)
                               or split_part(v_mockup, '/', 1) <> private.mockup_folder(p_confirmation_no)) then
    v_mockup := null;
  end if;

  insert into public.jobs (confirmation_no, confirmation_rev, customer_name, job_name, product_type_code, qty, spare_qty,
                           unit, due_date, route_code, spec, confirmation_pdf_path, phase, needs_sample, develop, created_by, mockup_path, count_after_cut)
  values (trim(p_confirmation_no), coalesce(p_confirmation_rev, 0), trim(p_customer_name), trim(p_job_name), p_product_type_code,
          coalesce(p_qty, 0), coalesce(p_spare_qty, 0), p_unit, p_due_date, p_route_code, coalesce(p_spec, '{}'), v_pdf,
          'materials', p_needs_sample, coalesce(p_develop, false), auth.uid(), v_mockup, v_cut_all)
  returning id into v_id;

  perform private.log(v_id, 'received', 'materials', null,
    jsonb_build_object('route', p_route_code, 'qty', coalesce(p_qty, 0), 'count_after_cut', v_cut_all, 'sample', p_needs_sample, 'develop', coalesce(p_develop, false), 'pdf', v_pdf is not null, 'mockup', v_mockup is not null));
  update public.confirmation_drafts set status = 'received', job_id = v_id, updated_at = now(), updated_by = auth.uid()
    where confirmation_no = trim(p_confirmation_no) and status = 'draft';
  perform private.release_if_ready(v_id);
  return v_id;
end $$;
