-- ใบสั่งงาน R&D (ภายใน ไม่ผูกใบยืนยันลูกค้า): แอดมิน / ผู้บริหาร / ฝ่ายผลิตสั่ง · ฝ่ายผลิตรับไปทำและบันทึกผล
-- รูปอ้างอิงเก็บในโฟลเดอร์ develop-orders ของที่เก็บรูปม็อคอัพ · ทุกการเปลี่ยนสถานะบันทึกใน develop_order_events (แก้/ลบไม่ได้)

create table if not exists public.develop_orders (
  id            bigint generated always as identity primary key,
  doc_no        text not null unique,
  status        text not null default 'open' check (status in ('open', 'doing', 'done', 'cancelled')),
  urgency       text not null default 'normal' check (urgency in ('normal', 'urgent', 'very_urgent')),
  due_date      date,
  spec          jsonb not null default '{}'::jsonb check (jsonb_typeof(spec) = 'object'),
  photos        text[] not null default '{}',
  created_by    uuid default auth.uid(),
  created_at    timestamptz not null default now(),
  updated_by    uuid,
  updated_at    timestamptz not null default now(),
  taken_by      uuid,
  taken_at      timestamptz,
  finished_by   uuid,
  finished_at   timestamptz,
  result        text check (result in ('pass', 'rework', 'fail')),
  result_where  text,
  result_note   text,
  result_photos text[] not null default '{}',
  cancelled_by  uuid,
  cancelled_at  timestamptz,
  cancel_reason text
);
create index if not exists develop_orders_status_idx on public.develop_orders (status, created_at desc);
create index if not exists develop_orders_created_by_idx on public.develop_orders (created_by);

create table if not exists public.develop_order_events (
  id       bigint generated always as identity primary key,
  order_id bigint not null references public.develop_orders(id),
  kind     text not null,
  by       uuid default auth.uid(),
  at       timestamptz not null default now(),
  data     jsonb not null default '{}'::jsonb
);
create index if not exists develop_order_events_order_idx on public.develop_order_events (order_id, id);

create or replace function private.develop_events_append_only() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception 'ประวัติใบสั่งงาน R&D แก้หรือลบไม่ได้' using errcode = '42501';
end $$;
drop trigger if exists develop_order_events_no_change on public.develop_order_events;
create trigger develop_order_events_no_change before update or delete on public.develop_order_events
  for each row execute function private.develop_events_append_only();

create or replace function private.develop_reader() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(private.my_role() in ('owner', 'manager', 'admin', 'production', 'supervisor'), false)
$$;
revoke all on function private.develop_reader() from public, anon;
grant execute on function private.develop_reader() to authenticated;

alter table public.develop_orders enable row level security;
alter table public.develop_order_events enable row level security;
drop policy if exists develop_orders_read on public.develop_orders;
create policy develop_orders_read on public.develop_orders for select to authenticated using ((select private.develop_reader()));
drop policy if exists develop_order_events_read on public.develop_order_events;
create policy develop_order_events_read on public.develop_order_events for select to authenticated using ((select private.develop_reader()));
revoke all on public.develop_orders, public.develop_order_events from public, anon, authenticated;
grant select on public.develop_orders, public.develop_order_events to authenticated;
do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'develop_orders') then
    alter publication supabase_realtime add table public.develop_orders;
  end if;
end $$;

alter table public.inbox_messages drop constraint inbox_messages_kind_check;
alter table public.inbox_messages add constraint inbox_messages_kind_check check (kind in (
  'hold', 'delay_report', 'rework', 'sewing_issue', 'machine_broken',
  'sample_failed', 'sla_over', 'film_late', 'materials_late', 'due_soon',
  'mockup_pending', 'mockup_returned', 'mockup_approved', 'job_cancelled', 'spec_revised',
  'first_piece_pending', 'first_piece_late', 'first_piece_rejected', 'stock_low', 'stock_out',
  'outsource_request', 'outsource_decided', 'develop_new', 'develop_done'
));
insert into public.inbox_settings (kind, enabled) values ('develop_new', true), ('develop_done', true) on conflict (kind) do nothing;

create or replace function private.develop_log(p_order bigint, p_kind text, p_data jsonb default '{}'::jsonb) returns void
language sql security definer set search_path = '' as $$
  insert into public.develop_order_events (order_id, kind, data) values (p_order, p_kind, coalesce(p_data, '{}'::jsonb))
$$;
revoke all on function private.develop_log(bigint, text, jsonb) from public, anon, authenticated;

-- เลขที่ใบเรียงต่อเดือนตามเวลาไทย · ล็อกกันสองเครื่องได้เลขเดียวกัน
create or replace function private.next_develop_no() returns text
language plpgsql security definer set search_path = '' as $$
declare v_prefix text := 'DEV-' || to_char(now() at time zone 'Asia/Bangkok', 'YYMM') || '-'; v_n int;
begin
  perform pg_advisory_xact_lock(hashtext('pp142.develop_no'));
  select coalesce(max(substring(doc_no from length(v_prefix) + 1)::int), 0) + 1 into v_n
    from public.develop_orders where doc_no like v_prefix || '%' and substring(doc_no from length(v_prefix) + 1) ~ '^[0-9]+$';
  return v_prefix || lpad(v_n::text, 3, '0');
end $$;
revoke all on function private.next_develop_no() from public, anon, authenticated;

create or replace function private.develop_lock(p_id bigint) returns public.develop_orders
language plpgsql security definer set search_path = '' as $$
declare d public.develop_orders;
begin
  select * into d from public.develop_orders where id = p_id for update;
  if not found then raise exception 'ไม่พบใบสั่งงานนี้ · โหลดหน้าใหม่' using errcode = 'P0002'; end if;
  return d;
end $$;
revoke all on function private.develop_lock(bigint) from public, anon, authenticated;

create or replace function private.develop_status_name(p_status text) returns text
language sql immutable set search_path = '' as $$
  select case p_status when 'open' then 'รอรับงาน' when 'doing' then 'กำลังทำ' when 'done' then 'เสร็จแล้ว' when 'cancelled' then 'ยกเลิกแล้ว' else p_status end
$$;

create or replace function private.develop_photos(p_paths text[], p_keep text[], p_label text) returns text[]
language plpgsql stable security definer set search_path = '' as $$
declare p text; v_out text[] := '{}';
begin
  foreach p in array coalesce(p_paths, '{}') loop
    if p = any (v_out) then continue; end if;
    if coalesce(p, '') !~ '^develop-orders/[A-Za-z0-9]{1,64}\.(jpg|png|webp)$'
       or (not p = any (coalesce(p_keep, '{}')) and not private.mockup_uploaded(p)) then
      raise exception '%ยังอัปโหลดไม่สำเร็จ ให้เลือกรูปใหม่อีกครั้ง', p_label using errcode = '23514';
    end if;
    v_out := v_out || p;
  end loop;
  if cardinality(v_out) > 12 then raise exception '%ไม่เกิน 12 รูป', p_label using errcode = '23514'; end if;
  return v_out;
end $$;
revoke all on function private.develop_photos(text[], text[], text) from public, anon, authenticated;

create or replace function private.develop_check_spec(p_spec jsonb) returns void
language plpgsql immutable set search_path = '' as $$
declare it jsonb; n int := 0; v_product text;
begin
  if p_spec is null or jsonb_typeof(p_spec) <> 'object' then
    raise exception 'ข้อมูลใบสั่งงานไม่ถูกต้อง · โหลดหน้าใหม่แล้วกรอกอีกครั้ง' using errcode = '23514';
  end if;
  if pg_column_size(p_spec) > 60000 then
    raise exception 'ข้อความในใบยาวเกินไป · ย่อรายละเอียดให้สั้นลง' using errcode = '23514';
  end if;
  if jsonb_typeof(p_spec -> 'items') <> 'array' or jsonb_array_length(p_spec -> 'items') = 0 then
    raise exception 'ใส่งานอย่างน้อย 1 งาน' using errcode = '23514';
  end if;
  if jsonb_array_length(p_spec -> 'items') > 20 then
    raise exception 'ใบเดียวใส่ได้ไม่เกิน 20 งาน · แยกเป็นใบใหม่' using errcode = '23514';
  end if;
  for it in select value from jsonb_array_elements(p_spec -> 'items') loop
    n := n + 1;
    if jsonb_typeof(it) <> 'object' then
      raise exception 'ข้อมูลงานที่ % ไม่ถูกต้อง · ลบงานนี้แล้วใส่ใหม่', n using errcode = '23514';
    end if;
    v_product := btrim(coalesce(it ->> 'product', ''));
    if v_product = '' then
      raise exception 'งานที่ %: เลือกสินค้า (ไม่มีในรายการ เลือก "สินค้าใหม่" แล้วพิมพ์ชื่อ)', n using errcode = '23514';
    end if;
    if char_length(v_product) > 120 then
      raise exception 'งานที่ %: ชื่อสินค้ายาวเกิน 120 ตัวอักษร', n using errcode = '23514';
    end if;
    if (jsonb_typeof(it -> 'tasks') is distinct from 'array' or jsonb_array_length(it -> 'tasks') = 0)
       and btrim(coalesce(it ->> 'task_other', '')) = '' then
      raise exception 'งานที่ %: เลือกงานที่ต้องทำอย่างน้อย 1 อย่าง หรือพิมพ์ในช่อง "งานอื่น"', n using errcode = '23514';
    end if;
  end loop;
end $$;
revoke all on function private.develop_check_spec(jsonb) from public, anon, authenticated;

create or replace function private.develop_check_due(p_due date) returns void
language plpgsql stable set search_path = '' as $$
begin
  if p_due is null then return; end if;
  if extract(year from p_due) not between 2000 and 2399 then
    raise exception 'ปีของวันที่ต้องการไม่ถูกต้อง · ใช้ปี ค.ศ. (เช่น 2026) ไม่ใช่ พ.ศ.' using errcode = '23514';
  end if;
  if p_due < (now() at time zone 'Asia/Bangkok')::date then
    raise exception 'วันที่ต้องการต้องไม่ก่อนวันนี้' using errcode = '23514';
  end if;
end $$;
revoke all on function private.develop_check_due(date) from public, anon, authenticated;

create or replace function private.develop_title(d public.develop_orders) returns text
language sql stable set search_path = '' as $$
  select d.doc_no || ' · ' || coalesce((select string_agg(x ->> 'product', ', ') from jsonb_array_elements(d.spec -> 'items') x), '')
$$;
revoke all on function private.develop_title(public.develop_orders) from public, anon, authenticated;

create or replace function public.save_develop_order(p_id bigint, p_urgency text, p_due date, p_spec jsonb,
  p_photos text[] default '{}', p_request uuid default null) returns bigint
language plpgsql security definer set search_path = '' as $$
declare d public.develop_orders; v_id bigint; prev text; v_photos text[]; who text;
begin
  perform private.require_role('admin', 'manager', 'production');
  prev := private.claim_request(p_request, 'save_develop_order');
  if prev is not null then return nullif(prev, '')::bigint; end if;
  if p_urgency is null or p_urgency not in ('normal', 'urgent', 'very_urgent') then
    raise exception 'เลือกความเร่งด่วน (ปกติ / ด่วน / ด่วนมาก)' using errcode = '23514';
  end if;
  perform private.develop_check_spec(p_spec);
  if p_id is null then
    perform private.develop_check_due(p_due);
    v_photos := private.develop_photos(p_photos, '{}', 'รูปอ้างอิง');
    insert into public.develop_orders (doc_no, urgency, due_date, spec, photos)
    values (private.next_develop_no(), p_urgency, p_due, p_spec, v_photos)
    returning * into d;
    perform private.develop_log(d.id, 'created', jsonb_build_object('urgency', p_urgency, 'due', p_due, 'photos', cardinality(v_photos)));
    select name into who from public.profiles where user_id = auth.uid();
    perform private.inbox_emit('develop_new', null, 'dev:new:' || d.id,
      case p_urgency when 'normal' then '' when 'urgent' then 'ด่วน · ' else 'ด่วนมาก · ' end || 'งาน R&D ใหม่ ' || d.doc_no,
      format('%s · ต้องการภายใน %s · สั่งโดย %s', private.develop_title(d),
        coalesce(to_char(p_due, 'DD/MM/YYYY'), 'ไม่ระบุ'), coalesce(who, '-')),
      array['production']);
    v_id := d.id;
  else
    d := private.develop_lock(p_id);
    if d.status not in ('open', 'doing') then
      raise exception 'ใบนี้%แล้ว แก้ไม่ได้ · ต้องการทำต่อ ให้กด "สั่งงานต่อจากใบนี้"', private.develop_status_name(d.status) using errcode = 'P0001';
    end if;
    if p_due is distinct from d.due_date then perform private.develop_check_due(p_due); end if;
    v_photos := private.develop_photos(p_photos, d.photos, 'รูปอ้างอิง');
    update public.develop_orders set urgency = p_urgency, due_date = p_due, spec = p_spec, photos = v_photos,
      updated_by = auth.uid(), updated_at = now() where id = p_id;
    perform private.develop_log(p_id, 'edited', jsonb_build_object('urgency', p_urgency, 'due', p_due, 'photos', cardinality(v_photos),
      'due_changed', p_due is distinct from d.due_date));
    v_id := p_id;
  end if;
  perform private.finish_request(p_request, v_id::text);
  return v_id;
end $$;

create or replace function public.take_develop_order(p_id bigint) returns void
language plpgsql security definer set search_path = '' as $$
declare d public.develop_orders;
begin
  perform private.require_role('production');
  d := private.develop_lock(p_id);
  if d.status <> 'open' then
    raise exception 'ใบนี้%แล้ว · โหลดหน้าใหม่', private.develop_status_name(d.status) using errcode = 'P0001';
  end if;
  update public.develop_orders set status = 'doing', taken_by = auth.uid(), taken_at = now() where id = p_id;
  perform private.develop_log(p_id, 'taken');
end $$;

create or replace function public.finish_develop_order(p_id bigint, p_result text, p_where text, p_note text,
  p_photos text[] default '{}') returns void
language plpgsql security definer set search_path = '' as $$
declare d public.develop_orders; v_note text := nullif(btrim(coalesce(p_note, '')), ''); v_where text := nullif(btrim(coalesce(p_where, '')), '');
  v_photos text[]; v_aud text[];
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
  v_photos := private.develop_photos(p_photos, '{}', 'รูปผลงาน');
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
declare d public.develop_orders; v_reason text := nullif(btrim(coalesce(p_reason, '')), ''); r text;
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
  update public.develop_orders set status = 'cancelled', cancelled_by = auth.uid(), cancelled_at = now(), cancel_reason = v_reason where id = p_id;
  perform private.develop_log(p_id, 'cancelled', jsonb_build_object('reason', v_reason, 'from', d.status));
end $$;

revoke all on function public.save_develop_order(bigint, text, date, jsonb, text[], uuid) from public, anon;
revoke all on function public.take_develop_order(bigint) from public, anon;
revoke all on function public.finish_develop_order(bigint, text, text, text, text[]) from public, anon;
revoke all on function public.cancel_develop_order(bigint, text) from public, anon;
grant execute on function public.save_develop_order(bigint, text, date, jsonb, text[], uuid) to authenticated;
grant execute on function public.take_develop_order(bigint) to authenticated;
grant execute on function public.finish_develop_order(bigint, text, text, text, text[]) to authenticated;
grant execute on function public.cancel_develop_order(bigint, text) to authenticated;

-- เหมือน 20261216000000 เพิ่ม: รูปใบสั่งงาน R&D (โฟลเดอร์ develop-orders) ผู้บริหารและฝ่ายผลิตอัปโหลดได้ด้วย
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
revoke all on function private.check_file_upload(text, text, bigint, text) from public, anon;

-- เหมือน 20261224000000 เพิ่ม: รูปใบสั่งงาน R&D (RLS ของ develop_orders กรองว่าใครเปิดได้)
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
        or private.my_file_upload(p_kind, p)))
      or (p_kind = 'station_photos' and not private.staff_without_station() and (
        exists (select 1 from public.station_checks c where c.photos @> array[p])
        or private.my_file_upload(p_kind, p))));
end $$;

-- ที่เก็บสำรองของ Supabase (ใช้เมื่อปิด R2) ให้สิทธิ์อัปโหลดเหมือน Worker
do $$
begin
  if to_regclass('storage.objects') is not null then
    execute 'drop policy if exists mockups_upload on storage.objects';
    execute $p$create policy mockups_upload on storage.objects for insert to authenticated
      with check (bucket_id = 'mockups' and ((select private.my_role()) in ('admin', 'owner')
        or (name like 'develop-orders/%' and (select private.my_role()) in ('manager', 'production'))))$p$;
  end if;
end $$;
