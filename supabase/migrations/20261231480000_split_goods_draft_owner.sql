-- ใบร่างเลขเดิมของลูกค้าอื่น: ปฏิเสธแทนการเขียนทับ (แก้ชื่อลูกค้าได้เมื่อเปิดใบนั้นจากระบบ)
-- ยกเลิกงานที่แบ่งแล้ว: ใบจัดซื้อและรายการวัตถุดิบย้ายไปงานส่วนที่ยังผลิตอยู่ · ส่วนที่แบ่งเปิดดูรายการของที่สั่งรวมกันได้

create or replace function public.save_confirmation_draft(p_data jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_no text; v_id uuid; v_old jsonb; v_status text; v_was text; v_customer text; v_data jsonb;
begin
  perform private.require_role('admin');
  if p_data is null or jsonb_typeof(p_data) <> 'object' or jsonb_typeof(p_data->'h') is distinct from 'object' then
    raise exception 'ข้อมูลใบยืนยันไม่ถูกต้อง ให้กดบันทึกจากฟอร์มใบยืนยันการผลิต' using errcode = '22023';
  end if;
  v_data := p_data - 'imgs' - 'draft_no';
  v_no := nullif(trim(p_data->'h'->>'doc_no'), '');
  v_customer := nullif(regexp_replace(btrim(coalesce(p_data->'h'->>'customer', '')), '\s+', ' ', 'g'), '');
  if v_no is null then
    raise exception 'ใส่เลขที่ใบยืนยันในฟอร์มก่อนบันทึกเข้าระบบ' using errcode = '23514';
  end if;
  perform private.cancelled_no_split_check(v_no);
  perform private.doc_no_case_check(v_no);
  if exists (select 1 from public.jobs where confirmation_no = v_no and phase <> 'cancelled') then
    raise exception 'เลขที่ใบ % เป็นของงานที่ส่งงานเข้าโรงงานแล้ว · ถ้าเป็นใบใหม่ ให้เปลี่ยน "เลขที่ใบยืนยัน" ในฟอร์มเป็นเลขของใบใหม่ แล้วกดบันทึกเข้าระบบอีกครั้ง · ถ้าลูกค้าขอแก้งานเดิม ให้เปิดใบจากรายละเอียดงานแล้วกด "บันทึกการแก้เข้างาน"', v_no
      using errcode = '23505';
  end if;
  select id, data, status into v_id, v_old, v_status from public.confirmation_drafts where confirmation_no = v_no for update;
  if v_id is not null and v_status = 'draft' and nullif(v_old->>'product', '') is not null
     and v_old->>'product' is distinct from p_data->>'product' then
    raise exception 'เลขที่ใบ % บันทึกไว้แล้วเป็นสินค้าอื่น · ถ้าเป็นสินค้าคนละชิ้นในออเดอร์เดียวกัน ให้ต่อท้ายเลข เช่น %-0002', v_no, v_no
      using errcode = '23505';
  end if;
  v_was := nullif(regexp_replace(btrim(coalesce(v_old->'h'->>'customer', '')), '\s+', ' ', 'g'), '');
  if v_status = 'draft' and v_was is not null and lower(v_was) is distinct from lower(v_customer)
     and btrim(coalesce(p_data->>'draft_no', '')) <> v_no then
    raise exception 'เลขที่ใบ % บันทึกไว้แล้วเป็นใบของลูกค้า "%" · ถ้าเป็นใบใหม่ ให้ใช้เลขอื่น · ถ้าจะแก้ชื่อลูกค้าของใบเดิม ให้เปิดใบนี้จากหน้ารับงานแล้วแก้', v_no, v_was
      using errcode = '23505';
  end if;
  if v_id is null then
    insert into public.confirmation_drafts (confirmation_no, customer_name, data, updated_by)
      values (v_no, nullif(trim(p_data->'h'->>'customer'), ''), v_data, auth.uid())
      returning id into v_id;
  else
    update public.confirmation_drafts set data = v_data, customer_name = nullif(trim(p_data->'h'->>'customer'), ''),
      status = 'draft', job_id = null, updated_at = now(), updated_by = auth.uid()
      where id = v_id;
  end if;
  return v_id;
end $$;

create or replace function private.move_job_goods(p_from public.jobs, p_to public.jobs) returns void
language plpgsql security definer set search_path = '' as $$
declare v_docs jsonb; v_items jsonb;
begin
  with moved as (
    update public.purchase_orders set job_id = p_to.id, updated_at = now()
      where job_id = p_from.id and status <> 'cancelled' returning id, doc_no
  ) select coalesce(jsonb_agg(doc_no order by id), '[]'::jsonb) into v_docs from moved;
  -- รายการที่มี key คือฟิล์มของงานนั้นเอง แต่ละส่วนรับฟิล์มแยกกัน
  with moved as (
    update public.job_materials set job_id = p_to.id where job_id = p_from.id and key is null returning id, name
  ) select coalesce(jsonb_agg(name order by id), '[]'::jsonb) into v_items from moved;
  if v_docs = '[]'::jsonb and v_items = '[]'::jsonb then return; end if;
  perform private.log(p_from.id, 'goods_moved', 'cancelled', null,
    jsonb_build_object('to', p_to.confirmation_no, 'docs', v_docs, 'items', v_items));
  perform private.log(p_to.id, 'goods_moved', p_to.phase, private.station_at(p_to.route_code, p_to.station_seq),
    jsonb_build_object('from', p_from.confirmation_no, 'docs', v_docs, 'items', v_items));
end $$;
revoke all on function private.move_job_goods(public.jobs, public.jobs) from public, anon, authenticated;

create or replace function private.cancel_job_pos() returns trigger
language plpgsql security definer set search_path = '' as $$
declare po public.purchase_orders; v_reason text := 'งานถูกยกเลิก'; heir public.jobs;
begin
  select * into heir from public.jobs
    where id in (select private.split_family(private.split_root(new.id))) and id <> new.id and phase not in ('done', 'cancelled')
    order by created_at, confirmation_no limit 1 for update;
  if found then
    perform private.move_job_goods(new, heir);
    return null;
  end if;
  for po in
    select p.* from public.purchase_orders p
    where p.job_id = new.id and p.status <> 'cancelled'
      and not exists (select 1 from public.purchase_order_lines l join public.job_materials m on m.id = l.material_id
                      where l.po_id = p.id and m.checked_at is not null)
    order by p.id for update
  loop
    update public.purchase_orders set status = 'cancelled', cancelled_by = auth.uid(), cancelled_at = now(), cancel_reason = v_reason, updated_at = now()
      where id = po.id;
    perform private.log(new.id, 'po_cancelled', 'cancelled', null, jsonb_build_object('doc_no', po.doc_no, 'reason', v_reason));
    perform private.po_cancel_notice(po, new, v_reason);
  end loop;
  return null;
end $$;
revoke all on function private.cancel_job_pos() from public, anon, authenticated;

create or replace function public.split_materials(p_job uuid)
returns table (no text, name text, eta timestamptz, checked_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if private.my_role() is null then raise exception 'ต้องเข้าสู่ระบบด้วยบัญชีที่ใช้งานอยู่' using errcode = '42501'; end if;
  return query
  select j.confirmation_no, m.name, m.eta, m.checked_at
  from private.split_family(private.split_root(p_job)) f(id)
  join public.jobs j on j.id = f.id and j.phase <> 'cancelled'
  join public.job_materials m on m.job_id = j.id and m.key is null
  where f.id <> p_job
  order by m.id;
end $$;
revoke all on function public.split_materials(uuid) from public, anon;
grant execute on function public.split_materials(uuid) to authenticated;
