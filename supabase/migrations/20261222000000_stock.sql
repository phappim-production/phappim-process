-- สต็อกวัตถุดิบ (กระดาษซับลิเมชั่น นับเป็นเมตร รับเป็นม้วน · ผ้า นับเป็นหลา): นับ / รับเข้า / เบิก / ยกเลิกรายการ ผ่าน RPC
-- สมุดรายการแก้/ลบไม่ได้ · ราคารับเข้าแยกตาราง เห็นเฉพาะเจ้าของ ผู้บริหาร แอดมิน · ต่ำกว่าจุดสั่งซื้อหรือหมด = แจ้งเตือน

create or replace function private.stock_reader() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(private.my_role() in ('owner', 'manager', 'admin', 'production', 'supervisor'), false)
$$;
revoke all on function private.stock_reader() from public, anon;
grant execute on function private.stock_reader() to authenticated;

create table if not exists public.stock_items (
  id         bigint generated always as identity primary key,
  kind       text not null check (kind in ('paper', 'fabric')),
  name       text not null check (btrim(name) <> '' and char_length(name) <= 80),
  variant    text not null default '' check (char_length(variant) <= 40),
  roll_m     numeric(10,2) check (roll_m > 0),
  reorder_at numeric(12,2) not null default 0 check (reorder_at >= 0),
  on_hand    numeric(12,2) not null default 0 check (on_hand >= 0),
  counted_at timestamptz,
  moved_at   timestamptz,
  active     boolean not null default true,
  created_at timestamptz not null default now(),
  check ((kind = 'paper') = (roll_m is not null))
);
create unique index if not exists stock_items_name_key on public.stock_items (kind, lower(name), lower(variant));

create table if not exists public.stock_moves (
  id          bigint generated always as identity primary key,
  item_id     bigint not null references public.stock_items(id),
  type        text not null check (type in ('count', 'receive', 'issue', 'void')),
  qty         numeric(12,2) not null,
  balance     numeric(12,2) not null check (balance >= 0),
  rolls       int check (rolls > 0),
  job_id      uuid references public.jobs(id),
  reason      text check (char_length(reason) <= 120),
  supplier_id bigint references public.vendors(id),
  note        text check (char_length(note) <= 300),
  void_of     bigint unique references public.stock_moves(id),
  by          uuid references auth.users(id),
  at          timestamptz not null default now()
);
create index if not exists stock_moves_item_idx on public.stock_moves (item_id, id desc);
create index if not exists stock_moves_job_idx on public.stock_moves (job_id) where job_id is not null;
create index if not exists stock_moves_supplier_idx on public.stock_moves (supplier_id) where supplier_id is not null;
create index if not exists stock_moves_by_idx on public.stock_moves (by);

create table if not exists public.stock_costs (
  move_id    bigint primary key references public.stock_moves(id),
  unit_price numeric(12,2) not null check (unit_price >= 0)
);

create or replace function private.stock_no_change() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception 'รายการสต็อกแก้หรือลบไม่ได้ · บันทึกผิดให้กด "ยกเลิกรายการ"' using errcode = '42501';
end $$;
drop trigger if exists stock_moves_no_change on public.stock_moves;
create trigger stock_moves_no_change before update or delete on public.stock_moves
  for each row execute function private.stock_no_change();
drop trigger if exists stock_costs_no_change on public.stock_costs;
create trigger stock_costs_no_change before update or delete on public.stock_costs
  for each row execute function private.stock_no_change();

alter table public.stock_items enable row level security;
alter table public.stock_moves enable row level security;
alter table public.stock_costs enable row level security;
drop policy if exists stock_items_read on public.stock_items;
create policy stock_items_read on public.stock_items for select to authenticated using ((select private.stock_reader()));
drop policy if exists stock_moves_read on public.stock_moves;
create policy stock_moves_read on public.stock_moves for select to authenticated using ((select private.stock_reader()));
drop policy if exists stock_costs_read on public.stock_costs;
create policy stock_costs_read on public.stock_costs for select to authenticated
  using (coalesce((select private.my_role()) in ('owner', 'manager', 'admin'), false));
revoke all on public.stock_items, public.stock_moves, public.stock_costs from anon, authenticated;
grant select on public.stock_items, public.stock_moves, public.stock_costs to authenticated;

do $$
declare t text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach t in array array['stock_items', 'stock_moves'] loop
      if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
        execute format('alter publication supabase_realtime add table public.%I', t);
      end if;
    end loop;
  end if;
end $$;

alter table public.inbox_messages drop constraint inbox_messages_kind_check;
alter table public.inbox_messages add constraint inbox_messages_kind_check check (kind in (
  'hold', 'delay_report', 'rework', 'sewing_issue', 'machine_broken',
  'sample_failed', 'sla_over', 'film_late', 'materials_late', 'due_soon',
  'mockup_pending', 'mockup_returned', 'mockup_approved', 'job_cancelled', 'spec_revised',
  'first_piece_pending', 'first_piece_late', 'first_piece_rejected', 'stock_low', 'stock_out'
));
insert into public.inbox_settings (kind, enabled) values ('stock_low', true), ('stock_out', true) on conflict (kind) do nothing;

create or replace function private.stock_num(p numeric) returns text
language sql immutable set search_path = '' as $$
  select rtrim(rtrim(to_char(p, 'FM999,999,999,990.00'), '0'), '.')
$$;

create or replace function private.stock_unit(p_kind text) returns text
language sql immutable set search_path = '' as $$
  select case p_kind when 'fabric' then 'หลา' else 'เมตร' end
$$;

create or replace function private.stock_label(i public.stock_items) returns text
language sql immutable set search_path = '' as $$
  select i.name || case when i.variant <> '' then ' · ' || i.variant else '' end
$$;

create or replace function private.stock_qty(p numeric, p_what text) returns numeric
language plpgsql immutable set search_path = '' as $$
begin
  if p is null or p <= 0 then raise exception 'ใส่จำนวน%มากกว่า 0', p_what using errcode = '23514'; end if;
  if p > 9999999 then raise exception 'จำนวน%มากเกินไป · ตรวจตัวเลขอีกครั้ง', p_what using errcode = '23514'; end if;
  if round(p, 2) <> p then raise exception 'จำนวน%ใส่ทศนิยมได้ไม่เกิน 2 ตำแหน่ง', p_what using errcode = '23514'; end if;
  return p;
end $$;

create or replace function private.stock_lock(p_item bigint) returns public.stock_items
language plpgsql security definer set search_path = '' as $$
declare i public.stock_items;
begin
  select * into i from public.stock_items where id = p_item for update;
  if not found then raise exception 'ไม่พบรายการนี้ในสต็อก · โหลดหน้าใหม่' using errcode = 'P0002'; end if;
  return i;
end $$;

-- เตือนครั้งเดียวตอนลงถึงจุดสั่งซื้อหรือหมด · รายการแรกของรายการนั้น (นับตั้งต้น) ต่ำอยู่แล้วก็เตือน
create or replace function private.stock_alert(p_item bigint, p_before numeric, p_key text, p_first boolean default false) returns void
language plpgsql security definer set search_path = '' as $$
declare i public.stock_items; v_unit text;
begin
  select * into i from public.stock_items where id = p_item;
  v_unit := private.stock_unit(i.kind);
  if i.on_hand = 0 and (p_before > 0 or p_first) then
    perform private.inbox_emit('stock_out', null, 'stock:' || i.id || ':' || p_key,
      'หมดสต็อก: ' || private.stock_label(i),
      format('เหลือ 0 %s · สั่งของเพิ่ม แล้วบันทึกรับเข้าที่หน้าสต็อก', v_unit),
      array['admin', 'production', 'manager']);
  elsif i.reorder_at > 0 and i.on_hand <= i.reorder_at and (p_before > i.reorder_at or p_first) then
    perform private.inbox_emit('stock_low', null, 'stock:' || i.id || ':' || p_key,
      'ใกล้หมด: ' || private.stock_label(i),
      format('เหลือ %s %s · จุดสั่งซื้อ %s %s · สั่งของเพิ่ม แล้วบันทึกรับเข้าที่หน้าสต็อก',
        private.stock_num(i.on_hand), v_unit, private.stock_num(i.reorder_at), v_unit),
      array['admin', 'production', 'manager']);
  end if;
end $$;

create or replace function private.stock_apply(i public.stock_items, p_type text, p_qty numeric, p_rolls int, p_job uuid,
  p_reason text, p_supplier bigint, p_note text, p_void_of bigint) returns bigint
language plpgsql security definer set search_path = '' as $$
declare v_id bigint; v_balance numeric := i.on_hand + p_qty;
begin
  insert into public.stock_moves (item_id, type, qty, balance, rolls, job_id, reason, supplier_id, note, void_of, by)
  values (i.id, p_type, p_qty, v_balance, p_rolls, p_job, nullif(btrim(p_reason), ''), p_supplier,
          nullif(btrim(p_note), ''), p_void_of, auth.uid())
  returning id into v_id;
  update public.stock_items set on_hand = v_balance, moved_at = now(),
    counted_at = case when p_type = 'count' then now() else counted_at end
  where id = i.id;
  perform private.stock_alert(i.id, i.on_hand, v_id::text, i.moved_at is null);
  return v_id;
end $$;

revoke all on function private.stock_num(numeric), private.stock_unit(text), private.stock_label(public.stock_items),
  private.stock_qty(numeric, text), private.stock_lock(bigint), private.stock_alert(bigint, numeric, text, boolean),
  private.stock_apply(public.stock_items, text, numeric, int, uuid, text, bigint, text, bigint) from public, anon, authenticated;

create or replace function public.save_stock_item(p_id bigint, p_kind text, p_name text, p_variant text default '',
  p_roll_m numeric default null, p_reorder_at numeric default 0, p_active boolean default true) returns bigint
language plpgsql security definer set search_path = '' as $$
declare i public.stock_items; v_id bigint; v_name text := btrim(coalesce(p_name, '')); v_variant text := btrim(coalesce(p_variant, ''));
  v_roll numeric;
begin
  perform private.require_role('admin', 'production');
  if p_kind is null or p_kind not in ('paper', 'fabric') then
    raise exception 'เลือกชนิดของ: กระดาษ หรือ ผ้า' using errcode = '23514';
  end if;
  if v_name = '' then
    raise exception '%', case p_kind when 'fabric' then 'ใส่ชื่อผ้า เช่น ไมโครเรียบ' else 'ใส่ชื่อกระดาษ เช่น กระดาษซับลิเมชั่น 100 แกรม' end using errcode = '23514';
  end if;
  if char_length(v_name) > 80 then raise exception 'ชื่อยาวเกิน 80 ตัวอักษร · ย่อให้สั้นลง' using errcode = '23514'; end if;
  if char_length(v_variant) > 40 then
    raise exception '%ยาวเกิน 40 ตัวอักษร', case p_kind when 'fabric' then 'สี' else 'หน้ากว้าง' end using errcode = '23514';
  end if;
  if p_kind = 'paper' then
    v_roll := private.stock_qty(p_roll_m, 'เมตรต่อม้วน ');
    if v_roll > 100000 then raise exception 'ความยาวต่อม้วนมากเกินไป · ตรวจตัวเลขอีกครั้ง' using errcode = '23514'; end if;
  end if;
  if p_reorder_at is null or p_reorder_at < 0 then raise exception 'จุดสั่งซื้อต้องเป็น 0 ขึ้นไป (0 = ไม่เตือน)' using errcode = '23514'; end if;
  if p_reorder_at > 9999999 or round(p_reorder_at, 2) <> p_reorder_at then
    raise exception 'จุดสั่งซื้อไม่ถูกต้อง · ใส่ตัวเลข ทศนิยมไม่เกิน 2 ตำแหน่ง' using errcode = '23514';
  end if;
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
  if char_length(btrim(coalesce(p_note, ''))) > 300 then raise exception 'หมายเหตุยาวเกิน 300 ตัวอักษร' using errcode = '23514'; end if;
  return private.stock_apply(i, 'count', p_qty - i.on_hand, null, null, null, null, p_note, null);
end $$;

-- กระดาษรับเป็นม้วน (เมตร = ม้วน × เมตรต่อม้วน) ราคาต่อม้วน · ผ้ารับเป็นหลา ราคาต่อหลา
create or replace function public.receive_stock(p_item bigint, p_qty numeric, p_rolls int, p_supplier text,
  p_unit_price numeric, p_note text default null) returns bigint
language plpgsql security definer set search_path = '' as $$
declare i public.stock_items; v_qty numeric; v_supplier bigint; v_name text := btrim(coalesce(p_supplier, '')); v_id bigint;
begin
  perform private.require_role('admin');
  i := private.stock_lock(p_item);
  if not i.active then raise exception 'รายการนี้ปิดใช้แล้ว · เปิดใช้ก่อนรับเข้า' using errcode = 'P0001'; end if;
  if i.kind = 'paper' then
    if p_rolls is null or p_rolls <= 0 then raise exception 'ใส่จำนวนม้วนที่รับ (1 ขึ้นไป)' using errcode = '23514'; end if;
    if p_rolls > 10000 then raise exception 'จำนวนม้วนมากเกินไป · ตรวจตัวเลขอีกครั้ง' using errcode = '23514'; end if;
    v_qty := p_rolls * i.roll_m;
  else
    if p_rolls is not null then raise exception 'ผ้ารับเป็นหลา ไม่ใช่ม้วน' using errcode = '23514'; end if;
    v_qty := private.stock_qty(p_qty, 'หลาที่รับ ');
  end if;
  if i.on_hand + v_qty > 9999999 then raise exception 'ยอดคงเหลือจะมากเกินไป · ตรวจตัวเลขอีกครั้ง' using errcode = '23514'; end if;
  if v_name = '' then raise exception 'ใส่ชื่อร้านที่ซื้อ' using errcode = '23514'; end if;
  if char_length(v_name) > 100 then raise exception 'ชื่อร้านยาวเกิน 100 ตัวอักษร' using errcode = '23514'; end if;
  if p_unit_price is null or p_unit_price < 0 or p_unit_price > 9999999 or round(p_unit_price, 2) <> p_unit_price then
    raise exception 'ใส่ราคาต่อ% (บาท · ทศนิยมไม่เกิน 2 ตำแหน่ง)', case i.kind when 'paper' then 'ม้วน' else 'หลา' end using errcode = '23514';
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
  v_id := private.stock_apply(i, 'receive', v_qty, case when i.kind = 'paper' then p_rolls end, null, null, v_supplier, p_note, null);
  insert into public.stock_costs (move_id, unit_price) values (v_id, p_unit_price);
  return v_id;
end $$;

create or replace function public.issue_stock(p_item bigint, p_qty numeric, p_job uuid default null, p_reason text default null,
  p_note text default null) returns bigint
language plpgsql security definer set search_path = '' as $$
declare i public.stock_items; j public.jobs; v_qty numeric; v_id bigint; v_reason text := btrim(coalesce(p_reason, ''));
begin
  perform private.require_role('admin', 'production');
  i := private.stock_lock(p_item);
  if not i.active then raise exception 'รายการนี้ปิดใช้แล้ว' using errcode = 'P0001'; end if;
  v_qty := private.stock_qty(p_qty, case i.kind when 'paper' then 'เมตรที่เบิก ' else 'หลาที่เบิก ' end);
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

-- นับสต็อกหลังรายการนี้แล้ว = ยอดถูกแก้ไปแล้ว ยกเลิกซ้ำจะหักสองครั้ง
create or replace function public.void_stock_move(p_move bigint, p_reason text) returns bigint
language plpgsql security definer set search_path = '' as $$
declare m public.stock_moves; i public.stock_items; j public.jobs; v_id bigint; v_reason text := btrim(coalesce(p_reason, ''));
begin
  perform private.require_role('admin', 'production');
  select * into m from public.stock_moves where id = p_move;
  if not found then raise exception 'ไม่พบรายการนี้ · โหลดหน้าใหม่' using errcode = 'P0002'; end if;
  if m.type = 'count' then raise exception 'การนับยกเลิกไม่ได้ · นับใหม่อีกครั้งแทน' using errcode = 'P0001'; end if;
  if m.type = 'void' then raise exception 'รายการนี้เป็นการยกเลิกอยู่แล้ว' using errcode = 'P0001'; end if;
  if m.type = 'receive' then perform private.require_role('admin'); end if;
  if v_reason = '' then raise exception 'ใส่เหตุผลที่ยกเลิก เช่น ใส่จำนวนผิด' using errcode = '23514'; end if;
  if char_length(v_reason) > 120 then raise exception 'เหตุผลยาวเกิน 120 ตัวอักษร' using errcode = '23514'; end if;
  i := private.stock_lock(m.item_id);
  if not i.active then raise exception 'รายการนี้ปิดใช้แล้ว · เปิดใช้ก่อนยกเลิกรายการ' using errcode = 'P0001'; end if;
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
    perform private.log(m.job_id, 'stock_issue_voided', j.phase, null, jsonb_build_object('move_id', p_move,
      'item', private.stock_label(i), 'qty', m.qty * -1, 'unit', private.stock_unit(i.kind), 'reason', v_reason));
  end if;
  return v_id;
end $$;

revoke all on function public.save_stock_item(bigint, text, text, text, numeric, numeric, boolean),
  public.count_stock(bigint, numeric, text), public.receive_stock(bigint, numeric, int, text, numeric, text),
  public.issue_stock(bigint, numeric, uuid, text, text), public.void_stock_move(bigint, text) from public, anon;
grant execute on function public.save_stock_item(bigint, text, text, text, numeric, numeric, boolean),
  public.count_stock(bigint, numeric, text), public.receive_stock(bigint, numeric, int, text, numeric, text),
  public.issue_stock(bigint, numeric, uuid, text, text), public.void_stock_move(bigint, text) to authenticated;

-- เหมือน 20261118000001 เพิ่ม: เบิกวัตถุดิบแก้ที่หน้าสต็อก (ยกเลิกรายการ) ไม่ใช่แจ้งว่ากดผิด
create or replace function public.correct_event(p_job uuid, p_event_id bigint, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare e public.events;
begin
  perform private.require_role('supervisor');
  perform 1 from public.jobs where id = p_job for update;
  if not found then raise exception 'ไม่พบงานนี้' using errcode = 'P0002'; end if;
  select * into e from public.events where id = p_event_id and job_id = p_job;
  if not found then raise exception 'ไม่พบรายการที่ต้องการแก้' using errcode = 'P0002'; end if;
  if e.type in ('stock_issued', 'stock_issue_voided') then
    raise exception 'รายการเบิกวัตถุดิบแก้ที่หน้าสต็อก · กด "ยกเลิกรายการ" ในแท็บประวัติ' using errcode = 'P0001';
  end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'ต้องระบุเหตุผลการแก้ไข' using errcode = '23514'; end if;
  perform private.log(p_job, 'correction', e.phase, e.station_code,
    jsonb_build_object('event_id', p_event_id, 'event_type', e.type, 'reason', trim(p_reason)));
end $$;
