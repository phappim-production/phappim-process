-- รายงานงานเคลม: ใบเคลมที่ลูกค้าแจ้งในช่วงวันที่ พร้อมค่าใช้จ่ายของงานเคลม และจำนวนที่ส่งลูกค้ารายวันไว้คิดสัดส่วน
-- งานเคลมที่แก้ของเดิมไม่ต้องใส่ราคาฟิล์ม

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
    -- งานเคลมที่แก้ของเดิมใช้ฟิล์มที่ติดอยู่แล้ว ถ้าซื้อใหม่ให้บันทึกเป็นค่าใช้จ่าย
    and not exists (select 1 from public.job_claims c where c.id = j.claim_id and c.decision = 'fix')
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

create or replace function public.claim_report(p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_claims bigint[]; v_jobs uuid[];
begin
  perform private.require_role('manager');
  if p_from is null or p_to is null then raise exception 'เลือกช่วงวันที่' using errcode = '23514'; end if;
  if p_to < p_from then raise exception 'วันที่สิ้นสุดต้องไม่ก่อนวันเริ่ม' using errcode = '23514'; end if;
  if p_to - p_from > 366 then raise exception 'เลือกช่วงวันที่ไม่เกิน 1 ปี' using errcode = '23514'; end if;
  select coalesce(array_agg(id), '{}') into v_claims from public.job_claims where reported_on between p_from and p_to;
  select coalesce(array_agg(id), '{}') into v_jobs from public.jobs where claim_id = any (v_claims);
  return jsonb_build_object(
    'claims', (
      with lines as (
        select l.job_id, jsonb_agg(jsonb_build_object('source', l.source, 'category', l.category, 'ref', l.ref, 'item', l.item, 'detail', l.detail,
          'qty', l.qty, 'unit', l.unit, 'amount', l.amount, 'estimated', l.estimated, 'at', l.at) order by l.source, l.at, l.ref) as list
        from private.job_cost_lines(v_jobs) l group by l.job_id
      ), made as (
        select j.claim_id, jsonb_agg(jsonb_build_object('id', j.id, 'no', j.confirmation_no, 'customer', j.customer_name, 'job', j.job_name,
          'product', j.product_type_code, 'qty', j.qty, 'unit', j.unit, 'phase', j.phase, 'develop', false, 'finished_at', j.finished_at,
          'split_from', null, 'split_to', '[]'::jsonb, 'lines', coalesce(l.list, '[]'::jsonb)) order by j.confirmation_no) as list
        from public.jobs j left join lines l on l.job_id = j.id where j.id = any (v_jobs) group by j.claim_id
      )
      select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'no', c.claim_no, 'status', c.status, 'decision', c.decision, 'reported_on', c.reported_on,
        'qty', c.qty, 'unit', c.unit, 'symptoms', c.symptoms, 'source_station', c.source_station,
        'customer', o.customer_name, 'job', o.job_name, 'jobs', coalesce(m.list, '[]'::jsonb)) order by c.reported_on desc, c.id desc), '[]'::jsonb)
      from public.job_claims c join public.jobs o on o.id = c.job_id left join made m on m.claim_id = c.id where c.id = any (v_claims)),
    'delivered', (
      select coalesce(jsonb_agg(jsonb_build_object('day', d.day, 'qty', d.qty, 'claimed', d.claimed) order by d.day), '[]'::jsonb)
      from (
        select (j.delivered_at at time zone 'Asia/Bangkok')::date as day, sum(j.qty)::int as qty, sum(least(private.claimed_qty(j.id), j.qty))::int as claimed
        from public.jobs j
        where j.phase = 'done' and j.claim_id is null and not j.develop and j.develop_order_id is null
          and j.delivered_at >= p_from::timestamp at time zone 'Asia/Bangkok' and j.delivered_at < (p_to + 1)::timestamp at time zone 'Asia/Bangkok'
        group by 1
      ) d));
end $$;

revoke all on function public.claim_report(date, date) from public, anon;
grant execute on function public.claim_report(date, date) to authenticated;
