-- เลขใบจัดซื้อ = เลข SC ของงาน (ใบถัดไปของงานเดียวกัน /2 /3 ...) · เปลี่ยนเลขใบเดิมแบบ PO-ปีเดือน-ลำดับ ตามลำดับที่ออก
-- ประวัติงาน (events) ที่บันทึกเลขเดิมไว้ไม่แก้

-- เลข SC ของจริงมีขีดอยู่แล้ว (SC691600-0001) ใบถัดไปจึงต่อด้วย / · ล็อกกันสองเครื่องได้เลขเดียวกัน
create or replace function private.next_po_no(p_job_no text) returns text
language plpgsql security definer set search_path = '' as $$
declare v_no text := btrim(p_job_no); v_n int := 1;
begin
  perform pg_advisory_xact_lock(hashtext('pp142.po_no'));
  while exists (select 1 from public.purchase_orders where doc_no = v_no) loop
    v_n := v_n + 1;
    v_no := btrim(p_job_no) || '/' || v_n;
  end loop;
  return v_no;
end $$;
revoke all on function private.next_po_no(text) from public, anon, authenticated;

create or replace function public.issue_purchase_order(p_job uuid, p_lines jsonb, p_supplier text default null, p_note text default null)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare j public.jobs; v_lines jsonb; v_id bigint; v_no text; v_product text;
begin
  perform private.require_role('admin', 'production');
  select * into j from public.jobs where id = p_job for update;
  if not found then raise exception 'ไม่พบงานนี้' using errcode = 'P0002'; end if;
  if j.phase = 'cancelled' then raise exception 'งานนี้ถูกยกเลิกแล้ว ออกใบจัดซื้อไม่ได้' using errcode = 'P0001'; end if;
  if j.phase = 'done' then raise exception 'งานนี้เสร็จแล้ว ออกใบจัดซื้อไม่ได้' using errcode = 'P0001'; end if;
  v_lines := private.po_check_lines(p_job, p_lines, null);
  v_no := private.next_po_no(j.confirmation_no);
  insert into public.purchase_orders (doc_no, job_id, supplier, note)
    values (v_no, p_job, private.po_text(p_supplier, 80), private.po_text(p_note, 300))
    returning id into v_id;
  perform private.po_write_lines(v_id, v_lines);
  perform private.log(p_job, 'po_issued', j.phase, null,
    jsonb_build_object('doc_no', v_no, 'items', (select jsonb_agg(x->>'name') from jsonb_array_elements(v_lines) x)));
  select name into v_product from public.product_types where code = j.product_type_code;
  perform private.inbox_emit('po_new', j.id, 'po:new:' || v_id,
    'ใบจัดซื้อใหม่ ' || v_no,
    format('%s · %s · %s · %s รายการ: %s · กำหนดส่งลูกค้า %s', j.confirmation_no, j.customer_name, coalesce(v_product, j.product_type_code),
      jsonb_array_length(v_lines), (select string_agg(x->>'name', ', ') from jsonb_array_elements(v_lines) x), private.thai_date(j.due_date)),
    array['purchasing']);
  return jsonb_build_object('id', v_id, 'doc_no', v_no);
end $$;
revoke all on function public.issue_purchase_order(uuid, jsonb, text, text) from public, anon;

drop function if exists private.next_po_no();

do $$
declare r record;
begin
  for r in
    select po.id, j.confirmation_no from public.purchase_orders po join public.jobs j on j.id = po.job_id
    where po.doc_no ~ '^PO-[0-9]{4}-[0-9]+$' order by po.issued_at, po.id
  loop
    update public.purchase_orders set doc_no = private.next_po_no(r.confirmation_no), updated_at = now() where id = r.id;
  end loop;
end $$;
