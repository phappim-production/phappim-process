-- ตัวอย่างหลายชิ้น + เลือกหักจากออร์เดอร์ (spec.h.sample_qty / sample_order จากฟอร์มใบยืนยัน)
-- ตัวอย่างผ่าน + หักจากออร์เดอร์ = บันทึกผ่าน QC เท่าจำนวนตัวอย่าง · แบ่งงานต้องเหลือพอกับยอดที่นับแล้ว

-- ข้อความต้องตรงกับตัวเลือกในฟอร์มใบยืนยัน (SAMPLE_IN_ORDER)
create or replace function private.sample_credit(p_spec jsonb) returns int
language sql immutable set search_path = '' as $$
  select case
    when coalesce(p_spec->'h'->>'sample', '') <> 'ขึ้นตัวอย่าง (ลูกค้าจ่ายค่าตัวอย่าง)' then 0
    when coalesce(p_spec->'h'->>'sample_order', '') not like 'หักจากออร์เดอร์%' then 0
    when trim(coalesce(p_spec->'h'->>'sample_qty', '')) ~ '^[0-9]{1,6}$' then greatest(1, trim(p_spec->'h'->>'sample_qty')::int)
    else 1 end
$$;

create or replace function public.record_sample_result(p_job uuid, p_pass boolean, p_note text default null,
                                                       p_customer_confirmed_at date default null) returns void
language plpgsql security definer set search_path = '' as $$
declare j public.jobs; v_credit int := 0;
begin
  perform private.require_role('admin');
  j := private.lock_job(p_job);
  if j.phase <> 'sample_review' then perform private.stale('งานไม่ได้รอผลตัวอย่าง'); end if;
  if j.develop_order_id is not null then
    raise exception 'ตัวอย่างนี้มาจากใบ R&D % · ฝ่ายผลิตบันทึกผลที่ใบ R&D (เมนู งาน R&D)', (select o.doc_no from public.develop_orders o where o.id = j.develop_order_id)
      using errcode = 'P0001';
  end if;
  if p_pass is null then raise exception 'ต้องเลือกผล ผ่าน หรือ ไม่ผ่าน' using errcode = '23514'; end if;
  if not p_pass and coalesce(trim(p_note), '') = '' then
    raise exception 'ตัวอย่างไม่ผ่าน ต้องระบุสิ่งที่ต้องแก้' using errcode = '23514';
  end if;
  insert into public.sample_results (job_id, round, result, note, customer_confirmed_at, by)
  values (p_job, j.sample_round, case when p_pass then 'pass' else 'fail' end, nullif(trim(p_note), ''), p_customer_confirmed_at, auth.uid());
  if p_pass and j.develop then
    perform private.log(p_job, 'sample_result', j.phase, null,
      jsonb_build_object('round', j.sample_round, 'pass', true, 'note', nullif(trim(p_note), ''), 'develop', true));
    update public.jobs set phase = 'done', station_seq = null, station_status = null, station_started_at = null,
      is_rework = false, rework_qty = null, finished_at = now(), stage_entered_at = now() where id = p_job;
    -- ตัวอย่างที่ผ่านเย็บแล้วเก็บการจองจักรล่วงหน้าไว้ให้ผลิตจริง · งาน Develop ไม่ผลิตจริง จึงคืนทั้งหมด
    update public.machine_assignments set released_at = now(), released_by = (select auth.uid())
      where job_id = p_job and released_at is null;
    update public.machine_bookings set ends_at = now()
      where job_id = p_job and cancelled_at is null and starts_at < now() and ends_at > now();
    update public.machine_bookings set cancelled_at = now(), cancelled_by = (select auth.uid())
      where job_id = p_job and cancelled_at is null and starts_at >= now();
    perform private.log(p_job, 'done', 'done', null, jsonb_build_object('develop', true));
    return;
  end if;
  if p_pass then
    v_credit := private.sample_credit(j.spec);
    if v_credit > 0 and not private.cut_count_pending(j) then v_credit := least(v_credit, j.qty); end if;
    if v_credit > 0 then
      insert into public.qc_results (job_id, passed, failed, reasons, by)
      values (p_job, v_credit, 0, jsonb_build_array('ตัวอย่างที่ลูกค้ายืนยันแล้ว นับรวมในออร์เดอร์'), auth.uid());
    end if;
    update public.jobs set phase = 'production', first_piece_ok = false, sew_count = 0 where id = p_job;
  else
    update public.jobs set phase = 'sample', sample_round = sample_round + 1 where id = p_job;
  end if;
  perform private.enter_station(p_job, 1);
  perform private.log(p_job, 'sample_result', j.phase, null,
    jsonb_build_object('round', j.sample_round, 'pass', p_pass, 'note', nullif(trim(p_note), ''))
      || case when v_credit > 0 then jsonb_build_object('in_order', v_credit) else '{}' end);
end $$;

create or replace function public.split_job(p_job uuid, p_qty int, p_request uuid default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare j public.jobs; v_passed int; new_id uuid := gen_random_uuid(); new_no text; n int; nxt numeric; target numeric; prev text;
begin
  perform private.require_role('admin');
  perform pg_advisory_xact_lock(hashtext('pp142.job_queue'));
  -- จัดเลขคิวใหม่ก่อนล็อกแถวงาน (เหตุผลเดียวกับ move_job_ahead)
  select queue_seq into j.queue_seq from public.jobs where id = p_job;
  select min(queue_seq) into nxt from public.jobs where queue_seq > j.queue_seq;
  if nxt is not null and nxt - j.queue_seq < 2 then perform private.queue_renumber(); end if;
  j := private.lock_job(p_job);
  prev := private.claim_request(p_request, 'split_job');
  if prev is not null then return nullif(prev, '')::uuid; end if;
  if j.phase <> 'production' or j.station_status is distinct from 'queued' then
    raise exception 'แบ่งงานได้เฉพาะงานผลิตจริงที่ยังไม่เริ่มสถานีนี้' using errcode = 'P0001';
  end if;
  if private.cut_count_pending(j) then
    raise exception 'งานนี้ยังไม่ได้นับจำนวนหลังตัด แบ่งงานไม่ได้ · บันทึกจำนวนที่นับได้ก่อน' using errcode = 'P0001';
  end if;
  if j.is_rework then raise exception 'งานแก้แบ่งไม่ได้ (ส่งแก้ตามจำนวนที่ QC ส่งกลับ)' using errcode = 'P0001'; end if;
  if private.station_at(j.route_code, j.station_seq) = 'qc_pack' then raise exception 'งานที่ QC + Packing แบ่งไม่ได้' using errcode = 'P0001'; end if;
  if p_qty is null or p_qty < 1 or p_qty >= j.qty then
    raise exception 'จำนวนที่แบ่งต้องอยู่ระหว่าง 1 ถึง % %', j.qty - 1, j.unit using errcode = 'P0001';
  end if;
  v_passed := coalesce((select sum(q.passed) from public.qc_results q where q.job_id = p_job), 0);
  if j.qty - p_qty < v_passed then
    raise exception 'งานนี้มีตัวอย่างที่นับรวมออร์เดอร์แล้ว % % · แบ่งออกได้ไม่เกิน % %', v_passed, j.unit, j.qty - v_passed, j.unit using errcode = 'P0001';
  end if;
  n := 2;
  while exists (select 1 from public.jobs where confirmation_no = j.confirmation_no || '-' || n) loop n := n + 1; end loop;
  new_no := j.confirmation_no || '-' || n;
  -- คิวถัดจากงานเดิมทันที (ไม่ต่อท้ายคิว · ทั้งสองส่วนเป็นงานเดียวกันที่รับเข้ามาพร้อมกัน)
  select min(queue_seq) into nxt from public.jobs where queue_seq > j.queue_seq;
  if nxt is not null and nxt - j.queue_seq < 2 then perform private.stale('เลขคิวเพิ่งถูกจัดใหม่'); end if;
  -- งานสุดท้ายของคิว: ใช้เลขถัดไปจาก sequence ไม่อย่างนั้นแบ่งซ้ำแล้วได้เลขชนกับงานที่รับเข้าถัดไป
  target := case when nxt is null then nextval('public.job_queue_seq') else floor((j.queue_seq + nxt) / 2) end;

  insert into public.jobs select (jsonb_populate_record(null::public.jobs, to_jsonb(j) || jsonb_build_object(
    'id', new_id, 'confirmation_no', new_no, 'qty', p_qty, 'spare_qty', 0, 'sew_count', 0,
    'queue_seq', target, 'created_at', now(), 'created_by', auth.uid(), 'stage_entered_at', now()))).*;
  update public.jobs set qty = qty - p_qty where id = p_job;
  perform private.log(p_job, 'job_split', j.phase, private.station_at(j.route_code, j.station_seq),
    jsonb_build_object('child', new_no, 'qty', p_qty, 'left', j.qty - p_qty));
  perform private.log(new_id, 'job_split_from', j.phase, private.station_at(j.route_code, j.station_seq),
    jsonb_build_object('parent', j.confirmation_no, 'qty', p_qty, 'parent_left', j.qty - p_qty));
  perform private.finish_request(p_request, new_id::text);
  return new_id;
end $$;
