-- รับใบ R&D แล้วส่งตัวอย่างเข้าไลน์: 1 สินค้า = 1 งาน Develop ต่อท้ายคิว "ขึ้นตัวอย่าง" ทันที (ข้ามรอผลิต) · jobs.develop_order_id ผูกใบ
-- บันทึกผลใบ R&D = ปิดงานตัวอย่างที่รอผล · ยกเลิกใบ = ยกเลิกงานในไลน์ · แอดมินบันทึกผลตัวอย่างงานจากใบ R&D ไม่ได้

alter table public.jobs add column if not exists develop_order_id bigint references public.develop_orders(id);
create index if not exists jobs_develop_order_idx on public.jobs (develop_order_id) where develop_order_id is not null;

drop view if exists public.job_live;
create view public.job_live with (security_invoker = true) as
select j.*,
  rs.station_code                                    as current_station,
  s.name                                             as current_station_name,
  private.last_seq(j.route_code)                     as last_seq,
  (select count(*) from public.job_materials m where m.job_id = j.id and m.checked_at is null)::int as materials_pending,
  (select array_agg(distinct m.dept) from public.job_materials m where m.job_id = j.id and m.checked_at is null) as materials_waiting_depts,
  (select i.reason from public.issues i where i.job_id = j.id and i.closed_at is null order by i.opened_at desc limit 1) as hold_reason,
  coalesce((select sum(q.passed) from public.qc_results q where q.job_id = j.id), 0)::int as qc_passed,
  private.sla_state_api(j.id)                        as sla
from public.jobs j
left join public.route_stations rs on rs.route_code = j.route_code and rs.seq = j.station_seq
left join public.stations s on s.code = rs.station_code;
revoke all on public.job_live from anon;
grant select on public.job_live to authenticated;

drop function if exists public.take_develop_order(bigint);
create or replace function public.take_develop_order(p_id bigint, p_lines jsonb default '[]'::jsonb, p_due date default null) returns void
language plpgsql security definer set search_path = '' as $$
declare d public.develop_orders; ln jsonb; it jsonb; n int; v_items int; v_seen int[] := '{}'; v_qty int; v_note text;
  pt public.product_types; v_route text; v_id uuid; v_no text; v_jobs text[] := '{}';
begin
  perform private.require_role('production');
  d := private.develop_lock(p_id);
  if d.status <> 'open' then
    raise exception 'ใบนี้%แล้ว · โหลดหน้าใหม่', private.develop_status_name(d.status) using errcode = 'P0001';
  end if;
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' then
    raise exception 'ข้อมูลงานที่ส่งเข้าไลน์ไม่ถูกต้อง · โหลดหน้าใหม่แล้วลองอีกครั้ง' using errcode = '23514';
  end if;
  v_items := jsonb_array_length(coalesce(d.spec -> 'items', '[]'::jsonb));
  if jsonb_array_length(p_lines) > 0 then
    if p_due is null then raise exception 'ใส่วันที่ต้องการตัวอย่าง ก่อนส่งเข้าไลน์' using errcode = '23514'; end if;
    perform private.develop_check_due(p_due);
  end if;
  update public.develop_orders set status = 'doing', taken_by = auth.uid(), taken_at = now() where id = p_id;
  for ln in select value from jsonb_array_elements(p_lines) loop
    n := case when jsonb_typeof(ln -> 'item') = 'number' then (ln ->> 'item')::numeric::int end;
    if n is null or n < 1 or n > v_items then
      raise exception 'ไม่พบงานที่เลือกในใบนี้ · โหลดหน้าใหม่แล้วลองอีกครั้ง' using errcode = '23514';
    end if;
    if n = any (v_seen) then raise exception 'งานที่ % ถูกเลือกซ้ำ', n using errcode = '23514'; end if;
    v_seen := v_seen || n;
    it := d.spec -> 'items' -> (n - 1);
    select * into pt from public.product_types where code = ln ->> 'product';
    if not found then raise exception 'งานที่ %: เลือกชนิดสินค้าที่ใช้ในไลน์ผลิต', n using errcode = '23514'; end if;
    v_route := ln ->> 'route';
    if not exists (select 1 from public.routes where code = v_route and active) then
      raise exception 'งานที่ %: เลือกเส้นทางผลิตของตัวอย่าง', n using errcode = '23514';
    end if;
    v_qty := case when jsonb_typeof(ln -> 'qty') = 'number' and (ln ->> 'qty') ~ '^[0-9]+$' then (ln ->> 'qty')::int end;
    if v_qty is null or v_qty < 1 or v_qty > 1000 then
      raise exception 'งานที่ %: จำนวนตัวอย่างต้องเป็นตัวเลข 1–1,000', n using errcode = '23514';
    end if;
    v_note := left(btrim(coalesce(ln ->> 'note', '')), 2000);
    v_no := d.doc_no || '-' || n;
    perform private.free_cancelled_no(v_no);
    insert into public.jobs (confirmation_no, customer_name, job_name, product_type_code, qty, unit, due_date, route_code, spec,
                             phase, needs_sample, develop, created_by, develop_order_id)
    values (v_no, 'งาน R&D (ภายใน)',
            left(btrim(it ->> 'product') || case when it ->> 'wearer' = 'เด็ก' then ' (เด็ก)' else '' end, 200),
            pt.code, v_qty, coalesce(nullif(btrim(it ->> 'unit'), ''), pt.unit), p_due, v_route,
            jsonb_build_object('develop_order', jsonb_build_object('id', d.id, 'doc_no', d.doc_no, 'item', n, 'note', v_note)),
            'materials', true, true, auth.uid(), d.id)
    returning id into v_id;
    perform private.log(v_id, 'received', 'materials', null,
      jsonb_build_object('route', v_route, 'qty', v_qty, 'sample', true, 'develop', true, 'develop_order', d.doc_no));
    -- ฝ่าย R&D เตรียมวัสดุเอง ไม่ผ่านเช็คลิสต์รอผลิต (รายการฟิล์มที่ทริกเกอร์เพิ่มให้ไม่ใช้)
    delete from public.job_materials where job_id = v_id;
    perform private.release_now(v_id, false);
    v_jobs := v_jobs || v_no;
  end loop;
  perform private.develop_log(p_id, 'taken', case when cardinality(v_jobs) > 0
    then jsonb_build_object('jobs', to_jsonb(v_jobs), 'due', p_due) else '{}'::jsonb end);
end $$;
revoke all on function public.take_develop_order(bigint, jsonb, date) from public, anon;
grant execute on function public.take_develop_order(bigint, jsonb, date) to authenticated;

create or replace function private.develop_line_left(p_id bigint) returns text
language sql stable security definer set search_path = '' as $$
  select string_agg(j.confirmation_no || ' (' || case j.phase when 'materials' then 'รอผลิต'
           else coalesce(st.name, 'ขึ้นตัวอย่าง') end || ')', ', ' order by j.confirmation_no)
  from public.jobs j
  left join public.route_stations rs on rs.route_code = j.route_code and rs.seq = j.station_seq
  left join public.stations st on st.code = rs.station_code
  where j.develop_order_id = p_id and j.phase in ('materials', 'sample', 'production')
$$;
revoke all on function private.develop_line_left(bigint) from public, anon, authenticated;

create or replace function private.develop_release_machines(p_job uuid) returns void
language sql security definer set search_path = '' as $$
  update public.machine_assignments set released_at = now(), released_by = (select auth.uid())
    where job_id = p_job and released_at is null;
  update public.machine_bookings set ends_at = now()
    where job_id = p_job and cancelled_at is null and starts_at < now() and ends_at > now();
  update public.machine_bookings set cancelled_at = now(), cancelled_by = (select auth.uid())
    where job_id = p_job and cancelled_at is null and starts_at >= now();
$$;
revoke all on function private.develop_release_machines(uuid) from public, anon, authenticated;

create or replace function public.finish_develop_order(p_id bigint, p_result text, p_where text, p_note text,
  p_photos text[] default '{}') returns void
language plpgsql security definer set search_path = '' as $$
declare d public.develop_orders; v_note text := nullif(btrim(coalesce(p_note, '')), ''); v_where text := nullif(btrim(coalesce(p_where, '')), '');
  v_photos text[]; v_aud text[]; v_left text; j public.jobs;
begin
  perform private.require_role('production');
  d := private.develop_lock(p_id);
  if d.status <> 'doing' then
    raise exception 'บันทึกผลได้เฉพาะใบที่กำลังทำ (ตอนนี้: %) · %', private.develop_status_name(d.status),
      case d.status when 'open' then 'กด "รับงาน" ก่อน' else 'โหลดหน้าใหม่' end using errcode = 'P0001';
  end if;
  if p_result is null or p_result not in ('pass', 'rework', 'fail') then
    raise exception 'เลือกผล (ผ่าน ใช้ได้ / ต้องแก้ต่อ / ไม่ผ่าน)' using errcode = '23514';
  end if;
  if p_result <> 'pass' and v_note is null then
    raise exception 'ผล "%" ต้องบอกสาเหตุหรือสิ่งที่ต้องแก้ในช่องบันทึกผล', case p_result when 'rework' then 'ต้องแก้ต่อ' else 'ไม่ผ่าน' end
      using errcode = '23514';
  end if;
  if char_length(coalesce(v_note, '')) > 2000 then raise exception 'บันทึกผลยาวเกิน 2,000 ตัวอักษร' using errcode = '23514'; end if;
  if char_length(coalesce(v_where, '')) > 300 then raise exception 'ที่เก็บไฟล์ / ตัวอย่างยาวเกิน 300 ตัวอักษร' using errcode = '23514'; end if;
  v_left := private.develop_line_left(p_id);
  if v_left is not null then
    raise exception 'ตัวอย่างยังเดินไลน์ไม่ครบ: % · ให้สถานีกดเสร็จให้ครบก่อน แล้วค่อยบันทึกผล', v_left using errcode = 'P0001';
  end if;
  v_photos := private.develop_photos(p_photos, '{}', 'รูปผลงาน');
  for j in select * from public.jobs where develop_order_id = p_id and phase = 'sample_review' order by confirmation_no for update loop
    insert into public.sample_results (job_id, round, result, note, by)
    values (j.id, j.sample_round, case when p_result = 'pass' then 'pass' else 'fail' end, v_note, auth.uid());
    perform private.log(j.id, 'sample_result', j.phase, null,
      jsonb_build_object('round', j.sample_round, 'pass', p_result = 'pass', 'note', v_note, 'develop', true, 'develop_result', p_result));
    -- ตัวอย่างอยู่กับฝ่าย R&D ไม่ได้ส่งลูกค้า จึงปิดการจัดส่งพร้อมกัน ไม่ค้างในรายการรอส่ง
    update public.jobs set phase = 'done', station_seq = null, station_status = null, station_started_at = null,
      is_rework = false, rework_qty = null, finished_at = now(), stage_entered_at = now(),
      delivered_at = now(), delivered_by = auth.uid(), delivery_note = 'ตัวอย่าง R&D · ปิดจากใบ ' || d.doc_no where id = j.id;
    perform private.develop_release_machines(j.id);
    perform private.log(j.id, 'done', 'done', null, jsonb_build_object('develop', true, 'develop_order', d.doc_no));
  end loop;
  update public.develop_orders set status = 'done', finished_by = auth.uid(), finished_at = now(), result = p_result,
    result_where = v_where, result_note = v_note, result_photos = v_photos where id = p_id;
  perform private.develop_log(p_id, 'finished', jsonb_build_object('result', p_result, 'photos', cardinality(v_photos)));
  select array_agg(distinct r) into v_aud from (
    select p.role r from public.profiles p where p.user_id = d.created_by and p.role in ('admin', 'manager', 'production')
    union select 'manager') x;
  perform private.inbox_emit('develop_done', null, 'dev:done:' || d.id,
    'งาน R&D เสร็จ ' || d.doc_no || ' · ' || case p_result when 'pass' then 'ผ่าน ใช้ได้' when 'rework' then 'ต้องแก้ต่อ' else 'ไม่ผ่าน' end,
    private.develop_title(d) || coalesce(' · ' || v_note, ''), v_aud);
end $$;

create or replace function public.cancel_develop_order(p_id bigint, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare d public.develop_orders; v_reason text := nullif(btrim(coalesce(p_reason, '')), ''); r text; j public.jobs; v_jobs text[] := '{}';
begin
  r := private.require_role('admin', 'manager', 'production');
  d := private.develop_lock(p_id);
  if d.status not in ('open', 'doing') then
    raise exception 'ใบนี้%แล้ว ยกเลิกไม่ได้', private.develop_status_name(d.status) using errcode = 'P0001';
  end if;
  if r not in ('owner', 'manager') and d.created_by is distinct from auth.uid() then
    raise exception 'ยกเลิกได้เฉพาะคนที่สั่งงาน หรือผู้บริหาร' using errcode = '42501';
  end if;
  if v_reason is null then raise exception 'ใส่เหตุผลที่ยกเลิก' using errcode = '23514'; end if;
  if char_length(v_reason) > 300 then raise exception 'เหตุผลยาวเกิน 300 ตัวอักษร' using errcode = '23514'; end if;
  for j in select * from public.jobs where develop_order_id = p_id and phase not in ('done', 'cancelled') order by confirmation_no for update loop
    if j.station_status = 'out' then
      raise exception 'ตัวอย่าง % อยู่ที่บริษัทภายนอก ให้แอดมินกด "รับของกลับ" ก่อน แล้วค่อยยกเลิก', j.confirmation_no using errcode = 'P0001';
    end if;
    update public.issues set closed_at = now(), closed_by = (select auth.uid()) where job_id = j.id and closed_at is null;
    update public.jobs set phase = 'cancelled', station_seq = null, station_status = null, station_started_at = null where id = j.id;
    perform private.develop_release_machines(j.id);
    perform private.log(j.id, 'job_cancelled', j.phase, private.station_at(j.route_code, j.station_seq),
      jsonb_build_object('reason', 'ยกเลิกใบ R&D ' || d.doc_no || ': ' || v_reason, 'station_status', j.station_status, 'develop_order', d.doc_no));
    begin
      perform private.inbox_emit('job_cancelled', j.id, 'cancel:' || j.id, 'ยกเลิกงาน ' || j.confirmation_no,
        format('%s · %s · เหตุผล: ยกเลิกใบ R&D · %s · หยุดทำงานนี้ทุกสถานี', j.customer_name, j.job_name, v_reason),
        array['admin', 'production', 'supervisor', 'qc', 'manager']);
    exception when others then
      perform private.inbox_log_error('cancel_develop_order', sqlerrm);
    end;
    v_jobs := v_jobs || j.confirmation_no;
  end loop;
  update public.develop_orders set status = 'cancelled', cancelled_by = auth.uid(), cancelled_at = now(), cancel_reason = v_reason where id = p_id;
  perform private.develop_log(p_id, 'cancelled', jsonb_build_object('reason', v_reason, 'from', d.status)
    || case when cardinality(v_jobs) > 0 then jsonb_build_object('jobs', to_jsonb(v_jobs)) else '{}'::jsonb end);
end $$;

create or replace function public.record_sample_result(p_job uuid, p_pass boolean, p_note text default null,
                                                       p_customer_confirmed_at date default null) returns void
language plpgsql security definer set search_path = '' as $$
declare j public.jobs;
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
    update public.jobs set phase = 'production', first_piece_ok = false, sew_count = 0 where id = p_job;
  else
    update public.jobs set phase = 'sample', sample_round = sample_round + 1 where id = p_job;
  end if;
  perform private.enter_station(p_job, 1);
  perform private.log(p_job, 'sample_result', j.phase, null,
    jsonb_build_object('round', j.sample_round, 'pass', p_pass, 'note', nullif(trim(p_note), '')));
end $$;
