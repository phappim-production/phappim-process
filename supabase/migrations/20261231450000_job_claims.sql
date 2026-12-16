-- งานเคลม: รับเคลมจากงานที่ส่งแล้ว → QC ตรวจ → ผู้บริหารตัดสิน → เปิดงานแก้ / ผลิตใหม่เลข -C → ส่งคืน

create table if not exists public.job_claims (
  id              bigint generated always as identity primary key,
  claim_no        text not null unique,
  job_id          uuid not null references public.jobs (id),
  status          text not null default 'received' check (status in ('received', 'inspected', 'decided', 'closed', 'cancelled')),
  reported_on     date not null,
  delivered_on    date not null,
  late            boolean not null generated always as (reported_on - delivered_on > 7) stored,
  qty             int not null check (qty > 0),
  unit            text not null,
  sizes           text check (char_length(sizes) <= 200),
  symptoms        text[] not null check (cardinality(symptoms) > 0
                    and symptoms <@ array['seam', 'peel', 'color', 'size', 'print', 'short', 'stain', 'other']),
  detail          text check (char_length(detail) <= 500),
  goods           text not null check (goods in ('here', 'coming', 'none')),
  opened_by       uuid references auth.users (id) default auth.uid(),
  opened_at       timestamptz not null default now(),
  received_qty    int check (received_qty between 0 and qty),
  defective_qty   int check (defective_qty between 0 and qty),
  source_station  text references public.stations (code),
  finding         text check (char_length(finding) <= 500),
  advice          text check (advice in ('fix', 'remake', 'not_fault')),
  inspected_by    uuid references auth.users (id),
  inspected_at    timestamptz,
  decision        text check (decision in ('fix', 'remake', 'reject')),
  start_station   text references public.stations (code),
  decision_reason text check (char_length(decision_reason) <= 500),
  promised_on     date,
  decided_by      uuid references auth.users (id),
  decided_at      timestamptz,
  return_note     text check (char_length(return_note) <= 200),
  returned_by     uuid references auth.users (id),
  returned_at     timestamptz,
  cancel_reason   text check (char_length(cancel_reason) <= 500),
  cancelled_by    uuid references auth.users (id),
  cancelled_at    timestamptz
);
create index if not exists job_claims_job_idx on public.job_claims (job_id);
create index if not exists job_claims_status_idx on public.job_claims (status);
create index if not exists job_claims_source_idx on public.job_claims (source_station);
create index if not exists job_claims_start_idx on public.job_claims (start_station);
create index if not exists job_claims_opened_by_idx on public.job_claims (opened_by);
create index if not exists job_claims_inspected_by_idx on public.job_claims (inspected_by);
create index if not exists job_claims_decided_by_idx on public.job_claims (decided_by);
create index if not exists job_claims_returned_by_idx on public.job_claims (returned_by);
create index if not exists job_claims_cancelled_by_idx on public.job_claims (cancelled_by);

create table if not exists public.job_claim_photos (
  id       bigint generated always as identity primary key,
  claim_id bigint not null references public.job_claims (id),
  kind     text not null check (kind in ('customer', 'qc')),
  path     text not null check (char_length(path) <= 300),
  by       uuid references auth.users (id) default auth.uid(),
  at       timestamptz not null default now(),
  unique (claim_id, kind, path)
);
create index if not exists job_claim_photos_path_idx on public.job_claim_photos (path);
create index if not exists job_claim_photos_by_idx on public.job_claim_photos (by);

alter table public.jobs add column if not exists claim_id bigint references public.job_claims (id);
create index if not exists jobs_claim_idx on public.jobs (claim_id) where claim_id is not null;

create or replace function private.claim_reader() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(private.my_role() in ('owner', 'manager', 'admin', 'production', 'supervisor', 'qc'), false)
    or private.staff_at_qc_pack()
$$;

create or replace function private.staff_sees_claim(p_claim bigint) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(private.my_role() = 'staff', false) and exists (
    select 1 from public.jobs j
      join public.route_stations rs on rs.route_code = j.route_code
      join public.staff_stations ss on ss.station_code = rs.station_code
    where j.claim_id = p_claim and ss.user_id = (select auth.uid()))
$$;
revoke all on function private.claim_reader(), private.staff_sees_claim(bigint) from public, anon;
grant execute on function private.claim_reader(), private.staff_sees_claim(bigint) to authenticated;

alter table public.job_claims enable row level security;
alter table public.job_claim_photos enable row level security;
drop policy if exists job_claims_read on public.job_claims;
create policy job_claims_read on public.job_claims for select to authenticated
  using ((select private.claim_reader()) or private.staff_sees_claim(id));
drop policy if exists job_claim_photos_read on public.job_claim_photos;
create policy job_claim_photos_read on public.job_claim_photos for select to authenticated
  using ((select private.claim_reader()) or private.staff_sees_claim(claim_id));
revoke all on public.job_claims, public.job_claim_photos from public, anon, authenticated;
grant select on public.job_claims, public.job_claim_photos to authenticated;

do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'job_claims') then
    alter publication supabase_realtime add table public.job_claims;
  end if;
end $$;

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
  private.sla_state_api(j.id)                        as sla,
  case when j.claim_id is not null then (
    select jsonb_build_object('id', c.id, 'no', c.claim_no, 'job_id', c.job_id, 'decision', c.decision, 'symptoms', c.symptoms,
      'detail', c.detail, 'finding', c.finding, 'sizes', c.sizes, 'station', c.start_station,
      'job_no', (select o.confirmation_no from public.jobs o where o.id = c.job_id),
      'sheet_id', coalesce((select o.id from public.jobs o where o.confirmation_no = regexp_replace(c.claim_no, '-C[0-9]+$', '')), c.job_id),
      'photos', (select coalesce(jsonb_agg(p.path order by p.kind desc, p.id), '[]'::jsonb) from public.job_claim_photos p where p.claim_id = c.id))
    from public.job_claims c where c.id = j.claim_id) end as claim
from public.jobs j
left join public.route_stations rs on rs.route_code = j.route_code and rs.seq = j.station_seq
left join public.stations s on s.code = rs.station_code;
revoke all on public.job_live from anon;
grant select on public.job_live to authenticated;

create or replace function private.is_claim_no(p_no text) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(p_no ~* '-C[0-9]+(-[0-9]+)*\s*$', false)
$$;

create or replace function private.doc_no_case_check(p_no text) returns void
language plpgsql stable security definer set search_path = '' as $$
declare v_other text;
begin
  if private.is_claim_no(p_no) then
    raise exception 'เลขที่ลงท้าย -C ตามด้วยตัวเลข (%) ใช้กับงานเคลมเท่านั้น ระบบออกเลขให้เอง · ลูกค้าเคลมให้กดรับเคลมที่หน้างานเคลม · ใบใหม่ให้ใช้เลขอื่น', p_no
      using errcode = '23514';
  end if;
  select confirmation_no into v_other from public.jobs
    where lower(confirmation_no) = lower(p_no) and confirmation_no <> p_no and phase <> 'cancelled' limit 1;
  if v_other is null then
    select confirmation_no into v_other from public.confirmation_drafts
      where lower(confirmation_no) = lower(p_no) and confirmation_no <> p_no and status = 'draft' limit 1;
  end if;
  if v_other is not null then
    raise exception 'เลขที่ใบ % ซ้ำกับใบ % ที่มีในระบบแล้ว (ต่างกันแค่ตัวพิมพ์เล็ก-ใหญ่) · ถ้าเป็นใบเดียวกัน ให้แก้เลขในฟอร์มเป็น % · ถ้าเป็นใบใหม่ ให้ใช้เลขอื่น', p_no, v_other, v_other
      using errcode = '23505';
  end if;
end $$;

-- งานเคลมใช้สเปกของงานเดิมที่อาจรับก่อนมีกฎเส้นทางชุดนี้ จึงไม่ตรวจซ้ำตอนเปิดงาน
drop trigger if exists jobs_guard_service on public.jobs;
create trigger jobs_guard_service before insert on public.jobs
  for each row when (new.claim_id is null) execute function private.guard_service_job();
drop trigger if exists jobs_guard_service_update on public.jobs;
create trigger jobs_guard_service_update before update of spec, route_code, product_type_code on public.jobs
  for each row execute function private.guard_service_job();
drop trigger if exists jobs_guard_flat_dtf on public.jobs;
create trigger jobs_guard_flat_dtf before insert on public.jobs
  for each row when (new.claim_id is null) execute function private.guard_flat_dtf();
drop trigger if exists jobs_guard_flat_dtf_update on public.jobs;
create trigger jobs_guard_flat_dtf_update before update of route_code, product_type_code on public.jobs
  for each row execute function private.guard_flat_dtf();

create or replace function private.guard_claim_spec() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception 'งานเคลม % ใช้ใบยืนยันของงานเดิม แก้ใบยืนยันที่งานนี้ไม่ได้', old.confirmation_no using errcode = 'P0001';
end $$;
drop trigger if exists jobs_guard_claim_spec on public.jobs;
create trigger jobs_guard_claim_spec before update of spec on public.jobs
  for each row when (old.claim_id is not null and new.spec is distinct from old.spec) execute function private.guard_claim_spec();

create or replace function private.claim_notify(p_kind text, p_claim bigint, p_key text, p_title text, p_body text, p_audience text[]) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.inbox_emit(p_kind, (select c.job_id from public.job_claims c where c.id = p_claim), p_key, p_title, p_body, p_audience);
exception when others then
  perform private.inbox_log_error(p_kind, sqlerrm);
end $$;

create or replace function private.claim_job_closed() returns trigger
language plpgsql security definer set search_path = '' as $$
declare c public.job_claims; v_open int; v_done int; v_qty int;
begin
  select * into c from public.job_claims where id = new.claim_id for update;
  if c.status <> 'decided' then return null; end if;
  select count(*) filter (where phase not in ('done', 'cancelled')), count(*) filter (where phase = 'done'), coalesce(sum(qty) filter (where phase = 'done'), 0)
    into v_open, v_done, v_qty from public.jobs where claim_id = c.id;
  if v_open > 0 then return null; end if;
  if v_done = 0 then
    update public.job_claims set status = 'cancelled', cancel_reason = 'ยกเลิกงานผลิต ' || new.confirmation_no, cancelled_by = auth.uid(), cancelled_at = now()
      where id = c.id;
    perform private.log(c.job_id, 'claim_cancelled', 'done', null, jsonb_build_object('claim', c.claim_no, 'reason', 'ยกเลิกงานผลิต ' || new.confirmation_no));
  else
    perform private.claim_notify('claim_ready', c.id, 'claim:ready:' || c.id, 'งานเคลม ' || c.claim_no || ' พร้อมส่งคืน',
      format('%s · QC ผ่าน %s %s · ส่งคืนลูกค้าแล้วกดปิดงานเคลม', new.customer_name, v_qty, c.unit), array['admin']);
  end if;
  return null;
end $$;
drop trigger if exists jobs_claim_closed on public.jobs;
create trigger jobs_claim_closed after update of phase on public.jobs
  for each row when (new.claim_id is not null and new.phase in ('done', 'cancelled') and old.phase is distinct from new.phase)
  execute function private.claim_job_closed();

-- ใบที่รับแล้วนับเฉพาะตัวที่ทำให้จริง ตัวที่ไม่พบปัญหาหรือลดออกเคลมใหม่จากงานเดิมได้
create or replace function private.claimed_qty(p_job uuid, p_except bigint default null) returns int
language sql stable security definer set search_path = '' as $$
  select coalesce(sum(case when c.decision = 'reject' then 0 when c.decision is not null then
      (select coalesce(sum(j.qty), 0) from public.jobs j where j.claim_id = c.id and j.phase <> 'cancelled') else c.qty end), 0)::int
  from public.job_claims c where c.job_id = p_job and c.status <> 'cancelled' and c.id is distinct from p_except
$$;

create or replace function private.next_claim_no(p_no text) returns text
language plpgsql security definer set search_path = '' as $$
declare v_base text := regexp_replace(p_no, '-C[0-9]+(-[0-9]+)*$', ''); n int := 1;
begin
  perform pg_advisory_xact_lock(hashtext('pp142.claim_no:' || v_base));
  while exists (select 1 from public.job_claims where claim_no = v_base || '-C' || n)
     or exists (select 1 from public.jobs where confirmation_no = v_base || '-C' || n) loop
    n := n + 1;
  end loop;
  return v_base || '-C' || n;
end $$;

create or replace function private.claim_lock(p_claim bigint) returns public.job_claims
language plpgsql security definer set search_path = '' as $$
declare c public.job_claims;
begin
  select * into c from public.job_claims where id = p_claim for update;
  if not found then raise exception 'ไม่พบใบเคลมนี้ · โหลดหน้าใหม่' using errcode = 'P0002'; end if;
  return c;
end $$;

create or replace function private.claim_text(p_text text, p_max int, p_label text) returns text
language plpgsql immutable set search_path = '' as $$
declare v text := private.clean_text(p_text);
begin
  if char_length(v) > p_max then
    raise exception '%ยาวเกิน % ตัวอักษร ย่อให้สั้นลง', p_label, p_max using errcode = '23514';
  end if;
  return v;
end $$;

create or replace function private.claim_save_photos(p_claim bigint, p_kind text, p_paths text[], p_min int) returns void
language plpgsql security definer set search_path = '' as $$
declare v_paths text[]; p text;
begin
  select coalesce(array_agg(x.path order by x.ord), '{}') into v_paths
    from (select path, min(ord) ord from unnest(p_paths) with ordinality u(path, ord) where path is not null group by path) x;
  if cardinality(v_paths) < p_min then raise exception 'แนบรูปอย่างน้อย % รูป', p_min using errcode = '23514'; end if;
  if cardinality(v_paths) > 6 then raise exception 'แนบรูปได้ไม่เกิน 6 รูป' using errcode = '23514'; end if;
  foreach p in array v_paths loop
    if p !~ '^claim-photos/[A-Za-z0-9]{1,64}\.(jpg|png|webp)$' or not private.mockup_uploaded(p) then
      raise exception 'รูปยังอัปโหลดไม่สำเร็จ ให้เลือกรูปใหม่อีกครั้ง' using errcode = '23514';
    end if;
  end loop;
  delete from public.job_claim_photos where claim_id = p_claim and kind = p_kind and not (path = any (v_paths));
  insert into public.job_claim_photos (claim_id, kind, path)
    select p_claim, p_kind, x.path from unnest(v_paths) with ordinality x(path, ord) order by x.ord
    on conflict (claim_id, kind, path) do nothing;
end $$;

create or replace function public.open_claim(p_job uuid, p_reported_on date, p_qty int, p_sizes text, p_symptoms text[], p_detail text,
  p_goods text, p_photos text[], p_request uuid default null) returns bigint
language plpgsql security definer set search_path = '' as $$
declare j public.jobs; prev text; v_id bigint; v_no text; v_sent date; v_left int; v_symptoms text[];
  v_today date := (now() at time zone 'Asia/Bangkok')::date;
  v_detail text := private.claim_text(p_detail, 500, 'รายละเอียด'); v_sizes text := private.claim_text(p_sizes, 200, 'ไซซ์');
begin
  perform private.require_role('admin');
  j := private.lock_job(p_job);
  prev := private.claim_request(p_request, 'open_claim');
  if prev is not null then return nullif(prev, '')::bigint; end if;
  if j.develop or j.develop_order_id is not null then
    raise exception 'งาน % เป็นงานตัวอย่าง / R&D รับเคลมไม่ได้ · เลือกใบผลิตจริงที่ส่งลูกค้า', j.confirmation_no using errcode = 'P0001';
  end if;
  if j.phase <> 'done' or j.delivered_at is null then
    raise exception 'งาน % ยังไม่ได้บันทึกจัดส่ง รับเคลมได้หลังส่งลูกค้าแล้ว', j.confirmation_no using errcode = 'P0001';
  end if;
  v_sent := (j.delivered_at at time zone 'Asia/Bangkok')::date;
  if p_reported_on is null then raise exception 'ใส่วันที่ลูกค้าแจ้ง' using errcode = '23514'; end if;
  if p_reported_on > v_today then raise exception 'วันที่ลูกค้าแจ้งเกินวันนี้ไม่ได้' using errcode = '23514'; end if;
  if p_reported_on < v_sent then
    raise exception 'วันที่ลูกค้าแจ้งต้องไม่ก่อนวันจัดส่ง (%)', private.thai_date(v_sent) using errcode = '23514';
  end if;
  select coalesce(array_agg(distinct x), '{}') into v_symptoms from unnest(p_symptoms) x where x is not null;
  if cardinality(v_symptoms) = 0 then raise exception 'เลือกอาการที่ลูกค้าแจ้งอย่างน้อย 1 ข้อ' using errcode = '23514'; end if;
  if not v_symptoms <@ array['seam', 'peel', 'color', 'size', 'print', 'short', 'stain', 'other'] then
    raise exception 'อาการที่เลือกไม่ถูกต้อง · โหลดหน้าใหม่' using errcode = '23514';
  end if;
  if 'other' = any (v_symptoms) and v_detail is null then raise exception 'เลือก "อื่นๆ" ต้องเขียนรายละเอียดอาการ' using errcode = '23514'; end if;
  if p_goods is null or p_goods not in ('here', 'coming', 'none') then raise exception 'เลือกว่าของที่เคลมอยู่ที่ไหน' using errcode = '23514'; end if;
  if 'short' = any (v_symptoms) and (cardinality(v_symptoms) > 1 or p_goods <> 'none') then
    raise exception 'ของขาดจำนวนไม่มีของให้ตรวจ · เปิดเป็นใบเคลมแยก และเลือก "ไม่ส่งคืน ดูจากรูปอย่างเดียว"' using errcode = '23514';
  end if;
  if p_qty is null or p_qty < 1 then raise exception 'จำนวนที่เคลมต้องมากกว่า 0' using errcode = '23514'; end if;
  v_left := j.qty - private.claimed_qty(j.id);
  if p_qty > v_left then
    if v_left <= 0 then
      raise exception 'งาน % เคลมครบทุกชิ้นแล้ว · ถ้าเคลมซ้ำตัวที่แก้แล้ว ให้รับเคลมจากใบเคลมเดิม (เลขลงท้าย -C)', j.confirmation_no using errcode = '23514';
    end if;
    raise exception 'เคลมได้ไม่เกิน % % (ส่งลูกค้า % · เคลมไปแล้ว %) · ถ้าเคลมซ้ำตัวที่แก้แล้ว ให้รับเคลมจากใบเคลมเดิม (เลขลงท้าย -C)',
      v_left, j.unit, j.qty, j.qty - v_left using errcode = '23514';
  end if;
  v_no := private.next_claim_no(j.confirmation_no);
  insert into public.job_claims (claim_no, job_id, reported_on, delivered_on, qty, unit, sizes, symptoms, detail, goods)
    values (v_no, j.id, p_reported_on, v_sent, p_qty, j.unit, v_sizes, v_symptoms, v_detail, p_goods) returning id into v_id;
  perform private.claim_save_photos(v_id, 'customer', p_photos, 1);
  perform private.log(j.id, 'claim_opened', j.phase, null, jsonb_build_object('claim', v_no, 'qty', p_qty, 'symptoms', v_symptoms, 'goods', p_goods));
  perform private.claim_notify('claim_new', v_id, 'claim:new:' || v_id, 'งานเคลมใหม่ ' || v_no,
    format('%s · %s · เคลม %s %s · %s', j.customer_name, j.job_name, p_qty, j.unit,
      case p_goods when 'here' then 'ของถึงโรงงานแล้ว ตรวจได้เลย' when 'coming' then 'รอลูกค้าส่งของมา' else 'ตรวจจากรูป' end), array['qc']);
  perform private.finish_request(p_request, v_id::text);
  return v_id;
end $$;

create or replace function public.inspect_claim(p_claim bigint, p_received int, p_defective int, p_station text, p_finding text, p_advice text,
  p_photos text[] default '{}', p_request uuid default null) returns void
language plpgsql security definer set search_path = '' as $$
declare c public.job_claims; j public.jobs; v_finding text := private.claim_text(p_finding, 500, 'สิ่งที่ตรวจพบ'); v_received int; v_max int;
begin
  perform private.require_stock_role('qc');
  c := private.claim_lock(p_claim);
  if private.claim_request(p_request, 'inspect_claim') is not null then return; end if;
  if c.status not in ('received', 'inspected') then perform private.stale('ใบเคลมนี้ตัดสินหรือยกเลิกไปแล้ว'); end if;
  select * into j from public.jobs where id = c.job_id;
  v_received := case when c.goods = 'none' then 0 else p_received end;
  if v_received is null or p_defective is null or v_received < 0 or p_defective < 0 then
    raise exception 'ใส่จำนวนที่ได้รับจริงและจำนวนที่เสียจริง' using errcode = '23514';
  end if;
  if v_received > c.qty then
    raise exception 'ได้รับจริงมากกว่าที่แจ้งเคลม (% %) ไม่ได้ · ให้แอดมินเปิดใบเคลมเพิ่มสำหรับส่วนที่เกิน', c.qty, c.unit using errcode = '23514';
  end if;
  if c.goods <> 'none' and v_received = 0 then
    raise exception 'ยังไม่ได้รับของจากลูกค้า · รอของถึงโรงงานแล้วค่อยบันทึกผลตรวจ' using errcode = '23514';
  end if;
  v_max := case when c.goods = 'none' then c.qty else v_received end;
  if p_defective > v_max then
    raise exception 'จำนวนที่เสียต้องไม่เกินจำนวนที่%', case when c.goods = 'none' then 'แจ้งเคลม' else 'ได้รับจริง' end using errcode = '23514';
  end if;
  if p_advice is null or p_advice not in ('fix', 'remake', 'not_fault') then raise exception 'เลือกว่าแก้ได้ไหม' using errcode = '23514'; end if;
  if p_defective = 0 and p_advice <> 'not_fault' then
    raise exception 'ไม่พบของเสีย เลือกได้แค่ "ไม่ใช่ความผิดจากการผลิต"' using errcode = '23514';
  end if;
  if c.goods = 'none' and p_advice = 'fix' then
    raise exception 'ไม่มีของให้แก้ เลือก "แก้ไม่ได้ ต้องผลิตใหม่" หรือ "ไม่ใช่ความผิดจากการผลิต"' using errcode = '23514';
  end if;
  if p_station is null and p_advice <> 'not_fault' then raise exception 'เลือกสถานีต้นเหตุ' using errcode = '23514'; end if;
  if p_station is not null and not exists (select 1 from public.route_stations where route_code = j.route_code and station_code = p_station) then
    raise exception 'สถานีต้นเหตุต้องอยู่ในเส้นทางของงานนี้' using errcode = '23514';
  end if;
  if v_finding is null then raise exception 'เขียนสิ่งที่ตรวจพบ' using errcode = '23514'; end if;
  update public.job_claims set status = 'inspected', received_qty = v_received, defective_qty = p_defective, finding = v_finding, advice = p_advice,
    source_station = case when p_advice <> 'not_fault' then p_station end, inspected_by = auth.uid(), inspected_at = now() where id = c.id;
  perform private.claim_save_photos(c.id, 'qc', p_photos, 0);
  perform private.log(c.job_id, 'claim_inspected', j.phase, null, jsonb_build_object('claim', c.claim_no, 'received', v_received, 'defective', p_defective,
    'advice', p_advice, 'source', case when p_advice <> 'not_fault' then p_station end));
  perform private.claim_notify('claim_inspected', c.id, 'claim:inspected:' || c.id, 'รอตัดสินงานเคลม ' || c.claim_no,
    format('%s · QC พบเสียจริง %s จาก %s %s · %s', j.customer_name, p_defective, c.qty, c.unit, v_finding), array['manager']);
  perform private.finish_request(p_request, '');
end $$;

create or replace function public.decide_claim(p_claim bigint, p_decision text, p_station text default null, p_promised date default null,
  p_reason text default null, p_request uuid default null) returns void
language plpgsql security definer set search_path = '' as $$
declare c public.job_claims; j public.jobs; v_job uuid; v_seq int; v_left int; v_reason text := private.claim_text(p_reason, 500, 'เหตุผล');
  v_fix boolean := p_decision = 'fix'; v_today date := (now() at time zone 'Asia/Bangkok')::date; v_film boolean;
begin
  perform private.require_role('manager');
  c := private.claim_lock(p_claim);
  if private.claim_request(p_request, 'decide_claim') is not null then return; end if;
  if c.status = 'received' then raise exception 'QC ยังไม่ได้ตรวจ ตัดสินได้หลัง QC ส่งผลตรวจ' using errcode = 'P0001'; end if;
  if c.status = 'cancelled' then perform private.stale('ใบเคลมนี้ยกเลิกไปแล้ว'); end if;
  if c.status <> 'inspected' and (c.decision <> 'reject' or c.returned_at is not null) then perform private.stale('ใบเคลมนี้ตัดสินไปแล้ว'); end if;
  if p_decision is null or p_decision not in ('fix', 'remake', 'reject') then raise exception 'เลือกว่าจะแก้ของเดิม ผลิตใหม่ หรือไม่รับเคลม' using errcode = '23514'; end if;
  j := private.lock_job(c.job_id);

  if p_decision = 'reject' then
    if c.decision = 'reject' then perform private.stale('ใบเคลมนี้ไม่รับเคลมไปแล้ว'); end if;
    if v_reason is null then raise exception 'ใส่เหตุผลที่ไม่รับเคลม แอดมินใช้แจ้งลูกค้า' using errcode = '23514'; end if;
    update public.job_claims set status = case when c.received_qty > 0 then 'decided' else 'closed' end, decision = 'reject', decision_reason = v_reason,
      start_station = null, promised_on = null, decided_by = auth.uid(), decided_at = now() where id = c.id;
  else
    if c.defective_qty = 0 then raise exception 'QC ไม่พบของเสีย เลือกได้แค่ "ไม่รับเคลม"' using errcode = '23514'; end if;
    if v_fix and c.goods = 'none' then raise exception 'ไม่มีของให้แก้ เลือกได้แค่ "ผลิตใหม่" หรือ "ไม่รับเคลม"' using errcode = '23514'; end if;
    if c.late and v_reason is null then raise exception 'ลูกค้าแจ้งเกิน 7 วัน ใส่เหตุผลที่รับเคลม' using errcode = '23514'; end if;
    if p_promised is null then raise exception 'ใส่วันที่รับปากส่งคืนลูกค้า' using errcode = '23514'; end if;
    if p_promised < v_today then raise exception 'วันที่รับปากส่งคืนต้องไม่ก่อนวันนี้' using errcode = '23514'; end if;
    v_left := j.qty - private.claimed_qty(j.id, c.id);
    if c.defective_qty > v_left then
      raise exception 'รับเคลมเกินจำนวนที่ส่งลูกค้าไม่ได้ (เหลือเคลมได้ % %) · ตรวจใบเคลมอื่นของงานนี้ก่อน', greatest(v_left, 0), j.unit using errcode = '23514';
    end if;
    if v_fix then
      select seq into v_seq from public.route_stations where route_code = j.route_code and station_code = p_station;
      if v_seq is null or v_seq >= private.last_seq(j.route_code) then
        raise exception 'เลือกสถานีที่เริ่มแก้ (อยู่ก่อน QC ในเส้นทางของงานนี้)' using errcode = '23514';
      end if;
    end if;
    update public.job_claims set status = 'decided', decision = p_decision, decision_reason = v_reason, start_station = case when v_fix then p_station end,
      promised_on = p_promised, decided_by = auth.uid(), decided_at = now() where id = c.id;
  end if;
  perform private.log(c.job_id, 'claim_decided', j.phase, case when v_fix then p_station end,
    jsonb_build_object('claim', c.claim_no, 'decision', p_decision, 'qty', c.defective_qty, 'promised', case when p_decision <> 'reject' then p_promised end, 'reason', v_reason));
  if p_decision <> 'reject' then
    v_film := v_fix or private.service_kind(j.spec) = 'dtf:customer';
    insert into public.jobs (confirmation_no, confirmation_rev, customer_name, job_name, product_type_code, qty, unit, due_date, route_code, spec,
                             confirmation_pdf_path, mockup_path, phase, needs_sample, created_by, claim_id,
                             first_piece_ok, is_rework, rework_qty, dtf_film_ordered_at, dtf_film_eta, dtf_film_received_at)
    values (c.claim_no, j.confirmation_rev, j.customer_name, j.job_name, j.product_type_code, c.defective_qty, j.unit, p_promised, j.route_code, j.spec,
            j.confirmation_pdf_path, j.mockup_path, case when v_fix then 'production' else 'materials' end, false, auth.uid(), c.id,
            v_fix, v_fix, case when v_fix then c.defective_qty end,
            case when v_film then coalesce(j.dtf_film_ordered_at, now()) end, case when v_film then coalesce(j.dtf_film_eta, v_today) end,
            case when v_film then coalesce(j.dtf_film_received_at, now()) end)
    returning id into v_job;
    perform private.log(v_job, 'received', case when v_fix then 'production' else 'materials' end, null,
      jsonb_build_object('route', j.route_code, 'qty', c.defective_qty, 'sample', false, 'claim', c.claim_no, 'claim_of', j.confirmation_no));
    if v_fix then
      perform private.enter_station(v_job, v_seq);
      perform private.log(v_job, 'released', 'production', p_station, jsonb_build_object('sample', false, 'claim', c.claim_no));
    else
      perform private.release_if_ready(v_job);
    end if;
  end if;
  perform private.claim_notify('claim_decided', c.id, 'claim:decided:' || c.id || ':' || p_decision,
    case p_decision when 'reject' then 'ไม่รับเคลม ' || c.claim_no when 'fix' then 'งานเคลม ' || c.claim_no || ' แก้ของเดิม' else 'งานเคลม ' || c.claim_no || ' ผลิตใหม่' end,
    case when p_decision = 'reject' then format('%s · เหตุผล: %s%s', j.customer_name, v_reason, case when c.received_qty > 0 then ' · ส่งของคืนลูกค้าแล้วกดปิดใบ' else '' end)
      else format('%s · %s %s · ส่งคืน %s', j.customer_name, c.defective_qty, c.unit, private.thai_date(p_promised)) end,
    case when p_decision = 'reject' then array['admin'] else array['admin', 'production'] end);
  perform private.finish_request(p_request, '');
end $$;

create or replace function public.change_claim_date(p_claim bigint, p_promised date, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare c public.job_claims; x public.jobs; v_reason text := private.claim_text(p_reason, 500, 'เหตุผล'); v_detail jsonb;
begin
  perform private.require_role('manager');
  perform 1 from public.jobs where claim_id = p_claim order by id for update;
  c := private.claim_lock(p_claim);
  if c.status <> 'decided' or c.decision = 'reject' then perform private.stale('ใบเคลมนี้ไม่มีวันรับปากส่งคืนให้เปลี่ยน'); end if;
  if p_promised is null then raise exception 'ใส่วันที่รับปากส่งคืนลูกค้า' using errcode = '23514'; end if;
  if p_promised < (now() at time zone 'Asia/Bangkok')::date then raise exception 'วันที่รับปากส่งคืนต้องไม่ก่อนวันนี้' using errcode = '23514'; end if;
  if p_promised = c.promised_on then raise exception 'วันที่รับปากส่งคืนเป็นวันนี้อยู่แล้ว เลือกวันใหม่' using errcode = '23514'; end if;
  if v_reason is null then raise exception 'ใส่เหตุผลที่เปลี่ยนวันรับปากส่งคืน' using errcode = '23514'; end if;
  v_detail := jsonb_build_object('claim', c.claim_no, 'from', c.promised_on, 'to', p_promised, 'reason', v_reason);
  update public.job_claims set promised_on = p_promised where id = c.id;
  for x in update public.jobs set due_date = p_promised where claim_id = c.id and phase <> 'cancelled' returning * loop
    perform private.log(x.id, 'claim_date_changed', x.phase, private.station_at(x.route_code, x.station_seq), v_detail);
  end loop;
  perform private.log(c.job_id, 'claim_date_changed', 'done', null, v_detail);
  perform private.claim_notify('claim_decided', c.id, 'claim:date:' || c.id || ':' || extract(epoch from clock_timestamp()), 'เปลี่ยนวันส่งคืนงานเคลม ' || c.claim_no,
    format('จาก %s เป็น %s · เหตุผล: %s', private.thai_date(c.promised_on), private.thai_date(p_promised), v_reason), array['admin', 'production']);
end $$;

create or replace function public.reduce_claim_job(p_job uuid, p_qty int, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare j public.jobs; v_reason text := private.claim_text(p_reason, 500, 'เหตุผล'); v_passed int; v_left int; v_at_qc boolean; v_no text;
begin
  perform private.require_role('manager');
  j := private.lock_job(p_job);
  if j.claim_id is null then raise exception 'งาน % ไม่ใช่งานเคลม · เปลี่ยนจำนวนที่ใบยืนยัน', j.confirmation_no using errcode = 'P0001'; end if;
  if j.phase not in ('materials', 'production') then perform private.stale('งานนี้ผลิตเสร็จหรือยกเลิกไปแล้ว'); end if;
  if p_qty is null or p_qty < 1 or p_qty >= j.qty then
    raise exception 'จำนวนใหม่ต้องน้อยกว่า % % และอย่างน้อย 1 · ถ้าทำไม่ได้ทั้งหมด ให้ยกเลิกงานนี้', j.qty, j.unit using errcode = '23514';
  end if;
  if v_reason is null then raise exception 'ใส่เหตุผลที่ลดจำนวน เช่น ผ้าขาดซ่อมไม่ได้' using errcode = '23514'; end if;
  if exists (select 1 from public.outsource_runs r where r.job_id = j.id and r.closed_at is null) then
    raise exception 'งาน % อยู่ที่บริษัทภายนอก ลดจำนวนได้หลังรับของกลับ', j.confirmation_no using errcode = 'P0001';
  end if;
  v_passed := coalesce((select sum(q.passed) from public.qc_results q where q.job_id = j.id), 0);
  v_left := p_qty - v_passed;
  v_at_qc := private.station_at(j.route_code, j.station_seq) = 'qc_pack';
  if v_left < 0 then raise exception 'QC ผ่านไปแล้ว % % ลดต่ำกว่านี้ไม่ได้', v_passed, j.unit using errcode = '23514'; end if;
  if v_left = 0 and not coalesce(v_at_qc, false) then
    raise exception 'งาน % กำลังแก้ตัวที่เหลืออยู่ · ให้สถานีกดเสร็จส่งกลับ QC ก่อน แล้วค่อยลดจำนวนเหลือ %', j.confirmation_no, p_qty using errcode = 'P0001';
  end if;
  update public.jobs set qty = p_qty, is_rework = is_rework and v_left > 0,
    rework_qty = case when is_rework and v_left > 0 then least(rework_qty, v_left) end where id = j.id;
  select claim_no into v_no from public.job_claims where id = j.claim_id;
  perform private.log(j.id, 'claim_qty_reduced', j.phase, private.station_at(j.route_code, j.station_seq),
    jsonb_build_object('claim', v_no, 'from', j.qty, 'to', p_qty, 'reason', v_reason));
  perform private.claim_notify('claim_decided', j.claim_id, 'claim:qty:' || j.id || ':' || extract(epoch from clock_timestamp()), 'ลดจำนวนงานเคลม ' || j.confirmation_no,
    format('จาก %s เหลือ %s %s · เหตุผล: %s · ตัวที่ลดออกรับเคลมใหม่จากงานเดิมได้', j.qty, p_qty, j.unit, v_reason), array['admin', 'production', 'qc']);
end $$;

create or replace function public.return_claim(p_claim bigint, p_note text default null, p_request uuid default null) returns void
language plpgsql security definer set search_path = '' as $$
declare c public.job_claims; x public.jobs; v_note text := private.claim_text(p_note, 200, 'วิธีส่ง'); v_open text; v_made int := 0;
begin
  perform private.require_role('admin');
  c := private.claim_lock(p_claim);
  if private.claim_request(p_request, 'return_claim') is not null then return; end if;
  if c.status <> 'decided' then perform private.stale('ใบเคลมนี้ปิดแล้วหรือยังไม่ได้ตัดสิน'); end if;
  if c.decision <> 'reject' then
    select string_agg(confirmation_no, ', ' order by confirmation_no) into v_open from public.jobs where claim_id = c.id and phase not in ('done', 'cancelled');
    if v_open is not null then raise exception 'งาน % ยังผลิตไม่เสร็จ ส่งคืนได้หลัง QC ผ่าน', v_open using errcode = 'P0001'; end if;
    for x in select * from public.jobs where claim_id = c.id and phase = 'done' order by id for update loop
      update public.jobs set delivered_at = now(), delivered_by = auth.uid(), delivery_note = v_note where id = x.id;
      perform private.log(x.id, 'delivered', x.phase, null, jsonb_build_object('note', v_note, 'claim', c.claim_no));
      v_made := v_made + x.qty;
    end loop;
  end if;
  update public.job_claims set status = 'closed', return_note = v_note, returned_by = auth.uid(), returned_at = now() where id = c.id;
  perform private.log(c.job_id, 'claim_returned', 'done', null, jsonb_build_object('claim', c.claim_no, 'note', v_note,
    'qty', v_made + case when c.decision = 'reject' then c.received_qty else greatest(c.received_qty - c.defective_qty, 0) end));
  perform private.finish_request(p_request, '');
end $$;

create or replace function public.undo_claim_return(p_claim bigint, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare c public.job_claims; x public.jobs; v_reason text := private.claim_text(p_reason, 500, 'เหตุผล'); v_next text;
begin
  perform private.require_role('admin');
  c := private.claim_lock(p_claim);
  if c.status <> 'closed' or c.returned_at is null then perform private.stale('ใบเคลมนี้ยังไม่ได้บันทึกส่งคืน'); end if;
  if v_reason is null then raise exception 'ใส่เหตุผลที่ยกเลิกการส่งคืน เช่น กดผิดใบ' using errcode = '23514'; end if;
  for x in select * from public.jobs where claim_id = c.id and delivered_at is not null order by id for update loop
    select claim_no into v_next from public.job_claims where job_id = x.id and status <> 'cancelled' order by id limit 1;
    if v_next is not null then
      raise exception 'งาน % มีใบเคลม % ต่อแล้ว ยกเลิกการส่งคืนไม่ได้', x.confirmation_no, v_next using errcode = 'P0001';
    end if;
    update public.jobs set delivered_at = null, delivered_by = null, delivery_note = null where id = x.id;
    perform private.log(x.id, 'delivery_undone', x.phase, null, jsonb_build_object('reason', v_reason, 'delivered_at', x.delivered_at, 'note', x.delivery_note));
  end loop;
  update public.job_claims set status = 'decided', return_note = null, returned_by = null, returned_at = null where id = c.id;
  perform private.log(c.job_id, 'claim_return_undone', 'done', null, jsonb_build_object('claim', c.claim_no, 'reason', v_reason));
end $$;

create or replace function public.cancel_claim(p_claim bigint, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare c public.job_claims; v_reason text := private.claim_text(p_reason, 500, 'เหตุผล');
begin
  perform private.require_role('admin');
  c := private.claim_lock(p_claim);
  if c.status = 'cancelled' then perform private.stale('ใบเคลมนี้ยกเลิกไปแล้ว'); end if;
  if c.status not in ('received', 'inspected') then
    raise exception 'ผู้บริหารตัดสินใบเคลม % แล้ว ยกเลิกใบไม่ได้ · ถ้าไม่ทำต่อ ให้ผู้บริหารยกเลิกงานผลิต ใบเคลมจะปิดตาม', c.claim_no using errcode = 'P0001';
  end if;
  if v_reason is null then raise exception 'ใส่เหตุผลที่ยกเลิกใบเคลม' using errcode = '23514'; end if;
  update public.job_claims set status = 'cancelled', cancel_reason = v_reason, cancelled_by = auth.uid(), cancelled_at = now() where id = c.id;
  perform private.log(c.job_id, 'claim_cancelled', 'done', null, jsonb_build_object('claim', c.claim_no, 'reason', v_reason));
end $$;

create or replace function public.mark_delivered(p_job uuid, p_note text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare j public.jobs;
begin
  perform private.require_role('admin');
  j := private.lock_job(p_job);
  if j.claim_id is not null then
    raise exception 'งาน % เป็นงานเคลม · บันทึกส่งคืนลูกค้าที่หน้างานเคลม', j.confirmation_no using errcode = 'P0001';
  end if;
  if j.phase <> 'done' then
    raise exception 'งานนี้ยังผลิตไม่เสร็จ บันทึกจัดส่งได้หลัง QC + Packing กดเสร็จ' using errcode = 'P0001';
  end if;
  if j.delivered_at is not null then perform private.stale('บันทึกจัดส่งไปแล้ว'); end if;
  update public.jobs set delivered_at = now(), delivered_by = (select auth.uid()), delivery_note = nullif(trim(p_note), '')
  where id = p_job;
  perform private.log(p_job, 'delivered', j.phase, null, jsonb_build_object('note', nullif(trim(p_note), '')));
end $$;

create or replace function public.undo_delivery(p_job uuid, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare j public.jobs; v_claim text;
begin
  perform private.require_role('admin');
  j := private.lock_job(p_job);
  if j.claim_id is not null then
    raise exception 'งาน % เป็นงานเคลม · ยกเลิกการส่งคืนที่หน้างานเคลม', j.confirmation_no using errcode = 'P0001';
  end if;
  if j.delivered_at is null then perform private.stale('งานนี้ยังไม่ได้บันทึกจัดส่ง'); end if;
  select claim_no into v_claim from public.job_claims where job_id = p_job and status <> 'cancelled' order by id limit 1;
  if v_claim is not null then
    raise exception 'งานนี้มีใบเคลม % แล้ว ยกเลิกการจัดส่งไม่ได้', v_claim using errcode = 'P0001';
  end if;
  if nullif(trim(p_reason), '') is null then
    raise exception 'ใส่เหตุผลที่ยกเลิกการจัดส่ง เช่น กดผิดงาน ลูกค้ายังไม่ได้รับ' using errcode = '23514';
  end if;
  update public.jobs set delivered_at = null, delivered_by = null, delivery_note = null where id = p_job;
  perform private.log(p_job, 'delivery_undone', j.phase, null,
    jsonb_build_object('reason', trim(p_reason), 'delivered_at', j.delivered_at, 'note', j.delivery_note));
end $$;

create or replace function private.check_file_upload(p_kind text, p_path text, p_size bigint, p_type text) returns void
language plpgsql stable security definer set search_path = '' as $$
declare err text;
begin
  if private.my_role() is null then
    raise exception 'บัญชีนี้ถูกปิดหรือยังไม่ได้ล็อกอิน ให้ล็อกอินใหม่หรือแจ้งเจ้าของระบบ' using errcode = '42501';
  end if;
  if p_kind = 'station_photos' then
    perform private.require_role('supervisor', 'qc');
    if coalesce(p_type, '') <> 'image/jpeg' then
      raise exception 'รูปจากสถานีต้องเป็นไฟล์ JPG' using errcode = '23514';
    end if;
    err := private.station_photo_upload_error(p_path);
    if err is not null then
      raise exception '%', err using errcode = case when err like 'รูป%' then '23514' else '42501' end;
    end if;
  else
    if p_kind = 'mockups' and coalesce(p_path, '') like 'develop-orders/%' then
      perform private.require_role('admin', 'manager', 'production');
    elsif p_kind = 'mockups' and coalesce(p_path, '') like 'expense-receipts/%' then
      perform private.require_role('admin', 'purchasing', 'manager');
    elsif p_kind = 'mockups' and coalesce(p_path, '') like 'claim-photos/%' then
      perform private.require_stock_role('admin', 'qc');
    else
      perform private.require_role('admin');
    end if;
    if p_kind = 'confirmations' then
      if coalesce(p_path, '') !~ '^[A-Za-z0-9_-]{1,200}/[A-Za-z0-9]{1,64}\.(pdf|jpg|png|webp)$'
         or coalesce(p_type, '') <> ('{"pdf":"application/pdf","jpg":"image/jpeg","png":"image/png","webp":"image/webp"}'::jsonb ->> substring(p_path from '\.([a-z]+)$')) then
        raise exception 'ไฟล์ใบยืนยันต้องเป็น PDF หรือรูป (JPG / PNG / WEBP)' using errcode = '23514';
      end if;
    elsif p_kind = 'mockups' then
      if coalesce(p_path, '') !~ '^[A-Za-z0-9_-]{1,200}/(sheet/)?[A-Za-z0-9]{1,64}\.(jpg|png|webp)$'
         or coalesce(p_type, '') <> ('{"jpg":"image/jpeg","png":"image/png","webp":"image/webp"}'::jsonb ->> substring(p_path from '\.([a-z]+)$')) then
        raise exception 'รูปม็อคอัพต้องเป็นไฟล์ภาพ (JPG / PNG / WEBP)' using errcode = '23514';
      end if;
    else
      raise exception 'ไม่รู้จักประเภทไฟล์ %', p_kind using errcode = '23514';
    end if;
  end if;
  if coalesce(p_size, 0) <= 0 then
    raise exception 'ไฟล์ว่างเปล่า ให้เลือกไฟล์ใหม่' using errcode = '23514';
  end if;
  if p_size > 20 * 1024 * 1024 then
    raise exception 'ไฟล์ใหญ่เกิน 20 MB ให้ย่อไฟล์ก่อน' using errcode = '23514';
  end if;
end $$;

create or replace function public.file_read_allowed(p_kind text, p_paths text[]) returns text[]
language plpgsql stable security invoker set search_path = '' as $$
begin
  if private.my_role() is null then
    raise exception 'บัญชีนี้ถูกปิดหรือยังไม่ได้ล็อกอิน ให้ล็อกอินใหม่หรือแจ้งเจ้าของระบบ' using errcode = '42501';
  end if;
  return (
    select coalesce(array_agg(distinct p), '{}')
    from unnest(p_paths[1:200]) p
    where (p_kind = 'confirmations' and (
        exists (select 1 from public.jobs j where j.confirmation_pdf_path = p)
        or private.my_file_upload(p_kind, p)))
      or (p_kind = 'mockups' and (
        exists (select 1 from public.jobs j where j.mockup_path = p)
        or exists (select 1 from public.jobs j where j.customer_signature_path = p)
        or exists (select 1 from public.jobs j where j.approver_signature_path = p)
        or exists (select 1 from public.jobs j where j.spec -> 'mockups' @> jsonb_build_array(jsonb_build_object('path', p)))
        or exists (select 1 from public.mockup_views v where v.image_path = p)
        or exists (select 1 from public.job_material_photos m where m.path = p)
        or exists (select 1 from public.stock_move_photos s where s.path = p and s.removed_at is null)
        or exists (select 1 from public.confirmation_drafts d where d.data ->> 'mockup_path' = p)
        or exists (select 1 from public.confirmation_drafts d where d.data -> 'mockups' @> jsonb_build_array(jsonb_build_object('path', p)))
        or exists (select 1 from public.job_placements jp where jp.logo_paths @> array[p])
        or exists (select 1 from public.develop_orders o where o.photos @> array[p] or o.result_photos @> array[p])
        or exists (select 1 from public.job_expenses e where e.receipt_path = p)
        or exists (select 1 from public.job_claim_photos cp where cp.path = p)
        or private.my_file_upload(p_kind, p)))
      or (p_kind = 'station_photos' and not private.staff_without_station() and (
        exists (select 1 from public.station_checks c where c.photos @> array[p])
        or private.my_file_upload(p_kind, p))));
end $$;

do $$
begin
  if to_regclass('storage.objects') is not null then
    execute 'drop policy if exists mockups_upload on storage.objects';
    execute $p$create policy mockups_upload on storage.objects for insert to authenticated
      with check (bucket_id = 'mockups' and ((select private.my_role()) in ('admin', 'owner')
        or (name like 'develop-orders/%' and (select private.my_role()) in ('manager', 'production'))
        or (name like 'expense-receipts/%' and (select private.my_role()) in ('purchasing', 'manager'))
        or (name like 'claim-photos/%' and ((select private.my_role()) = 'qc' or (select private.staff_at_qc_pack())))))$p$;
  end if;
end $$;

alter table public.inbox_messages drop constraint inbox_messages_kind_check;
alter table public.inbox_messages add constraint inbox_messages_kind_check check (kind in (
  'hold', 'delay_report', 'rework', 'sewing_issue', 'machine_broken',
  'sample_failed', 'sla_over', 'film_late', 'materials_late', 'due_soon',
  'mockup_pending', 'mockup_returned', 'mockup_approved', 'job_cancelled', 'spec_revised',
  'first_piece_pending', 'first_piece_late', 'first_piece_rejected', 'stock_low', 'stock_out',
  'outsource_request', 'outsource_decided', 'develop_new', 'develop_done', 'job_plan',
  'po_new', 'po_late', 'po_cancelled', 'claim_new', 'claim_inspected', 'claim_decided', 'claim_ready'
));
insert into public.inbox_settings (kind, enabled)
  values ('claim_new', true), ('claim_inspected', true), ('claim_decided', true), ('claim_ready', true) on conflict (kind) do nothing;

revoke all on function private.is_claim_no(text), private.doc_no_case_check(text), private.guard_claim_spec(), private.claim_job_closed(),
  private.claim_notify(text, bigint, text, text, text, text[]), private.claimed_qty(uuid, bigint), private.next_claim_no(text), private.claim_lock(bigint),
  private.claim_text(text, int, text), private.claim_save_photos(bigint, text, text[], int) from public, anon, authenticated;
revoke all on function public.open_claim(uuid, date, int, text, text[], text, text, text[], uuid),
  public.inspect_claim(bigint, int, int, text, text, text, text[], uuid), public.decide_claim(bigint, text, text, date, text, uuid),
  public.return_claim(bigint, text, uuid), public.undo_claim_return(bigint, text), public.cancel_claim(bigint, text),
  public.change_claim_date(bigint, date, text), public.reduce_claim_job(uuid, int, text),
  public.mark_delivered(uuid, text), public.undo_delivery(uuid, text), public.file_read_allowed(text, text[]) from public, anon;
grant execute on function public.open_claim(uuid, date, int, text, text[], text, text, text[], uuid),
  public.inspect_claim(bigint, int, int, text, text, text, text[], uuid), public.decide_claim(bigint, text, text, date, text, uuid),
  public.return_claim(bigint, text, uuid), public.undo_claim_return(bigint, text), public.cancel_claim(bigint, text),
  public.change_claim_date(bigint, date, text), public.reduce_claim_job(uuid, int, text),
  public.mark_delivered(uuid, text), public.undo_delivery(uuid, text), public.file_read_allowed(text, text[]) to authenticated;
