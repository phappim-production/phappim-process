-- เส้นทาง "พิมพ์ + DTF ผ้าผืน": พิมพ์ → รีด → ตัด → เย็บ → รีดฟิล์ม → QC+Packing (ผ้าผืนเย็บก่อนรีดฟิล์มเหมือน DTF ผ้าผืน)
-- กฎเลือกเส้นทางตามหมวดสินค้าครอบคลุมคู่ พิมพ์ + DTF / พิมพ์ + DTF ผ้าผืน ด้วย

insert into public.routes (code, name, description) values
  ('print_dtf_flat', 'พิมพ์ + DTF ผ้าผืน', 'พิมพ์ → รีด → ตัด → เย็บ → รีดฟิล์ม → QC+Packing · ผ้าผืนเย็บก่อนแล้วค่อยรีดฟิล์ม · ฟิล์ม DTF เช็คที่รายการวัตถุดิบ')
on conflict (code) do nothing;

insert into public.route_stations (route_code, seq, station_code) values
  ('print_dtf_flat', 1, 'print'), ('print_dtf_flat', 2, 'press'), ('print_dtf_flat', 3, 'cut'),
  ('print_dtf_flat', 4, 'sew'), ('print_dtf_flat', 5, 'dtf_press'), ('print_dtf_flat', 6, 'qc_pack')
on conflict do nothing;

create or replace function private.uses_film(p_route text) returns boolean
language sql immutable set search_path = '' as $$
  select p_route in ('dtf', 'dtg', 'screen', 'dtf_only', 'print_dtf', 'dtf_flat', 'print_dtf_flat')
$$;

create or replace function private.guard_flat_dtf() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_flat boolean; v_pair text;
begin
  if new.route_code not in ('dtf', 'dtf_flat', 'print_dtf', 'print_dtf_flat') then return new; end if;
  if tg_op = 'INSERT' and new.phase <> 'materials' then return new; end if;
  if tg_op = 'UPDATE' and new.route_code is not distinct from old.route_code
     and new.product_type_code is not distinct from old.product_type_code then return new; end if;
  select p.category = 'flat' into v_flat from public.product_types p where p.code = new.product_type_code;
  v_pair := case new.route_code when 'dtf' then 'DTF ผ้าผืน' when 'print_dtf' then 'พิมพ์ + DTF ผ้าผืน'
                                when 'dtf_flat' then 'DTF' else 'พิมพ์ + DTF' end;
  if coalesce(v_flat, false) and new.route_code in ('dtf', 'print_dtf') then
    raise exception 'ผ้าผืนรีด DTF ต้องเย็บก่อนแล้วค่อยรีดฟิล์ม · เลือกเส้นทาง "%"', v_pair using errcode = '23514';
  end if;
  if not coalesce(v_flat, false) and new.route_code in ('dtf_flat', 'print_dtf_flat') then
    raise exception 'เส้นทาง "%" ใช้กับสินค้าผ้าผืนเท่านั้น · เสื้อผ้าและสินค้าอื่นเลือกเส้นทาง "%" (รีดฟิล์มก่อนเย็บ)',
      (select r.name from public.routes r where r.code = new.route_code), v_pair using errcode = '23514';
  end if;
  return new;
end $$;
revoke all on function private.guard_flat_dtf() from public, anon, authenticated;
