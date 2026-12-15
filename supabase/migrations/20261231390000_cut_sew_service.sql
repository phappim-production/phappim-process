-- ใบงานบริการ "ตัด + เย็บ" (ลูกค้าส่งผ้ามา): เส้นทาง cut_sew = ตัด → เย็บ → QC+Packing · ใช้สินค้าเสื้อผ้าที่เลือกในใบ (สูตรจักร)

insert into public.routes (code, name, description) values
  ('cut_sew', 'ตัด + เย็บ', 'ลูกค้าส่งผ้ามา: ตัด → เย็บ → QC+Packing')
on conflict (code) do nothing;
insert into public.route_stations (route_code, seq, station_code) values
  ('cut_sew', 1, 'cut'), ('cut_sew', 2, 'sew'), ('cut_sew', 3, 'qc_pack')
on conflict do nothing;

create or replace function private.service_kind(p_spec jsonb) returns text
language sql immutable set search_path = '' as $$
  select case p_spec ->> 'product'
    when 'svc_sew' then 'sew:' || coalesce(p_spec -> 'p' -> 'svc_sew' ->> 'garment_code', '')
    when 'svc_cut_sew' then 'cut_sew:' || coalesce(p_spec -> 'p' -> 'svc_cut_sew' ->> 'garment_code', '')
    when 'svc_print' then case when p_spec -> 'p' -> 'svc_print' ->> 'print_output' = 'พิมพ์แล้วรีดลงผ้าของลูกค้า' then 'print_press' else 'print' end
    when 'svc_press' then 'press'
    when 'svc_dtf' then case when p_spec -> 'p' -> 'svc_dtf' ->> 'film_source' = 'ลูกค้าส่งฟิล์มมาเอง' then 'dtf:customer' else 'dtf:factory' end
    when 'svc_uvdtf' then 'uvdtf:' || case when p_spec -> 'p' -> 'svc_uvdtf' ->> 'uv_unit' = 'ชิ้น' then 'ชิ้น' else 'แผ่น' end
  end
$$;

create or replace function private.service_route(p_kind text) returns text
language sql immutable set search_path = '' as $$
  select case split_part(p_kind, ':', 1)
    when 'sew' then 'sew_only' when 'print' then 'print_only' when 'print_press' then 'print_press_only'
    when 'press' then 'press_only' when 'dtf' then 'dtf_only' when 'uvdtf' then 'outside' when 'cut_sew' then 'cut_sew'
  end
$$;

create or replace function private.spec_product(p_spec jsonb) returns text
language sql immutable set search_path = '' as $$
  select case when p_spec ->> 'product' in ('svc_sew', 'svc_cut_sew') then p_spec -> 'p' -> (p_spec ->> 'product') ->> 'garment_code' else p_spec ->> 'product' end
$$;

create or replace function private.guard_service_job() returns trigger
language plpgsql set search_path = '' as $$
declare v_kind text := private.service_kind(new.spec); v_route text := private.service_route(v_kind);
begin
  if tg_op = 'UPDATE' and v_kind is distinct from private.service_kind(old.spec) then
    raise exception 'งาน % เปลี่ยนแบบงานบริการในใบแก้ไม่ได้ (สินค้าที่เย็บ / ส่งกระดาษหรือรีดลงผ้า / ผู้จัดหาฟิล์ม / หน่วยนับ UV DTF) · ให้ผู้บริหารยกเลิกงานนี้แล้วรับใบใหม่',
      old.confirmation_no using errcode = '23514';
  end if;
  if new.product_type_code like 'svc\_%' and v_kind is null then
    raise exception 'สินค้างานบริการต้องรับจากใบงานบริการในฟอร์มใบยืนยัน · เปิดฟอร์ม เลือกใบงานบริการ แล้วบันทึกเข้าระบบใหม่' using errcode = '23514';
  end if;
  if v_kind is not null and split_part(v_kind, ':', 1) not in ('sew', 'cut_sew') and new.product_type_code is distinct from new.spec ->> 'product' then
    raise exception 'สินค้าของงานต้องตรงกับใบงานบริการ · เลือกสินค้าให้ตรงกับใบ' using errcode = '23514';
  end if;
  if v_kind like 'uvdtf:%' and new.unit is distinct from split_part(v_kind, ':', 2) then
    raise exception 'หน่วยของงานต้องตรงกับใบ UV DTF (%) · รับงานจากใบในระบบอีกครั้ง', split_part(v_kind, ':', 2) using errcode = '23514';
  end if;
  if v_route is not null and new.route_code is distinct from v_route then
    raise exception 'ใบงานบริการนี้ต้องใช้เส้นทาง "%" · เลือกเส้นทางให้ตรงกับใบ', (select r.name from public.routes r where r.code = v_route)
      using errcode = '23514';
  end if;
  if v_route is null and new.route_code in ('cut_sew', 'sew_only', 'print_only', 'print_press_only', 'press_only', 'dtf_only')
     and new.product_type_code <> 'service' then
    raise exception 'เส้นทาง "%" ใช้กับใบงานบริการ (ลูกค้าส่งของมา) เท่านั้น · เลือกเส้นทางตามขั้นตอนผลิตของสินค้านี้',
      (select r.name from public.routes r where r.code = new.route_code) using errcode = '23514';
  end if;
  if split_part(v_kind, ':', 1) in ('sew', 'cut_sew') and new.product_type_code is distinct from split_part(v_kind, ':', 2) then
    raise exception 'สินค้าของงานต้องเป็นสินค้าที่เลือกในใบ% · แก้ในฟอร์มใบยืนยัน แล้วบันทึกเข้าระบบใหม่',
      (select r.name from public.routes r where r.code = v_route) using errcode = '23514';
  end if;
  -- ลูกค้าส่งฟิล์มมาเอง = ไม่ต้องสั่ง · ของจริงเช็คตอนรอผลิต
  if tg_op = 'INSERT' and v_kind = 'dtf:customer' then
    new.dtf_film_ordered_at := coalesce(new.dtf_film_ordered_at, now());
    new.dtf_film_eta := coalesce(new.dtf_film_eta, (now() at time zone 'Asia/Bangkok')::date);
    new.dtf_film_received_at := coalesce(new.dtf_film_received_at, now());
  end if;
  return new;
end $$;
revoke all on function private.service_kind(jsonb), private.service_route(text), private.spec_product(jsonb), private.guard_service_job()
  from public, anon, authenticated;
