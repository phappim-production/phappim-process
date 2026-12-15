-- ค่าใช้จ่ายต่องาน: บันทึกเงินที่จ่ายนอกเหนือจากสต็อกและใบจัดซื้อ · รวมต้นทุนทุกแหล่งให้ผู้บริหาร
-- ราคาของที่เบิกใช้ราคา ณ เวลาเบิก งานที่จบแล้วต้นทุนไม่เปลี่ยนเมื่อรับของราคาใหม่

create table if not exists public.job_expenses (
  id              bigint generated always as identity primary key,
  job_id          uuid not null references public.jobs(id) on delete cascade,
  category        text not null check (category in ('outsource', 'film', 'material', 'shipping', 'labor', 'other')),
  item            text check (char_length(item) <= 200),
  amount          numeric(12,2) not null check (amount >= 0 and amount <= 100000000),
  spent_on        date not null,
  payee           text check (char_length(payee) <= 80),
  note            text check (char_length(note) <= 200),
  outsource_run_id bigint references public.outsource_runs(id) on delete set null,
  material_id     bigint references public.job_materials(id) on delete set null,
  created_by      uuid default auth.uid(),
  created_at      timestamptz not null default now(),
  voided_by       uuid,
  voided_at       timestamptz,
  void_reason     text check (char_length(void_reason) <= 200)
);
create index if not exists job_expenses_job_idx on public.job_expenses (job_id);
create unique index if not exists job_expenses_run_once on public.job_expenses (outsource_run_id) where voided_at is null;
create unique index if not exists job_expenses_material_once on public.job_expenses (material_id) where voided_at is null;

alter table public.job_expenses enable row level security;
drop policy if exists job_expenses_read on public.job_expenses;
create policy job_expenses_read on public.job_expenses for select to authenticated using ((select private.purchase_price_reader()));
revoke all on public.job_expenses from public, anon, authenticated;
grant select on public.job_expenses to authenticated;

-- ไม่บันทึกลง events เพราะประวัติงานเปิดดูได้ทุกบทบาท จำนวนเงินจะรั่ว
create or replace function public.add_job_expense(p_job uuid, p_category text, p_amount numeric, p_spent_on date,
  p_payee text default null, p_note text default null, p_run bigint default null, p_material bigint default null, p_request uuid default null)
returns bigint
language plpgsql security definer set search_path = '' as $$
declare v_id bigint; v_prev text; v_item text; v_payee text := nullif(btrim(coalesce(p_payee, '')), '');
  v_note text := nullif(btrim(coalesce(p_note, '')), ''); v_today date := (now() at time zone 'Asia/Bangkok')::date; r public.outsource_runs; m public.job_materials;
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
  if p_spent_on is null then raise exception 'เลือกวันที่จ่าย' using errcode = '23514'; end if;
  if p_spent_on > v_today then raise exception 'วันที่จ่ายต้องไม่เกินวันนี้' using errcode = '23514'; end if;
  if p_spent_on < v_today - 730 then raise exception 'วันที่จ่ายย้อนหลังได้ไม่เกิน 2 ปี' using errcode = '23514'; end if;
  if char_length(v_payee) > 80 then raise exception 'ชื่อผู้รับเงินยาวเกิน 80 ตัวอักษร' using errcode = '23514'; end if;
  if char_length(v_note) > 200 then raise exception 'หมายเหตุยาวเกิน 200 ตัวอักษร' using errcode = '23514'; end if;
  if p_category = 'other' and v_note is null then raise exception 'หมวดอื่น ๆ ต้องบอกในหมายเหตุว่าเป็นค่าอะไร' using errcode = '23514'; end if;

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

  insert into public.job_expenses (job_id, category, item, amount, spent_on, payee, note, outsource_run_id, material_id)
    values (p_job, p_category, v_item, p_amount, p_spent_on, v_payee, v_note, p_run, p_material)
    returning id into v_id;
  perform private.finish_request(p_request, v_id::text);
  return v_id;
end $$;

create or replace function public.void_job_expense(p_expense bigint, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare e public.job_expenses; v_reason text := btrim(coalesce(p_reason, ''));
begin
  perform private.require_role('admin', 'purchasing');
  select * into e from public.job_expenses where id = p_expense for update;
  if not found then raise exception 'ไม่พบค่าใช้จ่ายนี้ · โหลดหน้าใหม่' using errcode = 'P0002'; end if;
  if e.voided_at is not null then perform private.stale('ค่าใช้จ่ายนี้ถูกยกเลิกไปแล้ว'); end if;
  if v_reason = '' then raise exception 'ใส่เหตุผลที่ยกเลิก เช่น ใส่จำนวนเงินผิด' using errcode = '23514'; end if;
  if char_length(v_reason) > 200 then raise exception 'เหตุผลยาวเกิน 200 ตัวอักษร' using errcode = '23514'; end if;
  update public.job_expenses set voided_at = now(), voided_by = auth.uid(), void_reason = v_reason where id = p_expense;
end $$;

create or replace function private.outsource_label(p_stations text[]) returns text
language sql stable security definer set search_path = '' as $$
  select left(string_agg(coalesce(s.name, u.code), ' + ' order by u.ord), 200)
  from unnest(p_stations) with ordinality u(code, ord) left join public.stations s on s.code = u.code
$$;

-- คืนและยกเลิกใช้ราคาเดียวกับรายการเบิกต้นทาง · estimated = ของที่เบิกยังไม่มีราคารับเข้าครบ
create or replace function private.stock_move_cost(p_move bigint) returns table (per_unit numeric, estimated boolean)
language sql stable security definer set search_path = '' as $$
  with origin as (
    select coalesce(m.return_of, v.return_of, v.id, m.id) as id, m.item_id
    from public.stock_moves m left join public.stock_moves v on v.id = m.void_of
    where m.id = p_move
  ), received as (
    select r.id, r.qty, c.unit_price * coalesce(r.rolls, r.qty) as paid, r.id < o.id as earlier
    from origin o
    join public.stock_moves r on r.item_id = o.item_id and r.type = 'receive'
    left join public.stock_costs c on c.move_id = r.id
    where not exists (select 1 from public.stock_moves x where x.void_of = r.id)
  ), known as (
    select sum(paid) / nullif(sum(qty), 0) as per_unit from received where earlier and paid is not null
  )
  select coalesce(k.per_unit, (select r.paid / nullif(r.qty, 0) from received r where not r.earlier and r.paid is not null order by r.id limit 1)),
    k.per_unit is null or exists (select 1 from received r where r.earlier and r.paid is null)
  from known k
$$;

create or replace function private.stock_used(p_jobs uuid[], p_from date, p_to date)
returns table (job_id uuid, item_id bigint, qty numeric, cost numeric, estimated boolean)
language sql stable security definer set search_path = '' as $$
  select m.job_id, m.item_id, -sum(m.qty), -sum(m.qty * c.per_unit), bool_or(c.estimated)
  from public.stock_moves m cross join lateral private.stock_move_cost(m.id) c
  where m.job_id is not null and m.type in ('issue', 'return', 'void')
    and (p_jobs is null or m.job_id = any (p_jobs))
    and (p_from is null or (m.at at time zone 'Asia/Bangkok')::date between p_from and p_to)
  group by m.job_id, m.item_id
  having sum(m.qty) <> 0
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
    u.qty, round(u.cost / u.qty, 4), round(u.cost, 2)
  from private.stock_used(case when p_job is not null then array[p_job] end,
    case when p_job is null then p_from end, case when p_job is null then p_to end) u
  join public.jobs j on j.id = u.job_id
  join public.stock_items s on s.id = u.item_id
  order by j.confirmation_no, private.stock_label(s);
end $$;

-- 1 แถว = ค่าใช้จ่าย 1 รายการของงาน · amount ว่าง = ยังขาดราคา
create or replace function private.job_cost_lines(p_jobs uuid[])
returns table (job_id uuid, source text, category text, ref bigint, item text, detail text, qty numeric, unit text,
  amount numeric, estimated boolean, at timestamptz)
language sql stable security definer set search_path = '' as $$
  select u.job_id, 'stock', 'material', u.item_id, private.stock_label(s), null, u.qty, private.stock_unit(s.kind), round(u.cost, 2),
    u.estimated and u.cost is not null, null::timestamptz
  from private.stock_used(p_jobs, null, null) u join public.stock_items s on s.id = u.item_id
  union all
  select po.job_id, 'po', 'material', l.id, l.name, concat_ws(' · ', po.doc_no, po.supplier), l.qty, l.unit, p.price, false, po.ordered_at
  from public.purchase_orders po
  join public.purchase_order_lines l on l.po_id = po.id
  left join public.purchase_order_prices p on p.line_id = l.id
  where po.job_id = any (p_jobs) and po.status = 'ordered'
  union all
  select e.job_id, 'expense', e.category, e.id, e.item, concat_ws(' · ', e.payee, e.note), null, null, e.amount, false, e.spent_on::timestamp at time zone 'Asia/Bangkok'
  from public.job_expenses e where e.job_id = any (p_jobs) and e.voided_at is null
  union all
  select r.job_id, 'outsource', 'outsource', r.id, private.outsource_label(r.stations), v.name, r.qty, j.unit, null, false, r.sent_at
  from public.outsource_runs r join public.vendors v on v.id = r.vendor_id join public.jobs j on j.id = r.job_id
  where r.job_id = any (p_jobs) and not exists (select 1 from public.job_expenses e where e.outsource_run_id = r.id and e.voided_at is null)
  union all
  select j.id, 'film', 'film', null, 'ฟิล์ม', null, null, null, null, false, j.dtf_film_received_at
  from public.jobs j
  where j.id = any (p_jobs) and private.uses_film(j.route_code) and j.dtf_film_received_at is not null
    and not exists (select 1 from public.job_expenses e where e.job_id = j.id and e.category = 'film' and e.voided_at is null)
    -- งานที่แบ่งออกมาหลังได้ฟิล์ม ค่าฟิล์มอยู่ที่ใบเดิม
    and not exists (select 1 from public.events e where e.job_id = j.id and e.type = 'job_split_from' and e.at >= j.dtf_film_received_at)
  union all
  select m.job_id, 'material', 'material', m.id, m.name, null, null, null, null, false, m.checked_at
  from public.job_materials m
  where m.job_id = any (p_jobs) and m.checked_at is not null and m.key is null and m.stock_item_id is null
    and not exists (select 1 from public.purchase_order_lines l join public.purchase_orders po on po.id = l.po_id
                    where l.material_id = m.id and po.status <> 'cancelled')
    and not exists (select 1 from public.job_expenses e where e.material_id = m.id and e.voided_at is null)
$$;

create or replace function public.job_cost_gaps(p_job uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_role('admin', 'purchasing', 'manager');
  return (select coalesce(jsonb_agg(jsonb_build_object('source', l.source, 'ref', l.ref, 'item', l.item, 'detail', l.detail,
      'qty', l.qty, 'unit', l.unit, 'at', l.at) order by l.source, l.at, l.ref), '[]'::jsonb)
    from private.job_cost_lines(array[p_job]) l where l.amount is null);
end $$;

-- คืนเป็น jsonb ก้อนเดียว เพราะ PostgREST ตัดผลลัพธ์แบบตารางที่ 1000 แถว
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
      'product', j.product_type_code, 'qty', j.qty, 'unit', j.unit, 'phase', j.phase, 'develop', j.develop, 'finished_at', j.finished_at,
      'split_from', (select e.payload->>'parent' from public.events e where e.job_id = j.id and e.type = 'job_split_from' order by e.id limit 1),
      'lines', coalesce(l.list, '[]'::jsonb)) order by j.confirmation_no, j.id), '[]'::jsonb)
    from public.jobs j left join lines l on l.job_id = j.id where j.id = any (v_jobs));
end $$;

revoke all on function private.outsource_label(text[]), private.stock_move_cost(bigint), private.stock_used(uuid[], date, date),
  private.job_cost_lines(uuid[]) from public, anon, authenticated;
revoke all on function public.add_job_expense(uuid, text, numeric, date, text, text, bigint, bigint, uuid), public.void_job_expense(bigint, text),
  public.job_cost_gaps(uuid), public.job_costs(text, date, date, uuid) from public, anon;
grant execute on function public.add_job_expense(uuid, text, numeric, date, text, text, bigint, bigint, uuid), public.void_job_expense(bigint, text),
  public.job_cost_gaps(uuid), public.job_costs(text, date, date, uuid) to authenticated;
