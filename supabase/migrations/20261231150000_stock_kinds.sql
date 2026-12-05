-- สต็อก: ชนิดของอยู่ในตาราง stock_kinds (แอดมินเพิ่มชนิด/หน่วยเองได้) · สั่งแล้วรอของ · ฝ่ายผลิต/QC รับของได้ แอดมินใส่ราคา+ร้านทีหลัง
-- รายงานส่วนต่างตอนนับ (stock_count_diff) · save_stock_item / receive_stock / void_stock_move คัดลอกจาก 20261231140000 / 20261231130000

create sequence if not exists private.stock_kind_no;

create table if not exists public.stock_kinds (
  code          text primary key check (code ~ '^[a-z][a-z0-9_]{1,29}$'),
  name          text not null check (btrim(name) <> '' and char_length(name) <= 40),
  short         text check (btrim(short) <> '' and char_length(short) <= 12),
  unit          text not null check (btrim(unit) <> '' and char_length(unit) <= 12),
  pack_unit     text check (btrim(pack_unit) <> '' and char_length(pack_unit) <= 12),
  whole         boolean not null default false,
  variant_label text not null default 'ขนาด' check (btrim(variant_label) <> '' and char_length(variant_label) <= 20),
  built_in      boolean not null default false,
  active        boolean not null default true,
  sort          int not null default 100,
  created_at    timestamptz not null default now()
);
create unique index if not exists stock_kinds_name_key on public.stock_kinds (lower(name));
insert into public.stock_kinds (code, name, short, unit, pack_unit, whole, variant_label, built_in, sort) values
  ('fabric', 'ผ้า', null, 'หลา', null, false, 'สี', true, 1),
  ('paper', 'กระดาษซับลิเมชั่น', 'กระดาษ', 'เมตร', 'ม้วน', false, 'หน้ากว้าง', true, 2),
  ('bag', 'ถุงแพ็ค', null, 'ใบ', 'แพ็ค', true, 'ขนาด', true, 3),
  ('sack', 'ถุงกระสอบ', 'กระสอบ', 'ใบ', null, true, 'ขนาด', true, 4)
on conflict (code) do nothing;

alter table public.stock_kinds enable row level security;
drop policy if exists stock_kinds_read on public.stock_kinds;
create policy stock_kinds_read on public.stock_kinds for select to authenticated using ((select private.stock_reader()));
revoke all on public.stock_kinds from anon, authenticated;
grant select on public.stock_kinds to authenticated;

alter table public.stock_items drop constraint if exists stock_items_kind_check;
alter table public.stock_items drop constraint if exists stock_items_pack_check;
alter table public.stock_items drop constraint if exists stock_items_kind_fkey;
alter table public.stock_items add constraint stock_items_kind_fkey foreign key (kind) references public.stock_kinds(code);

alter table public.stock_items add column if not exists ordered_at timestamptz;
alter table public.stock_items add column if not exists order_eta date;
alter table public.stock_items add column if not exists order_note text check (char_length(order_note) <= 120);
alter table public.stock_items add column if not exists ordered_by uuid references auth.users(id);
create index if not exists stock_items_ordered_by_idx on public.stock_items (ordered_by) where ordered_by is not null;

alter table public.stock_costs add column if not exists supplier_id bigint references public.vendors(id);
alter table public.stock_costs add column if not exists priced_by uuid references auth.users(id);
alter table public.stock_costs add column if not exists priced_at timestamptz;
create index if not exists stock_costs_supplier_idx on public.stock_costs (supplier_id) where supplier_id is not null;
create index if not exists stock_costs_priced_by_idx on public.stock_costs (priced_by) where priced_by is not null;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'stock_kinds') then
    alter publication supabase_realtime add table public.stock_kinds;
  end if;
end $$;

create or replace function private.stock_unit(p_kind text) returns text
language sql stable set search_path = '' as $$
  select coalesce((select k.unit from public.stock_kinds k where k.code = p_kind), '')
$$;

create or replace function private.stock_pack_unit(p_kind text) returns text
language sql stable set search_path = '' as $$
  select k.pack_unit from public.stock_kinds k where k.code = p_kind
$$;

create or replace function private.stock_whole(p_kind text, p numeric, p_what text) returns void
language plpgsql stable set search_path = '' as $$
declare k public.stock_kinds;
begin
  select * into k from public.stock_kinds where code = p_kind;
  if coalesce(k.whole, false) and p is not null and p <> trunc(p) then
    raise exception '%ต้องเป็นจำนวนเต็ม (นับเป็น%)', p_what, k.unit using errcode = '23514';
  end if;
end $$;

create or replace function private.stock_supplier(p_name text) returns bigint
language plpgsql security definer set search_path = '' as $$
declare v_id bigint;
begin
  -- บริษัทรับงานภายนอกที่ปิดไว้ใช้ชื่อซ้ำได้ แต่ไม่เปิดกลับเข้ารายการส่งออก
  select id into v_id from public.vendors where lower(name) = lower(p_name) order by active desc, id limit 1;
  if v_id is null then
    insert into public.vendors (name, kind) values (p_name, 'supplier')
    on conflict (name) do update set kind = public.vendors.kind
    returning id into v_id;
  else
    update public.vendors set active = true where id = v_id and not active and kind = 'supplier';
  end if;
  return v_id;
end $$;

-- ราคาเฉลี่ยต่อหน่วยนับ = ราคาที่จ่ายทั้งหมด ÷ จำนวนที่รับ · ไม่นับรับเข้าที่ยกเลิกหรือยังไม่มีราคา
create or replace function private.stock_avg_cost() returns table (item_id bigint, per_unit numeric)
language sql stable security definer set search_path = '' as $$
  select m.item_id, sum(c.unit_price * coalesce(m.rolls, m.qty)) / nullif(sum(m.qty), 0)
  from public.stock_moves m join public.stock_costs c on c.move_id = m.id
  where m.type = 'receive' and not exists (select 1 from public.stock_moves v where v.void_of = m.id)
  group by m.item_id
$$;

revoke all on function private.stock_unit(text), private.stock_pack_unit(text), private.stock_whole(text, numeric, text),
  private.stock_supplier(text), private.stock_avg_cost() from public, anon, authenticated;

create or replace function public.save_stock_kind(p_code text, p_name text, p_unit text, p_pack_unit text default null,
  p_whole boolean default false, p_variant_label text default 'ขนาด', p_active boolean default true) returns text
language plpgsql security definer set search_path = '' as $$
declare k public.stock_kinds; v_code text; v_used int;
  v_name text := btrim(coalesce(p_name, '')); v_unit text := btrim(coalesce(p_unit, ''));
  v_pack text := nullif(btrim(coalesce(p_pack_unit, '')), ''); v_label text := coalesce(nullif(btrim(coalesce(p_variant_label, '')), ''), 'ขนาด');
  v_whole boolean := coalesce(p_whole, false); v_active boolean := coalesce(p_active, true);
begin
  perform private.require_role('admin');
  if v_name = '' then raise exception 'ใส่ชื่อชนิดของ เช่น หมึก เทปกาว' using errcode = '23514'; end if;
  if char_length(v_name) > 40 then raise exception 'ชื่อชนิดยาวเกิน 40 ตัวอักษร' using errcode = '23514'; end if;
  if v_unit = '' then raise exception 'ใส่หน่วยที่นับ เช่น ขวด ชิ้น กิโลกรัม' using errcode = '23514'; end if;
  if char_length(v_unit) > 12 or char_length(v_pack) > 12 then raise exception 'ชื่อหน่วยยาวเกิน 12 ตัวอักษร' using errcode = '23514'; end if;
  if lower(v_pack) = lower(v_unit) then
    raise exception 'หน่วยที่รับเข้าต้องต่างจากหน่วยที่นับ · ถ้ารับเป็นหน่วยเดียวกัน ให้เว้นช่องนี้ว่าง' using errcode = '23514';
  end if;
  if char_length(v_label) > 20 then raise exception 'ชื่อช่องแยกรายการยาวเกิน 20 ตัวอักษร' using errcode = '23514'; end if;
  if exists (select 1 from public.stock_kinds where lower(name) = lower(v_name) and code is distinct from p_code) then
    raise exception 'มีชนิด "%" แล้ว · ใช้ชื่ออื่น', v_name using errcode = '23505';
  end if;
  if p_code is null then
    if not v_active then raise exception 'ชนิดใหม่ต้องเปิดใช้' using errcode = '23514'; end if;
    if (select count(*) from public.stock_kinds where active) >= 12 then
      raise exception 'เปิดใช้ได้สูงสุด 12 ชนิด · ปิดใช้ชนิดที่ไม่ใช้ก่อน' using errcode = 'P0001';
    end if;
    v_code := 'k' || nextval('private.stock_kind_no');
    begin
      insert into public.stock_kinds (code, name, unit, pack_unit, whole, variant_label) values (v_code, v_name, v_unit, v_pack, v_whole, v_label);
    exception when unique_violation then
      raise exception 'มีชนิด "%" แล้ว · โหลดหน้าใหม่', v_name using errcode = '23505';
    end;
    return v_code;
  end if;
  select * into k from public.stock_kinds where code = p_code for update;
  if not found then raise exception 'ไม่พบชนิดนี้ · โหลดหน้าใหม่' using errcode = 'P0002'; end if;
  if k.built_in then raise exception 'ชนิดตั้งต้นของระบบ (%) แก้ไม่ได้', k.name using errcode = 'P0001'; end if;
  select count(*) into v_used from public.stock_items where kind = p_code;
  if v_used > 0 and (v_unit <> k.unit or v_pack is distinct from k.pack_unit or v_whole <> k.whole) then
    raise exception 'ชนิดนี้มีรายการแล้ว % รายการ · เปลี่ยนหน่วยไม่ได้ · ถ้าหน่วยผิดให้เพิ่มเป็นชนิดใหม่', v_used using errcode = 'P0001';
  end if;
  if not v_active and exists (select 1 from public.stock_items where kind = p_code and active) then
    raise exception 'ยังมีรายการที่เปิดใช้ในชนิดนี้ · ปิดใช้ทุกรายการก่อน' using errcode = 'P0001';
  end if;
  if v_active and not k.active and (select count(*) from public.stock_kinds where active) >= 12 then
    raise exception 'เปิดใช้ได้สูงสุด 12 ชนิด · ปิดใช้ชนิดที่ไม่ใช้ก่อน' using errcode = 'P0001';
  end if;
  begin
    update public.stock_kinds set name = v_name, unit = v_unit, pack_unit = v_pack, whole = v_whole, variant_label = v_label, active = v_active
    where code = p_code;
  exception when unique_violation then
    raise exception 'มีชนิด "%" แล้ว · ใช้ชื่ออื่น', v_name using errcode = '23505';
  end;
  return p_code;
end $$;

create or replace function public.save_stock_item(p_id bigint, p_kind text, p_name text, p_variant text default '',
  p_roll_m numeric default null, p_reorder_at numeric default 0, p_active boolean default true) returns bigint
language plpgsql security definer set search_path = '' as $$
declare i public.stock_items; k public.stock_kinds; v_id bigint; v_name text := btrim(coalesce(p_name, '')); v_variant text := btrim(coalesce(p_variant, ''));
  v_roll numeric;
begin
  perform private.require_role('admin', 'production');
  select * into k from public.stock_kinds where code = p_kind;
  if not found then
    raise exception 'เลือกชนิดของ: %', (select string_agg(coalesce(short, name), ' · ' order by sort, created_at) from public.stock_kinds where active)
      using errcode = '23514';
  end if;
  if v_name = '' then
    raise exception '%', case p_kind when 'fabric' then 'ใส่ชื่อผ้า เช่น ไมโครเรียบ' when 'bag' then 'ใส่ชื่อถุง เช่น ถุงแพ็ค 1:1'
      when 'sack' then 'ใส่ชื่อกระสอบ เช่น ถุงกระสอบ' when 'paper' then 'ใส่ชื่อกระดาษ เช่น กระดาษซับลิเมชั่น 100 แกรม' else 'ใส่ชื่อ' || k.name end
      using errcode = '23514';
  end if;
  if char_length(v_name) > 80 then raise exception 'ชื่อยาวเกิน 80 ตัวอักษร · ย่อให้สั้นลง' using errcode = '23514'; end if;
  if char_length(v_variant) > 40 then raise exception '%ยาวเกิน 40 ตัวอักษร', k.variant_label using errcode = '23514'; end if;
  if k.pack_unit is not null then
    v_roll := private.stock_qty(p_roll_m, k.unit || 'ต่อ' || k.pack_unit || ' ');
    if k.whole and (v_roll <> trunc(v_roll) or v_roll > 100000) then
      raise exception 'จำนวน%ต่อ%ต้องเป็นจำนวนเต็ม ไม่เกิน 100,000', k.unit, k.pack_unit using errcode = '23514';
    end if;
    if v_roll > 100000 then raise exception 'จำนวน%ต่อ%มากเกินไป · ตรวจตัวเลขอีกครั้ง', k.unit, k.pack_unit using errcode = '23514'; end if;
  end if;
  if p_reorder_at is null or p_reorder_at < 0 then raise exception 'จุดสั่งซื้อต้องเป็น 0 ขึ้นไป (0 = ไม่เตือน)' using errcode = '23514'; end if;
  if p_reorder_at > 9999999 or round(p_reorder_at, 2) <> p_reorder_at then
    raise exception 'จุดสั่งซื้อไม่ถูกต้อง · ใส่ตัวเลข ทศนิยมไม่เกิน 2 ตำแหน่ง' using errcode = '23514';
  end if;
  perform private.stock_whole(p_kind, p_reorder_at, 'จุดสั่งซื้อ');
  if exists (select 1 from public.stock_items s where s.kind = p_kind and lower(s.name) = lower(v_name)
               and lower(s.variant) = lower(v_variant) and s.id is distinct from p_id) then
    raise exception 'มี "%" ในสต็อกแล้ว · เลือกรายการเดิม หรือเปิดใช้อีกครั้ง', v_name || case when v_variant <> '' then ' · ' || v_variant else '' end
      using errcode = '23505';
  end if;
  if p_id is null then
    if not coalesce(p_active, true) then raise exception 'รายการใหม่ต้องเปิดใช้' using errcode = '23514'; end if;
    if not k.active then raise exception 'ชนิด "%" ปิดใช้แล้ว · ให้แอดมินเปิดใช้ชนิดก่อน', k.name using errcode = 'P0001'; end if;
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
    raise exception 'ยังมีของเหลือ % % · นับสต็อกเป็น 0 ก่อนปิดใช้', private.stock_num(i.on_hand), k.unit using errcode = 'P0001';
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

create or replace function public.receive_stock(p_item bigint, p_qty numeric, p_rolls int, p_supplier text,
  p_unit_price numeric, p_note text default null) returns bigint
language plpgsql security definer set search_path = '' as $$
declare i public.stock_items; k public.stock_kinds; v_qty numeric; v_supplier bigint; v_name text := btrim(coalesce(p_supplier, '')); v_id bigint;
  v_admin boolean;
begin
  perform private.require_stock_role('admin', 'production', 'qc');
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
  return v_id;
end $$;

create or replace function public.set_stock_cost(p_move bigint, p_unit_price numeric, p_supplier text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare m public.stock_moves; i public.stock_items; v_name text := btrim(coalesce(p_supplier, '')); v_supplier bigint;
begin
  perform private.require_role('admin');
  select * into m from public.stock_moves where id = p_move;
  if not found then raise exception 'ไม่พบรายการนี้ · โหลดหน้าใหม่' using errcode = 'P0002'; end if;
  if m.type <> 'receive' then raise exception 'ใส่ราคาได้เฉพาะรายการรับเข้า' using errcode = 'P0001'; end if;
  i := private.stock_lock(m.item_id);
  if exists (select 1 from public.stock_moves where void_of = p_move) then
    raise exception 'รายการรับเข้านี้ถูกยกเลิกแล้ว · ไม่ต้องใส่ราคา' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.stock_costs where move_id = p_move) then
    raise exception 'รายการนี้มีราคาแล้ว · ถ้าราคาผิด ให้ยกเลิกรายการรับเข้าแล้วรับใหม่' using errcode = 'P0001';
  end if;
  if p_unit_price is null or p_unit_price < 0 or p_unit_price > 9999999 or round(p_unit_price, 2) <> p_unit_price then
    raise exception 'ใส่ราคาต่อ% (บาท · ทศนิยมไม่เกิน 2 ตำแหน่ง)', coalesce(private.stock_pack_unit(i.kind), private.stock_unit(i.kind)) using errcode = '23514';
  end if;
  if m.supplier_id is null then
    if v_name = '' then raise exception 'ใส่ชื่อร้านที่ซื้อ' using errcode = '23514'; end if;
    if char_length(v_name) > 100 then raise exception 'ชื่อร้านยาวเกิน 100 ตัวอักษร' using errcode = '23514'; end if;
    v_supplier := private.stock_supplier(v_name);
  end if;
  insert into public.stock_costs (move_id, unit_price, supplier_id, priced_by, priced_at) values (p_move, p_unit_price, v_supplier, auth.uid(), now());
end $$;

create or replace function public.stock_unpriced() returns table (move_id bigint, item_id bigint, qty numeric, rolls int, supplied boolean, by uuid, at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  -- ฝ่ายผลิต/QC ต้องรู้ว่ารับเข้าไหนยังไม่มีราคา (ยกเลิกเองได้) · ไม่มีตัวเลขราคาในผลลัพธ์
  perform private.require_stock_role('admin', 'manager', 'production', 'qc');
  return query
  select m.id, m.item_id, m.qty, m.rolls, m.supplier_id is not null, m.by, m.at
  from public.stock_moves m
  where m.type = 'receive' and not exists (select 1 from public.stock_costs c where c.move_id = m.id)
    and not exists (select 1 from public.stock_moves v where v.void_of = m.id)
  order by m.id;
end $$;

create or replace function public.mark_stock_ordered(p_item bigint, p_eta date, p_note text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare i public.stock_items; v_today date := (now() at time zone 'Asia/Bangkok')::date;
begin
  perform private.require_role('admin');
  i := private.stock_lock(p_item);
  if not i.active then raise exception 'รายการนี้ปิดใช้แล้ว' using errcode = 'P0001'; end if;
  if p_eta is null then raise exception 'ใส่วันที่คาดว่าของจะถึง' using errcode = '23514'; end if;
  if p_eta < v_today or p_eta > v_today + 365 then
    raise exception 'วันที่คาดว่าของจะถึงต้องเป็นวันนี้ถึงภายใน 1 ปี' using errcode = '23514';
  end if;
  if char_length(btrim(coalesce(p_note, ''))) > 120 then raise exception 'หมายเหตุยาวเกิน 120 ตัวอักษร' using errcode = '23514'; end if;
  update public.stock_items set ordered_at = now(), order_eta = p_eta, order_note = nullif(btrim(p_note), ''), ordered_by = auth.uid()
  where id = p_item;
end $$;

create or replace function public.cancel_stock_order(p_item bigint) returns void
language plpgsql security definer set search_path = '' as $$
declare i public.stock_items;
begin
  perform private.require_role('admin');
  i := private.stock_lock(p_item);
  if i.ordered_at is null then raise exception 'รายการนี้ไม่ได้บันทึกว่าสั่งแล้ว · โหลดหน้าใหม่' using errcode = 'P0001'; end if;
  update public.stock_items set ordered_at = null, order_eta = null, order_note = null, ordered_by = null where id = p_item;
end $$;

-- นับแล้วยอดลด = ของถูกใช้โดยไม่ได้เบิก · การนับครั้งแรกของรายการ (ยอดตั้งต้น) ไม่นับเป็นส่วนต่าง
create or replace function public.stock_count_diff(p_from date, p_to date)
returns table (month date, item_id bigint, item text, kind text, unit text, counts int, lost numeric, found numeric,
  unit_cost numeric, lost_cost numeric)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  perform private.require_role('admin', 'manager');
  if p_from is null or p_to is null then raise exception 'เลือกช่วงวันที่' using errcode = '23514'; end if;
  if p_to < p_from then raise exception 'วันที่สิ้นสุดต้องไม่ก่อนวันเริ่ม' using errcode = '23514'; end if;
  return query
  with first_move as (
    select m.item_id, min(m.id) as id from public.stock_moves m group by m.item_id
  ), diffs as (
    select date_trunc('month', m.at at time zone 'Asia/Bangkok')::date as month, m.item_id, count(*)::int as counts,
      sum(greatest(-m.qty, 0)) as lost, sum(greatest(m.qty, 0)) as found
    from public.stock_moves m join first_move f on f.item_id = m.item_id
    where m.type = 'count' and m.id <> f.id and (m.at at time zone 'Asia/Bangkok')::date between p_from and p_to
    group by 1, 2
  )
  select d.month, s.id, private.stock_label(s), s.kind, private.stock_unit(s.kind), d.counts, d.lost, d.found,
    round(c.per_unit, 4), round(d.lost * c.per_unit, 2)
  from diffs d
  join public.stock_items s on s.id = d.item_id
  left join private.stock_avg_cost() c on c.item_id = d.item_id
  order by d.month desc, round(d.lost * c.per_unit, 2) desc nulls last, d.lost desc, private.stock_label(s);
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
  if m.type <> 'receive' then perform private.require_stock_role('production', 'qc'); end if;
  if v_reason = '' then raise exception 'ใส่เหตุผลที่ยกเลิก เช่น ใส่จำนวนผิด' using errcode = '23514'; end if;
  if char_length(v_reason) > 120 then raise exception 'เหตุผลยาวเกิน 120 ตัวอักษร' using errcode = '23514'; end if;
  i := private.stock_lock(m.item_id);
  -- รับเข้าที่แอดมินใส่ราคาแล้วให้แอดมินยกเลิก · ยังไม่มีราคา คนรับของยกเลิกเองได้
  if m.type = 'receive' and private.my_role() not in ('admin', 'owner') and exists (select 1 from public.stock_costs where move_id = p_move) then
    raise exception 'แอดมินใส่ราคารายการนี้แล้ว · ให้แอดมินเป็นคนยกเลิก' using errcode = '42501';
  end if;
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

revoke all on function public.save_stock_kind(text, text, text, text, boolean, text, boolean), public.set_stock_cost(bigint, numeric, text),
  public.stock_unpriced(), public.mark_stock_ordered(bigint, date, text), public.cancel_stock_order(bigint),
  public.stock_count_diff(date, date) from public, anon;
grant execute on function public.save_stock_kind(text, text, text, text, boolean, text, boolean), public.set_stock_cost(bigint, numeric, text),
  public.stock_unpriced(), public.mark_stock_ordered(bigint, date, text), public.cancel_stock_order(bigint),
  public.stock_count_diff(date, date) to authenticated;
