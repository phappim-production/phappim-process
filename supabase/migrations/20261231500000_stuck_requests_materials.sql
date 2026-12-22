-- ยกเลิกงานหรืองานเสร็จ ปิดคำขอส่งออกที่รออนุมัติ · รายการที่ผูกสต็อกแต่ยังไม่ได้ตัด ลบได้หลังส่งออก

create or replace function private.close_out_requests() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.outsource_requests set status = 'cancelled', decided_by = auth.uid(), decided_at = now(),
    reason = case new.phase when 'cancelled' then 'งานถูกยกเลิก คำขอนี้ไม่ต้องอนุมัติ' else 'งานเสร็จแล้ว คำขอนี้ไม่ต้องอนุมัติ' end
    where job_id = new.id and status = 'pending';
  return null;
end $$;
revoke all on function private.close_out_requests() from public, anon, authenticated;
drop trigger if exists jobs_close_out_requests on public.jobs;
create trigger jobs_close_out_requests after update of phase on public.jobs
  for each row when (new.phase in ('cancelled', 'done') and old.phase is distinct from new.phase)
  execute function private.close_out_requests();

update public.outsource_requests r set status = 'cancelled', decided_at = now(),
  reason = case j.phase when 'cancelled' then 'งานถูกยกเลิก คำขอนี้ไม่ต้องอนุมัติ' else 'งานเสร็จแล้ว คำขอนี้ไม่ต้องอนุมัติ' end
  from public.jobs j where j.id = r.job_id and r.status = 'pending' and j.phase in ('cancelled', 'done');

-- งานที่แบ่งรับรายการมาจากงานที่ถูกยกเลิก แต่ประวัติตัดสต็อกยังอยู่ที่งานเดิม
create or replace function private.stock_out_for(p_job uuid, p_item bigint) returns numeric
language sql stable security definer set search_path = '' as $$
  with recursive up(id, depth) as (
    select p_job, 0
    union all
    select p.id, up.depth + 1 from up
      join public.events e on e.job_id = up.id and e.type = 'job_split_from'
      join public.jobs p on p.confirmation_no = e.payload->>'parent'
    where up.depth < 50
  )
  select coalesce(-sum(x.qty), 0) from public.stock_moves x
    where x.job_id in (select id from up) and x.item_id = p_item and x.type in ('issue', 'return', 'void')
$$;
revoke all on function private.stock_out_for(uuid, bigint) from public, anon, authenticated;

create or replace function public.set_job_materials(p_job uuid, p_items text[], p_base text[] default null) returns void
language plpgsql security definer set search_path = '' as $$
declare j public.jobs; v_items text[]; v_cut text;
begin
  j := private.lock_material_job(p_job);
  if p_base is not null and p_base is distinct from
     (select coalesce(array_agg(m.name order by m.id), '{}') from public.job_materials m where m.job_id = p_job) then
    perform private.stale('รายการวัตถุดิบเพิ่งถูกแก้จากเครื่องอื่น · ดูรายการล่าสุดแล้วลองอีกครั้ง');
  end if;
  select coalesce(array_agg(x order by n), '{}') into v_items from (
    select distinct on (lower(btrim(t.x))) left(btrim(t.x), 80) as x, t.n
    from unnest(coalesce(p_items, '{}')) with ordinality as t(x, n)
    where btrim(coalesce(t.x, '')) <> ''
    order by lower(btrim(t.x)), t.n
  ) s;
  if cardinality(v_items) > 30 then
    raise exception 'รายการวัตถุดิบไม่เกิน 30 รายการ · รวมของที่เป็นชุดเดียวกันไว้ในรายการเดียว' using errcode = '23514';
  end if;
  -- รายการใหม่ต้องมีวันคาดว่าได้รับ จึงเพิ่มได้ทาง add_job_material เท่านั้น · คำสั่งนี้ใช้ลบรายการ
  if exists (select 1 from unnest(v_items) x where not exists (select 1 from public.job_materials m where m.job_id = p_job and m.name = x)) then
    raise exception 'เพิ่มรายการใหม่ด้วยปุ่ม "เพิ่ม" พร้อมวันเวลาที่คาดว่าจะได้รับ (หรือติ๊ก "มีของแล้ว")' using errcode = '23514';
  end if;
  if j.phase <> 'materials' then
    select string_agg('"' || m.name || '"', ', ' order by m.id) into v_cut from public.job_materials m
      where m.job_id = p_job and m.key is null and m.stock_item_id is not null and not (m.name = any (v_items))
        and private.stock_out_for(p_job, m.stock_item_id) > 0;
    if v_cut is not null then
      raise exception '% ตัดสต็อกไปแล้ว ลบไม่ได้ · ใช้ไม่หมดให้ฝ่ายผลิตคืนของที่หน้าสต็อก', v_cut using errcode = 'P0001';
    end if;
  end if;
  delete from public.job_materials m where m.job_id = p_job and m.key is null and not (m.name = any (v_items));
  perform private.log(p_job, 'materials_set', j.phase, null, jsonb_build_object('items', to_jsonb(v_items)));
end $$;
