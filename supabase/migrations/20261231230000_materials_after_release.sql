-- ปล่อยเข้าไลน์ได้เมื่อมีรายการวัตถุดิบอย่างน้อย 1 รายการ (ไม่ต้องรอของครบ) · หลังปล่อยแอดมิน/ฝ่ายผลิตเพิ่ม ติ๊ก แก้วันที่ ลบรายการได้ · ทุกสถานีเห็นรายการ
-- ฟิล์มที่ยังไม่ได้รับตอนปล่อย = นับว่าสั่งแล้วตามวันที่ของรายการ · ติ๊กรายการฟิล์มหลังปล่อย = ได้รับฟิล์ม · วัตถุดิบเลยกำหนดยังเตือนหลังปล่อย

create or replace function private.lock_material_job(p_job uuid) returns public.jobs
language plpgsql security definer set search_path = '' as $$
declare j public.jobs;
begin
  perform private.require_role('admin', 'production');
  j := private.lock_job(p_job);
  if j.phase = 'cancelled' then raise exception 'งานนี้ถูกยกเลิกแล้ว' using errcode = 'P0001'; end if;
  if j.phase = 'done' then perform private.stale('งานนี้เสร็จแล้ว แก้รายการวัตถุดิบไม่ได้'); end if;
  -- ก่อนปล่อยเข้าไลน์ แอดมินคนเดียวจัดรายการ · ปล่อยแล้วฝ่ายผลิตอัปเดตของที่มาถึงหน้างานได้ด้วย
  if j.phase = 'materials' then perform private.require_role('admin'); end if;
  return j;
end $$;
revoke all on function private.lock_material_job(uuid) from public, anon, authenticated;

create or replace function public.add_job_material(p_job uuid, p_name text, p_eta timestamptz default null, p_have boolean default false)
returns bigint
language plpgsql security definer set search_path = '' as $$
declare j public.jobs; v_name text := left(btrim(regexp_replace(coalesce(p_name, ''), '[[:space:]]+', ' ', 'g')), 80); v_have boolean := coalesce(p_have, false); v_id bigint;
begin
  j := private.lock_material_job(p_job);
  if v_name = '' then raise exception 'พิมพ์ชื่อวัตถุดิบก่อนกดเพิ่ม' using errcode = '23514'; end if;
  if not v_have and p_eta is null then
    raise exception 'ใส่วันเวลาที่คาดว่าจะได้รับ "%" หรือติ๊ก "มีของแล้ว"', v_name using errcode = '23514';
  end if;
  if exists (select 1 from public.job_materials m where m.job_id = p_job and lower(btrim(m.name)) = lower(v_name)) then
    raise exception 'มี "%" ในรายการแล้ว', v_name using errcode = '23514';
  end if;
  if (select count(*) from public.job_materials where job_id = p_job) >= 30 then
    raise exception 'รายการวัตถุดิบไม่เกิน 30 รายการ · รวมของที่เป็นชุดเดียวกันไว้ในรายการเดียว' using errcode = '23514';
  end if;
  insert into public.job_materials (job_id, name, dept, eta, checked_at, checked_by)
    values (p_job, v_name, 'admin', p_eta, case when v_have then now() end, case when v_have then auth.uid() end)
    returning id into v_id;
  perform private.log(p_job, 'material_added', j.phase, null, jsonb_build_object('name', v_name, 'eta', p_eta, 'have', v_have));
  return v_id;
end $$;
revoke all on function public.add_job_material(uuid, text, timestamptz, boolean) from public, anon;
grant execute on function public.add_job_material(uuid, text, timestamptz, boolean) to authenticated;

create or replace function public.set_material_eta(p_material_id bigint, p_eta timestamptz) returns void
language plpgsql security definer set search_path = '' as $$
declare m public.job_materials; j public.jobs;
begin
  perform private.require_role('admin', 'production');
  select * into m from public.job_materials where id = p_material_id;
  if not found then perform private.stale('รายการนี้ถูกลบไปแล้ว'); end if;
  j := private.lock_material_job(m.job_id);
  select * into m from public.job_materials where id = p_material_id;
  if not found then perform private.stale('รายการนี้ถูกลบไปแล้ว'); end if;
  if m.checked_at is not null then perform private.stale(format('"%s" ติ๊กว่าได้รับแล้ว · ยกเลิกติ๊กก่อนถ้าของยังไม่มา', m.name)); end if;
  if p_eta is null then raise exception 'เลือกวันเวลาที่คาดว่าจะได้รับ "%"', m.name using errcode = '23514'; end if;
  if m.eta is not distinct from p_eta then return; end if;
  update public.job_materials set eta = p_eta where id = p_material_id;
  if j.phase <> 'materials' and m.key = private.film_key(j.route_code) and j.dtf_film_received_at is null then
    update public.jobs set dtf_film_ordered_at = coalesce(dtf_film_ordered_at, now()), dtf_film_eta = (p_eta at time zone 'Asia/Bangkok')::date where id = j.id;
  end if;
  perform private.log(m.job_id, 'material_eta', j.phase, null, jsonb_build_object('name', m.name, 'eta', p_eta, 'from', m.eta));
end $$;
revoke all on function public.set_material_eta(bigint, timestamptz) from public, anon;
grant execute on function public.set_material_eta(bigint, timestamptz) to authenticated;

create or replace function public.set_job_materials(p_job uuid, p_items text[], p_base text[] default null) returns void
language plpgsql security definer set search_path = '' as $$
declare j public.jobs; v_items text[];
begin
  j := private.lock_material_job(p_job);
  if p_base is not null and p_base is distinct from
     (select coalesce(array_agg(m.name order by m.id), '{}') from public.job_materials m where m.job_id = p_job) then
    perform private.stale('รายการวัตถุดิบเพิ่งถูกแก้จากเครื่องอื่น · ดูรายการล่าสุดแล้วลองอีกครั้ง');
  end if;
  select coalesce(array_agg(x order by n), '{}') into v_items from (
    select distinct on (lower(btrim(t.x))) left(btrim(t.x), 80) as x, t.n
    from unnest(coalesce(p_items, '{}')) with ordinality as t(x, n)
    where btrim(coalesce(t.x, '')) <> ''
    order by lower(btrim(t.x)), t.n
  ) s;
  if cardinality(v_items) > 30 then
    raise exception 'รายการวัตถุดิบไม่เกิน 30 รายการ · รวมของที่เป็นชุดเดียวกันไว้ในรายการเดียว' using errcode = '23514';
  end if;
  -- รายการใหม่ต้องมีวันคาดว่าได้รับ จึงเพิ่มได้ทาง add_job_material เท่านั้น · คำสั่งนี้ใช้ลบรายการ
  if exists (select 1 from unnest(v_items) x where not exists (select 1 from public.job_materials m where m.job_id = p_job and m.name = x)) then
    raise exception 'เพิ่มรายการใหม่ด้วยปุ่ม "เพิ่ม" พร้อมวันเวลาที่คาดว่าจะได้รับ (หรือติ๊ก "มีของแล้ว")' using errcode = '23514';
  end if;
  if j.phase <> 'materials' and exists (select 1 from public.job_materials m
       where m.job_id = p_job and m.key is null and m.stock_item_id is not null and not (m.name = any (v_items))) then
    raise exception 'รายการที่ตัดสต็อกไปแล้วตอนปล่อยเข้าไลน์ ลบไม่ได้ · ใช้ไม่หมดให้ฝ่ายผลิตคืนของที่หน้าสต็อก' using errcode = 'P0001';
  end if;
  delete from public.job_materials m where m.job_id = p_job and m.key is null and not (m.name = any (v_items));
  perform private.log(p_job, 'materials_set', j.phase, null, jsonb_build_object('items', to_jsonb(v_items)));
end $$;

create or replace function public.check_material(p_material_id bigint, p_checked boolean default true) returns void
language plpgsql security definer set search_path = '' as $$
declare m public.job_materials; j public.jobs;
begin
  perform private.require_role('admin', 'production');
  select * into m from public.job_materials where id = p_material_id;
  if not found then raise exception 'ไม่พบรายการวัตถุดิบ' using errcode = 'P0002'; end if;
  j := private.lock_material_job(m.job_id);
  if j.phase <> 'materials' and m.key = private.film_key(j.route_code) then
    if not p_checked and j.dtf_film_received_at is not null then
      raise exception 'บันทึกได้รับ% แล้ว ยกเลิกติ๊กไม่ได้', private.film_label(j.route_code) using errcode = 'P0001';
    end if;
    if p_checked and j.dtf_film_received_at is null then
      update public.jobs set dtf_film_ordered_at = coalesce(dtf_film_ordered_at, now()), dtf_film_received_at = now() where id = j.id;
      perform private.log(j.id, 'film_received', j.phase, null, jsonb_build_object('from', 'materials'));
    end if;
  end if;
  -- ยกเลิกติ๊กของที่ไม่มีวันคาดว่าได้รับ (เช่น เคยติ๊กมีของแล้ว) = นับว่าเลยกำหนดทันที ให้แอดมินใส่วันใหม่
  update public.job_materials set checked_at = case when p_checked then now() end,
                                  checked_by = case when p_checked then auth.uid() end,
                                  eta = case when p_checked then eta else coalesce(eta, now()) end
  where id = p_material_id;
  perform private.log(j.id, case when p_checked then 'material_checked' else 'material_unchecked' end, j.phase, null,
                      jsonb_build_object('material_id', p_material_id, 'name', m.name));
end $$;

create or replace function private.release_now(p_job uuid, p_manual boolean default false) returns void
language plpgsql security definer set search_path = '' as $$
declare j public.jobs; n_items int; n_open int; n_photos int; v_extra jsonb;
begin
  select * into j from public.jobs where id = p_job;
  select count(*) into n_items from public.job_materials where job_id = p_job;
  select count(*) into n_open from public.job_materials where job_id = p_job and checked_at is null;
  select count(*) into n_photos from public.job_material_photos where job_id = p_job;
  v_extra := case when p_manual then jsonb_build_object('manual', true, 'materials', n_items, 'pending', n_open, 'photos', n_photos) else '{}'::jsonb end;
  if j.needs_sample then
    update public.jobs set phase = 'sample' where id = p_job;
    perform private.enter_station(p_job, 1);
    perform private.log(p_job, 'released', 'sample', null, jsonb_build_object('round', j.sample_round) || v_extra);
  else
    update public.jobs set phase = 'production', first_piece_ok = false, sew_count = 0 where id = p_job;
    perform private.enter_station(p_job, 1);
    perform private.log(p_job, 'released', 'production', null, jsonb_build_object('sample', false) || v_extra);
  end if;
end $$;
revoke all on function private.release_now(uuid, boolean) from public, anon, authenticated;

create or replace function public.release_job(p_job uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare j public.jobs; r record; i public.stock_items; v_move bigint; v_items bigint[]; v_done numeric; v_cut numeric;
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
    -- ฝ่ายผลิตอาจเบิกให้งานนี้ไปก่อนแล้ว (สุทธิหลังคืน/ยกเลิก) · ตัดเฉพาะส่วนที่ขาด ไม่ตัดซ้ำ
    select coalesce(-sum(x.qty), 0) into v_done from public.stock_moves x
      where x.job_id = p_job and x.item_id = r.item_id and x.type in ('issue', 'return', 'void');
    v_cut := r.qty - greatest(v_done, 0);
    if v_cut <= 0 then continue; end if;
    if not i.active then
      raise exception '"%" ปิดใช้ในสต็อกแล้ว · เลือกของอื่น หรือเลิกตัดสต็อกรายการนี้ก่อนปล่อยเข้าไลน์', private.stock_label(i) using errcode = 'P0001';
    end if;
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

create or replace function private.film_from_materials() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_at timestamptz; v_eta timestamptz;
begin
  if old.phase = 'materials' and new.phase in ('sample', 'production') and new.dtf_film_received_at is null
     and private.uses_film(new.route_code) then
    select m.checked_at into v_at from public.job_materials m
      where m.job_id = new.id and m.key = private.film_key(new.route_code) and m.checked_at is not null
      order by m.id limit 1;
    if v_at is not null then
      new.dtf_film_ordered_at := coalesce(new.dtf_film_ordered_at, v_at);
      new.dtf_film_received_at := v_at;
      perform private.log(new.id, 'film_received', 'materials', null, jsonb_build_object('from', 'materials'));
    else
      select m.eta into v_eta from public.job_materials m
        where m.job_id = new.id and m.key = private.film_key(new.route_code) and m.eta is not null
        order by m.id limit 1;
      if v_eta is not null then
        new.dtf_film_ordered_at := coalesce(new.dtf_film_ordered_at, now());
        new.dtf_film_eta := (v_eta at time zone 'Asia/Bangkok')::date;
      end if;
    end if;
  end if;
  return new;
end $$;
revoke all on function private.film_from_materials() from public, anon, authenticated;

create or replace function public.order_film(p_job uuid, p_eta date) returns void
language plpgsql security definer set search_path = '' as $$
declare j public.jobs;
begin
  perform private.require_role('admin');
  j := private.lock_job(p_job);
  if not private.uses_film(j.route_code) then
    raise exception 'งานนี้ไม่ต้องสั่งฟิล์ม (เฉพาะงาน DTF / DTG / สกรีน)' using errcode = 'P0001';
  end if;
  if j.phase in ('done', 'cancelled') then perform private.stale('งานปิดแล้ว'); end if;
  if j.phase = 'materials' then
    raise exception 'งานรอผลิต: เช็ค% ที่รายการวัตถุดิบ · ใส่วันที่คาดว่าได้รับ แล้วติ๊กเมื่อได้รับ', private.film_label(j.route_code) using errcode = 'P0001';
  end if;
  if j.dtf_film_received_at is not null then perform private.stale('ได้รับฟิล์มแล้ว'); end if;
  if p_eta is null then raise exception 'ต้องระบุวันคาดว่าได้รับ%', private.film_label(j.route_code) using errcode = '23514'; end if;
  update public.jobs set dtf_film_ordered_at = coalesce(dtf_film_ordered_at, now()), dtf_film_eta = p_eta where id = p_job;
  update public.job_materials set eta = (p_eta + time '17:00') at time zone 'Asia/Bangkok'
    where job_id = p_job and key = private.film_key(j.route_code) and checked_at is null;
  perform private.log(p_job, 'film_ordered', j.phase, null, jsonb_build_object('eta', p_eta));
end $$;
revoke all on function public.order_film(uuid, date) from public, anon;
grant execute on function public.order_film(uuid, date) to authenticated;

create or replace function public.receive_film(p_job uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare j public.jobs;
begin
  perform private.require_role('admin');
  j := private.lock_job(p_job);
  if not private.uses_film(j.route_code) then
    raise exception 'งานนี้ไม่ต้องสั่งฟิล์ม (เฉพาะงาน DTF / DTG / สกรีน)' using errcode = 'P0001';
  end if;
  if j.phase = 'cancelled' then perform private.stale('งานนี้ถูกยกเลิกแล้ว'); end if;
  if j.phase = 'materials' then
    raise exception 'งานรอผลิต: ติ๊ก% ที่รายการวัตถุดิบเมื่อได้รับ แล้วปล่อยเข้าไลน์', private.film_label(j.route_code) using errcode = 'P0001';
  end if;
  if j.dtf_film_ordered_at is null then
    raise exception 'ยังไม่ได้บันทึกการสั่ง% ให้บันทึกการสั่งก่อน', private.film_label(j.route_code) using errcode = 'P0001';
  end if;
  if j.dtf_film_received_at is not null then perform private.stale('บันทึกรับฟิล์มไปแล้ว'); end if;
  update public.jobs set dtf_film_received_at = now() where id = p_job;
  update public.job_materials set checked_at = now(), checked_by = auth.uid()
    where job_id = p_job and key = private.film_key(j.route_code) and checked_at is null;
  perform private.log(p_job, 'film_received', j.phase, null);
end $$;
revoke all on function public.receive_film(uuid) from public, anon;
grant execute on function public.receive_film(uuid) to authenticated;

create or replace function private.inbox_scan_all() returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_today date := (now() at time zone 'Asia/Bangkok')::date;
  v_added integer := 0;
  j record;
  v_lead jsonb;
  v_left int;
  v_due text;
  v_due_n int;
  v_qty text;
begin
  for j in
    select jb.*, pt.name as product_name
    from public.jobs jb
    join public.product_types pt on pt.code = jb.product_type_code
    where jb.phase not in ('done', 'cancelled')
  loop
    v_qty := private.job_qty_text(j.qty, j.unit, j.count_after_cut and j.cut_counted_at is null);

    v_lead := private.lead_state(j.id);
    if coalesce((v_lead->>'lead_over')::boolean, false) and not coalesce((v_lead->>'lead_reported')::boolean, false) then
      if private.inbox_emit('sla_over', j.id, 'lead:' || j.id,
        'เกินเวลาผลิต ' || j.confirmation_no,
        format('%s · %s %s · เริ่มนับ %s · เวลาผลิต %s วันทำงาน ครบ %s · ต้องส่งรายงานสาเหตุก่อนกด QC + Packing เสร็จ',
          j.customer_name, j.product_name, v_qty, private.thai_date((v_lead->>'lead_start')::date),
          v_lead->>'lead_days', private.thai_date((v_lead->>'lead_due')::date)),
        array['production', 'admin', 'manager'])
      then v_added := v_added + 1; end if;
    end if;

    if private.uses_film(j.route_code) and j.dtf_film_received_at is null and j.dtf_film_eta is not null and v_today > j.dtf_film_eta
       and not private.past_film_press(j.route_code, j.phase, j.station_seq, j.is_rework) then
      if private.inbox_emit('film_late', j.id, 'film:' || j.id || ':' || to_char(v_today, 'YYYY-MM-DD'),
        private.film_label(j.route_code) || ' เลยกำหนด ' || j.confirmation_no,
        format('%s · %s %s · กำหนดรับ %s · กรุณาติดตาม%s',
          j.customer_name, j.product_name, v_qty, private.thai_date(j.dtf_film_eta), private.film_label(j.route_code)),
        array['admin', 'production'])
      then v_added := v_added + 1; end if;
    end if;

    if j.phase = 'materials' then
      select string_agg(format('%s (กำหนด %s)', m.name, private.material_time(m.eta)), ', ' order by m.eta), count(*)
        into v_due, v_due_n
        from public.job_materials m where m.job_id = j.id and m.checked_at is null and m.eta < now();
      if v_due_n > 0 then
        if private.inbox_emit('materials_late', j.id, 'matdue:' || j.id || ':' || to_char(v_today, 'YYYY-MM-DD'),
          'วัตถุดิบเลยกำหนดรับ ' || j.confirmation_no,
          format('%s · %s %s · ยังไม่ได้รับ %s รายการ: %s · ตามของ แล้วติ๊กเมื่อได้รับ หรือแก้วันที่คาดว่าได้รับ',
            j.customer_name, j.product_name, v_qty, v_due_n, v_due),
          array['admin'])
        then v_added := v_added + 1; end if;
      elsif private.work_days(j.stage_entered_at, now()) > 2 then
        select count(*) into v_left from public.job_materials m where m.job_id = j.id;
        if private.inbox_emit('materials_late', j.id, 'mat:' || j.id || ':' || to_char(v_today, 'YYYY-MM-DD'),
          'รอผลิตเกิน 2 วันทำงาน ' || j.confirmation_no,
          format('%s · %s %s · ยังไม่เข้าไลน์การผลิต%s · ใส่รายการวัตถุดิบพร้อมวันที่ของจะมา แล้วกดปล่อยเข้าไลน์ได้เลย ไม่ต้องรอของครบ',
            j.customer_name, j.product_name, v_qty,
            case when v_left = 0 then ' · ยังไม่มีรายการวัตถุดิบ' else '' end),
          array['admin'])
        then v_added := v_added + 1; end if;
      end if;
    elsif j.phase in ('sample', 'sample_review', 'production') then
      -- ฟิล์มหลังปล่อยเตือนด้วย film_late แล้ว ไม่เตือนซ้ำ
      select string_agg(format('%s (กำหนด %s)', m.name, private.material_time(m.eta)), ', ' order by m.eta), count(*)
        into v_due, v_due_n
        from public.job_materials m where m.job_id = j.id and m.checked_at is null and m.eta < now()
          and m.key is distinct from coalesce(private.film_key(j.route_code), '');
      if v_due_n > 0 then
        if private.inbox_emit('materials_late', j.id, 'matdue:' || j.id || ':' || to_char(v_today, 'YYYY-MM-DD'),
          'วัตถุดิบเลยกำหนดรับ ' || j.confirmation_no,
          format('%s · %s %s · อยู่ในไลน์การผลิตแล้ว · ยังไม่ได้รับ %s รายการ: %s · ตามของ แล้วติ๊กเมื่อได้รับ หรือแก้วันที่คาดว่าได้รับ',
            j.customer_name, j.product_name, v_qty, v_due_n, v_due),
          array['admin', 'production'])
        then v_added := v_added + 1; end if;
      end if;
    end if;

    if j.due_date in (v_today, v_today + 1) then
      if private.inbox_emit('due_soon', j.id, 'due:' || j.id || ':' || to_char(v_today, 'YYYY-MM-DD'),
        case when j.due_date = v_today then 'ครบกำหนดส่งวันนี้ ' else 'ครบกำหนดส่งพรุ่งนี้ ' end || j.confirmation_no,
        format('%s · %s %s · กำหนดส่ง %s',
          j.customer_name, j.product_name, v_qty, private.thai_date(j.due_date)),
        array['production', 'admin', 'manager'])
      then v_added := v_added + 1; end if;
    end if;
  end loop;

  return v_added;
end $$;
