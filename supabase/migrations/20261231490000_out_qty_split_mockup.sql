-- จำนวนที่บริษัทภายนอกตามใบแก้ · งานที่แบ่งใช้ม็อคอัพกำกับสเปกของงานที่แบ่งมา จนกว่าจะมีฉบับของตัวเอง
create or replace function private.sync_out_run_qty() returns trigger
language plpgsql security definer set search_path = '' as $$
declare r public.outsource_runs; v_qty int;
begin
  select * into r from public.outsource_runs where job_id = new.id and closed_at is null for update;
  if not found then return null; end if;
  v_qty := case when r.is_rework then coalesce(new.rework_qty, new.qty) else new.qty end;
  if v_qty = r.qty then return null; end if;
  update public.outsource_runs set qty = v_qty where id = r.id;
  if not private.cut_count_pending(old) then
    perform private.log(new.id, 'outsource_qty', new.phase, private.station_at(new.route_code, new.station_seq), jsonb_build_object(
      'run', r.id, 'vendor', (select v.name from public.vendors v where v.id = r.vendor_id), 'from', r.qty, 'to', v_qty, 'unit', new.unit));
  end if;
  return null;
end $$;
revoke all on function private.sync_out_run_qty() from public, anon, authenticated;
drop trigger if exists jobs_out_run_qty on public.jobs;
create trigger jobs_out_run_qty after update of qty, rework_qty on public.jobs
  for each row when (new.qty is distinct from old.qty or new.rework_qty is distinct from old.rework_qty)
  execute function private.sync_out_run_qty();

create or replace function private.sheet_job(p_job uuid) returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare v_id uuid;
begin
  if exists (select 1 from public.mockup_sheets where job_id = p_job and status = 'approved') then return p_job; end if;
  with recursive up(id, depth) as (
    select p_job, 0
    union all
    select p.id, up.depth + 1 from up
      join public.events e on e.job_id = up.id and e.type = 'job_split_from'
      join public.jobs p on p.confirmation_no = e.payload->>'parent'
    where up.depth < 50
  )
  select up.id into v_id from up
    where exists (select 1 from public.mockup_sheets s where s.job_id = up.id and s.status = 'approved')
    order by up.depth limit 1;
  return v_id;
end $$;
revoke all on function private.sheet_job(uuid) from public, anon;
grant execute on function private.sheet_job(uuid) to authenticated;

create or replace view public.job_spec_sheets with (security_invoker = true) as
  select s.id, j.id as job_id, s.rev, s.job_id as from_job, o.confirmation_no as from_no, o.phase as from_phase
  from public.jobs j
  join public.mockup_sheets s on s.job_id = private.sheet_job(j.id) and s.status = 'approved'
  join public.jobs o on o.id = s.job_id;
create or replace view public.job_spec_acks with (security_invoker = true) as
  select s.job_id, a.sheet_id, a.station_code
  from public.job_spec_sheets s join public.mockup_acks a on a.sheet_id = s.id;
revoke all on public.job_spec_sheets, public.job_spec_acks from public, anon, authenticated;
grant select on public.job_spec_sheets, public.job_spec_acks to authenticated;

create or replace function public.ack_mockup_sheet(p_sheet uuid, p_station text) returns void
language plpgsql security definer set search_path = '' as $$
declare s public.mockup_sheets; j public.jobs; r text; my_section smallint; st public.stations;
begin
  r := private.require_role('production', 'supervisor', 'qc');
  select * into s from public.mockup_sheets where id = p_sheet;
  if not found then raise exception 'ไม่พบม็อคอัพฉบับนี้' using errcode = 'P0002'; end if;
  if s.status <> 'approved' then
    raise exception 'รับทราบได้เฉพาะม็อคอัพฉบับที่อนุมัติและใช้ผลิตอยู่' using errcode = '42501';
  end if;
  select * into j from public.jobs where id = s.job_id;
  if j.phase = 'cancelled' and not exists (
    select 1 from private.split_family(j.id) f(id) join public.jobs c on c.id = f.id
    where c.phase <> 'cancelled' and private.sheet_job(c.id) = j.id
  ) then raise exception 'งานนี้ถูกยกเลิกแล้ว ไม่ต้องรับทราบม็อคอัพ' using errcode = 'P0001'; end if;
  if not exists (select 1 from public.route_stations rs where rs.route_code = j.route_code and rs.station_code = p_station) then
    raise exception 'งาน % ไม่ผ่านสถานีนี้' , j.confirmation_no using errcode = '23514';
  end if;
  if r = 'staff' and not exists (select 1 from public.staff_stations ss where ss.user_id = (select auth.uid()) and ss.station_code = p_station) then
    raise exception 'รับทราบได้เฉพาะสถานีที่จับคู่กับบัญชีคุณ' using errcode = '42501';
  end if;
  if r = 'qc' and p_station <> 'qc_pack' then
    raise exception 'ฝ่าย QC รับทราบได้เฉพาะสถานี QC + Packing' using errcode = '42501';
  end if;
  if private.my_role() = 'supervisor' then
    select p.section into my_section from public.profiles p where p.user_id = (select auth.uid());
    select * into st from public.stations where code = p_station;
    if my_section is not null and st.section is distinct from my_section then
      raise exception 'สถานี% อยู่เฟส % ให้ผู้ควบคุมงานเฟส % เป็นคนกดรับทราบ', st.name, st.section, st.section using errcode = '42501';
    end if;
  end if;
  insert into public.mockup_acks (sheet_id, job_id, rev, user_id, station_code)
  values (p_sheet, j.id, s.rev, (select auth.uid()), p_station)
  on conflict (sheet_id, user_id, station_code) do nothing;
end $$;

create or replace function public.start_mockup_sheet(p_job uuid, p_reason text default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  j public.jobs; open_sheet public.mockup_sheets; base public.mockup_sheets;
  v_id uuid; v_rev int; v_reason text := nullif(trim(p_reason), '');
begin
  perform private.require_role('admin');
  select * into j from public.jobs where id = p_job for update;
  if not found then raise exception 'ไม่พบงานนี้' using errcode = 'P0002'; end if;
  if j.phase = 'cancelled' then raise exception 'งานนี้ถูกยกเลิกแล้ว' using errcode = 'P0001'; end if;
  select * into open_sheet from public.mockup_sheets where job_id = p_job and status in ('draft', 'pending');
  if found then
    raise exception 'งานนี้มีม็อคอัพฉบับ % ที่ยังไม่อนุมัติอยู่แล้ว เปิดฉบับนั้นแก้ต่อ', open_sheet.rev using errcode = '23505';
  end if;
  select * into base from public.mockup_sheets where job_id = private.sheet_job(p_job) and status = 'approved';
  if found and v_reason is null then
    raise exception 'ใส่เหตุผลที่ต้องแก้ม็อคอัพฉบับ % ที่อนุมัติแล้ว', base.rev using errcode = '23514';
  end if;
  select greatest(coalesce(max(rev), 0), coalesce(base.rev, 0)) + 1 into v_rev from public.mockup_sheets where job_id = p_job;
  insert into public.mockup_sheets (job_id, rev, based_on, change_reason, created_by, updated_by)
  values (p_job, v_rev, base.id, v_reason, (select auth.uid()), (select auth.uid()))
  returning id into v_id;
  if base.id is not null then
    with vm as (select v.id as old_id, gen_random_uuid() as new_id from public.mockup_views v where v.sheet_id = base.id),
    sm as (select sp.id as old_id, gen_random_uuid() as new_id from public.mockup_specs sp where sp.sheet_id = base.id),
    iv as (
      insert into public.mockup_views (id, sheet_id, view, image_path, width, height)
      select vm.new_id, v_id, v.view, v.image_path, v.width, v.height
      from public.mockup_views v join vm on vm.old_id = v.id
      returning id),
    isp as (
      insert into public.mockup_specs (id, sheet_id, code, name, kind, position, detail, width, height, unit, color, color_code,
        material, method, artwork_ref, note, stations)
      select sm.new_id, v_id, sp.code, sp.name, sp.kind, sp.position, sp.detail, sp.width, sp.height, sp.unit, sp.color, sp.color_code,
        sp.material, sp.method, sp.artwork_ref, sp.note, sp.stations
      from public.mockup_specs sp join sm on sm.old_id = sp.id
      returning id)
    insert into public.mockup_callouts (sheet_id, view_id, no, x, y, box_x, box_y, title, body, spec_ref, spec_id, stations)
    select v_id, vm.new_id, c.no, c.x, c.y, c.box_x, c.box_y, c.title, c.body, c.spec_ref, sm.new_id, c.stations
    from public.mockup_callouts c
    join vm on vm.old_id = c.view_id
    left join sm on sm.old_id = c.spec_id
    where c.sheet_id = base.id;
    insert into public.events (job_id, type, phase, station_code, payload, by)
    values (p_job, 'mockup_revision', j.phase, null, jsonb_build_object('rev', v_rev, 'from_rev', base.rev, 'reason', v_reason), (select auth.uid()));
  end if;
  return v_id;
end $$;
