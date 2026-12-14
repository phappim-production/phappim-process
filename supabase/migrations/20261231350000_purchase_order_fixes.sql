-- แก้ใบจัดซื้อ: ราคาไม่หายตอนแก้ใบ · ยกเลิกงาน = ยกเลิกใบที่ยังไม่ได้ของ + แจ้งจัดซื้อ · ของในใบผูกสต็อกไม่ได้
-- ใบรอสั่งที่ติ๊กของจากเช็คลิสต์แล้วยังแก้/ยกเลิกได้ · วันของถึงต้องหลังเวลานี้ · ข้อความผิดพลาดเป็นไทยทุกกรณี

alter table public.inbox_messages drop constraint inbox_messages_kind_check;
alter table public.inbox_messages add constraint inbox_messages_kind_check check (kind in (
  'hold', 'delay_report', 'rework', 'sewing_issue', 'machine_broken',
  'sample_failed', 'sla_over', 'film_late', 'materials_late', 'due_soon',
  'mockup_pending', 'mockup_returned', 'mockup_approved', 'job_cancelled', 'spec_revised',
  'first_piece_pending', 'first_piece_late', 'first_piece_rejected', 'stock_low', 'stock_out',
  'outsource_request', 'outsource_decided', 'develop_new', 'develop_done', 'job_plan',
  'po_new', 'po_late', 'po_cancelled'
));
insert into public.inbox_settings (kind, enabled) values ('po_cancelled', true) on conflict (kind) do nothing;

create or replace function private.po_cancel_notice(po public.purchase_orders, j public.jobs, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.inbox_emit('po_cancelled', j.id, 'po:cancelled:' || po.id,
    'ยกเลิกใบจัดซื้อ ' || po.doc_no,
    format('%s · %s · เหตุผล: %s%s', j.confirmation_no, j.customer_name, p_reason,
      case when po.status = 'ordered' then ' · สั่งร้านไปแล้ว แจ้งร้าน' || coalesce(' ' || po.supplier, '') || ' ด้วย' else '' end),
    array['purchasing']);
end $$;
revoke all on function private.po_cancel_notice(public.purchase_orders, public.jobs, text) from public, anon, authenticated;

create or replace function private.po_lock(p_po bigint, p_allow_closed_job boolean default false) returns public.purchase_orders
language plpgsql security definer set search_path = '' as $$
declare po public.purchase_orders; j public.jobs;
begin
  select * into po from public.purchase_orders where id = p_po;
  if not found then raise exception 'ไม่พบใบจัดซื้อนี้ · โหลดหน้าใหม่' using errcode = 'P0002'; end if;
  select * into j from public.jobs where id = po.job_id for update;
  if not p_allow_closed_job and j.phase = 'cancelled' then
    raise exception 'งาน % ถูกยกเลิกแล้ว · ใบจัดซื้อนี้ทำต่อไม่ได้', j.confirmation_no using errcode = 'P0001';
  end if;
  if not p_allow_closed_job and j.phase = 'done' then
    raise exception 'งาน % เสร็จแล้ว · แก้ใบจัดซื้อไม่ได้', j.confirmation_no using errcode = 'P0001';
  end if;
  select * into po from public.purchase_orders where id = p_po for update;
  return po;
end $$;
revoke all on function private.po_lock(bigint, boolean) from public, anon, authenticated;

create or replace function private.po_check_lines(p_job uuid, p_lines jsonb, p_po bigint) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  it jsonb; m public.job_materials; v_out jsonb := '[]'::jsonb; v_seen bigint[] := '{}';
  v_id bigint; v_qty numeric; v_unit text; v_note text; v_other text;
begin
  if jsonb_typeof(p_lines) is distinct from 'array' or jsonb_array_length(p_lines) = 0 then
    raise exception 'เลือกวัตถุดิบที่จะซื้ออย่างน้อย 1 รายการ' using errcode = '23514';
  end if;
  if jsonb_array_length(p_lines) > 30 then
    raise exception 'ใบจัดซื้อ 1 ใบไม่เกิน 30 รายการ' using errcode = '23514';
  end if;
  for it in select value from jsonb_array_elements(p_lines) loop
    v_id := case when jsonb_typeof(it->'material_id') = 'number' and it->>'material_id' ~ '^[0-9]{1,15}$' then (it->>'material_id')::bigint end;
    select * into m from public.job_materials where id = v_id and job_id = p_job;
    if not found then
      raise exception 'มีรายการวัตถุดิบที่ถูกลบหรือไม่ใช่ของงานนี้ · โหลดหน้าใหม่แล้วเลือกอีกครั้ง' using errcode = 'P0001';
    end if;
    if v_id = any (v_seen) then raise exception 'เลือก "%" ซ้ำ', m.name using errcode = '23514'; end if;
    v_seen := v_seen || v_id;
    if m.key is not null then
      raise exception '"%" เช็คในรายการวัตถุดิบตามขั้นตอนฟิล์มเดิม ไม่ต้องออกใบจัดซื้อ', m.name using errcode = '23514';
    end if;
    if m.stock_item_id is not null then
      raise exception '"%" เบิกจากสต็อก ไม่ต้องซื้อ · ถ้าสต็อกไม่พอให้สั่งที่หน้าสต็อก', m.name using errcode = '23514';
    end if;
    if m.checked_at is not null and not exists (select 1 from public.purchase_order_lines x where x.po_id = p_po and x.material_id = v_id) then
      raise exception '"%" ติ๊กว่าได้รับแล้ว ไม่ต้องซื้อ', m.name using errcode = '23514';
    end if;
    select po.doc_no into v_other
      from public.purchase_order_lines l join public.purchase_orders po on po.id = l.po_id
      where l.material_id = v_id and po.status <> 'cancelled' and po.id is distinct from p_po limit 1;
    if v_other is not null then
      raise exception '"%" อยู่ในใบจัดซื้อ % แล้ว', m.name, v_other using errcode = '23514';
    end if;
    begin
      v_qty := (it->>'qty')::numeric;
    exception when others then v_qty := null;
    end;
    if v_qty is null or v_qty <= 0 then
      raise exception 'ใส่จำนวนที่จะซื้อของ "%" (มากกว่า 0)', m.name using errcode = '23514';
    end if;
    if v_qty > 1000000 then raise exception 'จำนวนของ "%" มากเกินไป', m.name using errcode = '23514'; end if;
    v_unit := private.po_text(it->>'unit', 20);
    if v_unit is null then raise exception 'ใส่หน่วยของ "%" เช่น หลา ม้วน ชิ้น', m.name using errcode = '23514'; end if;
    v_note := private.po_text(it->>'note', 200);
    v_out := v_out || jsonb_build_object('material_id', v_id, 'name', m.name, 'qty', v_qty, 'unit', v_unit, 'note', v_note);
  end loop;
  return v_out;
end $$;
revoke all on function private.po_check_lines(uuid, jsonb, bigint) from public, anon, authenticated;

create or replace function public.update_purchase_order(p_po bigint, p_lines jsonb, p_supplier text default null, p_note text default null)
returns void
language plpgsql security definer set search_path = '' as $$
declare po public.purchase_orders; v_lines jsonb; j public.jobs; v_prices jsonb;
begin
  perform private.require_role('admin', 'production');
  po := private.po_lock(p_po);
  if po.status <> 'pending' then
    raise exception 'ใบ % % แล้ว แก้รายการไม่ได้', po.doc_no, case po.status when 'ordered' then 'สั่งซื้อ' else 'ยกเลิก' end using errcode = 'P0001';
  end if;
  v_lines := private.po_check_lines(po.job_id, p_lines, po.id);
  select coalesce(jsonb_object_agg(l.material_id::text, jsonb_build_object('price', p.price, 'by', p.set_by, 'at', p.set_at)), '{}') into v_prices
    from public.purchase_order_lines l join public.purchase_order_prices p on p.line_id = l.id where l.po_id = po.id and l.material_id is not null;
  delete from public.purchase_order_lines where po_id = po.id;
  perform private.po_write_lines(po.id, v_lines);
  insert into public.purchase_order_prices (line_id, price, set_by, set_at)
    select l.id, (v_prices->l.material_id::text->>'price')::numeric, (v_prices->l.material_id::text->>'by')::uuid,
           (v_prices->l.material_id::text->>'at')::timestamptz
    from public.purchase_order_lines l
    where l.po_id = po.id and v_prices ? l.material_id::text;
  update public.purchase_orders set supplier = private.po_text(p_supplier, 80), note = private.po_text(p_note, 300), updated_at = now() where id = po.id;
  select * into j from public.jobs where id = po.job_id;
  perform private.log(po.job_id, 'po_updated', j.phase, null,
    jsonb_build_object('doc_no', po.doc_no, 'items', (select jsonb_agg(x->>'name') from jsonb_array_elements(v_lines) x)));
end $$;
revoke all on function public.update_purchase_order(bigint, jsonb, text, text) from public, anon;
grant execute on function public.update_purchase_order(bigint, jsonb, text, text) to authenticated;

create or replace function public.cancel_purchase_order(p_po bigint, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare po public.purchase_orders; v_reason text := private.po_text(p_reason, 200); v_got text; j public.jobs;
begin
  perform private.require_role('admin', 'production');
  po := private.po_lock(p_po, true);
  if po.status = 'cancelled' then perform private.stale('ใบ ' || po.doc_no || ' ถูกยกเลิกไปแล้ว'); end if;
  if v_reason is null then raise exception 'ใส่เหตุผลที่ยกเลิกใบจัดซื้อ' using errcode = '23514'; end if;
  select string_agg(l.name, ', ' order by l.seq) into v_got
    from public.purchase_order_lines l join public.job_materials m on m.id = l.material_id
    where l.po_id = po.id and m.checked_at is not null;
  if v_got is not null and po.status = 'ordered' then
    raise exception 'ใบ % ได้รับของแล้วบางรายการ (%) ยกเลิกไม่ได้ · ยกเลิกติ๊กได้รับก่อนถ้ายังไม่ได้ของจริง', po.doc_no, v_got using errcode = 'P0001';
  end if;
  update public.purchase_orders set status = 'cancelled', cancelled_by = auth.uid(), cancelled_at = now(), cancel_reason = v_reason, updated_at = now()
    where id = po.id;
  select * into j from public.jobs where id = po.job_id;
  perform private.log(po.job_id, 'po_cancelled', j.phase, null, jsonb_build_object('doc_no', po.doc_no, 'reason', v_reason));
  perform private.po_cancel_notice(po, j, v_reason);
end $$;
revoke all on function public.cancel_purchase_order(bigint, text) from public, anon;
grant execute on function public.cancel_purchase_order(bigint, text) to authenticated;

-- กดครั้งแรก = สั่งซื้อแล้ว · กดซ้ำเมื่อสั่งแล้ว = เลื่อนวันคาดว่าของถึง (ต้องมีเหตุผล) · วันเดิมที่เลยมาแล้วแก้ร้านได้โดยไม่ต้องเลื่อนวัน
create or replace function public.mark_po_ordered(p_po bigint, p_eta timestamptz, p_supplier text default null, p_reason text default null)
returns void
language plpgsql security definer set search_path = '' as $$
declare po public.purchase_orders; j public.jobs; v_reason text := private.po_text(p_reason, 200);
begin
  perform private.require_role('purchasing', 'admin', 'production');
  po := private.po_lock(p_po);
  if po.status = 'cancelled' then perform private.stale('ใบ ' || po.doc_no || ' ถูกยกเลิกแล้ว'); end if;
  if p_eta is null then raise exception 'เลือกวันเวลาที่คาดว่าของจะถึง' using errcode = '23514'; end if;
  if po.eta is distinct from p_eta and p_eta <= now() then
    raise exception 'วันเวลาที่คาดว่าของจะถึงต้องหลังเวลานี้' using errcode = '23514';
  end if;
  select * into j from public.jobs where id = po.job_id;
  if po.status = 'ordered' then
    if po.eta is not distinct from p_eta then
      update public.purchase_orders set supplier = coalesce(private.po_text(p_supplier, 80), supplier), updated_at = now() where id = po.id;
      return;
    end if;
    if v_reason is null then
      raise exception 'ใส่เหตุผลที่เลื่อนวันของถึง' using errcode = '23514';
    end if;
    update public.purchase_orders set eta = p_eta, supplier = coalesce(private.po_text(p_supplier, 80), supplier), updated_at = now() where id = po.id;
    perform private.log(po.job_id, 'po_eta_changed', j.phase, null,
      jsonb_build_object('doc_no', po.doc_no, 'eta', p_eta, 'from', po.eta, 'reason', v_reason));
  else
    update public.purchase_orders set status = 'ordered', ordered_by = auth.uid(), ordered_at = now(), eta = p_eta,
        supplier = coalesce(private.po_text(p_supplier, 80), supplier), updated_at = now()
      where id = po.id;
    perform private.log(po.job_id, 'po_ordered', j.phase, null,
      jsonb_build_object('doc_no', po.doc_no, 'eta', p_eta, 'supplier', coalesce(private.po_text(p_supplier, 80), po.supplier)));
  end if;
  update public.job_materials m set eta = p_eta
    from public.purchase_order_lines l
    where l.po_id = po.id and m.id = l.material_id and m.checked_at is null;
end $$;
revoke all on function public.mark_po_ordered(bigint, timestamptz, text, text) from public, anon;
grant execute on function public.mark_po_ordered(bigint, timestamptz, text, text) to authenticated;

create or replace function public.receive_po_line(p_line bigint, p_received boolean default true) returns void
language plpgsql security definer set search_path = '' as $$
declare l public.purchase_order_lines; po public.purchase_orders; m public.job_materials; j public.jobs;
begin
  perform private.require_role('purchasing', 'admin', 'production');
  p_received := coalesce(p_received, true);
  select * into l from public.purchase_order_lines where id = p_line;
  if not found then perform private.stale('รายการนี้ถูกแก้จากเครื่องอื่น'); end if;
  po := private.po_lock(l.po_id);
  select * into l from public.purchase_order_lines where id = p_line;
  if not found then perform private.stale('รายการนี้ถูกแก้จากเครื่องอื่น'); end if;
  if po.status = 'cancelled' then perform private.stale('ใบ ' || po.doc_no || ' ถูกยกเลิกแล้ว'); end if;
  if po.status = 'pending' then
    raise exception 'ใบ % ยังไม่ได้กด "สั่งซื้อแล้ว" · บันทึกสั่งซื้อพร้อมวันของถึงก่อน', po.doc_no using errcode = 'P0001';
  end if;
  select * into m from public.job_materials where id = l.material_id for update;
  if not found then perform private.stale('"' || l.name || '" ถูกลบจากรายการวัตถุดิบแล้ว'); end if;
  if (m.checked_at is not null) = p_received then return; end if;
  update public.job_materials set checked_at = case when p_received then now() end,
                                  checked_by = case when p_received then auth.uid() end,
                                  eta = case when p_received then eta else coalesce(eta, now()) end
    where id = m.id;
  select * into j from public.jobs where id = po.job_id;
  perform private.log(po.job_id, case when p_received then 'material_checked' else 'material_unchecked' end, j.phase, null,
    jsonb_build_object('material_id', m.id, 'name', m.name, 'po', po.doc_no));
end $$;
revoke all on function public.receive_po_line(bigint, boolean) from public, anon;
grant execute on function public.receive_po_line(bigint, boolean) to authenticated;

create or replace function public.set_po_price(p_line bigint, p_price numeric) returns void
language plpgsql security definer set search_path = '' as $$
declare l public.purchase_order_lines; po public.purchase_orders;
begin
  perform private.require_role('purchasing', 'admin');
  select * into l from public.purchase_order_lines where id = p_line;
  if not found then perform private.stale('รายการนี้ถูกแก้จากเครื่องอื่น'); end if;
  po := private.po_lock(l.po_id, true);
  select * into l from public.purchase_order_lines where id = p_line;
  if not found then perform private.stale('รายการนี้ถูกแก้จากเครื่องอื่น'); end if;
  if po.status = 'cancelled' then perform private.stale('ใบ ' || po.doc_no || ' ถูกยกเลิกแล้ว'); end if;
  if p_price is null then
    delete from public.purchase_order_prices where line_id = p_line;
    return;
  end if;
  if p_price < 0 then raise exception 'ราคาต้องเป็น 0 ขึ้นไป' using errcode = '23514'; end if;
  if p_price > 100000000 then raise exception 'ราคาสูงเกินไป (ไม่เกิน 100 ล้านบาท) · ตรวจตัวเลขอีกครั้ง' using errcode = '23514'; end if;
  insert into public.purchase_order_prices (line_id, price) values (p_line, round(p_price, 2))
    on conflict (line_id) do update set price = excluded.price, set_by = auth.uid(), set_at = now();
end $$;
revoke all on function public.set_po_price(bigint, numeric) from public, anon;
grant execute on function public.set_po_price(bigint, numeric) to authenticated;

-- ของที่อยู่ในใบจัดซื้อ = ซื้อเข้า · ผูกสต็อกด้วยจะถูกตัดสต็อกตอนปล่อยซ้ำกับของที่ซื้อ
create or replace function private.guard_po_material_stock() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_no text;
begin
  if new.stock_item_id is null or old.stock_item_id is not distinct from new.stock_item_id then return new; end if;
  select po.doc_no into v_no from public.purchase_order_lines l join public.purchase_orders po on po.id = l.po_id
    where l.material_id = new.id and po.status <> 'cancelled' limit 1;
  if v_no is not null then
    raise exception '"%" อยู่ในใบจัดซื้อ % · ถ้าจะเบิกจากสต็อกแทน ให้ยกเลิกใบหรือเอาออกจากใบก่อน', old.name, v_no using errcode = 'P0001';
  end if;
  return new;
end $$;
revoke all on function private.guard_po_material_stock() from public, anon, authenticated;
drop trigger if exists job_materials_po_stock_guard on public.job_materials;
create trigger job_materials_po_stock_guard before update of stock_item_id on public.job_materials
  for each row execute function private.guard_po_material_stock();

-- งานถูกยกเลิก: ใบที่ยังไม่ได้รับของยกเลิกตาม · ใบที่ได้รับของบางรายการแล้วคงไว้ (ปิดตามงาน)
create or replace function private.cancel_job_pos() returns trigger
language plpgsql security definer set search_path = '' as $$
declare po public.purchase_orders; v_reason text := 'งานถูกยกเลิก';
begin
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
drop trigger if exists jobs_cancel_pos on public.jobs;
create trigger jobs_cancel_pos after update of phase on public.jobs
  for each row when (new.phase = 'cancelled' and old.phase is distinct from 'cancelled')
  execute function private.cancel_job_pos();
