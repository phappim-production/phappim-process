-- สต็อก: เพิ่มชนิด "กระสอบ" (sack) นับ รับ เบิก เป็นใบ จำนวนเต็ม ไม่มีแพ็ค · ราคาต่อใบ
-- save_stock_item / receive_stock คัดลอกจาก 20261226000000 เพิ่มเฉพาะชนิด sack

alter table public.stock_items drop constraint if exists stock_items_kind_check;
alter table public.stock_items add constraint stock_items_kind_check check (kind in ('paper', 'fabric', 'bag', 'sack'));

create or replace function private.stock_unit(p_kind text) returns text
language sql immutable set search_path = '' as $$
  select case p_kind when 'fabric' then 'หลา' when 'bag' then 'ใบ' when 'sack' then 'ใบ' else 'เมตร' end
$$;

create or replace function private.stock_whole(p_kind text, p numeric, p_what text) returns void
language plpgsql immutable set search_path = '' as $$
begin
  if p_kind in ('bag', 'sack') and p is not null and p <> trunc(p) then
    raise exception '%ของถุงต้องเป็นจำนวนเต็ม (นับเป็นใบ)', p_what using errcode = '23514';
  end if;
end $$;

create or replace function public.save_stock_item(p_id bigint, p_kind text, p_name text, p_variant text default '',
  p_roll_m numeric default null, p_reorder_at numeric default 0, p_active boolean default true) returns bigint
language plpgsql security definer set search_path = '' as $$
declare i public.stock_items; v_id bigint; v_name text := btrim(coalesce(p_name, '')); v_variant text := btrim(coalesce(p_variant, ''));
  v_roll numeric;
begin
  perform private.require_role('admin', 'production');
  if p_kind is null or p_kind not in ('paper', 'fabric', 'bag', 'sack') then
    raise exception 'เลือกชนิดของ: ผ้า กระดาษ ถุงแพ็ค หรือ กระสอบ' using errcode = '23514';
  end if;
  if v_name = '' then
    raise exception '%', case p_kind when 'fabric' then 'ใส่ชื่อผ้า เช่น ไมโครเรียบ' when 'bag' then 'ใส่ชื่อถุง เช่น ถุงแพ็ค 1:1' when 'sack' then 'ใส่ชื่อกระสอบ เช่น ถุงกระสอบ' else 'ใส่ชื่อกระดาษ เช่น กระดาษซับลิเมชั่น 100 แกรม' end using errcode = '23514';
  end if;
  if char_length(v_name) > 80 then raise exception 'ชื่อยาวเกิน 80 ตัวอักษร · ย่อให้สั้นลง' using errcode = '23514'; end if;
  if char_length(v_variant) > 40 then
    raise exception '%ยาวเกิน 40 ตัวอักษร', case p_kind when 'fabric' then 'สี' when 'bag' then 'ขนาด' when 'sack' then 'ขนาด' else 'หน้ากว้าง' end using errcode = '23514';
  end if;
  if p_kind = 'paper' then
    v_roll := private.stock_qty(p_roll_m, 'เมตรต่อม้วน ');
    if v_roll > 100000 then raise exception 'ความยาวต่อม้วนมากเกินไป · ตรวจตัวเลขอีกครั้ง' using errcode = '23514'; end if;
  elsif p_kind = 'bag' then
    v_roll := private.stock_qty(p_roll_m, 'ใบต่อแพ็ค ');
    if v_roll <> trunc(v_roll) or v_roll > 100000 then raise exception 'จำนวนใบต่อแพ็คต้องเป็นจำนวนเต็ม ไม่เกิน 100,000' using errcode = '23514'; end if;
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

create or replace function public.receive_stock(p_item bigint, p_qty numeric, p_rolls int, p_supplier text,
  p_unit_price numeric, p_note text default null) returns bigint
language plpgsql security definer set search_path = '' as $$
declare i public.stock_items; v_qty numeric; v_supplier bigint; v_name text := btrim(coalesce(p_supplier, '')); v_id bigint;
begin
  perform private.require_role('admin');
  i := private.stock_lock(p_item);
  if not i.active then raise exception 'รายการนี้ปิดใช้แล้ว · เปิดใช้ก่อนรับเข้า' using errcode = 'P0001'; end if;
  if i.kind in ('paper', 'bag') then
    if p_rolls is null or p_rolls <= 0 then raise exception 'ใส่จำนวน%ที่รับ (1 ขึ้นไป)', private.stock_pack_unit(i.kind) using errcode = '23514'; end if;
    if p_rolls > 10000 then raise exception 'จำนวน%มากเกินไป · ตรวจตัวเลขอีกครั้ง', private.stock_pack_unit(i.kind) using errcode = '23514'; end if;
    v_qty := p_rolls * i.roll_m;
  else
    if p_rolls is not null then raise exception '%', case i.kind when 'sack' then 'กระสอบรับเป็นใบ ไม่ใช่แพ็ค' else 'ผ้ารับเป็นหลา ไม่ใช่ม้วน' end using errcode = '23514'; end if;
    v_qty := private.stock_qty(p_qty, private.stock_unit(i.kind) || 'ที่รับ ');
    perform private.stock_whole(i.kind, v_qty, 'จำนวนที่รับ');
  end if;
  if i.on_hand + v_qty > 9999999 then raise exception 'ยอดคงเหลือจะมากเกินไป · ตรวจตัวเลขอีกครั้ง' using errcode = '23514'; end if;
  if v_name = '' then raise exception 'ใส่ชื่อร้านที่ซื้อ' using errcode = '23514'; end if;
  if char_length(v_name) > 100 then raise exception 'ชื่อร้านยาวเกิน 100 ตัวอักษร' using errcode = '23514'; end if;
  if p_unit_price is null or p_unit_price < 0 or p_unit_price > 9999999 or round(p_unit_price, 2) <> p_unit_price then
    raise exception 'ใส่ราคาต่อ% (บาท · ทศนิยมไม่เกิน 2 ตำแหน่ง)', coalesce(private.stock_pack_unit(i.kind), private.stock_unit(i.kind)) using errcode = '23514';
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
  v_id := private.stock_apply(i, 'receive', v_qty, case when i.kind in ('paper', 'bag') then p_rolls end, null, null, v_supplier, p_note, null);
  insert into public.stock_costs (move_id, unit_price) values (v_id, p_unit_price);
  return v_id;
end $$;
