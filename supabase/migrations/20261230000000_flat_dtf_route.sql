-- เส้นทาง "DTF ผ้าผืน": ตัด → เย็บ → รีดฟิล์ม → QC+Packing (ผ้าผืนเย็บก่อนแล้วค่อยรีดฟิล์ม ต่างจากเสื้อผ้า)
-- สินค้าผ้าผืน (category flat) รีด DTF ต้องใช้เส้นทางนี้ · สินค้าอื่นใช้เส้นทางนี้ไม่ได้

insert into public.routes (code, name, description) values
  ('dtf_flat', 'DTF ผ้าผืน', 'ตัด → เย็บ → รีดฟิล์ม → QC+Packing · ผ้าผืนเย็บก่อนแล้วค่อยรีดฟิล์ม · ฟิล์ม DTF เช็คที่รายการวัตถุดิบ')
on conflict (code) do nothing;

insert into public.route_stations (route_code, seq, station_code) values
  ('dtf_flat', 1, 'cut'), ('dtf_flat', 2, 'sew'), ('dtf_flat', 3, 'dtf_press'), ('dtf_flat', 4, 'qc_pack')
on conflict do nothing;

create or replace function private.uses_film(p_route text) returns boolean
language sql immutable set search_path = '' as $$
  select p_route in ('dtf', 'dtg', 'screen', 'dtf_only', 'print_dtf', 'dtf_flat')
$$;

-- เช็คตอนรับงาน (insert ที่รอผลิต) / เปลี่ยนเส้นทาง / เปลี่ยนสินค้าเท่านั้น · งานผ้าผืนเส้นทาง DTF ที่รับไว้ก่อนหน้านี้เดินต่อและแบ่งงานได้
create or replace function private.guard_flat_dtf() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_flat boolean;
begin
  if new.route_code not in ('dtf', 'dtf_flat') then return new; end if;
  if tg_op = 'INSERT' and new.phase <> 'materials' then return new; end if;
  if tg_op = 'UPDATE' and new.route_code is not distinct from old.route_code
     and new.product_type_code is not distinct from old.product_type_code then return new; end if;
  select p.category = 'flat' into v_flat from public.product_types p where p.code = new.product_type_code;
  if coalesce(v_flat, false) and new.route_code = 'dtf' then
    raise exception 'ผ้าผืนรีด DTF ต้องเย็บก่อนแล้วค่อยรีดฟิล์ม · เลือกเส้นทาง "DTF ผ้าผืน"' using errcode = '23514';
  end if;
  if not coalesce(v_flat, false) and new.route_code = 'dtf_flat' then
    raise exception 'เส้นทาง "DTF ผ้าผืน" ใช้กับสินค้าผ้าผืนเท่านั้น · เสื้อผ้าและสินค้าอื่นเลือกเส้นทาง "DTF" (รีดฟิล์มก่อนเย็บ)' using errcode = '23514';
  end if;
  return new;
end $$;
revoke all on function private.guard_flat_dtf() from public, anon, authenticated;
drop trigger if exists jobs_guard_flat_dtf on public.jobs;
create trigger jobs_guard_flat_dtf before insert or update of route_code, product_type_code on public.jobs
  for each row execute function private.guard_flat_dtf();
