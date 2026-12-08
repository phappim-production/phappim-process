-- ใบงานบริการ "ตัดจนผ้าลูกค้าหมด": รับงานได้โดยไม่ต้องใส่จำนวน (qty = 0 หรือยอดประมาณ) แล้วสถานีตัด/ฝ่ายผลิตบันทึกจำนวนที่นับได้
-- ก่อนนับ: QC เริ่ม/บันทึกผ่าน/ส่งแก้/กดเสร็จไม่ได้ · ตัดเสร็จไม่ได้ · แบ่งงานไม่ได้ · นับแล้ว qty = ยอดจริงไม่ต้องทำใบแก้

alter table public.jobs add column if not exists count_after_cut boolean not null default false;
alter table public.jobs add column if not exists cut_counted_at timestamptz;

do $$
declare c record;
begin
  for c in select conrelid::regclass as tbl, conname from pg_constraint
           where conrelid in ('public.jobs'::regclass, 'public.outsource_runs'::regclass) and contype = 'c'
             and pg_get_constraintdef(oid) = 'CHECK ((qty > 0))' loop
    execute format('alter table %s drop constraint %I', c.tbl, c.conname);
  end loop;
end $$;
alter table public.jobs drop constraint if exists jobs_qty_check;
alter table public.outsource_runs drop constraint if exists outsource_runs_qty_check;
alter table public.jobs add constraint jobs_qty_check
  check (qty > 0 or (qty = 0 and count_after_cut and cut_counted_at is null));
alter table public.outsource_runs add constraint outsource_runs_qty_check check (qty >= 0);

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

-- ข้อความตัวเลือกต้องตรงกับ CUT_ALL ในฟอร์มใบยืนยันทุกตัวอักษร
create or replace function private.spec_cut_all(p_spec jsonb) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(((p_spec -> 'p' -> (p_spec ->> 'product') -> 'cut_all') ? 'ตัดจนผ้าลูกค้าหมด (นับจำนวนหลังตัด)'), false)
$$;

create or replace function private.cut_count_pending(j public.jobs) returns boolean
language sql stable set search_path = '' as $$
  select j.count_after_cut and j.cut_counted_at is null
$$;

create or replace function private.job_qty_text(p_qty int, p_unit text, p_pending boolean) returns text
language sql immutable set search_path = '' as $$
  select case
    when not p_pending then to_char(p_qty, 'FM999,999,999') || ' ' || p_unit
    when p_qty > 0 then format('รอนับหลังตัด (ประมาณ %s %s)', to_char(p_qty, 'FM999,999,999'), p_unit)
    else 'รอนับหลังตัด'
  end
$$;
revoke all on function private.spec_cut_all(jsonb), private.cut_count_pending(public.jobs),
  private.job_qty_text(int, text, boolean) from public, anon, authenticated;

create or replace function public.record_cut_count(p_job uuid, p_qty int, p_request uuid default null) returns void
language plpgsql security definer set search_path = '' as $$
declare j public.jobs; r text; cur text; passed int; pending boolean;
begin
  r := private.require_role('supervisor', 'qc', 'admin');
  j := private.lock_job(p_job);
  if private.claim_request(p_request, 'record_cut_count') is not null then return; end if;
  cur := private.station_at(j.route_code, j.station_seq);
  if r = 'qc' then
    raise exception 'ฝ่าย QC บันทึกจำนวนหลังตัดไม่ได้ · ให้สถานีตัดหรือฝ่ายผลิตบันทึก' using errcode = '42501';
  end if;
  if r = 'staff' and cur is distinct from 'cut' then
    raise exception 'พนักงานบันทึกจำนวนหลังตัดได้ที่สถานีตัดเท่านั้น · ให้ฝ่ายผลิตบันทึกที่รายละเอียดงาน' using errcode = '42501';
  end if;
  if not j.count_after_cut then
    raise exception 'งาน % ไม่ได้สั่งแบบ "ตัดจนผ้าลูกค้าหมด" · ถ้าจำนวนเปลี่ยนให้แอดมินทำใบแก้', j.confirmation_no using errcode = 'P0001';
  end if;
  if j.phase not in ('materials', 'sample', 'production') then
    raise exception 'งาน % ปิดแล้ว บันทึกจำนวนไม่ได้', j.confirmation_no using errcode = 'P0001';
  end if;
  if p_qty is null or p_qty <= 0 then raise exception 'จำนวนที่นับได้ต้องมากกว่า 0' using errcode = '23514'; end if;
  if (select count(*) from private.split_family(p_job)) > 1 then
    raise exception 'งาน % แบ่งเป็นหลายส่วนแล้ว แก้จำนวนที่นี่ไม่ได้ · ให้แอดมินทำใบแก้', j.confirmation_no using errcode = 'P0001';
  end if;
  if j.is_rework then
    raise exception 'งาน % กำลังแก้งานที่ QC ส่งกลับ แก้จำนวนตอนนี้ไม่ได้ · ให้งานแก้กลับถึง QC ก่อน', j.confirmation_no using errcode = 'P0001';
  end if;
  passed := coalesce((select sum(q.passed) from public.qc_results q where q.job_id = p_job), 0);
  if p_qty < passed then
    raise exception 'QC ผ่านไปแล้ว % ชิ้น จำนวนที่นับได้ต้องไม่น้อยกว่านี้', passed using errcode = '23514';
  end if;
  pending := private.cut_count_pending(j);
  if not pending and p_qty = j.qty then return; end if;
  update public.jobs set qty = p_qty, cut_counted_at = now() where id = p_job;
  update public.outsource_runs set qty = p_qty where job_id = p_job and closed_at is null and not is_rework;
  perform private.log(p_job, 'cut_counted', j.phase, cur, jsonb_build_object(
    'qty', p_qty, 'unit', j.unit, 'from', case when pending then null else j.qty end,
    'estimate', case when pending and j.qty > 0 then j.qty end, 'role', r));
end $$;
revoke all on function public.record_cut_count(uuid, int, uuid) from public, anon;
grant execute on function public.record_cut_count(uuid, int, uuid) to authenticated;

create or replace function public.receive_job(
  p_confirmation_no text, p_customer_name text, p_job_name text, p_product_type_code text,
  p_qty int, p_unit text, p_due_date date, p_route_code text, p_confirmation_pdf_path text,
  p_spare_qty int default 0, p_confirmation_rev int default 0, p_spec jsonb default '{}',
  p_needs_sample boolean default true, p_develop boolean default false
) returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_pdf text; v_mockup text; v_cut_all boolean := private.spec_cut_all(p_spec);
begin
  if private.my_role() in ('production', 'supervisor') then
    raise exception 'แอดมินเป็นคนส่งงานเข้าโรงงาน ให้แจ้งแอดมินส่งใบยืนยันเข้าระบบ' using errcode = '42501';
  end if;
  perform private.require_role('admin');
  v_pdf := nullif(trim(p_confirmation_pdf_path), '');
  if v_pdf is not null then
    perform private.check_confirmation_pdf(v_pdf);
  end if;
  if coalesce(trim(p_confirmation_no), '') = '' then raise exception 'ต้องระบุเลขที่ใบยืนยัน' using errcode = '23514'; end if;
  if coalesce(trim(p_customer_name), '') = '' then raise exception 'ต้องระบุชื่อลูกค้า' using errcode = '23514'; end if;
  if v_cut_all then
    if coalesce(p_qty, 0) < 0 then raise exception 'จำนวนโดยประมาณติดลบไม่ได้ (ไม่ทราบให้เว้นว่าง)' using errcode = '23514'; end if;
  elsif coalesce(p_qty, 0) <= 0 then raise exception 'จำนวนต้องมากกว่า 0' using errcode = '23514';
  end if;
  if p_due_date is null then raise exception 'ต้องระบุกำหนดส่ง' using errcode = '23514'; end if;
  if coalesce(p_spare_qty, 0) < 0 then raise exception 'จำนวนเผื่อเสียติดลบไม่ได้' using errcode = '23514'; end if;
  if p_needs_sample is null then
    raise exception 'ต้องเลือกว่างานนี้ขึ้นตัวอย่างหรือไม่ (ตามที่ตกลงกับลูกค้าในใบยืนยัน)' using errcode = '23514';
  end if;
  if coalesce(p_develop, false) and not p_needs_sample then
    raise exception 'งาน Develop ต้องขึ้นตัวอย่าง · เลือก "ขึ้นตัวอย่าง (งาน Develop)"' using errcode = '23514';
  end if;
  if not exists (select 1 from public.routes where code = p_route_code and active) then
    raise exception 'ไม่พบเส้นทางผลิต %', p_route_code using errcode = '23503';
  end if;
  if not exists (select 1 from public.product_types where code = p_product_type_code) then
    raise exception 'ไม่พบประเภทสินค้า %', p_product_type_code using errcode = '23503';
  end if;
  perform private.free_cancelled_no(trim(p_confirmation_no));

  -- รูปหาย/ผิดชนิด/ไม่ใช่ของใบนี้ = ส่งงานเข้าได้โดยไม่มีรูป ไม่ให้รูปขวางการรับงาน
  select nullif(trim(d.data->>'mockup_path'), '') into v_mockup
  from public.confirmation_drafts d where d.confirmation_no = trim(p_confirmation_no) and d.status = 'draft';
  if v_mockup is not null and (lower(v_mockup) !~ '\.(jpe?g|png|webp)$' or not private.mockup_uploaded(v_mockup)
                               or split_part(v_mockup, '/', 1) <> private.mockup_folder(p_confirmation_no)) then
    v_mockup := null;
  end if;

  insert into public.jobs (confirmation_no, confirmation_rev, customer_name, job_name, product_type_code, qty, spare_qty,
                           unit, due_date, route_code, spec, confirmation_pdf_path, phase, needs_sample, develop, created_by, mockup_path, count_after_cut)
  values (trim(p_confirmation_no), coalesce(p_confirmation_rev, 0), trim(p_customer_name), trim(p_job_name), p_product_type_code,
          coalesce(p_qty, 0), coalesce(p_spare_qty, 0), p_unit, p_due_date, p_route_code, coalesce(p_spec, '{}'), v_pdf,
          'materials', p_needs_sample, coalesce(p_develop, false), auth.uid(), v_mockup, v_cut_all)
  returning id into v_id;

  perform private.log(v_id, 'received', 'materials', null,
    jsonb_build_object('route', p_route_code, 'qty', coalesce(p_qty, 0), 'count_after_cut', v_cut_all, 'sample', p_needs_sample, 'develop', coalesce(p_develop, false), 'pdf', v_pdf is not null, 'mockup', v_mockup is not null));
  update public.confirmation_drafts set status = 'received', job_id = v_id, updated_at = now(), updated_by = auth.uid()
    where confirmation_no = trim(p_confirmation_no) and status = 'draft';
  perform private.release_if_ready(v_id);
  return v_id;
end $$;

create or replace function public.revise_job_spec(
  p_job uuid, p_spec jsonb, p_rev int, p_customer_name text, p_job_name text,
  p_qty int, p_spare_qty int, p_due_date date, p_needs_sample boolean, p_changes text[] default '{}'
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  j public.jobs; v_spec jsonb; v_no text; passed int; summary text[] := '{}'; labels text[];
  sheet public.mockup_sheets; stale int := 0; v_job_name text;
  family uuid[]; v_root uuid; parts text[]; family_qty int; split boolean; m public.jobs; v_rework int;
  v_cut_all boolean := private.spec_cut_all(p_spec); v_counted_at timestamptz;
  volatile_keys constant text[] := array['mockup_path', 'mockup', 'imgs', 'from_job', 'revise_job', 'changes', 'job_img', 'pickOpen', 'summary', 'app', 'v', 'base_rev', 'sent_sig', 'sys', 'base_token', 'rev_token'];
begin
  perform private.require_role('admin');
  -- ล็อกเดียวกับ split_job: ไม่ให้มีส่วนใหม่เกิดระหว่างหาครอบครัวงาน แล้วค้างสเปกเก่า
  perform pg_advisory_xact_lock(hashtext('pp142.job_queue'));
  v_root := private.split_root(p_job);
  if v_root <> p_job then
    select * into j from public.jobs where id = v_root;
    if j.phase = 'cancelled' then
      raise exception 'งานแม่ % ถูกยกเลิกแล้ว แก้ใบของส่วนที่แบ่งไม่ได้ · ถ้าลูกค้าแก้สเปก ให้รับเป็นใบใหม่', j.confirmation_no
        using errcode = 'P0001';
    end if;
    p_job := v_root;
  end if;
  select * into j from public.jobs where id = p_job for update;
  if not found then raise exception 'ไม่พบงานนี้' using errcode = 'P0002'; end if;
  if j.phase = 'cancelled' then raise exception 'งานนี้ถูกยกเลิกแล้ว แก้ใบยืนยันไม่ได้' using errcode = 'P0001'; end if;

  if p_spec is null or jsonb_typeof(p_spec) <> 'object' or jsonb_typeof(p_spec->'h') is distinct from 'object'
     or jsonb_typeof(p_spec->'p') is distinct from 'object' or jsonb_typeof(p_spec->'product') is distinct from 'string' then
    raise exception 'ข้อมูลใบยืนยันไม่ถูกต้อง ให้กดบันทึกจากฟอร์มใบยืนยันการผลิต' using errcode = '22023';
  end if;
  v_no := trim(coalesce(p_spec->'h'->>'doc_no', ''));
  if v_no <> j.confirmation_no then
    raise exception 'เลขที่ใบในฟอร์ม (%) ไม่ตรงกับงาน % · แก้เลขที่ใบกลับเป็น % แล้วบันทึกอีกครั้ง', v_no, j.confirmation_no, j.confirmation_no
      using errcode = '23514';
  end if;
  if private.spec_product(p_spec) is distinct from j.product_type_code then
    raise exception 'เปลี่ยนชนิดสินค้าหลังรับงานไม่ได้ · ถ้าลูกค้าเปลี่ยนสินค้า ให้ผู้บริหารยกเลิกงานนี้แล้วรับใบใหม่' using errcode = '23514';
  end if;
  if p_needs_sample is distinct from j.needs_sample then
    raise exception 'งานนี้รับเข้าแบบ% เปลี่ยนในใบแก้ไม่ได้ · เลือก "ขึ้นตัวอย่าง" ในฟอร์มให้ตรงกับงาน',
      case when j.needs_sample then 'ขึ้นตัวอย่าง' else 'ไม่ขึ้นตัวอย่าง' end using errcode = '23514';
  end if;
  if p_spec->'h' ? 'sample' and ((p_spec->'h'->>'sample') ~ 'Develop') is distinct from j.develop then
    raise exception 'งานนี้รับเข้าแบบ% เปลี่ยนในใบแก้ไม่ได้ · เลือก "ขึ้นตัวอย่าง" ในฟอร์มให้ตรงกับงาน',
      case when j.develop then 'งาน Develop (จบที่ตัวอย่าง)' else 'ผลิตจริง' end using errcode = '23514';
  end if;
  if coalesce(p_rev, 0) < 1 then
    raise exception 'ใส่ "แก้ไขครั้งที่" ในฟอร์มก่อนบันทึกการแก้ (ใบแรกที่รับงานคือครั้งที่ 0)' using errcode = '23514';
  end if;
  -- ฟอร์มส่งเลขครั้งที่แก้ของงานตอนเปิดใบมา · มีใบแก้ใหม่กว่าบันทึกหลังจากนั้น = ใบนี้จะทับการแก้ล่าสุดเงียบๆ
  if p_spec->>'base_rev' ~ '^[0-9]+$' and (p_spec->>'base_rev')::int <> j.confirmation_rev then
    raise exception 'มีการบันทึกใบแก้ไขครั้งที่ % ของงาน % หลังจากเปิดใบนี้ · ปิดฟอร์มนี้ แล้วกด "แก้ใบยืนยัน" ที่งานเพื่อเปิดใบล่าสุดแล้วแก้ใหม่',
      j.confirmation_rev, j.confirmation_no using errcode = 'P0001';
  end if;
  -- ใบแก้เลขครั้งเดิมบันทึกซ้ำได้ จึงเทียบรหัสของสเปกที่เปิดมาด้วย · ไม่มีรหัส = ฟอร์ม/ไฟล์เก่า ใช้กฎเลขครั้งอย่างเดียว
  if p_spec ? 'base_token' and coalesce(p_spec->>'base_token', '') <> coalesce(j.spec->>'rev_token', '') then
    raise exception 'ใบแก้ของงาน % ถูกบันทึกไปแล้วหลังจากเปิดใบนี้ (จากแท็บอื่น หรือจากฟอร์มนี้เอง) · ปิดฟอร์มนี้ แล้วกด "แก้ใบยืนยัน" ที่งานเพื่อเปิดใบล่าสุดแล้วแก้ใหม่',
      j.confirmation_no using errcode = 'P0001';
  end if;
  if p_rev < j.confirmation_rev then
    raise exception 'งานนี้บันทึกใบแก้ไขครั้งที่ % ไว้แล้ว · ใส่ "แก้ไขครั้งที่" เป็น % ขึ้นไป', j.confirmation_rev, j.confirmation_rev
      using errcode = '23514';
  end if;
  if coalesce(trim(p_customer_name), '') = '' then raise exception 'ต้องระบุชื่อลูกค้า' using errcode = '23514'; end if;
  if coalesce(p_spare_qty, 0) < 0 then raise exception 'จำนวนเผื่อเสียติดลบไม่ได้' using errcode = '23514'; end if;
  if p_due_date is null then raise exception 'ต้องระบุกำหนดส่ง' using errcode = '23514'; end if;

  select array_agg(f.id order by x.confirmation_no), array_agg(x.confirmation_no order by x.confirmation_no), sum(x.qty)
    into family, parts, family_qty
    from private.split_family(p_job) f(id) join public.jobs x on x.id = f.id;
  split := cardinality(family) > 1;
  perform 1 from public.jobs where id = any(family) for update;

  -- นับหลังตัดแล้ว = ใช้ยอดที่นับได้ (ใบแก้ยังว่างหรือเป็นยอดประมาณ) · ยังไม่นับ = ใบแก้ใส่ยอดประมาณหรือเว้นว่างได้
  if v_cut_all and j.count_after_cut and j.cut_counted_at is not null then
    p_qty := case when split then family_qty else j.qty end;
    v_counted_at := j.cut_counted_at;
  elsif v_cut_all then
    if not j.count_after_cut and (split or j.phase = 'done' or exists (select 1 from public.qc_results q where q.job_id = p_job)) then
      raise exception 'งาน % ผ่าน QC หรือแบ่งงานไปแล้ว เปลี่ยนเป็น "ตัดจนผ้าลูกค้าหมด" ไม่ได้ · เอาติ๊กออกแล้วใส่จำนวนจริง', j.confirmation_no
        using errcode = '23514';
    end if;
    if coalesce(p_qty, 0) < 0 then raise exception 'จำนวนโดยประมาณติดลบไม่ได้ (ไม่ทราบให้เว้นว่าง)' using errcode = '23514'; end if;
    p_qty := coalesce(p_qty, 0);
  elsif coalesce(p_qty, 0) <= 0 then
    raise exception 'จำนวนต้องมากกว่า 0' using errcode = '23514';
  end if;

  if split and p_qty <> family_qty then
    raise exception 'งาน % ถูกแบ่งเป็น % แล้ว (รวม % ชิ้น) เปลี่ยนจำนวนในใบแก้ไม่ได้ · ใส่จำนวนในฟอร์มกลับเป็น % แล้วบันทึกอีกครั้ง · ถ้าลูกค้าสั่งเพิ่มให้รับเป็นงานใหม่',
      j.confirmation_no, array_to_string(parts, ', '), family_qty, family_qty using errcode = '23514';
  end if;
  if not split and p_qty <> j.qty and j.phase = 'done' then
    raise exception 'งาน % ผลิตเสร็จแล้ว เปลี่ยนจำนวนไม่ได้ · ถ้าลูกค้าสั่งเพิ่มให้รับเป็นงานใหม่', j.confirmation_no using errcode = 'P0001';
  end if;
  passed := coalesce((select sum(q.passed) from public.qc_results q where q.job_id = p_job), 0);
  if not split and p_qty < passed then
    raise exception 'QC ผ่านไปแล้ว % ชิ้น ลดจำนวนต่ำกว่านี้ไม่ได้', passed using errcode = '23514';
  end if;
  -- ที่ QC จำนวนส่งแก้เป็นประวัติของรอบที่กลับมาแล้ว จึงตรวจเฉพาะตอนงานยังอยู่สถานีแก้
  if not split and p_qty < j.qty and j.is_rework and j.rework_qty > p_qty - passed
     and private.station_at(j.route_code, j.station_seq) is distinct from 'qc_pack' then
    if p_qty - passed < 1 then
      raise exception 'งาน % กำลังแก้ % ชิ้น (QC ผ่านแล้ว % ชิ้น) ลดจำนวนเหลือ % ไม่ได้ เพราะไม่เหลือชิ้นที่กำลังแก้ · ใส่จำนวนอย่างน้อย % หรือให้งานแก้กลับถึง QC ก่อนแล้วบันทึกใบแก้อีกครั้ง',
        j.confirmation_no, j.rework_qty, passed, p_qty, passed + 1 using errcode = '23514';
    end if;
    v_rework := p_qty - passed;
  end if;

  v_spec := p_spec - volatile_keys;
  v_job_name := coalesce(nullif(trim(p_job_name), ''), j.job_name);
  if (j.spec - volatile_keys) = v_spec and p_rev = j.confirmation_rev and trim(p_customer_name) = j.customer_name
     and v_job_name = j.job_name and (split or p_qty = j.qty) and coalesce(p_spare_qty, 0) = j.spare_qty and p_due_date = j.due_date
     and v_cut_all = j.count_after_cut then
    return jsonb_build_object('changed', false);
  end if;

  if not split and (p_qty <> j.qty or v_cut_all <> j.count_after_cut) then
    summary := summary || format('จำนวน %s → %s',
      case when private.cut_count_pending(j) then private.job_qty_text(j.qty, j.unit, true) else j.qty::text end,
      case when v_cut_all and v_counted_at is null then private.job_qty_text(p_qty, j.unit, true) else p_qty::text end);
  end if;
  if v_rework is not null then summary := summary || format('จำนวนส่งแก้ %s → %s', j.rework_qty, v_rework); end if;
  if coalesce(p_spare_qty, 0) <> j.spare_qty then summary := summary || format('เผื่อเสีย %s → %s', j.spare_qty, coalesce(p_spare_qty, 0)); end if;
  if p_due_date <> j.due_date then
    summary := summary || format('กำหนดส่ง %s → %s', private.thai_date(j.due_date), private.thai_date(p_due_date));
  end if;
  if trim(p_customer_name) <> j.customer_name then summary := summary || 'ชื่อลูกค้า'::text; end if;
  if v_job_name <> j.job_name then summary := summary || 'ชื่องาน'::text; end if;
  select coalesce(array_agg(l order by n), '{}') into labels from (
    select distinct on (l) left(trim(c), 80) as l, n from unnest(coalesce(p_changes, '{}')) with ordinality as t(c, n)
    where trim(coalesce(c, '')) <> '' order by l, n
  ) x;
  labels := labels[1:40];
  v_spec := v_spec || jsonb_build_object('rev_token', gen_random_uuid()::text);

  update public.jobs set spec = v_spec, confirmation_rev = p_rev, customer_name = trim(p_customer_name), job_name = v_job_name,
    qty = case when split then qty else p_qty end, rework_qty = coalesce(v_rework, rework_qty), spare_qty = coalesce(p_spare_qty, 0), due_date = p_due_date,
    count_after_cut = v_cut_all, cut_counted_at = v_counted_at
    where id = p_job;
  update public.jobs set spec = v_spec, confirmation_rev = p_rev, customer_name = trim(p_customer_name), job_name = v_job_name,
    due_date = p_due_date, count_after_cut = count_after_cut and v_cut_all
    where id = any(family) and id <> p_job and phase <> 'cancelled';

  select * into sheet from public.mockup_sheets where job_id = p_job and status = 'approved' order by rev desc limit 1;
  if found then
    select count(*) into stale from public.mockup_callouts c
      where c.sheet_id = sheet.id and c.spec_ref is not null
        and c.ref_value is distinct from private.mockup_ref_value(v_spec, c.spec_ref);
  end if;

  for m in select * from public.jobs where id = any(family) and (id = p_job or phase <> 'cancelled') loop
    perform private.log(m.id, 'spec_revised', m.phase, private.station_at(m.route_code, m.station_seq), jsonb_build_object(
      'rev_from', j.confirmation_rev, 'rev', p_rev, 'summary', to_jsonb(summary), 'fields', to_jsonb(labels),
      'qty_from', case when m.id = p_job then j.qty else m.qty end, 'qty_to', m.qty, 'due_from', j.due_date, 'due_to', p_due_date,
      'spare_from', case when m.id = p_job then j.spare_qty else m.spare_qty end, 'spare_to', m.spare_qty,
      'renamed', to_jsonb(array_remove(array[case when trim(p_customer_name) <> j.customer_name then 'ชื่อลูกค้า' end,
                                           case when v_job_name <> j.job_name then 'ชื่องาน' end], null)),
      'mockup_rev', case when m.id = p_job then sheet.rev end, 'mockup_stale', case when m.id = p_job then stale else 0 end,
      'parts', case when split then to_jsonb(parts) end));
  end loop;

  begin
    perform private.inbox_emit('spec_revised', j.id, 'revise:' || j.id || ':' || p_rev || ':' || extract(epoch from clock_timestamp()),
      format('แก้ใบยืนยัน %s ครั้งที่ %s', j.confirmation_no, p_rev),
      concat_ws(' · ', trim(p_customer_name), v_job_name,
        case when split then 'ใช้กับทุกส่วนที่แบ่ง: ' || array_to_string(parts, ', ') end,
        nullif(array_to_string(summary, ' · '), ''),
        case when cardinality(labels) > 0 then 'ช่องที่แก้: ' || array_to_string(labels[1:8], ', ')
          || case when cardinality(labels) > 8 then format(' และอีก %s ช่อง', cardinality(labels) - 8) else '' end end,
        case when stale > 0 then format('ม็อคอัพกำกับสเปกฉบับ %s ยังเป็นค่าเก่า %s จุด รอแอดมินทำฉบับใหม่', sheet.rev, stale) end,
        'ผลิตตามสเปกใหม่ในรายละเอียดงาน'),
      array['admin', 'production', 'supervisor', 'qc', 'manager']);
  exception when others then
    perform private.inbox_log_error('revise_job_spec', sqlerrm);
  end;

  return jsonb_build_object('changed', true, 'rev', p_rev, 'mockup_rev', sheet.rev, 'mockup_stale', stale,
    'parts', case when split then to_jsonb(parts) end);
end $$;

create or replace function public.record_qc(p_job uuid, p_passed int, p_request uuid default null) returns void
language plpgsql security definer set search_path = '' as $$
declare j public.jobs; cur text; done int;
begin
  perform private.require_role('supervisor', 'qc');
  j := private.lock_job(p_job);
  -- ล็อกงานก่อนจองรหัส: คำขอซ้ำที่มาพร้อมกันเข้าคิวที่งานเดียวกัน
  if private.claim_request(p_request, 'record_qc') is not null then return; end if;
  cur := private.station_at(j.route_code, j.station_seq);
  if j.phase <> 'production' or cur is distinct from 'qc_pack' then perform private.stale('งานไม่ได้อยู่ที่ QC'); end if;
  if j.station_status is distinct from 'doing' then raise exception 'ต้องกด "เริ่ม" สถานี QC ก่อน' using errcode = 'P0001'; end if;
  if private.cut_count_pending(j) then
    raise exception 'งาน % ยังไม่ได้บันทึกจำนวนที่นับได้หลังตัด · ให้สถานีตัดหรือฝ่ายผลิตกด "บันทึกจำนวนที่นับได้" ก่อน', j.confirmation_no using errcode = 'P0001';
  end if;
  if p_passed is null or p_passed <= 0 then raise exception 'จำนวนที่ผ่านต้องมากกว่า 0' using errcode = '23514'; end if;
  done := coalesce((select sum(q.passed) from public.qc_results q where q.job_id = p_job), 0);
  if done >= j.qty then
    raise exception 'ผ่านครบ %/% ชิ้นแล้ว · กด "QC + Packing เสร็จ" ได้เลย', done, j.qty using errcode = '23514';
  end if;
  if done + p_passed > j.qty then
    raise exception 'บันทึกผ่านได้อีกไม่เกิน % ชิ้น (ผ่านแล้ว %/% ชิ้น) · ตรวจจำนวนแล้วกรอกใหม่', j.qty - done, done, j.qty using errcode = '23514';
  end if;
  insert into public.qc_results (job_id, passed, failed, by) values (p_job, p_passed, 0, auth.uid());
  perform private.log(p_job, 'qc_result', j.phase, cur, jsonb_build_object('passed', p_passed));
  if j.is_rework and done + p_passed = j.qty then
    update public.jobs set is_rework = false, rework_qty = null where id = p_job;
  end if;
end $$;

create or replace function public.send_rework(p_job uuid, p_qty int, p_reason text, p_source_station text) returns void
language plpgsql security definer set search_path = '' as $$
declare j public.jobs; cur text; src_seq int; qc_seq int; done int;
begin
  perform private.require_role('supervisor', 'qc');
  j := private.lock_job(p_job);
  cur := private.station_at(j.route_code, j.station_seq);
  if j.phase <> 'production' or cur is distinct from 'qc_pack' then perform private.stale('งานไม่ได้อยู่ที่ QC'); end if;
  if j.station_status is distinct from 'doing' then raise exception 'ต้องกด "เริ่ม" สถานี QC ก่อน' using errcode = 'P0001'; end if;
  if private.cut_count_pending(j) then
    raise exception 'งาน % ยังไม่ได้บันทึกจำนวนที่นับได้หลังตัด · ให้สถานีตัดหรือฝ่ายผลิตกด "บันทึกจำนวนที่นับได้" ก่อน', j.confirmation_no using errcode = 'P0001';
  end if;
  if p_qty is null or p_qty <= 0 then raise exception 'ส่งแก้ต้องระบุจำนวนมากกว่า 0' using errcode = '23514'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'ส่งแก้ต้องระบุสาเหตุ' using errcode = '23514'; end if;
  done := coalesce((select sum(q.passed) from public.qc_results q where q.job_id = p_job), 0);
  if done >= j.qty then
    raise exception 'ผ่านครบ %/% ชิ้นแล้ว ไม่มีชิ้นให้ส่งแก้ · กด "QC + Packing เสร็จ" ได้เลย', done, j.qty using errcode = '23514';
  end if;
  if p_qty > j.qty - done then
    raise exception 'ส่งแก้ได้ไม่เกิน % ชิ้น (ทั้งหมด % · ผ่านแล้ว %) · ตรวจจำนวนแล้วกรอกใหม่', j.qty - done, j.qty, done using errcode = '23514';
  end if;
  select seq into src_seq from public.route_stations where route_code = j.route_code and station_code = p_source_station;
  qc_seq := j.station_seq;
  if src_seq is null or src_seq >= qc_seq then
    raise exception 'ต้องเลือกสถานีต้นเหตุที่อยู่ก่อน QC ในเส้นทางของงานนี้' using errcode = '23514';
  end if;
  insert into public.qc_results (job_id, passed, failed, reasons, source_station, by)
  values (p_job, 0, p_qty, jsonb_build_array(trim(p_reason)), p_source_station, auth.uid());
  update public.jobs set is_rework = true, rework_qty = p_qty where id = p_job;
  perform private.enter_station(p_job, src_seq);
  perform private.log(p_job, 'rework', j.phase, p_source_station,
    jsonb_build_object('qty', p_qty, 'reason', trim(p_reason), 'from', cur));
end $$;

create or replace function public.start_station(p_job uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare j public.jobs; cur text; r text; full_text text; ahead text[];
begin
  r := private.require_role('supervisor', 'qc');
  j := private.lock_job(p_job);
  if j.phase not in ('sample', 'production') then perform private.stale('งานไม่ได้อยู่ในสถานี'); end if;
  if j.station_status = 'doing' then perform private.stale('สถานีนี้เริ่มไปแล้ว'); end if;
  if j.station_status = 'hold' then raise exception 'งานนี้พักอยู่ กด "แก้แล้ว" ก่อนเริ่มต่อ' using errcode = 'P0001'; end if;
  cur := private.station_at(j.route_code, j.station_seq);
  if r = 'qc' and cur <> 'qc_pack' then raise exception 'ฝ่าย QC เริ่มได้เฉพาะสถานี QC + Packing' using errcode = '42501'; end if;
  if cur = 'qc_pack' and j.phase = 'production' and private.cut_count_pending(j) then
    raise exception 'งาน % ยังไม่ได้บันทึกจำนวนที่นับได้หลังตัด เริ่ม QC ไม่ได้ · ให้สถานีตัดหรือฝ่ายผลิตบันทึกจำนวนก่อน', j.confirmation_no using errcode = 'P0001';
  end if;
  if cur = 'dtf_press' and j.dtf_film_received_at is null then
    raise exception 'ยังไม่ได้รับ% เริ่มรีดฟิล์มไม่ได้', private.film_label(j.route_code) using errcode = 'P0001';
  end if;
  full_text := private.station_full(p_job, cur);
  if full_text is not null then raise exception '%', full_text using errcode = 'P0001'; end if;
  ahead := private.queue_ahead(j);
  if ahead is not null and not exists (
      select 1 from public.events e where e.job_id = p_job and e.type = 'queue_skip' and e.station_code = cur
        and ((e.payload ->> 'visit')::int = j.visit or (not e.payload ? 'visit' and e.at >= j.stage_entered_at))) then
    raise exception 'งานนี้ไม่ใช่คิวแรกแล้ว (คิวก่อนหน้า: %) กด "เริ่มก่อนคิว" แล้วใส่เหตุผล', array_to_string(ahead, ', ') using errcode = 'P0001';
  end if;
  -- งานที่พักแล้วกลับเข้าคิว (เครื่องเต็ม) เริ่มต่อในรอบเดิม: เวลาที่ทำไปแล้วต้องนับต่อ
  update public.jobs set station_status = 'doing', station_started_at = coalesce(j.station_started_at, now()) where id = p_job;
  perform private.log(p_job, 'station_start', j.phase, cur,
    jsonb_build_object('visit', j.visit, 'round', j.sample_round, 'rework', j.is_rework));
end $$;

create or replace function private.missing_substeps(p_job uuid) returns text[]
language plpgsql stable security definer set search_path = '' as $$
declare j public.jobs; cur text; sub jsonb; k text; kind text; passed int; miss text[] := '{}';
begin
  select * into j from public.jobs where id = p_job;
  cur := private.station_at(j.route_code, j.station_seq);
  if not (cur = 'sew' or (j.is_rework and cur <> 'qc_pack')) then
    for sub in select s from public.stations st, jsonb_array_elements(st.substeps) s where st.code = cur loop
      k := sub->>'key'; kind := sub->>'kind';
      if kind = 'lock' then
        if j.dtf_film_received_at is null then
          miss := miss || format('รอแอดมินบันทึก "%s"', sub->>'name');
        end if;
      elsif cur = 'qc_pack' and k = 'inspect' and j.phase = 'production' then
        passed := coalesce((select sum(q.passed) from public.qc_results q where q.job_id = j.id), 0);
        if passed < j.qty then
          miss := miss || format('QC ตรวจผ่าน %s/%s ชิ้น ยังไม่ครบ (ชิ้นไม่ผ่านให้กด "ส่งแก้")', passed, j.qty);
        end if;
      end if;
    end loop;
  end if;
  if j.phase = 'production' and cur in ('cut', 'qc_pack') and private.cut_count_pending(j) then
    miss := miss || 'ยังไม่ได้บันทึกจำนวนที่นับได้หลังตัด (กด "บันทึกจำนวนที่นับได้")'::text;
  end if;
  return miss || private.revision_ack_missing(p_job) || private.photo_gate_missing(p_job);
end $$;

create or replace function public.split_job(p_job uuid, p_qty int, p_request uuid default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare j public.jobs; new_id uuid := gen_random_uuid(); new_no text; n int; nxt numeric; target numeric; prev text;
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

create or replace function public.update_sew_count(p_job uuid, p_count int) returns void
language plpgsql security definer set search_path = '' as $$
declare j public.jobs; cur text;
begin
  perform private.require_role('supervisor');
  j := private.lock_job(p_job);
  cur := private.station_at(j.route_code, j.station_seq);
  if j.phase <> 'production' or cur is distinct from 'sew' then perform private.stale('งานไม่ได้อยู่ที่สถานีเย็บ'); end if;
  if j.station_status is distinct from 'doing' then raise exception 'ต้องกด "เริ่ม" สถานีเย็บก่อน' using errcode = 'P0001'; end if;
  if not j.first_piece_ok then raise exception 'ตัวแรกยังไม่ผ่าน กรอกยอดเย็บทั้งก้อนไม่ได้' using errcode = 'P0001'; end if;
  if p_count is null or p_count < 0 or (p_count > j.qty + j.spare_qty and not private.cut_count_pending(j)) then
    raise exception 'ยอดเย็บต้องอยู่ระหว่าง 0 ถึง %', j.qty + j.spare_qty using errcode = '23514';
  end if;
  update public.jobs set sew_count = p_count where id = p_job;
  insert into public.job_substeps (job_id, phase, sample_round, station_code, substep_key, value, done_by, visit)
  values (p_job, j.phase, j.sample_round, cur, 'sew_count', to_jsonb(p_count), auth.uid(), j.visit);
  perform private.log(p_job, 'sew_count', j.phase, cur, jsonb_build_object('count', p_count, 'qty', j.qty));
end $$;

create or replace function private.on_event_inbox() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  j public.jobs; pt_name text; st_name text; dr public.delay_reports;
  v_qty text; v_eta text;
begin
  if new.type not in ('hold', 'delay_report', 'rework', 'sewing_issue_reported', 'sample_result') then
    return new;
  end if;
  if new.type = 'sample_result' and coalesce((new.payload->>'pass')::boolean, true) then
    return new;
  end if;

  select * into j from public.jobs where id = new.job_id;
  if not found then return new; end if;
  select name into pt_name from public.product_types where code = j.product_type_code;
  pt_name := coalesce(pt_name, j.product_type_code);
  v_qty := private.job_qty_text(j.qty, j.unit, j.count_after_cut and j.cut_counted_at is null);

  if new.station_code is not null then
    select name into st_name from public.stations where code = new.station_code;
  end if;

  if new.type = 'hold' then
    perform private.inbox_emit(
      'hold', j.id,
      'hold:' || coalesce(new.payload->>'issue_id', new.id::text),
      'งานติดปัญหา ' || j.confirmation_no,
      format('%s · %s %s · สถานี%s · สาเหตุ: %s',
        j.customer_name, pt_name, v_qty, coalesce(st_name, '-'),
        coalesce(nullif(trim(new.payload->>'reason'), ''), '-')),
      array['production', 'admin', 'manager']
    );

  elsif new.type = 'delay_report' then
    if (new.payload->>'report_id') is not null then
      select * into dr from public.delay_reports where id = (new.payload->>'report_id')::bigint;
    end if;
    v_eta := coalesce(
      to_char(coalesce(dr.new_eta, (new.payload->>'new_eta')::timestamptz) at time zone 'Asia/Bangkok', 'DD/MM HH24:MI'),
      '-'
    );
    perform private.inbox_emit(
      'delay_report', j.id,
      'delay:' || coalesce(new.payload->>'report_id', new.id::text),
      'รายงานล่าช้า ' || j.confirmation_no,
      format('%s · %s %s · คาดว่าเสร็จ %s · %s',
        j.customer_name, pt_name, v_qty, v_eta, coalesce(nullif(trim(dr.detail), ''), '-')),
      array['production', 'admin', 'manager']
    );

  elsif new.type = 'rework' then
    perform private.inbox_emit(
      'rework', j.id,
      'rework:' || new.id,
      'งานส่งแก้ ' || j.confirmation_no,
      format('%s · %s %s · ส่งแก้ %s %s ที่%s · สาเหตุ: %s',
        j.customer_name, pt_name, v_qty,
        coalesce(new.payload->>'qty', '?'), j.unit, coalesce(st_name, '-'),
        coalesce(nullif(trim(new.payload->>'reason'), ''), '-')),
      array['production', 'qc', 'admin']
    );

  elsif new.type = 'sewing_issue_reported' then
    perform private.inbox_emit(
      'sewing_issue', j.id,
      'sewissue:' || new.id,
      'ปัญหาที่สถานีเย็บ ' || j.confirmation_no,
      format('%s · %s %s · %s',
        j.customer_name, pt_name, v_qty,
        coalesce(nullif(trim(new.payload->>'reason'), ''), '-')),
      array['production']
    );

  elsif new.type = 'sample_result' then
    perform private.inbox_emit(
      'sample_failed', j.id,
      'sample:' || new.id,
      'ตัวอย่างไม่ผ่าน ' || j.confirmation_no,
      format('%s · %s %s · รอบ %s · แก้ไข: %s',
        j.customer_name, pt_name, v_qty,
        coalesce(new.payload->>'round', '1'),
        coalesce(nullif(trim(new.payload->>'note'), ''), '-')),
      array['production', 'admin']
    );
  end if;

  return new;
exception when others then
  perform private.inbox_log_error('on_event_inbox', sqlerrm);
  return new;
end $$;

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
begin
  for j in
    select jb.*, pt.name as product_name
    from public.jobs jb
    join public.product_types pt on pt.code = jb.product_type_code
    where jb.phase not in ('done', 'cancelled')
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
        select count(*) into v_left from public.job_materials m where m.job_id = j.id and m.checked_at is null;
        if private.inbox_emit('materials_late', j.id, 'mat:' || j.id || ':' || to_char(v_today, 'YYYY-MM-DD'),
          'รอผลิตเกิน 2 วันทำงาน ' || j.confirmation_no,
          format('%s · %s %s · ยังไม่เข้าไลน์การผลิต%s · เช็ควัตถุดิบ + ถ่ายรูป แล้วกดปล่อยเข้าไลน์',
            j.customer_name, j.product_name, v_qty,
            case when v_left > 0 then format(' · ยังไม่ได้ติ๊ก %s รายการ', v_left) else '' end),
          array['admin'])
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

  return v_added;
end $$;
