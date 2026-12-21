-- งานเสร็จแล้วแต่ของในใบจัดซื้อยังมาไม่ครบ: จัดซื้อบันทึกสั่ง เลื่อนวัน และรับของต่อได้ พร้อมแจ้งเตือนจัดซื้อ
-- เลื่อนวันของในรายการวัตถุดิบแล้ว วันของถึงในใบจัดซื้อเปลี่ยนตาม

alter table public.inbox_messages drop constraint inbox_messages_kind_check;
alter table public.inbox_messages add constraint inbox_messages_kind_check check (kind in (
  'hold', 'delay_report', 'rework', 'sewing_issue', 'machine_broken',
  'sample_failed', 'sla_over', 'film_late', 'materials_late', 'due_soon',
  'mockup_pending', 'mockup_returned', 'mockup_approved', 'job_cancelled', 'spec_revised',
  'first_piece_pending', 'first_piece_late', 'first_piece_rejected', 'stock_low', 'stock_out',
  'outsource_request', 'outsource_decided', 'develop_new', 'develop_done', 'job_plan',
  'po_new', 'po_late', 'po_cancelled', 'po_job_done', 'claim_new', 'claim_inspected', 'claim_decided', 'claim_ready'
));
insert into public.inbox_settings (kind, enabled) values ('po_job_done', true) on conflict (kind) do nothing;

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
  select * into po from public.purchase_orders where id = p_po for update;
  return po;
end $$;
revoke all on function private.po_lock(bigint, boolean) from public, anon, authenticated;

create or replace function public.update_purchase_order(p_po bigint, p_lines jsonb, p_supplier text default null, p_note text default null)
returns void
language plpgsql security definer set search_path = '' as $$
declare po public.purchase_orders; v_lines jsonb; j public.jobs; v_prices jsonb;
begin
  perform private.require_role('admin', 'production');
  po := private.po_lock(p_po);
  select * into j from public.jobs where id = po.job_id;
  if j.phase = 'done' then
    raise exception 'งาน % เสร็จแล้ว · แก้รายการในใบจัดซื้อไม่ได้', j.confirmation_no using errcode = 'P0001';
  end if;
  if po.status <> 'pending' then
    raise exception 'ใบ % % แล้ว แก้รายการไม่ได้', po.doc_no, case po.status when 'ordered' then 'สั่งซื้อ' else 'ยกเลิก' end using errcode = 'P0001';
  end if;
  v_lines := private.po_check_lines(po.job_id, p_lines, po.id);
  select coalesce(jsonb_object_agg(l.material_id::text, jsonb_build_object('qty', l.qty, 'unit', l.unit, 'price', p.price, 'by', p.set_by, 'at', p.set_at)), '{}') into v_prices
    from public.purchase_order_lines l join public.purchase_order_prices p on p.line_id = l.id where l.po_id = po.id and l.material_id is not null;
  delete from public.purchase_order_lines where po_id = po.id;
  perform private.po_write_lines(po.id, v_lines);
  insert into public.purchase_order_prices (line_id, price, set_by, set_at)
    select l.id, (v_prices->l.material_id::text->>'price')::numeric, (v_prices->l.material_id::text->>'by')::uuid,
           (v_prices->l.material_id::text->>'at')::timestamptz
    from public.purchase_order_lines l
    -- ราคาเป็นราคารวมของจำนวนนั้น จำนวนหรือหน่วยเปลี่ยนแล้วใช้ต่อไม่ได้
    where l.po_id = po.id and (v_prices->l.material_id::text->>'qty')::numeric = l.qty and v_prices->l.material_id::text->>'unit' = l.unit;
  update public.purchase_orders set supplier = private.po_text(p_supplier, 80), note = private.po_text(p_note, 300), updated_at = now() where id = po.id;
  perform private.log(po.job_id, 'po_updated', j.phase, null,
    jsonb_build_object('doc_no', po.doc_no, 'items', (select jsonb_agg(x->>'name') from jsonb_array_elements(v_lines) x)));
end $$;
revoke all on function public.update_purchase_order(bigint, jsonb, text, text) from public, anon;
grant execute on function public.update_purchase_order(bigint, jsonb, text, text) to authenticated;

create or replace function private.po_job_done_notice() returns trigger
language plpgsql security definer set search_path = '' as $$
declare r record;
begin
  for r in
    select po.id, po.doc_no, po.status, po.supplier, po.eta, string_agg(l.name, ', ' order by l.seq) as items
    from public.purchase_orders po
    join public.purchase_order_lines l on l.po_id = po.id
    join public.job_materials m on m.id = l.material_id
    where po.job_id = new.id and po.status <> 'cancelled' and m.checked_at is null
    group by po.id
    order by po.id
  loop
    perform private.inbox_emit('po_job_done', new.id, 'po:job_done:' || r.id,
      'งานเสร็จแล้ว ของยังไม่ครบ ' || r.doc_no,
      format('%s · %s · ', new.confirmation_no, new.customer_name) ||
        case when r.status = 'ordered'
          then format('ยังไม่ได้รับ: %s · คาดว่าถึง %s%s · ของมาแล้วติ๊กได้รับในใบได้ตามปกติ',
            r.items, private.material_time(r.eta), coalesce(' · ร้าน ' || r.supplier, ''))
          else format('ยังไม่ได้สั่งซื้อ: %s · ไม่ต้องใช้แล้วให้แอดมินยกเลิกใบ · สั่งไปแล้วให้กดบันทึกสั่งซื้อ', r.items) end,
      -- จัดซื้อยกเลิกใบเองไม่ได้
      case when r.status = 'ordered' then array['purchasing'] else array['purchasing', 'admin'] end);
  end loop;
  return null;
end $$;
revoke all on function private.po_job_done_notice() from public, anon, authenticated;
drop trigger if exists jobs_done_po_notice on public.jobs;
create trigger jobs_done_po_notice after update of phase on public.jobs
  for each row when (new.phase = 'done' and old.phase is distinct from 'done')
  execute function private.po_job_done_notice();

create or replace function private.sync_po_eta() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.purchase_orders po set eta = x.eta, updated_at = now()
  from (
    select l.po_id, min(m.eta) as eta
    from public.purchase_order_lines l join public.job_materials m on m.id = l.material_id
    where m.checked_at is null and l.po_id in (select y.po_id from public.purchase_order_lines y where y.material_id = new.id)
    group by l.po_id
  ) x
  where po.id = x.po_id and po.status = 'ordered' and x.eta is not null and po.eta is distinct from x.eta;
  return null;
end $$;
revoke all on function private.sync_po_eta() from public, anon, authenticated;
drop trigger if exists job_materials_po_eta on public.job_materials;
create trigger job_materials_po_eta after update of eta, checked_at on public.job_materials
  for each row when (new.eta is distinct from old.eta or new.checked_at is distinct from old.checked_at)
  execute function private.sync_po_eta();

update public.purchase_orders po set eta = x.eta, updated_at = now()
from (
  select l.po_id, min(m.eta) as eta
  from public.purchase_order_lines l join public.job_materials m on m.id = l.material_id
  where m.checked_at is null group by l.po_id
) x
where po.id = x.po_id and po.status = 'ordered' and x.eta is not null and po.eta is distinct from x.eta;

create or replace function private.purchase_scan() returns integer
language plpgsql security definer set search_path = '' as $$
declare r record; v_added int := 0; v_today date := (now() at time zone 'Asia/Bangkok')::date;
begin
  for r in
    select po.id, po.doc_no, po.eta, po.supplier, j.id as job_id, j.phase, j.confirmation_no, j.customer_name,
           string_agg(l.name, ', ' order by l.seq) as items
    from public.purchase_orders po
    join public.jobs j on j.id = po.job_id
    join public.purchase_order_lines l on l.po_id = po.id
    join public.job_materials m on m.id = l.material_id
    where po.status = 'ordered' and po.eta < now() and coalesce(m.eta, po.eta) < now() and m.checked_at is null and j.phase <> 'cancelled'
    group by po.id, j.id
  loop
    -- งานเสร็จแล้วไม่มีสถานีรอของ เตือนครั้งเดียวต่อวันนัด ไม่เตือนซ้ำทุกวัน
    if private.inbox_emit('po_late', r.job_id,
      'po:late:' || r.id || ':' || case when r.phase = 'done' then 'done:' || extract(epoch from r.eta)::bigint else to_char(v_today, 'YYYY-MM-DD') end,
      'ของยังไม่ถึง ' || r.doc_no,
      format('%s · %s · คาดว่าถึง %s%s · ยังไม่ได้รับ: %s · ตามร้าน แล้วกดได้รับ หรือเลื่อนวันพร้อมเหตุผล',
        r.confirmation_no, r.customer_name, private.material_time(r.eta),
        case when r.supplier is null then '' else ' · ร้าน ' || r.supplier end, r.items),
      array['purchasing'])
    then v_added := v_added + 1; end if;
  end loop;
  return v_added;
end $$;
revoke all on function private.purchase_scan() from public, anon, authenticated;
