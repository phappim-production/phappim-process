-- เช็คลิสต์รอผลิตเลือกของจากสต็อกพร้อมจำนวนที่งานใช้ · กดปล่อยเข้าไลน์ = เบิกส่วนที่ยังไม่ได้เบิกให้งานอัตโนมัติ (ยอดไม่พอ = ปล่อยไม่ได้)
-- link_material_stock (ผูกดูยอดอย่างเดียว) เลิกใช้ → set_material_stock ต้องมีจำนวน

alter table public.job_materials add column if not exists stock_qty numeric;
alter table public.job_materials drop constraint if exists job_materials_stock_qty_check;
alter table public.job_materials add constraint job_materials_stock_qty_check
  check (stock_qty is null or (stock_qty > 0 and stock_item_id is not null));

drop function if exists public.link_material_stock(bigint, bigint);

create or replace function private.material_stock_item(p_item bigint, p_qty numeric) returns public.stock_items
language plpgsql stable security definer set search_path = '' as $$
declare i public.stock_items; v_qty numeric;
begin
  select * into i from public.stock_items where id = p_item;
  if not found then raise exception 'ไม่พบรายการนี้ในสต็อก · โหลดหน้าใหม่' using errcode = 'P0002'; end if;
  if not i.active then raise exception '"%" ปิดใช้ในสต็อกแล้ว · เลือกรายการอื่น', private.stock_label(i) using errcode = 'P0001'; end if;
  v_qty := private.stock_qty(p_qty, private.stock_unit(i.kind) || 'ที่งานนี้ใช้ ');
  perform private.stock_whole(i.kind, v_qty, 'จำนวนที่งานนี้ใช้');
  return i;
end $$;
revoke all on function private.material_stock_item(bigint, numeric) from public, anon, authenticated;

create or replace function public.add_stock_material(p_job uuid, p_item bigint, p_qty numeric, p_eta timestamptz default null,
  p_have boolean default true) returns bigint
language plpgsql security definer set search_path = '' as $$
declare j public.jobs; i public.stock_items; v_name text; v_have boolean := coalesce(p_have, true); v_id bigint;
begin
  perform private.require_role('admin');
  j := private.lock_job(p_job);
  if j.phase = 'cancelled' then raise exception 'งานนี้ถูกยกเลิกแล้ว' using errcode = 'P0001'; end if;
  if j.phase <> 'materials' then perform private.stale('งานนี้ปล่อยเข้าไลน์การผลิตแล้ว แก้รายการวัตถุดิบไม่ได้'); end if;
  if p_item is null then raise exception 'เลือกของจากสต็อกก่อนกดเพิ่ม' using errcode = '23514'; end if;
  i := private.material_stock_item(p_item, p_qty);
  v_name := left(private.stock_label(i), 80);
  if not v_have and p_eta is null then
    raise exception 'ใส่วันเวลาที่คาดว่าจะได้รับ "%" หรือติ๊ก "มีของแล้ว"', v_name using errcode = '23514';
  end if;
  if exists (select 1 from public.job_materials m where m.job_id = p_job
               and (m.stock_item_id = p_item or lower(btrim(m.name)) = lower(v_name))) then
    raise exception 'มี "%" ในรายการแล้ว · แก้จำนวนที่รายการเดิม', v_name using errcode = '23514';
  end if;
  if (select count(*) from public.job_materials where job_id = p_job) >= 30 then
    raise exception 'รายการวัตถุดิบไม่เกิน 30 รายการ · รวมของที่เป็นชุดเดียวกันไว้ในรายการเดียว' using errcode = '23514';
  end if;
  insert into public.job_materials (job_id, name, dept, eta, checked_at, checked_by, stock_item_id, stock_qty)
    values (p_job, v_name, 'admin', case when v_have then null else p_eta end, case when v_have then now() end,
            case when v_have then auth.uid() end, p_item, p_qty)
    returning id into v_id;
  perform private.log(p_job, 'material_added', 'materials', null, jsonb_build_object('name', v_name, 'eta', case when v_have then null else p_eta end,
    'have', v_have, 'item', v_name, 'qty', p_qty, 'unit', private.stock_unit(i.kind)));
  return v_id;
end $$;
revoke all on function public.add_stock_material(uuid, bigint, numeric, timestamptz, boolean) from public, anon;
grant execute on function public.add_stock_material(uuid, bigint, numeric, timestamptz, boolean) to authenticated;

-- p_item = null คือเลิกตัดสต็อกรายการนี้ (กลายเป็นรายการที่พิมพ์เอง)
create or replace function public.set_material_stock(p_material_id bigint, p_item bigint, p_qty numeric) returns void
language plpgsql security definer set search_path = '' as $$
declare m public.job_materials; j public.jobs; i public.stock_items; old public.stock_items; v_name text;
begin
  perform private.require_role('admin');
  select * into m from public.job_materials where id = p_material_id;
  if not found then perform private.stale('รายการนี้ถูกลบไปแล้ว'); end if;
  j := private.lock_job(m.job_id);
  select * into m from public.job_materials where id = p_material_id;
  if not found then perform private.stale('รายการนี้ถูกลบไปแล้ว'); end if;
  if j.phase = 'cancelled' then raise exception 'งานนี้ถูกยกเลิกแล้ว' using errcode = 'P0001'; end if;
  if j.phase <> 'materials' then perform private.stale('งานนี้ปล่อยเข้าไลน์การผลิตแล้ว แก้รายการวัตถุดิบไม่ได้'); end if;
  if p_item is null then
    if m.stock_item_id is null then return; end if;
    update public.job_materials set stock_item_id = null, stock_qty = null where id = p_material_id;
    perform private.log(j.id, 'material_stock_linked', 'materials', null, jsonb_build_object('material_id', p_material_id,
      'name', m.name, 'item', null));
    return;
  end if;
  i := private.material_stock_item(p_item, p_qty);
  if m.stock_item_id is not distinct from p_item and m.stock_qty is not distinct from p_qty then return; end if;
  if exists (select 1 from public.job_materials x where x.job_id = m.job_id and x.stock_item_id = p_item and x.id <> p_material_id) then
    raise exception '"%" อยู่ในรายการอื่นของงานนี้แล้ว · แก้จำนวนที่รายการนั้น', private.stock_label(i) using errcode = '23514';
  end if;
  v_name := m.name;
  -- รายการที่เพิ่มจากสต็อกใช้ชื่อของในสต็อก · เปลี่ยนของ = เปลี่ยนชื่อตาม ไม่งั้นชื่อกับของที่ตัดไม่ตรงกัน
  if m.stock_item_id is not null and m.stock_item_id <> p_item then
    select * into old from public.stock_items where id = m.stock_item_id;
    if m.name = left(private.stock_label(old), 80) then
      v_name := left(private.stock_label(i), 80);
      if exists (select 1 from public.job_materials x where x.job_id = m.job_id and x.id <> p_material_id and lower(btrim(x.name)) = lower(v_name)) then
        raise exception 'มีรายการชื่อ "%" ในงานนี้แล้ว · แก้ที่รายการนั้น หรือลบรายการนั้นก่อน', v_name using errcode = '23514';
      end if;
    end if;
  end if;
  update public.job_materials set stock_item_id = p_item, stock_qty = p_qty, name = v_name where id = p_material_id;
  perform private.log(j.id, 'material_stock_linked', 'materials', null, jsonb_build_object('material_id', p_material_id,
    'name', v_name, 'item', private.stock_label(i), 'qty', p_qty, 'unit', private.stock_unit(i.kind)));
end $$;
revoke all on function public.set_material_stock(bigint, bigint, numeric) from public, anon;
grant execute on function public.set_material_stock(bigint, bigint, numeric) to authenticated;

-- เหมือน 20261206000000 เพิ่ม: ของที่เลือกจากสต็อกเบิกให้งานตอนปล่อย (หักที่ฝ่ายผลิตเบิกให้งานนี้ไปแล้ว)
create or replace function public.release_job(p_job uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare j public.jobs; v_left text[]; r record; i public.stock_items; v_move bigint; v_items bigint[]; v_done numeric; v_cut numeric;
begin
  perform private.require_role('admin');
  -- ล็อกของก่อนงาน: เบิก/คืน/ยกเลิกที่หน้าสต็อกล็อกของก่อนแล้วอ้างงาน (foreign key) · ล็อกสลับลำดับ = deadlock
  select coalesce(array_agg(distinct m.stock_item_id), '{}') into v_items
    from public.job_materials m where m.job_id = p_job and m.stock_item_id is not null;
  perform 1 from public.stock_items s where s.id = any (v_items) order by s.id for update;
  j := private.lock_job(p_job);
  if j.phase = 'cancelled' then raise exception 'งานนี้ถูกยกเลิกแล้ว' using errcode = 'P0001'; end if;
  if j.phase <> 'materials' then perform private.stale('งานนี้ปล่อยเข้าไลน์การผลิตไปแล้ว'); end if;
  -- ปิดขั้นนี้แล้ว = งานที่ค้างรออยู่กดปล่อยได้เลยไม่ต้องเช็ค
  if coalesce((select s.materials_check from public.production_settings s), true) then
    if not exists (select 1 from public.job_materials where job_id = p_job) then
      raise exception 'เพิ่มรายการวัตถุดิบที่ต้องเช็คอย่างน้อย 1 รายการก่อนปล่อยเข้าไลน์' using errcode = 'P0001';
    end if;
    select array_agg(name order by id) into v_left from public.job_materials where job_id = p_job and checked_at is null;
    if v_left is not null then
      raise exception 'ยังไม่ได้ติ๊กวัตถุดิบ: % · เช็คของให้ครบก่อนปล่อยเข้าไลน์', array_to_string(v_left, ', ') using errcode = 'P0001';
    end if;
    if not exists (select 1 from public.job_material_photos where job_id = p_job) then
      raise exception 'ถ่ายรูปวัตถุดิบอย่างน้อย 1 รูปก่อนปล่อยเข้าไลน์' using errcode = 'P0001';
    end if;
  end if;
  if exists (select 1 from public.job_materials m where m.job_id = p_job and m.stock_item_id is not null and not (m.stock_item_id = any (v_items))) then
    perform private.stale('รายการวัตถุดิบเพิ่งถูกแก้จากเครื่องอื่น');
  end if;
  -- ลำดับคิวตามวันที่ของพร้อม ไม่ใช่วันที่รับใบ
  update public.jobs set queue_seq = nextval('public.job_queue_seq') where id = p_job;
  perform private.release_now(p_job, true);
  select * into j from public.jobs where id = p_job;
  for r in
    select m.stock_item_id as item_id, sum(m.stock_qty) as qty, bool_or(m.stock_qty is null) as missing,
           string_agg(m.name, ', ' order by m.id) as names
    from public.job_materials m where m.job_id = p_job and m.stock_item_id is not null
    group by m.stock_item_id order by m.stock_item_id
  loop
    if r.missing then
      raise exception 'ใส่จำนวนที่งานนี้ใช้ของ "%" ก่อนปล่อยเข้าไลน์ (ระบบตัดสต็อกตามจำนวนนี้)', r.names using errcode = 'P0001';
    end if;
    i := private.stock_lock(r.item_id);
    if not i.active then
      raise exception '"%" ปิดใช้ในสต็อกแล้ว · เลือกของอื่น หรือเลิกตัดสต็อกรายการนี้ก่อนปล่อยเข้าไลน์', private.stock_label(i) using errcode = 'P0001';
    end if;
    -- ฝ่ายผลิตอาจเบิกให้งานนี้ไปก่อนแล้ว (สุทธิหลังคืน/ยกเลิก) · ตัดเฉพาะส่วนที่ขาด ไม่ตัดซ้ำ
    select coalesce(-sum(x.qty), 0) into v_done from public.stock_moves x
      where x.job_id = p_job and x.item_id = r.item_id and x.type in ('issue', 'return', 'void');
    v_cut := r.qty - greatest(v_done, 0);
    if v_cut <= 0 then continue; end if;
    if v_cut > i.on_hand then
      raise exception 'สต็อก "%" เหลือ % % ไม่พอ (งานนี้ใช้ %) · รับเข้า หรือนับสต็อกใหม่ หรือแก้จำนวนก่อนปล่อยเข้าไลน์',
        private.stock_label(i), private.stock_num(i.on_hand), private.stock_unit(i.kind), private.stock_num(r.qty)
          || case when v_done > 0 then ' · เบิกไปแล้ว ' || private.stock_num(v_done) || ' · ต้องตัดอีก ' || private.stock_num(v_cut) else '' end
        using errcode = 'P0001';
    end if;
    v_move := private.stock_apply(i, 'issue', -v_cut, null, p_job, 'ตัดอัตโนมัติตอนปล่อยเข้าไลน์', null, null, null);
    perform private.log(p_job, 'stock_issued', j.phase, null, jsonb_build_object('move_id', v_move, 'item', private.stock_label(i),
      'qty', v_cut, 'unit', private.stock_unit(i.kind), 'auto', true, 'planned', r.qty, 'already', greatest(v_done, 0)));
  end loop;
end $$;
revoke all on function public.release_job(uuid) from public, anon;
grant execute on function public.release_job(uuid) to authenticated;
