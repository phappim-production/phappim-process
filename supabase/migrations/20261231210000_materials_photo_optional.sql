-- ปล่อยเข้าไลน์การผลิต: รูปวัตถุดิบไม่บังคับแล้ว (ยังต้องมีรายการ + ติ๊กครบ)

create or replace function public.release_job(p_job uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare j public.jobs; v_left text[]; r record; i public.stock_items; v_move bigint; v_items bigint[]; v_done numeric; v_cut numeric;
begin
  perform private.require_role('admin');
  -- ล็อกของก่อนงาน: เบิก/คืน/ยกเลิกที่หน้าสต็อกล็อกของก่อนแล้วอ้างงาน (foreign key) · ล็อกสลับลำดับ = deadlock
  select coalesce(array_agg(distinct m.stock_item_id), '{}') into v_items
    from public.job_materials m where m.job_id = p_job and m.stock_item_id is not null;
  perform 1 from public.stock_items s where s.id = any (v_items) order by s.id for update;
  j := private.lock_job(p_job);
  if j.phase = 'cancelled' then raise exception 'งานนี้ถูกยกเลิกแล้ว' using errcode = 'P0001'; end if;
  if j.phase <> 'materials' then perform private.stale('งานนี้ปล่อยเข้าไลน์การผลิตไปแล้ว'); end if;
  -- ปิดขั้นนี้แล้ว = งานที่ค้างรออยู่กดปล่อยได้เลยไม่ต้องเช็ค
  if coalesce((select s.materials_check from public.production_settings s), true) then
    if not exists (select 1 from public.job_materials where job_id = p_job) then
      raise exception 'เพิ่มรายการวัตถุดิบที่ต้องเช็คอย่างน้อย 1 รายการก่อนปล่อยเข้าไลน์' using errcode = 'P0001';
    end if;
    select array_agg(name order by id) into v_left from public.job_materials where job_id = p_job and checked_at is null;
    if v_left is not null then
      raise exception 'ยังไม่ได้ติ๊กวัตถุดิบ: % · เช็คของให้ครบก่อนปล่อยเข้าไลน์', array_to_string(v_left, ', ') using errcode = 'P0001';
    end if;
  end if;
  if exists (select 1 from public.job_materials m where m.job_id = p_job and m.stock_item_id is not null and not (m.stock_item_id = any (v_items))) then
    perform private.stale('รายการวัตถุดิบเพิ่งถูกแก้จากเครื่องอื่น');
  end if;
  -- ลำดับคิวตามวันที่ของพร้อม ไม่ใช่วันที่รับใบ
  update public.jobs set queue_seq = nextval('public.job_queue_seq') where id = p_job;
  perform private.release_now(p_job, true);
  select * into j from public.jobs where id = p_job;
  for r in
    select m.stock_item_id as item_id, sum(m.stock_qty) as qty, bool_or(m.stock_qty is null) as missing,
           string_agg(m.name, ', ' order by m.id) as names
    from public.job_materials m where m.job_id = p_job and m.stock_item_id is not null
    group by m.stock_item_id order by m.stock_item_id
  loop
    if r.missing then
      raise exception 'ใส่จำนวนที่งานนี้ใช้ของ "%" ก่อนปล่อยเข้าไลน์ (ระบบตัดสต็อกตามจำนวนนี้)', r.names using errcode = 'P0001';
    end if;
    i := private.stock_lock(r.item_id);
    -- ฝ่ายผลิตอาจเบิกให้งานนี้ไปก่อนแล้ว (สุทธิหลังคืน/ยกเลิก) · ตัดเฉพาะส่วนที่ขาด ไม่ตัดซ้ำ
    select coalesce(-sum(x.qty), 0) into v_done from public.stock_moves x
      where x.job_id = p_job and x.item_id = r.item_id and x.type in ('issue', 'return', 'void');
    v_cut := r.qty - greatest(v_done, 0);
    if v_cut <= 0 then continue; end if;
    if not i.active then
      raise exception '"%" ปิดใช้ในสต็อกแล้ว · เลือกของอื่น หรือเลิกตัดสต็อกรายการนี้ก่อนปล่อยเข้าไลน์', private.stock_label(i) using errcode = 'P0001';
    end if;
    if v_cut > i.on_hand then
      raise exception 'สต็อก "%" เหลือ % % ไม่พอ (งานนี้ใช้ %) · รับเข้า หรือนับสต็อกใหม่ หรือแก้จำนวนก่อนปล่อยเข้าไลน์',
        private.stock_label(i), private.stock_num(i.on_hand), private.stock_unit(i.kind), private.stock_num(r.qty)
          || case when v_done > 0 then ' · เบิกไปแล้ว ' || private.stock_num(v_done) || ' · ต้องตัดอีก ' || private.stock_num(v_cut) else '' end
        using errcode = 'P0001';
    end if;
    v_move := private.stock_apply(i, 'issue', -v_cut, null, p_job, 'ตัดอัตโนมัติตอนปล่อยเข้าไลน์', null, null, null);
    perform private.log(p_job, 'stock_issued', j.phase, null, jsonb_build_object('move_id', v_move, 'item', private.stock_label(i),
      'qty', v_cut, 'unit', private.stock_unit(i.kind), 'auto', true, 'planned', r.qty, 'already', greatest(v_done, 0)));
  end loop;
end $$;
revoke all on function public.release_job(uuid) from public, anon;
grant execute on function public.release_job(uuid) to authenticated;
