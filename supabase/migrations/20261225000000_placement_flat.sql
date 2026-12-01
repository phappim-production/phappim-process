-- ผังวางโลโก้: เพิ่มชนิดสินค้า "ผ้าผืน / ป้ายผ้า" (flat) · ขนาดผืน ผ้าต่อ และโลโก้บนผืนอยู่ใน data.pieces / data.flatLogos
alter table public.job_placements drop constraint if exists job_placements_shirt_type_check;
alter table public.job_placements add constraint job_placements_shirt_type_check check (shirt_type in ('tee', 'polo', 'flat'));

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
  if (p_data ? 'pieces' and jsonb_typeof(p_data -> 'pieces') <> 'array') or (p_data ? 'flatLogos' and jsonb_typeof(p_data -> 'flatLogos') <> 'array') then
    raise exception 'ข้อมูลผังไม่ครบ ให้โหลดหน้าใหม่แล้วลองอีกครั้ง' using errcode = '22023';
  end if;
  if jsonb_array_length(coalesce(p_data -> 'pieces', '[]'::jsonb)) > 20 then
    raise exception 'ใส่ขนาดผืนได้ไม่เกิน 20 แบบต่องาน' using errcode = '22023';
  end if;
  if jsonb_array_length(coalesce(p_data -> 'flatLogos', '[]'::jsonb)) > 40 then
    raise exception 'ใส่โลโก้บนผ้าผืนได้ไม่เกิน 40 จุดต่องาน' using errcode = '22023';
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
