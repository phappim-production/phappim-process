-- วันนัดผลิตมีเวลาด้วย (start_at/finish_at timestamptz) · เทียบวันส่งลูกค้าเฉพาะวัน · เลยเวลานัดเสร็จ = เตือน
-- แถวเดิมที่มีแค่วัน: เริ่ม 09:00 · เสร็จ 18:00 ตามเวลาทำงาน

drop trigger if exists job_plans_ce_year on public.job_plans;
alter table public.job_plans drop constraint if exists job_plans_finish_after_start;
do $$
begin
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'job_plans' and column_name = 'start_on') then
    alter table public.job_plans rename column start_on to start_at;
    alter table public.job_plans rename column finish_on to finish_at;
    alter table public.job_plans alter column start_at type timestamptz using ((start_at + time '09:00') at time zone 'Asia/Bangkok');
    alter table public.job_plans alter column finish_at type timestamptz using ((finish_at + time '18:00') at time zone 'Asia/Bangkok');
  end if;
end $$;
alter table public.job_plans add constraint job_plans_finish_after_start check (finish_at > start_at);
create trigger job_plans_ce_year before insert or update of start_at, finish_at on public.job_plans
  for each row execute function private.guard_ce_year('start_at', 'finish_at');

drop function if exists public.set_job_plan(uuid, date, date, text);
create or replace function public.set_job_plan(p_job uuid, p_start timestamptz, p_finish timestamptz, p_reason text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare
  j public.jobs;
  v_old public.job_plans;
  v_reason text := nullif(left(btrim(regexp_replace(coalesce(p_reason, ''), '[[:space:]]+', ' ', 'g')), 300), '');
  v_start timestamptz := date_trunc('minute', p_start);
  v_finish timestamptz := date_trunc('minute', p_finish);
  v_changed boolean;
  v_late boolean;
  v_head text;
begin
  perform private.require_role('production');
  j := private.lock_job(p_job);
  if j.phase = 'cancelled' then raise exception 'งานนี้ถูกยกเลิกแล้ว' using errcode = 'P0001'; end if;
  if j.phase = 'done' then perform private.stale('งานนี้เสร็จแล้ว'); end if;
  if j.phase = 'materials' then
    raise exception 'งานยังรอผลิต · นัดวันเริ่มและวันคาดว่าเสร็จได้หลังแอดมินปล่อยเข้าไลน์การผลิต' using errcode = 'P0001';
  end if;
  if v_start is null or v_finish is null then raise exception 'เลือกวันเวลาเริ่มและวันเวลาคาดว่าเสร็จให้ครบ' using errcode = '23514'; end if;
  if v_finish <= v_start then raise exception 'เวลาคาดว่าเสร็จต้องหลังเวลาเริ่ม' using errcode = '23514'; end if;
  if v_finish < date_trunc('minute', now()) then raise exception 'เวลาคาดว่าเสร็จต้องไม่ก่อนตอนนี้' using errcode = '23514'; end if;
  select * into v_old from public.job_plans where job_id = p_job;
  v_changed := found;
  if v_changed and v_old.start_at = v_start and v_old.finish_at = v_finish then return; end if;
  if v_changed and v_reason is null then
    raise exception 'เลื่อนวันต้องบอกเหตุผล (แอดมินเห็นเหตุผลนี้เพื่อแจ้งลูกค้า)' using errcode = '23514';
  end if;
  v_late := (v_finish at time zone 'Asia/Bangkok')::date > j.due_date;
  insert into public.job_plans (job_id, start_at, finish_at, reason, set_by, set_at)
    values (p_job, v_start, v_finish, v_reason, auth.uid(), now())
    on conflict (job_id) do update set start_at = excluded.start_at, finish_at = excluded.finish_at,
      reason = excluded.reason, set_by = excluded.set_by, set_at = excluded.set_at;
  perform private.log(p_job, case when v_changed then 'plan_changed' else 'plan_set' end, j.phase, null,
    jsonb_build_object('start', v_start, 'finish', v_finish, 'from_start', v_old.start_at, 'from_finish', v_old.finish_at,
      'reason', v_reason, 'due', j.due_date, 'late', v_late));
  if v_changed or v_late then
    v_head := format('%s · %s %s · เริ่ม %s · คาดว่าเสร็จ %s',
      j.customer_name, (select pt.name from public.product_types pt where pt.code = j.product_type_code),
      private.job_qty_text(j.qty, j.unit, j.count_after_cut and j.cut_counted_at is null),
      private.material_time(v_start), private.material_time(v_finish));
    perform private.inbox_emit('job_plan', p_job,
      'plan:' || p_job || ':' || to_char(clock_timestamp(), 'YYYYMMDDHH24MISSUS'),
      case when v_changed and v_late then 'เลื่อนวันเสร็จ · ไม่ทันวันส่ง '
           when v_changed then 'ฝ่ายผลิตเลื่อนวัน '
           else 'คาดว่าเสร็จไม่ทันวันส่ง ' end || j.confirmation_no,
      v_head
        || case when v_changed then format(' (เดิม %s – %s) · เหตุผล: %s', private.material_time(v_old.start_at), private.material_time(v_old.finish_at), v_reason) else '' end
        || case when v_late then format(' · เลยวันส่งลูกค้า %s · แจ้งลูกค้า หรือคุยกับฝ่ายผลิต', private.thai_date(j.due_date)) else '' end,
      array['admin']);
  end if;
end $$;
revoke all on function public.set_job_plan(uuid, timestamptz, timestamptz, text) from public, anon;
grant execute on function public.set_job_plan(uuid, timestamptz, timestamptz, text) to authenticated;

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
  v_missing text[] := '{}';
begin
  for j in
    select jb.*, pt.name as product_name, jp.finish_at as plan_finish, (jp.job_id is not null) as has_plan
    from public.jobs jb
    join public.product_types pt on pt.code = jb.product_type_code
    left join public.job_plans jp on jp.job_id = jb.id
    where jb.phase not in ('done', 'cancelled')
    order by jb.due_date, jb.confirmation_no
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
        -- คีย์แยกจากตอนรอผลิต: วันที่ปล่อยงานแอดมินอาจได้เตือนไปแล้ว ฝ่ายผลิตต้องได้เตือนด้วย
        if private.inbox_emit('materials_late', j.id, 'matline:' || j.id || ':' || to_char(v_today, 'YYYY-MM-DD'),
          'วัตถุดิบเลยกำหนดรับ ' || j.confirmation_no,
          format('%s · %s %s · อยู่ในไลน์การผลิตแล้ว · ยังไม่ได้รับ %s รายการ: %s · ตามของ แล้วติ๊กเมื่อได้รับ หรือแก้วันที่คาดว่าได้รับ',
            j.customer_name, j.product_name, v_qty, v_due_n, v_due),
          array['admin', 'production'])
        then v_added := v_added + 1; end if;
      end if;
    end if;

    if j.phase in ('sample', 'sample_review', 'production') then
      if not j.has_plan then
        -- วันที่ปล่อยเข้าไลน์ให้เวลาฝ่ายผลิตนัดก่อน เตือนตั้งแต่วันถัดไป · งาน Develop ไม่มีเวลาผลิตจึงไม่เตือน
        if coalesce((v_lead->>'lead_start')::date, v_today) < v_today then v_missing := v_missing || j.confirmation_no; end if;
      elsif j.plan_finish < now() then
        if private.inbox_emit('job_plan', j.id, 'planlate:' || j.id || ':' || to_char(v_today, 'YYYY-MM-DD'),
          'เลยวันที่นัดเสร็จ ' || j.confirmation_no,
          format('%s · %s %s · ฝ่ายผลิตนัดเสร็จ %s แต่งานยังไม่เสร็จ · ฝ่ายผลิตเลื่อนวันพร้อมเหตุผล ให้แอดมินแจ้งลูกค้า',
            j.customer_name, j.product_name, v_qty, private.material_time(j.plan_finish)),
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

  if cardinality(v_missing) > 0 then
    if private.inbox_emit('job_plan', null, 'planmissing:' || to_char(v_today, 'YYYY-MM-DD'),
      'ยังไม่นัดวันเริ่ม/วันเสร็จ ' || cardinality(v_missing) || ' งาน',
      'ใส่วันเวลาเริ่มและวันเวลาคาดว่าเสร็จ ให้แอดมินแจ้งลูกค้าได้: ' || array_to_string(v_missing[1:10], ', ')
        || case when cardinality(v_missing) > 10 then format(' และอีก %s งาน', cardinality(v_missing) - 10) else '' end,
      array['production'])
    then v_added := v_added + 1; end if;
  end if;

  return v_added;
end $$;
