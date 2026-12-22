-- ใบสั่งตัด: ส่งซ้ำหลังเน็ตหลุดได้ใบเดิม ไม่ออกใบที่ 2
drop function if exists public.issue_cut_order(uuid, uuid, int, jsonb, jsonb, text);
create function public.issue_cut_order(p_job uuid, p_pattern uuid, p_pattern_version int, p_qty jsonb, p_fabrics jsonb, p_note text default null, p_request uuid default null)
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
  v_prev text;
begin
  perform private.require_role('production');
  v_prev := private.claim_request(p_request, 'issue_cut_order');
  if v_prev is not null then return nullif(v_prev, '')::int; end if;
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
  perform private.finish_request(p_request, v_seq::text);
  return v_seq;
end $$;

revoke all on function public.issue_cut_order(uuid, uuid, int, jsonb, jsonb, text, uuid) from public, anon;
grant execute on function public.issue_cut_order(uuid, uuid, int, jsonb, jsonb, text, uuid) to authenticated;
