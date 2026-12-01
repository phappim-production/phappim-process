-- ผังวางโลโก้ DTF: มาตรฐานโรงงาน (ตารางไซซ์ + กฎวาง แก้ได้เฉพาะเจ้าของ/แอดมิน) และผังต่องานที่เก็บมาตรฐานฉบับที่ใช้ไว้ด้วย
-- รูปโลโก้เก็บใน R2 ชนิด mockups โฟลเดอร์ของงาน · เปิดอ่านได้ผ่าน file_read_allowed

create table if not exists public.placement_standard (
  id         boolean primary key default true check (id),
  data       jsonb not null default '{}'::jsonb check (jsonb_typeof(data) = 'object'),
  version    int not null default 0,
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz
);
insert into public.placement_standard (id) values (true) on conflict do nothing;
create index if not exists placement_standard_updated_by_idx on public.placement_standard (updated_by);
alter table public.placement_standard enable row level security;
drop policy if exists placement_standard_read on public.placement_standard;
create policy placement_standard_read on public.placement_standard for select to authenticated
  using ((select private.my_role()) is not null);
revoke all on public.placement_standard from anon;
grant select on public.placement_standard to authenticated;

create table if not exists public.job_placements (
  job_id           uuid primary key references public.jobs(id) on delete cascade,
  shirt_type       text not null default 'tee' check (shirt_type in ('tee', 'polo')),
  shirt_color      text not null default '#ffffff' check (shirt_color ~ '^#[0-9a-f]{6}$'),
  data             jsonb not null check (jsonb_typeof(data) = 'object'),
  logo_paths       text[] not null default '{}',
  confirmation_rev int not null,
  version          int not null default 1,
  updated_by       uuid references auth.users(id) on delete set null,
  updated_at       timestamptz not null default now()
);
create index if not exists job_placements_updated_by_idx on public.job_placements (updated_by);
create index if not exists job_placements_logo_paths_idx on public.job_placements using gin (logo_paths);
alter table public.job_placements enable row level security;
drop policy if exists job_placements_read on public.job_placements;
create policy job_placements_read on public.job_placements for select to authenticated
  using (exists (select 1 from public.jobs j where j.id = job_id));
revoke all on public.job_placements from anon;
grant select on public.job_placements to authenticated;

create or replace function public.save_placement_standard(p_data jsonb, p_version int) returns int
language plpgsql security definer set search_path = '' as $$
declare s public.placement_standard;
begin
  perform private.require_role('admin');
  if jsonb_typeof(p_data) is distinct from 'object' or jsonb_typeof(p_data -> 'sizes') is distinct from 'array'
     or jsonb_array_length(p_data -> 'sizes') = 0 or jsonb_typeof(p_data -> 'rules') is distinct from 'object' then
    raise exception 'ข้อมูลมาตรฐานไม่ครบ ต้องมีตารางไซซ์และกฎการวาง' using errcode = '22023';
  end if;
  if pg_column_size(p_data) > 64 * 1024 then
    raise exception 'ข้อมูลมาตรฐานใหญ่เกินไป' using errcode = '22023';
  end if;
  select * into s from public.placement_standard where id for update;
  if s.version <> p_version then
    raise exception 'มีคนบันทึกมาตรฐานก่อนหน้านี้แล้ว ให้โหลดหน้าใหม่แล้วแก้อีกครั้ง' using errcode = 'P0001';
  end if;
  update public.placement_standard set data = p_data, version = s.version + 1, updated_by = auth.uid(), updated_at = now()
  where id;
  insert into public.audit_log (by, table_name, row_key, action, old_row, new_row)
  values (auth.uid(), 'placement_standard', 'true', 'update',
          jsonb_build_object('version', s.version, 'data', s.data), jsonb_build_object('version', s.version + 1, 'data', p_data));
  return s.version + 1;
end $$;

-- p_version = 0 คือสร้างผังครั้งแรก · ฉบับไม่ตรง = มีคนบันทึกทับระหว่างแก้
create or replace function public.save_job_placement(p_job uuid, p_version int, p_shirt_type text, p_shirt_color text, p_data jsonb) returns int
language plpgsql security definer set search_path = '' as $$
declare
  j public.jobs;
  cur public.job_placements;
  folder text;
  paths text[];
  bad text;
begin
  perform private.require_role('admin');
  select * into j from public.jobs where id = p_job;
  if not found then
    raise exception 'ไม่พบงานนี้' using errcode = 'P0002';
  end if;
  if j.phase = 'cancelled' then
    raise exception 'งานนี้ถูกยกเลิกแล้ว แก้ผังวางโลโก้ไม่ได้' using errcode = '55000';
  end if;
  if jsonb_typeof(p_data) is distinct from 'object' or jsonb_typeof(p_data -> 'placements') is distinct from 'array'
     or jsonb_typeof(p_data -> 'logos') is distinct from 'object' or jsonb_typeof(p_data -> 'standard') is distinct from 'object' then
    raise exception 'ข้อมูลผังไม่ครบ ให้โหลดหน้าใหม่แล้วลองอีกครั้ง' using errcode = '22023';
  end if;
  if jsonb_array_length(p_data -> 'placements') > 12 then
    raise exception 'ใส่ตำแหน่งโลโก้ได้ไม่เกิน 12 จุดต่องาน' using errcode = '22023';
  end if;
  if pg_column_size(p_data) > 128 * 1024 then
    raise exception 'ข้อมูลผังใหญ่เกินไป' using errcode = '22023';
  end if;
  folder := private.mockup_folder(j.confirmation_no);
  select coalesce(array_agg(distinct l.value ->> 'path'), '{}') into paths from jsonb_each(p_data -> 'logos') l;
  select p into bad from unnest(paths) p
  where p is null or p !~ ('^' || folder || '/[A-Za-z0-9]{1,64}\.(png|webp|jpg)$') limit 1;
  if found then
    raise exception 'รูปโลโก้ต้องอัปโหลดในงานนี้ ให้อัปโหลดโลโก้ใหม่' using errcode = '22023';
  end if;
  select * into cur from public.job_placements where job_id = p_job for update;
  if coalesce(cur.version, 0) <> p_version then
    raise exception 'มีคนบันทึกผังของงานนี้ก่อนหน้านี้แล้ว ให้โหลดหน้าใหม่แล้วแก้อีกครั้ง' using errcode = 'P0001';
  end if;
  insert into public.job_placements (job_id, shirt_type, shirt_color, data, logo_paths, confirmation_rev, version, updated_by, updated_at)
  values (p_job, p_shirt_type, lower(p_shirt_color), p_data, paths, j.confirmation_rev, p_version + 1, auth.uid(), now())
  on conflict (job_id) do update set shirt_type = excluded.shirt_type, shirt_color = excluded.shirt_color, data = excluded.data,
    logo_paths = excluded.logo_paths, confirmation_rev = excluded.confirmation_rev, version = excluded.version,
    updated_by = excluded.updated_by, updated_at = excluded.updated_at;
  return p_version + 1;
end $$;

revoke all on function public.save_placement_standard(jsonb, int), public.save_job_placement(uuid, int, text, text, jsonb) from public, anon;
grant execute on function public.save_placement_standard(jsonb, int), public.save_job_placement(uuid, int, text, text, jsonb) to authenticated;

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
        or private.my_file_upload(p_kind, p)))
      or (p_kind = 'station_photos' and not private.staff_without_station() and (
        exists (select 1 from public.station_checks c where c.photos @> array[p])
        or private.my_file_upload(p_kind, p))));
end $$;
