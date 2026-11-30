-- กดเสร็จสถานีใส่หมายเหตุได้ (ไม่บังคับ) · หน้าจอใช้กับ QC + Packing · เก็บใน events.payload.note ของ station_done
drop function if exists public.finish_station(uuid, text);
create or replace function public.finish_station(p_job uuid, p_station text default null, p_note text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare j public.jobs; cur text; miss text[]; lead jsonb; v_last int; next_seq int; r text;
  v_note text := nullif(regexp_replace(coalesce(p_note, ''), '^\s+|\s+$', '', 'g'), '');
begin
  r := private.require_role('supervisor', 'qc');
  j := private.lock_job(p_job);
  if j.station_status is distinct from 'doing' then
    if j.station_status = 'hold' then raise exception 'งานนี้พักอยู่ กด "แก้แล้ว" ก่อน' using errcode = 'P0001'; end if;
    perform private.stale('สถานีนี้ยังไม่ได้เริ่มหรือเสร็จไปแล้ว');
  end if;
  cur := private.station_at(j.route_code, j.station_seq);
  -- คำขอจากหน้าสถานีเดิมที่ส่งช้า/ซ้ำ ต้องไม่จบสถานีถัดไปที่เพิ่งเริ่ม
  if p_station is not null and p_station is distinct from cur then
    perform private.stale('งานนี้ไปอยู่สถานีอื่นแล้ว');
  end if;
  if r = 'qc' and cur <> 'qc_pack' then raise exception 'ฝ่าย QC กดเสร็จได้เฉพาะสถานี QC + Packing' using errcode = '42501'; end if;
  if char_length(coalesce(v_note, '')) > 500 then
    raise exception 'หมายเหตุยาวเกิน 500 ตัวอักษร ย่อให้สั้นลงแล้วกดเสร็จอีกครั้ง' using errcode = '23514';
  end if;

  miss := private.missing_substeps(p_job);
  if cardinality(miss) > 0 then
    raise exception 'ยังกดเสร็จไม่ได้: %', array_to_string(miss, ' · ') using errcode = 'P0001';
  end if;

  v_last := private.last_seq(j.route_code);
  if j.is_rework and cur <> 'qc_pack' then
    next_seq := v_last;                       -- งานแก้เสร็จ กลับ QC ทันที
  elsif j.station_seq < v_last then
    next_seq := j.station_seq + 1;
  end if;

  lead := private.lead_state(p_job);
  if next_seq is null and j.phase = 'production' and coalesce((lead->>'lead_over')::boolean, false)
     and not coalesce((lead->>'lead_reported')::boolean, false) then
    raise exception 'งานนี้เกินเวลาผลิต % วันทำงาน (ครบ %) · ส่งรายงานสาเหตุที่ช้าก่อนกด QC + Packing เสร็จ',
      lead->>'lead_days', private.thai_date((lead->>'lead_due')::date) using errcode = 'P0001';
  end if;

  perform private.log(p_job, 'station_done', j.phase, cur, jsonb_build_object('visit', j.visit, 'rework', j.is_rework, 'lead', lead)
    || case when v_note is null then '{}'::jsonb else jsonb_build_object('note', v_note) end);

  if next_seq is not null then
    perform private.enter_station(p_job, next_seq);
  elsif j.phase = 'sample' then
    update public.jobs set phase = 'sample_review', station_seq = null, station_status = null,
      station_started_at = null, stage_entered_at = now() where id = p_job;
    perform private.log(p_job, 'sample_sent', 'sample', null, jsonb_build_object('round', j.sample_round));
  else
    update public.jobs set phase = 'done', station_seq = null, station_status = null, station_started_at = null,
      is_rework = false, rework_qty = null, finished_at = now(), stage_entered_at = now() where id = p_job;
    perform private.log(p_job, 'done', 'done', null);
  end if;
end $$;
revoke all on function public.finish_station(uuid, text, text) from public, anon;
grant execute on function public.finish_station(uuid, text, text) to authenticated;
