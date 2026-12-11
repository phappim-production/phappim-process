-- คลังแพทเทิร์น (เส้นชิ้นจากไฟล์ .ai แยกตามไซซ์ · ฝ่ายผลิต/แอดมินนำเข้า) และใบสั่งตัดต่องานที่ฝ่ายผลิตออก
-- เส้นชิ้นเก็บเป็นพิกัดตัวเลข ไม่ใช่ไฟล์ · ใบสั่งตัดเก็บสำเนาชิ้นเฉพาะไซซ์ที่สั่ง พิมพ์ซ้ำได้แม้แพทเทิร์นถูกแก้ภายหลัง

create table if not exists public.patterns (
  id                uuid primary key default gen_random_uuid(),
  name              text not null check (char_length(btrim(name)) between 1 and 120),
  product_type_code text references public.product_types(code),
  source_name       text check (source_name is null or char_length(source_name) <= 200),
  data              jsonb not null check (jsonb_typeof(data) = 'object'),
  archived          boolean not null default false,
  version           int not null default 1,
  created_by        uuid references auth.users(id) on delete set null,
  created_at        timestamptz not null default now(),
  updated_by        uuid references auth.users(id) on delete set null,
  updated_at        timestamptz not null default now()
);
create unique index if not exists patterns_active_name_key on public.patterns (lower(btrim(name))) where not archived;
create index if not exists patterns_product_idx on public.patterns (product_type_code);
create index if not exists patterns_created_by_idx on public.patterns (created_by);
create index if not exists patterns_updated_by_idx on public.patterns (updated_by);
alter table public.patterns enable row level security;
drop policy if exists patterns_read on public.patterns;
create policy patterns_read on public.patterns for select to authenticated
  using ((select private.my_role()) is not null);
revoke all on public.patterns from anon;
revoke insert, update, delete on public.patterns from authenticated;
grant select on public.patterns to authenticated;

create table if not exists public.job_cut_orders (
  id              uuid primary key default gen_random_uuid(),
  job_id          uuid not null references public.jobs(id) on delete cascade,
  seq             int not null check (seq >= 1),
  pattern_id      uuid references public.patterns(id) on delete set null,
  pattern_name    text not null,
  pattern_version int not null,
  qty             jsonb not null check (jsonb_typeof(qty) = 'object'),
  fabrics         jsonb not null default '{}'::jsonb check (jsonb_typeof(fabrics) = 'object'),
  note            text check (note is null or char_length(note) <= 300),
  data            jsonb not null check (jsonb_typeof(data) = 'object'),
  issued_by       uuid references auth.users(id) on delete set null,
  issued_at       timestamptz not null default now(),
  unique (job_id, seq)
);
create index if not exists job_cut_orders_pattern_idx on public.job_cut_orders (pattern_id);
create index if not exists job_cut_orders_issued_by_idx on public.job_cut_orders (issued_by);
alter table public.job_cut_orders enable row level security;
drop policy if exists job_cut_orders_read on public.job_cut_orders;
create policy job_cut_orders_read on public.job_cut_orders for select to authenticated
  using (exists (select 1 from public.jobs j where j.id = job_id));
revoke all on public.job_cut_orders from anon;
revoke insert, update, delete on public.job_cut_orders from authenticated;
grant select on public.job_cut_orders to authenticated;
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'job_cut_orders') then
    alter publication supabase_realtime add table public.job_cut_orders;
  end if;
end $$;

create or replace function private.pattern_data_error(p_data jsonb) returns text
language plpgsql immutable set search_path = '' as $$
declare
  v_sizes constant text[] := array['SS','S','M','L','XL','2XL','3XL','4XL','5XL','6XL','7XL','8XL','9XL','10XL'];
  v_keys text[];
  pc jsonb;
  sz jsonb;
  sh jsonb;
  v_seen text[] := '{}';
  v_have text[];
begin
  if jsonb_typeof(p_data -> 'pieces') is distinct from 'array' or jsonb_array_length(p_data -> 'pieces') not between 1 and 20 then
    return 'แพทเทิร์นต้องมีชิ้น 1–20 ชิ้น';
  end if;
  if jsonb_typeof(p_data -> 'sizes') is distinct from 'array' or jsonb_array_length(p_data -> 'sizes') not between 1 and 20 then
    return 'แพทเทิร์นต้องมีไซซ์ 1–20 ไซซ์';
  end if;
  for pc in select * from jsonb_array_elements(p_data -> 'pieces') loop
    if jsonb_typeof(pc) <> 'object' or coalesce(pc ->> 'key', '') !~ '^[a-z0-9_-]{1,20}$' then
      return 'ข้อมูลชิ้นไม่ครบ ให้นำเข้าไฟล์ใหม่';
    end if;
    if pc ->> 'key' = any (v_keys) then return 'มีชิ้นซ้ำกัน ให้นำเข้าไฟล์ใหม่'; end if;
    v_keys := array_append(v_keys, pc ->> 'key');
    if char_length(btrim(coalesce(pc ->> 'th', ''))) not between 1 and 40 then
      return 'ตั้งชื่อชิ้นให้ครบทุกชิ้น (ไม่เกิน 40 ตัวอักษร)';
    end if;
    if jsonb_typeof(pc -> 'per') is distinct from 'number' or (pc ->> 'per')::numeric not in (1, 2, 3, 4, 5, 6, 7, 8, 9, 10) then
      return format('จำนวนชิ้นต่อตัวของ "%s" ต้องเป็น 1–10', pc ->> 'th');
    end if;
    if coalesce(pc ->> 'fabric', '') not in ('main', 'rib', 'other') then
      return format('เลือกผ้าของชิ้น "%s"', pc ->> 'th');
    end if;
  end loop;
  for sz in select * from jsonb_array_elements(p_data -> 'sizes') loop
    if jsonb_typeof(sz) <> 'object' or not (coalesce(sz ->> 'id', '') = any (v_sizes)) then
      return 'ไซซ์ต้องเป็น SS – 10XL';
    end if;
    if sz ->> 'id' = any (v_seen) then return format('ไซซ์ %s ซ้ำกัน ให้เลือกไซซ์ของแต่ละหน้าใหม่', sz ->> 'id'); end if;
    v_seen := array_append(v_seen, sz ->> 'id');
    if jsonb_typeof(sz -> 'w') is distinct from 'number' or jsonb_typeof(sz -> 'h') is distinct from 'number'
       or (sz ->> 'w')::numeric not between 1 and 1000 or (sz ->> 'h')::numeric not between 1 and 5000 then
      return 'ขนาดหน้าผ้าของแพทเทิร์นไม่ถูกต้อง ให้นำเข้าไฟล์ใหม่';
    end if;
    if jsonb_typeof(sz -> 'shapes') is distinct from 'array' or jsonb_array_length(sz -> 'shapes') not between 1 and 60 then
      return format('ไซซ์ %s ไม่มีเส้นชิ้น', sz ->> 'id');
    end if;
    v_have := '{}';
    for sh in select * from jsonb_array_elements(sz -> 'shapes') loop
      if jsonb_typeof(sh) <> 'object' or not (coalesce(sh ->> 'piece', '') = any (v_keys))
         or jsonb_typeof(sh -> 'd') is distinct from 'string' or char_length(sh ->> 'd') not between 1 and 40000 then
        return 'เส้นชิ้นไม่ถูกต้อง ให้นำเข้าไฟล์ใหม่';
      end if;
      v_have := array_append(v_have, sh ->> 'piece');
    end loop;
    if not (v_keys <@ v_have) then
      return format('ไซซ์ %s มีชิ้นไม่ครบ ให้เลือกเส้นให้ครบทุกชิ้น', sz ->> 'id');
    end if;
  end loop;
  if pg_column_size(p_data) > 600 * 1024 then
    return 'แพทเทิร์นใหญ่เกินไป (เกิน 600 KB) ให้ลบเส้นที่ไม่ใช่ชิ้นออกจากไฟล์ก่อน';
  end if;
  return null;
end $$;
revoke all on function private.pattern_data_error(jsonb) from public, anon;

-- p_id = null คือนำเข้าแพทเทิร์นใหม่ · ฉบับไม่ตรง = มีคนแก้ทับระหว่างนี้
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
    insert into public.patterns (name, product_type_code, source_name, data, created_by, updated_by)
      values (v_name, v_product, v_source, p_data, auth.uid(), auth.uid())
      returning id into v_id;
    insert into public.audit_log (by, table_name, row_key, action, old_row, new_row)
      values (auth.uid(), 'patterns', v_id::text, 'insert', null, jsonb_build_object('name', v_name, 'product', v_product, 'source', v_source, 'version', 1));
    return jsonb_build_object('id', v_id, 'version', 1);
  end if;
  select * into cur from public.patterns where id = p_id for update;
  if not found or cur.archived then
    raise exception 'แพทเทิร์นนี้ถูกลบออกจากคลังแล้ว ให้โหลดหน้าใหม่' using errcode = 'P0002';
  end if;
  if cur.version <> p_version then
    raise exception 'มีคนแก้แพทเทิร์นนี้ก่อนหน้านี้แล้ว ให้โหลดหน้าใหม่แล้วแก้อีกครั้ง' using errcode = 'P0001';
  end if;
  update public.patterns set name = v_name, product_type_code = v_product, source_name = coalesce(v_source, cur.source_name),
    data = p_data, version = cur.version + 1, updated_by = auth.uid(), updated_at = now()
  where id = p_id;
  insert into public.audit_log (by, table_name, row_key, action, old_row, new_row)
    values (auth.uid(), 'patterns', p_id::text, 'update',
            jsonb_build_object('name', cur.name, 'product', cur.product_type_code, 'version', cur.version),
            jsonb_build_object('name', v_name, 'product', v_product, 'version', cur.version + 1));
  return jsonb_build_object('id', p_id, 'version', cur.version + 1);
end $$;

create or replace function public.archive_pattern(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare cur public.patterns;
begin
  perform private.require_role('production', 'admin');
  select * into cur from public.patterns where id = p_id for update;
  if not found then raise exception 'ไม่พบแพทเทิร์นนี้' using errcode = 'P0002'; end if;
  if cur.archived then return; end if;
  update public.patterns set archived = true, version = cur.version + 1, updated_by = auth.uid(), updated_at = now() where id = p_id;
  insert into public.audit_log (by, table_name, row_key, action, old_row, new_row)
    values (auth.uid(), 'patterns', p_id::text, 'update', jsonb_build_object('archived', false), jsonb_build_object('archived', true));
end $$;

-- ใบสั่งตัดใหม่ทุกครั้งเป็นฉบับถัดไป ฉบับเดิมยังอยู่ให้ดูย้อนหลัง · ใบที่ใช้คือฉบับล่าสุด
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
  if pt.version <> p_pattern_version then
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
    if jsonb_typeof(kv.value) <> 'number' or kv.value::text !~ '^[0-9]+$' or (kv.value::text)::int not between 1 and 100000 then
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

revoke all on function public.save_pattern(uuid, int, text, text, text, jsonb), public.archive_pattern(uuid),
  public.issue_cut_order(uuid, uuid, int, jsonb, jsonb, text) from public, anon;
grant execute on function public.save_pattern(uuid, int, text, text, text, jsonb), public.archive_pattern(uuid),
  public.issue_cut_order(uuid, uuid, int, jsonb, jsonb, text) to authenticated;
