-- ใบจัดซื้อ: แอดมิน/ฝ่ายผลิตออกใบจากเช็คลิสต์วัตถุดิบของงาน · บทบาทใหม่ จัดซื้อ (purchasing) บันทึกสั่งซื้อแล้ว / ได้รับของ / ราคา
-- ได้รับ = ติ๊กรายการในเช็คลิสต์เดิม (job_materials) · วันคาดว่าของถึงเขียนลงเช็คลิสต์ด้วย สถานีจึงเห็นที่เดิม

alter table public.profiles drop constraint profiles_role_check;
alter table public.profiles add constraint profiles_role_check
  check (role in ('owner','supervisor','admin','qc','production','manager','staff','purchasing'));

-- จัดซื้อดูสต็อกได้อย่างเดียว (ราคาสต็อกยังเห็นเฉพาะแอดมิน/ผู้บริหาร/เจ้าของ ตาม stock_costs)
create or replace function private.stock_reader() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(private.my_role() in ('owner', 'manager', 'admin', 'production', 'supervisor', 'qc', 'purchasing'), false)
    or private.staff_at_qc_pack()
$$;

-- หน้าสต็อกเรียกตอนเปิดทุกครั้ง · ผู้ควบคุมงานและจัดซื้อเปิดหน้าสต็อกได้ จึงต้องไม่ถูกปฏิเสธ (ไม่มีตัวเลขราคาในผลลัพธ์)
create or replace function public.stock_unpriced() returns table (move_id bigint, item_id bigint, qty numeric, rolls int, supplied boolean, by uuid, at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  perform private.require_stock_role('admin', 'manager', 'production', 'qc', 'supervisor', 'purchasing');
  return query
  select m.id, m.item_id, m.qty, m.rolls, m.supplier_id is not null, m.by, m.at
  from public.stock_moves m
  where m.type = 'receive' and not exists (select 1 from public.stock_costs c where c.move_id = m.id)
    and not exists (select 1 from public.stock_moves v where v.void_of = m.id)
  order by m.id;
end $$;

create table if not exists public.purchase_orders (
  id            bigint generated always as identity primary key,
  doc_no        text not null unique,
  job_id        uuid not null references public.jobs(id) on delete cascade,
  status        text not null default 'pending' check (status in ('pending', 'ordered', 'cancelled')),
  supplier      text check (supplier is null or char_length(supplier) between 1 and 80),
  note          text check (note is null or char_length(note) <= 300),
  issued_by     uuid default auth.uid(),
  issued_at     timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  ordered_by    uuid,
  ordered_at    timestamptz,
  eta           timestamptz,
  cancelled_by  uuid,
  cancelled_at  timestamptz,
  cancel_reason text
);
create index if not exists purchase_orders_job_idx on public.purchase_orders (job_id);
create index if not exists purchase_orders_status_idx on public.purchase_orders (status, issued_at desc);

create table if not exists public.purchase_order_lines (
  id          bigint generated always as identity primary key,
  po_id       bigint not null references public.purchase_orders(id) on delete cascade,
  seq         int not null,
  material_id bigint references public.job_materials(id) on delete set null,
  name        text not null,
  qty         numeric not null check (qty > 0 and qty <= 1000000),
  unit        text not null check (char_length(unit) between 1 and 20),
  note        text check (note is null or char_length(note) <= 200),
  unique (po_id, seq)
);
create index if not exists purchase_order_lines_material_idx on public.purchase_order_lines (material_id);

create table if not exists public.purchase_order_prices (
  line_id bigint primary key references public.purchase_order_lines(id) on delete cascade,
  price   numeric not null check (price >= 0 and price <= 100000000),
  set_by  uuid default auth.uid(),
  set_at  timestamptz not null default now()
);

create or replace function private.purchase_reader() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(private.my_role() in ('owner', 'manager', 'admin', 'production', 'supervisor', 'purchasing'), false)
$$;
revoke all on function private.purchase_reader() from public, anon;
grant execute on function private.purchase_reader() to authenticated;

create or replace function private.purchase_price_reader() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(private.my_role() in ('owner', 'manager', 'admin', 'purchasing'), false)
$$;
revoke all on function private.purchase_price_reader() from public, anon;
grant execute on function private.purchase_price_reader() to authenticated;

alter table public.purchase_orders enable row level security;
alter table public.purchase_order_lines enable row level security;
alter table public.purchase_order_prices enable row level security;
drop policy if exists purchase_orders_read on public.purchase_orders;
create policy purchase_orders_read on public.purchase_orders for select to authenticated using ((select private.purchase_reader()));
drop policy if exists purchase_order_lines_read on public.purchase_order_lines;
create policy purchase_order_lines_read on public.purchase_order_lines for select to authenticated using ((select private.purchase_reader()));
drop policy if exists purchase_order_prices_read on public.purchase_order_prices;
create policy purchase_order_prices_read on public.purchase_order_prices for select to authenticated using ((select private.purchase_price_reader()));
revoke all on public.purchase_orders, public.purchase_order_lines, public.purchase_order_prices from public, anon, authenticated;
grant select on public.purchase_orders, public.purchase_order_lines, public.purchase_order_prices to authenticated;
do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'purchase_orders') then
      alter publication supabase_realtime add table public.purchase_orders;
    end if;
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'purchase_order_lines') then
      alter publication supabase_realtime add table public.purchase_order_lines;
    end if;
  end if;
end $$;

alter table public.inbox_messages drop constraint inbox_messages_kind_check;
alter table public.inbox_messages add constraint inbox_messages_kind_check check (kind in (
  'hold', 'delay_report', 'rework', 'sewing_issue', 'machine_broken',
  'sample_failed', 'sla_over', 'film_late', 'materials_late', 'due_soon',
  'mockup_pending', 'mockup_returned', 'mockup_approved', 'job_cancelled', 'spec_revised',
  'first_piece_pending', 'first_piece_late', 'first_piece_rejected', 'stock_low', 'stock_out',
  'outsource_request', 'outsource_decided', 'develop_new', 'develop_done', 'job_plan',
  'po_new', 'po_late'
));
insert into public.inbox_settings (kind, enabled) values ('po_new', true), ('po_late', true) on conflict (kind) do nothing;

-- เลขที่ใบเรียงต่อเดือนตามเวลาไทย · ล็อกกันสองเครื่องได้เลขเดียวกัน
create or replace function private.next_po_no() returns text
language plpgsql security definer set search_path = '' as $$
declare v_prefix text := 'PO-' || to_char(now() at time zone 'Asia/Bangkok', 'YYMM') || '-'; v_n int;
begin
  perform pg_advisory_xact_lock(hashtext('pp142.po_no'));
  select coalesce(max(substring(doc_no from length(v_prefix) + 1)::int), 0) + 1 into v_n
    from public.purchase_orders where doc_no like v_prefix || '%' and substring(doc_no from length(v_prefix) + 1) ~ '^[0-9]+$';
  return v_prefix || lpad(v_n::text, 3, '0');
end $$;
revoke all on function private.next_po_no() from public, anon, authenticated;

create or replace function private.po_text(p_text text, p_max int) returns text
language sql immutable set search_path = '' as $$
  select nullif(left(btrim(regexp_replace(coalesce(p_text, ''), '[[:space:]]+', ' ', 'g')), p_max), '')
$$;
revoke all on function private.po_text(text, int) from public, anon, authenticated;

-- ล็อกแถวงานก่อนแถวใบ (ลำดับเดียวกับคำสั่งวัตถุดิบ) · งานยกเลิกแล้วยังยกเลิกใบได้
create or replace function private.po_lock(p_po bigint, p_allow_closed_job boolean default false) returns public.purchase_orders
language plpgsql security definer set search_path = '' as $$
declare po public.purchase_orders; j public.jobs;
begin
  select * into po from public.purchase_orders where id = p_po;
  if not found then raise exception 'ไม่พบใบจัดซื้อนี้ · โหลดหน้าใหม่' using errcode = 'P0002'; end if;
  select * into j from public.jobs where id = po.job_id for update;
  if not p_allow_closed_job and j.phase = 'cancelled' then
    raise exception 'งาน % ถูกยกเลิกแล้ว · ยกเลิกใบจัดซื้อนี้แทน', j.confirmation_no using errcode = 'P0001';
  end if;
  if not p_allow_closed_job and j.phase = 'done' then
    raise exception 'งาน % เสร็จแล้ว · แก้ใบจัดซื้อไม่ได้', j.confirmation_no using errcode = 'P0001';
  end if;
  select * into po from public.purchase_orders where id = p_po for update;
  return po;
end $$;
revoke all on function private.po_lock(bigint, boolean) from public, anon, authenticated;

-- ตรวจรายการก่อนออก/แก้ใบ · คืนรายการที่จัดรูปแล้ว [{material_id, name, qty, unit, note}]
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
    v_id := case when jsonb_typeof(it->'material_id') = 'number' then (it->>'material_id')::bigint end;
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
    if m.checked_at is not null then
      raise exception '"%" ติ๊กว่าได้รับแล้ว ไม่ต้องซื้อ', m.name using errcode = '23514';
    end if;
    select po.doc_no into v_other
      from public.purchase_order_lines l join public.purchase_orders po on po.id = l.po_id
      where l.material_id = v_id and po.status <> 'cancelled' and po.id is distinct from p_po limit 1;
    if v_other is not null then
      raise exception '"%" อยู่ในใบจัดซื้อ % แล้ว', m.name, v_other using errcode = '23514';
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
revoke all on function private.po_check_lines(uuid, jsonb, bigint) from public, anon, authenticated;

create or replace function private.po_write_lines(p_po bigint, p_lines jsonb) returns void
language sql security definer set search_path = '' as $$
  insert into public.purchase_order_lines (po_id, seq, material_id, name, qty, unit, note)
  select p_po, t.n, (t.x->>'material_id')::bigint, t.x->>'name', (t.x->>'qty')::numeric, t.x->>'unit', t.x->>'note'
  from jsonb_array_elements(p_lines) with ordinality as t(x, n)
$$;
revoke all on function private.po_write_lines(bigint, jsonb) from public, anon, authenticated;

create or replace function public.issue_purchase_order(p_job uuid, p_lines jsonb, p_supplier text default null, p_note text default null)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare j public.jobs; v_lines jsonb; v_id bigint; v_no text; v_product text;
begin
  perform private.require_role('admin', 'production');
  select * into j from public.jobs where id = p_job for update;
  if not found then raise exception 'ไม่พบงานนี้' using errcode = 'P0002'; end if;
  if j.phase = 'cancelled' then raise exception 'งานนี้ถูกยกเลิกแล้ว ออกใบจัดซื้อไม่ได้' using errcode = 'P0001'; end if;
  if j.phase = 'done' then raise exception 'งานนี้เสร็จแล้ว ออกใบจัดซื้อไม่ได้' using errcode = 'P0001'; end if;
  v_lines := private.po_check_lines(p_job, p_lines, null);
  v_no := private.next_po_no();
  insert into public.purchase_orders (doc_no, job_id, supplier, note)
    values (v_no, p_job, private.po_text(p_supplier, 80), private.po_text(p_note, 300))
    returning id into v_id;
  perform private.po_write_lines(v_id, v_lines);
  perform private.log(p_job, 'po_issued', j.phase, null,
    jsonb_build_object('doc_no', v_no, 'items', (select jsonb_agg(x->>'name') from jsonb_array_elements(v_lines) x)));
  select name into v_product from public.product_types where code = j.product_type_code;
  perform private.inbox_emit('po_new', j.id, 'po:new:' || v_id,
    'ใบจัดซื้อใหม่ ' || v_no,
    format('%s · %s · %s · %s รายการ: %s · กำหนดส่งลูกค้า %s', j.confirmation_no, j.customer_name, coalesce(v_product, j.product_type_code),
      jsonb_array_length(v_lines), (select string_agg(x->>'name', ', ') from jsonb_array_elements(v_lines) x), private.thai_date(j.due_date)),
    array['purchasing']);
  return jsonb_build_object('id', v_id, 'doc_no', v_no);
end $$;
revoke all on function public.issue_purchase_order(uuid, jsonb, text, text) from public, anon;
grant execute on function public.issue_purchase_order(uuid, jsonb, text, text) to authenticated;

create or replace function public.update_purchase_order(p_po bigint, p_lines jsonb, p_supplier text default null, p_note text default null)
returns void
language plpgsql security definer set search_path = '' as $$
declare po public.purchase_orders; v_lines jsonb; j public.jobs;
begin
  perform private.require_role('admin', 'production');
  po := private.po_lock(p_po);
  if po.status <> 'pending' then
    raise exception 'ใบ % % แล้ว แก้รายการไม่ได้', po.doc_no, case po.status when 'ordered' then 'สั่งซื้อ' else 'ยกเลิก' end using errcode = 'P0001';
  end if;
  v_lines := private.po_check_lines(po.job_id, p_lines, po.id);
  delete from public.purchase_order_lines where po_id = po.id;
  perform private.po_write_lines(po.id, v_lines);
  update public.purchase_orders set supplier = private.po_text(p_supplier, 80), note = private.po_text(p_note, 300), updated_at = now() where id = po.id;
  select * into j from public.jobs where id = po.job_id;
  perform private.log(po.job_id, 'po_updated', j.phase, null,
    jsonb_build_object('doc_no', po.doc_no, 'items', (select jsonb_agg(x->>'name') from jsonb_array_elements(v_lines) x)));
end $$;
revoke all on function public.update_purchase_order(bigint, jsonb, text, text) from public, anon;
grant execute on function public.update_purchase_order(bigint, jsonb, text, text) to authenticated;

create or replace function public.cancel_purchase_order(p_po bigint, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare po public.purchase_orders; v_reason text := private.po_text(p_reason, 200); v_got text; j public.jobs;
begin
  perform private.require_role('admin', 'production');
  po := private.po_lock(p_po, true);
  if po.status = 'cancelled' then perform private.stale('ใบ ' || po.doc_no || ' ถูกยกเลิกไปแล้ว'); end if;
  if v_reason is null then raise exception 'ใส่เหตุผลที่ยกเลิกใบจัดซื้อ' using errcode = '23514'; end if;
  select string_agg(l.name, ', ' order by l.seq) into v_got
    from public.purchase_order_lines l join public.job_materials m on m.id = l.material_id
    where l.po_id = po.id and m.checked_at is not null;
  if v_got is not null then
    raise exception 'ใบ % ได้รับของแล้วบางรายการ (%) ยกเลิกไม่ได้ · ยกเลิกติ๊กได้รับก่อนถ้ายังไม่ได้ของจริง', po.doc_no, v_got using errcode = 'P0001';
  end if;
  update public.purchase_orders set status = 'cancelled', cancelled_by = auth.uid(), cancelled_at = now(), cancel_reason = v_reason, updated_at = now()
    where id = po.id;
  select * into j from public.jobs where id = po.job_id;
  perform private.log(po.job_id, 'po_cancelled', j.phase, null, jsonb_build_object('doc_no', po.doc_no, 'reason', v_reason));
end $$;
revoke all on function public.cancel_purchase_order(bigint, text) from public, anon;
grant execute on function public.cancel_purchase_order(bigint, text) to authenticated;

-- กดครั้งแรก = สั่งซื้อแล้ว · กดซ้ำเมื่อสั่งแล้ว = เลื่อนวันคาดว่าของถึง (ต้องมีเหตุผล) · วันที่เขียนลงรายการที่ยังไม่ได้รับในเช็คลิสต์
create or replace function public.mark_po_ordered(p_po bigint, p_eta timestamptz, p_supplier text default null, p_reason text default null)
returns void
language plpgsql security definer set search_path = '' as $$
declare po public.purchase_orders; j public.jobs; v_reason text := private.po_text(p_reason, 200);
begin
  perform private.require_role('purchasing', 'admin', 'production');
  po := private.po_lock(p_po);
  if po.status = 'cancelled' then perform private.stale('ใบ ' || po.doc_no || ' ถูกยกเลิกแล้ว'); end if;
  if p_eta is null then raise exception 'เลือกวันเวลาที่คาดว่าของจะถึง' using errcode = '23514'; end if;
  if (p_eta at time zone 'Asia/Bangkok')::date < (now() at time zone 'Asia/Bangkok')::date then
    raise exception 'วันที่คาดว่าของจะถึงต้องไม่ก่อนวันนี้' using errcode = '23514';
  end if;
  select * into j from public.jobs where id = po.job_id;
  if po.status = 'ordered' then
    if po.eta is not distinct from p_eta then
      update public.purchase_orders set supplier = coalesce(private.po_text(p_supplier, 80), supplier), updated_at = now() where id = po.id;
      return;
    end if;
    if v_reason is null then
      raise exception 'ใส่เหตุผลที่เลื่อนวันของถึง' using errcode = '23514';
    end if;
    update public.purchase_orders set eta = p_eta, supplier = coalesce(private.po_text(p_supplier, 80), supplier), updated_at = now() where id = po.id;
    perform private.log(po.job_id, 'po_eta_changed', j.phase, null,
      jsonb_build_object('doc_no', po.doc_no, 'eta', p_eta, 'from', po.eta, 'reason', v_reason));
  else
    update public.purchase_orders set status = 'ordered', ordered_by = auth.uid(), ordered_at = now(), eta = p_eta,
        supplier = coalesce(private.po_text(p_supplier, 80), supplier), updated_at = now()
      where id = po.id;
    perform private.log(po.job_id, 'po_ordered', j.phase, null,
      jsonb_build_object('doc_no', po.doc_no, 'eta', p_eta, 'supplier', coalesce(private.po_text(p_supplier, 80), po.supplier)));
  end if;
  update public.job_materials m set eta = p_eta
    from public.purchase_order_lines l
    where l.po_id = po.id and m.id = l.material_id and m.checked_at is null;
end $$;
revoke all on function public.mark_po_ordered(bigint, timestamptz, text, text) from public, anon;
grant execute on function public.mark_po_ordered(bigint, timestamptz, text, text) to authenticated;

create or replace function public.receive_po_line(p_line bigint, p_received boolean default true) returns void
language plpgsql security definer set search_path = '' as $$
declare l public.purchase_order_lines; po public.purchase_orders; m public.job_materials; j public.jobs;
begin
  perform private.require_role('purchasing', 'admin', 'production');
  select * into l from public.purchase_order_lines where id = p_line;
  if not found then perform private.stale('รายการนี้ถูกแก้จากเครื่องอื่น'); end if;
  po := private.po_lock(l.po_id);
  select * into l from public.purchase_order_lines where id = p_line;
  if not found then perform private.stale('รายการนี้ถูกแก้จากเครื่องอื่น'); end if;
  if po.status = 'cancelled' then perform private.stale('ใบ ' || po.doc_no || ' ถูกยกเลิกแล้ว'); end if;
  if po.status = 'pending' then
    raise exception 'ใบ % ยังไม่ได้กด "สั่งซื้อแล้ว" · บันทึกสั่งซื้อพร้อมวันของถึงก่อน', po.doc_no using errcode = 'P0001';
  end if;
  select * into m from public.job_materials where id = l.material_id for update;
  if not found then perform private.stale('"' || l.name || '" ถูกลบจากรายการวัตถุดิบแล้ว'); end if;
  if (m.checked_at is not null) = coalesce(p_received, true) then return; end if;
  update public.job_materials set checked_at = case when p_received then now() end,
                                  checked_by = case when p_received then auth.uid() end,
                                  eta = case when p_received then eta else coalesce(eta, now()) end
    where id = m.id;
  select * into j from public.jobs where id = po.job_id;
  perform private.log(po.job_id, case when p_received then 'material_checked' else 'material_unchecked' end, j.phase, null,
    jsonb_build_object('material_id', m.id, 'name', m.name, 'po', po.doc_no));
end $$;
revoke all on function public.receive_po_line(bigint, boolean) from public, anon;
grant execute on function public.receive_po_line(bigint, boolean) to authenticated;

create or replace function public.set_po_price(p_line bigint, p_price numeric) returns void
language plpgsql security definer set search_path = '' as $$
declare l public.purchase_order_lines; po public.purchase_orders;
begin
  perform private.require_role('purchasing', 'admin');
  select * into l from public.purchase_order_lines where id = p_line;
  if not found then perform private.stale('รายการนี้ถูกแก้จากเครื่องอื่น'); end if;
  po := private.po_lock(l.po_id, true);
  if po.status = 'cancelled' then perform private.stale('ใบ ' || po.doc_no || ' ถูกยกเลิกแล้ว'); end if;
  if p_price is null then
    delete from public.purchase_order_prices where line_id = p_line;
    return;
  end if;
  if p_price < 0 or p_price > 100000000 then raise exception 'ราคาต้องเป็น 0 ขึ้นไป' using errcode = '23514'; end if;
  insert into public.purchase_order_prices (line_id, price) values (p_line, round(p_price, 2))
    on conflict (line_id) do update set price = excluded.price, set_by = auth.uid(), set_at = now();
end $$;
revoke all on function public.set_po_price(bigint, numeric) from public, anon;
grant execute on function public.set_po_price(bigint, numeric) to authenticated;

-- ลบวัตถุดิบที่อยู่ในใบจัดซื้อที่ยังไม่ยกเลิก = ใบอ้างของที่ไม่มีแล้ว · ลบทั้งงาน (cascade) ไม่ต้องกัน
create or replace function private.guard_po_material_delete() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_no text;
begin
  if not exists (select 1 from public.jobs where id = old.job_id) then return old; end if;
  select po.doc_no into v_no from public.purchase_order_lines l join public.purchase_orders po on po.id = l.po_id
    where l.material_id = old.id and po.status <> 'cancelled' limit 1;
  if v_no is not null then
    raise exception '"%" อยู่ในใบจัดซื้อ % · ยกเลิกใบหรือแก้รายการในใบก่อนลบ', old.name, v_no using errcode = 'P0001';
  end if;
  return old;
end $$;
revoke all on function private.guard_po_material_delete() from public, anon, authenticated;
drop trigger if exists job_materials_po_guard on public.job_materials;
create trigger job_materials_po_guard before delete on public.job_materials
  for each row execute function private.guard_po_material_delete();

-- สั่งแล้วเลยวันของถึงยังได้ไม่ครบ → เตือนจัดซื้อวันละครั้ง (แอดมิน/ฝ่ายผลิตได้เตือนวัตถุดิบเลยกำหนดเดิมอยู่แล้ว)
create or replace function private.purchase_scan() returns integer
language plpgsql security definer set search_path = '' as $$
declare r record; v_added int := 0; v_today date := (now() at time zone 'Asia/Bangkok')::date;
begin
  for r in
    select po.id, po.doc_no, po.eta, po.supplier, j.id as job_id, j.confirmation_no, j.customer_name,
           string_agg(l.name, ', ' order by l.seq) as items
    from public.purchase_orders po
    join public.jobs j on j.id = po.job_id
    join public.purchase_order_lines l on l.po_id = po.id
    join public.job_materials m on m.id = l.material_id
    where po.status = 'ordered' and po.eta < now() and m.checked_at is null and j.phase not in ('done', 'cancelled')
    group by po.id, j.id
  loop
    if private.inbox_emit('po_late', r.job_id, 'po:late:' || r.id || ':' || to_char(v_today, 'YYYY-MM-DD'),
      'ของยังไม่ถึง ' || r.doc_no,
      format('%s · %s · คาดว่าถึง %s%s · ยังไม่ได้รับ: %s · ตามร้าน แล้วกดได้รับ หรือเลื่อนวันพร้อมเหตุผล',
        r.confirmation_no, r.customer_name, private.material_time(r.eta),
        case when r.supplier is null then '' else ' · ร้าน ' || r.supplier end, r.items),
      array['purchasing'])
    then v_added := v_added + 1; end if;
  end loop;
  return v_added;
end $$;
revoke all on function private.purchase_scan() from public, anon, authenticated;

-- เหมือน 20261129000000 เพิ่ม: เตือนใบจัดซื้อของเลยวันถึง
create or replace function public.inbox_scan() returns integer
language plpgsql security definer set search_path = '' as $$
begin
  if private.my_role() is null then
    raise exception 'ไม่มีสิทธิ์เข้าใช้งาน' using errcode = '42501';
  end if;
  return private.inbox_scan_all() + private.first_piece_scan() + private.purchase_scan();
end $$;

create or replace function private.inbox_scan_cron() returns integer
language plpgsql security definer set search_path = '' as $$
begin
  return private.inbox_scan_all() + private.first_piece_scan() + private.purchase_scan();
end $$;
revoke all on function private.inbox_scan_cron() from public, anon, authenticated;
