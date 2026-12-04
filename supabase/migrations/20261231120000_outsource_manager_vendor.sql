-- คำขอส่งออกของฝ่ายผลิตไม่ระบุบริษัท · ผู้บริหารเลือกบริษัท (และปรับกำหนดได้) ตอนกดอนุมัติ
-- send_out_core รับ p_vendor null = ตรวจกติกาอย่างเดียว ให้ request_send_out ลองก่อนบันทึกคำขอ

alter table public.outsource_requests alter column vendor_id drop not null;

create or replace function private.send_out_core(p_job uuid, p_vendor bigint, p_last_station text,
  p_arrive_at timestamptz, p_lead_days numeric, p_back_at timestamptz, p_note text, p_request bigint) returns bigint
language plpgsql security definer set search_path = '' as $$
declare j public.jobs; cur text; span record; run_id bigint; vname text; n_items int; n_photos int; req_by uuid;
begin
  j := private.lock_job(p_job);
  -- บริษัทภายนอกจัดหาวัตถุดิบเอง จึงส่งออกจากขั้นรอผลิตได้โดยไม่ต้องเช็ค · ปล่อยแบบเดียวกับ release_job · ส่งไม่สำเร็จ = ย้อนกลับไปรอผลิตทั้งหมด
  if j.phase = 'materials' then
    select count(*) into n_items from public.job_materials where job_id = p_job;
    select count(*) into n_photos from public.job_material_photos where job_id = p_job;
    update public.jobs set queue_seq = nextval('public.job_queue_seq'),
      phase = case when j.needs_sample then 'sample' else 'production' end,
      first_piece_ok = case when j.needs_sample then first_piece_ok else false end,
      sew_count = case when j.needs_sample then sew_count else 0 end
      where id = p_job;
    perform private.enter_station(p_job, 1);
    perform private.log(p_job, 'released', case when j.needs_sample then 'sample' else 'production' end, null,
      case when j.needs_sample then jsonb_build_object('round', j.sample_round) else jsonb_build_object('sample', false) end
      || jsonb_build_object('manual', true, 'materials', n_items, 'photos', n_photos, 'outsource', true));
    select * into j from public.jobs where id = p_job;
  end if;
  if j.phase not in ('sample', 'production') then perform private.stale('งานไม่ได้อยู่ในสถานี'); end if;
  if j.station_status = 'out' then raise exception 'งานนี้อยู่ที่บริษัทภายนอกแล้ว' using errcode = 'P0001'; end if;
  if j.station_status is distinct from 'queued' then
    raise exception 'ส่งออกได้เฉพาะงานที่ยังไม่เริ่มสถานีนี้ (ตอนนี้: %)', case j.station_status when 'doing' then 'กำลังทำ' when 'hold' then 'พักงาน' else '-' end using errcode = 'P0001';
  end if;
  cur := private.station_at(j.route_code, j.station_seq);
  if not private.outsourceable(cur) then
    raise exception 'สถานี % ทำที่โรงงานเท่านั้น', private.station_name(cur) using errcode = 'P0001';
  end if;
  if p_vendor is not null then
    select name into vname from public.vendors where id = p_vendor and active;
    if vname is null then raise exception 'ไม่พบบริษัทนี้ เลือกบริษัทจากรายการ' using errcode = 'P0001'; end if;
  end if;
  perform private.check_out_plan(p_arrive_at, p_lead_days, p_back_at);
  select * into span from private.out_span(j.route_code, j.station_seq, coalesce(p_last_station, cur));
  -- งานแก้ (QC ส่งกลับ) ทำเฉพาะสถานีต้นเหตุแล้วกลับ QC
  if j.is_rework and span.to_seq <> j.station_seq then
    raise exception 'งานแก้ส่งออกได้เฉพาะสถานีต้นเหตุ (%) แล้วกลับมา QC', private.station_name(cur) using errcode = 'P0001';
  end if;
  -- ไม่มีบริษัท = ผู้เรียกแค่ตรวจ และต้องย้อนกลับเอง (งานรอผลิตถูกปล่อยเข้าไลน์ไปแล้วข้างบน)
  if p_vendor is null then return null; end if;

  insert into public.outsource_runs (job_id, vendor_id, from_seq, to_seq, stations, qty, is_rework, arrive_at, lead_days, back_at, note)
  values (p_job, p_vendor, j.station_seq, span.to_seq, span.stations,
          case when j.is_rework then coalesce(j.rework_qty, j.qty) else j.qty end, j.is_rework,
          p_arrive_at, p_lead_days, p_back_at, nullif(btrim(p_note), ''))
  returning id into run_id;
  perform set_config('pp142.outsource', '1', true);
  update public.jobs set station_status = 'out', station_started_at = null, stage_entered_at = now() where id = p_job;
  perform set_config('pp142.outsource', '', true);
  if 'sew' = any (span.stations) then
    perform private.leave_sewing(j.id, j.phase = 'sample' and not j.develop);
  end if;
  update public.outsource_requests set status = 'cancelled', decided_by = auth.uid(), decided_at = now(),
    reason = 'แอดมินส่งออกงานนี้แล้ว คำขอนี้ไม่ต้องอนุมัติ'
    where job_id = p_job and status = 'pending' and id is distinct from p_request;
  if p_request is not null then select requested_by into req_by from public.outsource_requests where id = p_request; end if;
  perform private.log(p_job, 'outsource_sent', j.phase, cur, jsonb_build_object(
    'run', run_id, 'vendor', vname, 'stations', to_jsonb(span.stations), 'arrive_at', p_arrive_at,
    'lead_days', p_lead_days, 'back_at', p_back_at, 'rework', j.is_rework, 'note', nullif(btrim(p_note), ''))
    || case when p_request is null then '{}'::jsonb else jsonb_build_object('request', p_request, 'requested_by', req_by) end);
  return run_id;
end $$;
revoke all on function private.send_out_core(uuid, bigint, text, timestamptz, numeric, timestamptz, text, bigint) from public, anon, authenticated;

create or replace function public.send_out(p_job uuid, p_vendor bigint, p_last_station text,
  p_arrive_at timestamptz, p_lead_days numeric, p_back_at timestamptz, p_note text default null) returns bigint
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_role('admin');
  if p_vendor is null then raise exception 'เลือกบริษัทที่จะส่งออก' using errcode = 'P0001'; end if;
  return private.send_out_core(p_job, p_vendor, p_last_station, p_arrive_at, p_lead_days, p_back_at, p_note, null);
end $$;

drop function if exists public.request_send_out(uuid, bigint, text, timestamptz, numeric, timestamptz, text, uuid);
create or replace function public.request_send_out(p_job uuid, p_last_station text,
  p_arrive_at timestamptz, p_lead_days numeric, p_back_at timestamptz, p_note text default null, p_request uuid default null) returns bigint
language plpgsql security definer set search_path = '' as $$
declare j public.jobs; cur text; span record; v_id bigint; prev text; who text;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
begin
  perform private.require_role('production');
  prev := private.claim_request(p_request, 'request_send_out');
  if prev is not null then return nullif(prev, '')::bigint; end if;
  j := private.lock_job(p_job);
  if exists (select 1 from public.outsource_requests where job_id = p_job and status = 'pending') then
    raise exception 'งานนี้มีคำขอส่งออกรอผู้บริหารอนุมัติอยู่แล้ว · ต้องการแก้ ให้ยกเลิกคำขอเดิมก่อน' using errcode = 'P0001';
  end if;
  -- ลองส่งจริงแล้วย้อนกลับทั้งหมด ให้คำขอผ่านกติกาเดียวกับ send_out ตั้งแต่ตอนขอ
  begin
    perform private.send_out_core(p_job, null, p_last_station, p_arrive_at, p_lead_days, p_back_at, p_note, null);
    raise exception 'dry run' using errcode = 'PPDRY';
  exception when sqlstate 'PPDRY' then null;
  end;
  cur := private.out_from_station(j);
  select * into span from private.out_span(j.route_code, case when j.phase = 'materials' then 1 else j.station_seq end, coalesce(p_last_station, cur));
  insert into public.outsource_requests (job_id, station_code, stations, vendor_id, last_station, arrive_at, lead_days, back_at, note)
  values (p_job, cur, span.stations, null, span.stations[cardinality(span.stations)], p_arrive_at, p_lead_days, p_back_at, v_note)
  returning id into v_id;
  select name into who from public.profiles where user_id = auth.uid();
  perform private.log(p_job, 'outsource_requested', j.phase, cur, jsonb_build_object(
    'request', v_id, 'stations', to_jsonb(span.stations), 'arrive_at', p_arrive_at,
    'lead_days', p_lead_days, 'back_at', p_back_at, 'note', v_note));
  perform private.inbox_emit('outsource_request', p_job, 'osr:' || v_id, 'ขอส่งออก ' || j.confirmation_no || ' รออนุมัติ',
    format('%s · %s · คาดว่าของกลับ %s น. · ขอโดย %s · เลือกบริษัทตอนกดอนุมัติ', j.customer_name, private.station_list(span.stations),
      to_char(p_back_at at time zone 'Asia/Bangkok', 'DD/MM HH24:MI'), coalesce(who, 'ฝ่ายผลิต')),
    array['manager']);
  perform private.finish_request(p_request, v_id::text);
  return v_id;
end $$;

drop function if exists public.approve_send_out(bigint);
create or replace function public.approve_send_out(p_req bigint, p_vendor bigint,
  p_arrive_at timestamptz default null, p_lead_days numeric default null, p_back_at timestamptz default null) returns bigint
language plpgsql security definer set search_path = '' as $$
declare r public.outsource_requests; j public.jobs; v_run bigint; vname text;
begin
  perform private.require_role('manager');
  if p_vendor is null then raise exception 'เลือกบริษัทที่จะส่งออกก่อนกดอนุมัติ' using errcode = 'P0001'; end if;
  r := private.lock_out_request(p_req);
  select * into j from public.jobs where id = r.job_id;
  if j.phase not in ('materials', 'sample', 'production') or private.out_from_station(j) is distinct from r.station_code then
    raise exception 'งานนี้ไม่ได้รอที่สถานี% แล้ว · กด "ไม่อนุมัติ" แล้วให้ฝ่ายผลิตขอใหม่', private.station_name(r.station_code) using errcode = 'P0001';
  end if;
  r.vendor_id := p_vendor;
  r.arrive_at := coalesce(p_arrive_at, r.arrive_at);
  r.lead_days := coalesce(p_lead_days, r.lead_days);
  r.back_at := coalesce(p_back_at, r.back_at);
  v_run := private.send_out_core(r.job_id, r.vendor_id, r.last_station, r.arrive_at, r.lead_days, r.back_at, r.note, r.id);
  update public.outsource_requests set status = 'approved', decided_by = auth.uid(), decided_at = now(), run_id = v_run,
    vendor_id = r.vendor_id, arrive_at = r.arrive_at, lead_days = r.lead_days, back_at = r.back_at
    where id = r.id;
  select name into vname from public.vendors where id = r.vendor_id;
  perform private.inbox_emit('outsource_decided', r.job_id, 'osd:' || r.id, 'อนุมัติส่งออก ' || j.confirmation_no,
    format('%s · %s → %s · คาดว่าของกลับ %s น. · แอดมินรับของกลับเมื่อของถึง', j.customer_name, private.station_list(r.stations), vname,
      to_char(r.back_at at time zone 'Asia/Bangkok', 'DD/MM HH24:MI')),
    array['production', 'admin']);
  return v_run;
end $$;

create or replace function public.reject_send_out(p_req bigint, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare r public.outsource_requests; j public.jobs; v_reason text := nullif(btrim(coalesce(p_reason, '')), ''); vname text;
begin
  perform private.require_role('manager');
  if v_reason is null then
    raise exception 'ใส่เหตุผลที่ไม่อนุมัติ ให้ฝ่ายผลิตรู้ว่าต้องทำอย่างไรต่อ' using errcode = '23514';
  end if;
  r := private.lock_out_request(p_req);
  select * into j from public.jobs where id = r.job_id;
  update public.outsource_requests set status = 'rejected', decided_by = auth.uid(), decided_at = now(), reason = v_reason where id = r.id;
  select name into vname from public.vendors where id = r.vendor_id;
  perform private.log(r.job_id, 'outsource_request_rejected', j.phase, r.station_code,
    jsonb_strip_nulls(jsonb_build_object('request', r.id, 'vendor', vname, 'reason', v_reason)));
  perform private.inbox_emit('outsource_decided', r.job_id, 'osd:' || r.id, 'ไม่อนุมัติส่งออก ' || j.confirmation_no,
    format('%s · %s · เหตุผล: %s', j.customer_name, private.station_list(r.stations), v_reason), array['production']);
end $$;

revoke all on function public.request_send_out(uuid, text, timestamptz, numeric, timestamptz, text, uuid) from public, anon;
revoke all on function public.approve_send_out(bigint, bigint, timestamptz, numeric, timestamptz) from public, anon;
grant execute on function public.request_send_out(uuid, text, timestamptz, numeric, timestamptz, text, uuid) to authenticated;
grant execute on function public.approve_send_out(bigint, bigint, timestamptz, numeric, timestamptz) to authenticated;
