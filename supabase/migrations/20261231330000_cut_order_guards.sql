-- ใบสั่งตัด: ไม่ส่งเลขฉบับ = ถือว่าฉบับไม่ตรง · จำนวนเกินหลักบอกเป็นภาษาไทย · ชื่อแพทเทิร์นซ้ำพร้อมกันบอกเป็นภาษาไทย

create or replace function public.save_pattern(p_id uuid, p_version int, p_name text, p_product text, p_source text, p_data jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_name text := btrim(regexp_replace(coalesce(p_name, ''), '[[:space:]]+', ' ', 'g'));
  v_product text := nullif(btrim(coalesce(p_product, '')), '');
  v_source text := nullif(left(btrim(coalesce(p_source, '')), 200), '');
  v_err text;
  cur public.patterns;
  v_id uuid;
begin
  perform private.require_role('production', 'admin');
  if char_length(v_name) not between 1 and 120 then
    raise exception 'ตั้งชื่อแพทเทิร์น (ไม่เกิน 120 ตัวอักษร)' using errcode = '23514';
  end if;
  if v_product is not null and not exists (select 1 from public.product_types t where t.code = v_product) then
    raise exception 'ไม่พบสินค้านี้ ให้เลือกสินค้าใหม่' using errcode = '23514';
  end if;
  if jsonb_typeof(p_data) is distinct from 'object' then
    raise exception 'ข้อมูลแพทเทิร์นไม่ครบ ให้นำเข้าไฟล์ใหม่' using errcode = '22023';
  end if;
  v_err := private.pattern_data_error(p_data);
  if v_err is not null then raise exception '%', v_err using errcode = '22023'; end if;
  if exists (select 1 from public.patterns p where not p.archived and lower(btrim(p.name)) = lower(v_name) and p.id is distinct from p_id) then
    raise exception 'มีแพทเทิร์นชื่อ "%" อยู่แล้ว ให้ตั้งชื่ออื่น', v_name using errcode = '23505';
  end if;
  if p_id is null then
    begin
      insert into public.patterns (name, product_type_code, source_name, data, created_by, updated_by)
        values (v_name, v_product, v_source, p_data, auth.uid(), auth.uid())
        returning id into v_id;
    exception when unique_violation then
      raise exception 'มีแพทเทิร์นชื่อ "%" อยู่แล้ว ให้ตั้งชื่ออื่น', v_name using errcode = '23505';
    end;
    insert into public.audit_log (by, table_name, row_key, action, old_row, new_row)
      values (auth.uid(), 'patterns', v_id::text, 'insert', null, jsonb_build_object('name', v_name, 'product', v_product, 'source', v_source, 'version', 1));
    return jsonb_build_object('id', v_id, 'version', 1);
  end if;
  select * into cur from public.patterns where id = p_id for update;
  if not found or cur.archived then
    raise exception 'แพทเทิร์นนี้ถูกลบออกจากคลังแล้ว ให้โหลดหน้าใหม่' using errcode = 'P0002';
  end if;
  if cur.version is distinct from p_version then
    raise exception 'มีคนแก้แพทเทิร์นนี้ก่อนหน้านี้แล้ว ให้โหลดหน้าใหม่แล้วแก้อีกครั้ง' using errcode = 'P0001';
  end if;
  begin
    update public.patterns set name = v_name, product_type_code = v_product, source_name = coalesce(v_source, cur.source_name),
      data = p_data, version = cur.version + 1, updated_by = auth.uid(), updated_at = now()
    where id = p_id;
  exception when unique_violation then
    raise exception 'มีแพทเทิร์นชื่อ "%" อยู่แล้ว ให้ตั้งชื่ออื่น', v_name using errcode = '23505';
  end;
  insert into public.audit_log (by, table_name, row_key, action, old_row, new_row)
    values (auth.uid(), 'patterns', p_id::text, 'update',
            jsonb_build_object('name', cur.name, 'product', cur.product_type_code, 'version', cur.version),
            jsonb_build_object('name', v_name, 'product', v_product, 'version', cur.version + 1));
  return jsonb_build_object('id', p_id, 'version', cur.version + 1);
end $$;

create or replace function public.issue_cut_order(p_job uuid, p_pattern uuid, p_pattern_version int, p_qty jsonb, p_fabrics jsonb, p_note text default null)
returns int
language plpgsql security definer set search_path = '' as $$
declare
  j public.jobs;
  pt public.patterns;
  v_note text := nullif(left(btrim(regexp_replace(coalesce(p_note, ''), '[[:space:]]+', ' ', 'g')), 300), '');
  v_sizes text[];
  v_bad text;
  v_total int := 0;
  v_seq int;
  v_fabrics jsonb := '{}'::jsonb;
  kv record;
begin
  perform private.require_role('production');
  j := private.lock_job(p_job);
  if j.phase = 'cancelled' then raise exception 'งานนี้ถูกยกเลิกแล้ว ออกใบสั่งตัดไม่ได้' using errcode = 'P0001'; end if;
  if j.phase = 'done' then perform private.stale('งานนี้เสร็จแล้ว'); end if;
  select * into pt from public.patterns where id = p_pattern;
  if not found or pt.archived then
    raise exception 'แพทเทิร์นนี้ถูกลบออกจากคลังแล้ว ให้เลือกแพทเทิร์นใหม่' using errcode = 'P0002';
  end if;
  if pt.version is distinct from p_pattern_version then
    raise exception 'แพทเทิร์นนี้เพิ่งถูกแก้ ให้โหลดหน้าใหม่แล้วตรวจอีกครั้ง' using errcode = 'P0001';
  end if;
  if jsonb_typeof(p_qty) is distinct from 'object' then
    raise exception 'ใส่จำนวนที่ต้องตัดอย่างน้อย 1 ไซซ์' using errcode = '23514';
  end if;
  select array_agg(s ->> 'id') into v_sizes from jsonb_array_elements(pt.data -> 'sizes') s;
  select k into v_bad from jsonb_object_keys(p_qty) k where not (k = any (v_sizes)) limit 1;
  if found then
    raise exception 'แพทเทิร์นนี้ไม่มีไซซ์ % ให้เลือกแพทเทิร์นที่มีไซซ์นี้ หรือนำเข้าไฟล์ที่มีไซซ์นี้', v_bad using errcode = '23514';
  end if;
  for kv in select key, value from jsonb_each(p_qty) loop
    if jsonb_typeof(kv.value) <> 'number' or kv.value::text !~ '^[0-9]{1,6}$' or (kv.value::text)::int not between 1 and 100000 then
      raise exception 'จำนวนไซซ์ % ต้องเป็นจำนวนเต็ม 1–100000', kv.key using errcode = '23514';
    end if;
    v_total := v_total + (kv.value::text)::int;
  end loop;
  if v_total = 0 then raise exception 'ใส่จำนวนที่ต้องตัดอย่างน้อย 1 ไซซ์' using errcode = '23514'; end if;
  if p_fabrics is not null and jsonb_typeof(p_fabrics) = 'object' then
    for kv in select key, value from jsonb_each(p_fabrics) loop
      if kv.key in ('main', 'rib', 'other') and jsonb_typeof(kv.value) = 'string' and btrim(kv.value #>> '{}') <> '' then
        v_fabrics := v_fabrics || jsonb_build_object(kv.key, left(btrim(kv.value #>> '{}'), 120));
      end if;
    end loop;
  end if;
  select coalesce(max(seq), 0) + 1 into v_seq from public.job_cut_orders where job_id = p_job;
  insert into public.job_cut_orders (job_id, seq, pattern_id, pattern_name, pattern_version, qty, fabrics, note, data, issued_by)
  values (p_job, v_seq, pt.id, pt.name, pt.version, p_qty, v_fabrics, v_note,
    jsonb_build_object('pieces', pt.data -> 'pieces', 'sizes',
      (select jsonb_agg(s order by o) from jsonb_array_elements(pt.data -> 'sizes') with ordinality x(s, o) where p_qty ? (s ->> 'id'))),
    auth.uid());
  perform private.log(p_job, 'cut_order_issued', j.phase, null,
    jsonb_build_object('seq', v_seq, 'pattern', pt.name, 'total', v_total, 'qty', p_qty, 'note', v_note));
  return v_seq;
end $$;
