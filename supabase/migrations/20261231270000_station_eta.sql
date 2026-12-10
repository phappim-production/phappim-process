-- เวลาคาดว่าเสร็จรายสถานี: คนกดเริ่มใส่ตอนเริ่ม · เลื่อนต้องมีเหตุผล + แจ้งแอดมิน
-- เก็บเป็น event station_eta (ต่อรอบสถานี payload.visit) ไม่มีตารางใหม่

create or replace function public.set_station_eta(p_job uuid, p_station text, p_finish timestamptz, p_reason text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare
  j public.jobs;
  cur text;
  r text;
  v_finish timestamptz := date_trunc('minute', p_finish);
  v_reason text := nullif(left(btrim(regexp_replace(coalesce(p_reason, ''), '[[:space:]]+', ' ', 'g')), 300), '');
  v_old timestamptz;
  v_had boolean;
  v_year int;
begin
  r := private.require_role('supervisor', 'qc');
  j := private.lock_job(p_job);
  if j.phase = 'cancelled' then raise exception 'งานนี้ถูกยกเลิกแล้ว' using errcode = 'P0001'; end if;
  if j.phase not in ('sample', 'production') or j.station_seq is null then
    perform private.stale('งานนี้ไม่ได้อยู่ที่สถานีใดแล้ว');
  end if;
  cur := private.station_at(j.route_code, j.station_seq);
  if p_station is not null and p_station is distinct from cur then
    perform private.stale('งานนี้ไปอยู่สถานีอื่นแล้ว');
  end if;
  if r = 'qc' and cur <> 'qc_pack' then
    raise exception 'ฝ่าย QC ใส่เวลาคาดว่าเสร็จได้เฉพาะสถานี QC + Packing' using errcode = '42501';
  end if;
  if coalesce(j.station_status, '') not in ('doing', 'hold') then
    raise exception 'ใส่เวลาคาดว่าเสร็จได้หลังกดเริ่มที่สถานีนี้' using errcode = 'P0001';
  end if;
  if v_finish is null then raise exception 'เลือกวันเวลาคาดว่าสถานีนี้จะเสร็จ' using errcode = '23514'; end if;
  v_year := extract(year from v_finish at time zone 'Asia/Bangkok');
  if v_year > 2399 then
    raise exception 'ปี % ไม่ถูกต้อง · ระบบใช้ปี ค.ศ. (พ.ศ. 2569 = ค.ศ. 2026) เลือกวันจากปฏิทินใหม่', v_year using errcode = '22008';
  end if;
  if v_finish < date_trunc('minute', now()) then
    raise exception 'เวลาคาดว่าเสร็จต้องไม่ก่อนตอนนี้' using errcode = '23514';
  end if;
  select (e.payload->>'finish')::timestamptz into v_old
    from public.events e
    where e.job_id = p_job and e.type = 'station_eta' and e.station_code = cur and e.phase = j.phase
      and (e.payload->>'visit')::int = j.visit
    order by e.id desc limit 1;
  v_had := found;
  if v_had and v_old = v_finish then return; end if;
  if v_had and v_reason is null then
    raise exception 'เลื่อนเวลาคาดว่าเสร็จต้องบอกเหตุผล (แอดมินเห็นเหตุผลนี้เพื่อแจ้งลูกค้า)' using errcode = '23514';
  end if;
  perform private.log(p_job, 'station_eta', j.phase, cur,
    jsonb_build_object('visit', j.visit, 'finish', v_finish, 'from', v_old, 'reason', v_reason, 'rework', j.is_rework));
  if v_had then
    perform private.inbox_emit('job_plan', p_job,
      'seta:' || p_job || ':' || to_char(clock_timestamp(), 'YYYYMMDDHH24MISSUS'),
      format('เลื่อนเวลาเสร็จ%s %s', (select s.name from public.stations s where s.code = cur), j.confirmation_no),
      format('%s · %s %s · %sคาดว่าเสร็จ %s (เดิม %s) · เหตุผล: %s',
        j.customer_name, (select pt.name from public.product_types pt where pt.code = j.product_type_code),
        private.job_qty_text(j.qty, j.unit, j.count_after_cut and j.cut_counted_at is null),
        (select s.name from public.stations s where s.code = cur) || ' ',
        private.material_time(v_finish), private.material_time(v_old), v_reason),
      array['admin']);
  end if;
end $$;
revoke all on function public.set_station_eta(uuid, text, timestamptz, text) from public, anon;
grant execute on function public.set_station_eta(uuid, text, timestamptz, text) to authenticated;
