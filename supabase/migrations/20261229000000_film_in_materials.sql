-- ฟิล์มเช็คครั้งเดียวที่รายการวัตถุดิบตอนรอผลิต: งานที่ใช้ฟิล์มได้รายการฟิล์มให้เอง (ลบไม่ได้) · ติ๊กแล้วปล่อยเข้าไลน์ = ได้รับฟิล์ม
-- สั่ง / รับฟิล์มแยก ใช้ได้หลังปล่อยเข้าไลน์เท่านั้น (งานที่ข้ามการเช็ค: ปิดขั้นรอผลิต · ส่งออกจากรอผลิต)

create or replace function private.film_key(p_route text) returns text
language sql immutable set search_path = '' as $$
  select case when not private.uses_film(p_route) then null
              when p_route = 'dtg' then 'dtg_film' when p_route = 'screen' then 'screen_film' else 'dtf_film' end
$$;
revoke all on function private.film_key(text) from public, anon, authenticated;

create or replace function private.add_film_material() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.phase = 'materials' and private.uses_film(new.route_code) and new.dtf_film_received_at is null
     and coalesce((select s.materials_check from public.production_settings s), false)
     and not exists (select 1 from public.job_materials m where m.job_id = new.id and m.key = private.film_key(new.route_code)) then
    insert into public.job_materials (job_id, name, dept, key)
      values (new.id, private.film_label(new.route_code), 'admin', private.film_key(new.route_code));
  end if;
  return null;
end $$;
revoke all on function private.add_film_material() from public, anon, authenticated;
drop trigger if exists jobs_film_material on public.jobs;
create trigger jobs_film_material after insert on public.jobs
  for each row execute function private.add_film_material();

-- ทุกทางที่ออกจากรอผลิต (ปล่อยเข้าไลน์ · ส่งออกจากรอผลิต) ใช้กฎเดียวกัน: รายการฟิล์มติ๊กแล้ว = ได้รับฟิล์มตามเวลาที่ติ๊ก
create or replace function private.film_from_materials() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_at timestamptz;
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
    end if;
  end if;
  return new;
end $$;
revoke all on function private.film_from_materials() from public, anon, authenticated;
drop trigger if exists jobs_film_from_materials on public.jobs;
create trigger jobs_film_from_materials before update of phase on public.jobs
  for each row execute function private.film_from_materials();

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
  perform private.log(p_job, 'film_received', j.phase, null);
end $$;
revoke all on function public.receive_film(uuid) from public, anon;
grant execute on function public.receive_film(uuid) to authenticated;

-- งานที่รอผลิตอยู่: รายการที่แอดมินพิมพ์ชื่อฟิล์มไว้เองกลายเป็นรายการฟิล์ม (ไม่มีก็เพิ่มให้) · วันที่สั่งฟิล์มไว้ย้ายไปอยู่ที่รายการ ไม่เตือนซ้ำสองที่
do $$
declare j record; v_key text; v_eta timestamptz; v_id bigint;
begin
  for j in select * from public.jobs where phase = 'materials' and private.uses_film(route_code) and dtf_film_received_at is null loop
    v_key := private.film_key(j.route_code);
    v_eta := case when j.dtf_film_eta is not null then (j.dtf_film_eta + time '17:00') at time zone 'Asia/Bangkok' end;
    if exists (select 1 from public.job_materials m where m.job_id = j.id and m.key = v_key) then continue; end if;
    select m.id into v_id from public.job_materials m
      where m.job_id = j.id and m.key is null and m.stock_item_id is null and (m.name ilike '%ฟิล์ม%' or m.name ilike '%film%')
      order by m.id limit 1;
    if v_id is not null then
      update public.job_materials set key = v_key, eta = coalesce(eta, v_eta) where id = v_id;
    else
      insert into public.job_materials (job_id, name, dept, key, eta)
        values (j.id, private.film_label(j.route_code), 'admin', v_key, v_eta);
    end if;
    update public.jobs set dtf_film_eta = null where id = j.id;
  end loop;
end $$;
