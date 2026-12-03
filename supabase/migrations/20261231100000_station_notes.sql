-- คอมเมนต์งานที่สถานี (ไม่บังคับ · ไม่พักงาน · ไม่เปลี่ยนสถานะ) · เก็บเป็น events ชนิด station_note
create or replace function public.add_station_note(p_job uuid, p_station text, p_note text, p_request uuid default null) returns void
language plpgsql security definer set search_path = '' as $$
declare j public.jobs; cur text; r text;
  v_note text := nullif(regexp_replace(coalesce(p_note, ''), '^\s+|\s+$', '', 'g'), '');
begin
  r := private.require_role('supervisor', 'qc', 'admin', 'manager');
  if private.claim_request(p_request, 'add_station_note') is not null then return; end if;
  if v_note is null then
    raise exception 'พิมพ์คอมเมนต์ก่อนกดบันทึก' using errcode = '23514';
  end if;
  if char_length(v_note) > 500 then
    raise exception 'คอมเมนต์ยาวเกิน 500 ตัวอักษร ย่อให้สั้นลงแล้วบันทึกอีกครั้ง' using errcode = '23514';
  end if;
  j := private.lock_job(p_job);
  if j.phase not in ('sample', 'production') or j.station_seq is null then
    raise exception 'งานนี้ไม่ได้อยู่ที่สถานีใดแล้ว คอมเมนต์ที่สถานีไม่ได้' using errcode = 'P0001';
  end if;
  if j.station_status = 'out' then
    raise exception 'งานนี้อยู่ที่บริษัทภายนอก คอมเมนต์ที่สถานีไม่ได้' using errcode = 'P0001';
  end if;
  cur := private.station_at(j.route_code, j.station_seq);
  if p_station is not null and p_station is distinct from cur then
    perform private.stale('งานนี้ไปอยู่สถานีอื่นแล้ว');
  end if;
  if r = 'qc' and cur <> 'qc_pack' then
    raise exception 'ฝ่าย QC คอมเมนต์ได้เฉพาะสถานี QC + Packing' using errcode = '42501';
  end if;
  perform private.log(p_job, 'station_note', j.phase, cur,
    jsonb_build_object('note', v_note, 'visit', j.visit, 'status', j.station_status, 'rework', j.is_rework));
  perform private.finish_request(p_request, '');
end $$;
revoke all on function public.add_station_note(uuid, text, text, uuid) from public, anon;
grant execute on function public.add_station_note(uuid, text, text, uuid) to authenticated;
