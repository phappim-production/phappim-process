-- แก้การคิดค่าใช้จ่ายต่องาน: ใบที่ได้ของแล้วแต่ไม่ได้กดสั่ง · ฟิล์มของลูกค้าและงานที่ยกเลิก · ใบที่แบ่งงาน
-- แก้ราคาสต็อกที่ใส่ผิดได้ (เก็บราคาเดิมและเหตุผล) และใส่ราคายอดตั้งต้นที่มาจากการนับได้

create table if not exists public.stock_cost_fixes (
  id         bigint generated always as identity primary key,
  move_id    bigint not null references public.stock_moves(id),
  old_price  numeric(12,2) not null,
  new_price  numeric(12,2) not null,
  reason     text not null check (char_length(reason) between 1 and 200),
  fixed_by   uuid default auth.uid(),
  fixed_at   timestamptz not null default now()
);
create index if not exists stock_cost_fixes_move_idx on public.stock_cost_fixes (move_id);
alter table public.stock_cost_fixes enable row level security;
drop policy if exists stock_cost_fixes_read on public.stock_cost_fixes;
create policy stock_cost_fixes_read on public.stock_cost_fixes for select to authenticated
  using (coalesce((select private.my_role()) in ('owner', 'manager', 'admin'), false));
revoke all on public.stock_cost_fixes from public, anon, authenticated;
grant select on public.stock_cost_fixes to authenticated;
drop trigger if exists stock_cost_fixes_no_change on public.stock_cost_fixes;
create trigger stock_cost_fixes_no_change before update or delete on public.stock_cost_fixes
  for each row execute function private.stock_no_change();

create or replace function private.stock_cost_guard() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and current_setting('pp142.fix_stock_cost', true) = old.move_id::text
     and to_jsonb(new) - 'unit_price' = to_jsonb(old) - 'unit_price' then
    return new;
  end if;
  raise exception 'ราคาสต็อกแก้ตรงไม่ได้ · ใช้ปุ่มแก้ราคาในประวัติสต็อก' using errcode = '42501';
end $$;
drop trigger if exists stock_costs_no_change on public.stock_costs;
create trigger stock_costs_no_change before update or delete on public.stock_costs
  for each row execute function private.stock_cost_guard();

-- ยอดตั้งต้น = นับเพิ่มก่อนมีการรับเข้าที่ยังใช้อยู่
create or replace function private.stock_opening_count(m public.stock_moves) returns boolean
language sql stable security definer set search_path = '' as $$
  select m.type = 'count' and m.qty > 0 and not exists (select 1 from public.stock_moves r
    where r.item_id = m.item_id and r.type = 'receive' and r.id < m.id and not exists (select 1 from public.stock_moves x where x.void_of = r.id))
$$;

create or replace function private.stock_price_unit(m public.stock_moves, p_kind text) returns text
language sql stable security definer set search_path = '' as $$
  select case when m.type = 'receive' then coalesce(private.stock_pack_unit(p_kind), private.stock_unit(p_kind)) else private.stock_unit(p_kind) end
$$;

create or replace function public.set_stock_cost(p_move bigint, p_unit_price numeric, p_supplier text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare m public.stock_moves; i public.stock_items; v_name text := btrim(coalesce(p_supplier, '')); v_supplier bigint;
begin
  perform private.require_role('admin');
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
  perform private.require_role('admin');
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

create or replace function private.stock_move_cost(p_move bigint) returns table (per_unit numeric, estimated boolean)
language sql stable security definer set search_path = '' as $$
  with origin as (
    select coalesce(m.return_of, v.return_of, v.id, m.id) as id, m.item_id
    from public.stock_moves m left join public.stock_moves v on v.id = m.void_of
    where m.id = p_move
  ), received as (
    select r.id, r.qty, c.unit_price * coalesce(r.rolls, r.qty) as paid, r.id < o.id as earlier
    from origin o
    join public.stock_moves r on r.item_id = o.item_id and r.type in ('receive', 'count')
    left join public.stock_costs c on c.move_id = r.id
    where (r.type = 'receive' or c.move_id is not null) and not exists (select 1 from public.stock_moves x where x.void_of = r.id)
  ), known as (
    select sum(paid) / nullif(sum(qty), 0) as per_unit from received where earlier and paid is not null
  )
  select coalesce(k.per_unit, (select r.paid / nullif(r.qty, 0) from received r where not r.earlier and r.paid is not null order by r.id limit 1)),
    k.per_unit is null or exists (select 1 from received r where r.earlier and r.paid is null)
      or exists (select 1 from origin o join public.stock_moves r on r.item_id = o.item_id and r.type = 'receive' and r.id < o.id
                 join public.stock_moves x on x.void_of = r.id and x.id > o.id)
  from known k
$$;

create or replace function private.stock_avg_cost() returns table (item_id bigint, per_unit numeric)
language sql stable security definer set search_path = '' as $$
  select m.item_id, sum(c.unit_price * coalesce(m.rolls, m.qty)) / nullif(sum(m.qty), 0)
  from public.stock_moves m join public.stock_costs c on c.move_id = m.id
  where m.type in ('receive', 'count') and not exists (select 1 from public.stock_moves v where v.void_of = m.id)
  group by m.item_id
$$;

-- ขึ้นเฉพาะเมื่อเบิกให้งานแล้วและยังไม่เคยรับเข้า คือไม่มีราคาอื่นให้ใช้คิด
create or replace function public.stock_opening_unpriced() returns table (move_id bigint, item_id bigint, qty numeric, by uuid, at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  perform private.require_role('admin');
  return query
  select m.id, m.item_id, m.qty, m.by, m.at
  from public.stock_moves m
  where private.stock_opening_count(m) and not exists (select 1 from public.stock_costs c where c.move_id = m.id)
    and exists (select 1 from public.stock_moves u where u.item_id = m.item_id and u.type = 'issue' and u.job_id is not null and u.id > m.id)
    and not exists (select 1 from public.stock_moves r where r.item_id = m.item_id and r.type = 'receive'
      and not exists (select 1 from public.stock_moves v where v.void_of = r.id))
  order by m.id;
end $$;

-- ของที่อยู่ในใบจัดซื้อหรือใส่ราคาเป็นค่าใช้จ่ายแล้ว ผูกสต็อกด้วยจะนับเงินซ้ำ
create or replace function private.guard_po_material_stock() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_no text;
begin
  if new.stock_item_id is null or old.stock_item_id is not distinct from new.stock_item_id then return new; end if;
  select po.doc_no into v_no from public.purchase_order_lines l join public.purchase_orders po on po.id = l.po_id
    where l.material_id = new.id and po.status <> 'cancelled' limit 1;
  if v_no is not null then
    raise exception '"%" อยู่ในใบจัดซื้อ % · ถ้าจะเบิกจากสต็อกแทน ให้ยกเลิกใบหรือเอาออกจากใบก่อน', old.name, v_no using errcode = 'P0001';
  end if;
  if exists (select 1 from public.job_expenses e where e.material_id = new.id and e.voided_at is null) then
    raise exception '"%" ใส่ราคาในค่าใช้จ่ายของงานแล้ว · ถ้าจะเบิกจากสต็อกแทน ให้ยกเลิกค่าใช้จ่ายนั้นก่อน', old.name using errcode = 'P0001';
  end if;
  return new;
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
  select po.job_id, 'po', 'material', l.id, l.name, concat_ws(' · ', po.doc_no, po.supplier), l.qty, l.unit, p.price, false, coalesce(po.ordered_at, m.checked_at)
  from public.purchase_orders po
  join public.purchase_order_lines l on l.po_id = po.id
  left join public.purchase_order_prices p on p.line_id = l.id
  left join public.job_materials m on m.id = l.material_id
  where po.job_id = any (p_jobs) and (po.status = 'ordered' or (po.status = 'pending' and m.checked_at is not null))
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
  from public.job_materials m
  where m.job_id = any (p_jobs) and m.checked_at is not null and m.key is null and m.stock_item_id is null
    and not exists (select 1 from public.purchase_order_lines l join public.purchase_orders po on po.id = l.po_id
                    where l.material_id = m.id and po.status <> 'cancelled')
    and not exists (select 1 from public.job_expenses e where e.material_id = m.id and e.voided_at is null)
$$;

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
      'split_to', (select coalesce(jsonb_agg(e.payload->>'child' order by e.id), '[]'::jsonb) from public.events e where e.job_id = j.id and e.type = 'job_split'),
      'lines', coalesce(l.list, '[]'::jsonb)) order by j.confirmation_no, j.id), '[]'::jsonb)
    from public.jobs j left join lines l on l.job_id = j.id where j.id = any (v_jobs));
end $$;

revoke all on function private.stock_cost_guard(), private.stock_opening_count(public.stock_moves), private.stock_price_unit(public.stock_moves, text) from public, anon, authenticated;
revoke all on function public.fix_stock_cost(bigint, numeric, text), public.stock_opening_unpriced() from public, anon;
grant execute on function public.fix_stock_cost(bigint, numeric, text), public.stock_opening_unpriced() to authenticated;
