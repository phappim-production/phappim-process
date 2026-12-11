-- เส้นทาง "ปัก + DTF": ตัด → ส่งปัก → รีดฟิล์ม → เย็บ → QC+Packing · ผ้าผืน: ตัด → ส่งปัก → เย็บ → รีดฟิล์ม → QC+Packing
-- กฎเลือกเส้นทางตามหมวดสินค้าครอบคลุมคู่ ปัก + DTF / ปัก + DTF ผ้าผืน ด้วย

insert into public.routes (code, name, description) values
  ('emb_dtf', 'ปัก + DTF', 'ตัด → ส่งปัก → รีดฟิล์ม → เย็บ → QC+Packing · ปักก่อนแล้วค่อยรีดฟิล์ม · ฟิล์ม DTF เช็คที่รายการวัตถุดิบ'),
  ('emb_dtf_flat', 'ปัก + DTF ผ้าผืน', 'ตัด → ส่งปัก → เย็บ → รีดฟิล์ม → QC+Packing · ผ้าผืนเย็บก่อนแล้วค่อยรีดฟิล์ม · ฟิล์ม DTF เช็คที่รายการวัตถุดิบ')
on conflict (code) do nothing;

insert into public.route_stations (route_code, seq, station_code) values
  ('emb_dtf', 1, 'cut'), ('emb_dtf', 2, 'emb'), ('emb_dtf', 3, 'dtf_press'), ('emb_dtf', 4, 'sew'), ('emb_dtf', 5, 'qc_pack'),
  ('emb_dtf_flat', 1, 'cut'), ('emb_dtf_flat', 2, 'emb'), ('emb_dtf_flat', 3, 'sew'), ('emb_dtf_flat', 4, 'dtf_press'), ('emb_dtf_flat', 5, 'qc_pack')
on conflict do nothing;

create or replace function private.uses_film(p_route text) returns boolean
language sql immutable set search_path = '' as $$
  select p_route in ('dtf', 'dtg', 'screen', 'dtf_only', 'print_dtf', 'dtf_flat', 'print_dtf_flat', 'emb_dtf', 'emb_dtf_flat')
$$;

create or replace function private.guard_flat_dtf() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_flat boolean; v_flat_route boolean; v_pair text;
begin
  if new.route_code not in ('dtf', 'dtf_flat', 'print_dtf', 'print_dtf_flat', 'emb_dtf', 'emb_dtf_flat') then return new; end if;
  if tg_op = 'INSERT' and new.phase <> 'materials' then return new; end if;
  if tg_op = 'UPDATE' and new.route_code is not distinct from old.route_code
     and new.product_type_code is not distinct from old.product_type_code then return new; end if;
  select p.category = 'flat' into v_flat from public.product_types p where p.code = new.product_type_code;
  v_flat_route := new.route_code in ('dtf_flat', 'print_dtf_flat', 'emb_dtf_flat');
  select r.name into v_pair from public.routes r
  where r.code = case when v_flat_route then left(new.route_code, length(new.route_code) - 5) else new.route_code || '_flat' end;
  if coalesce(v_flat, false) and not v_flat_route then
    raise exception 'ผ้าผืนรีด DTF ต้องเย็บก่อนแล้วค่อยรีดฟิล์ม · เลือกเส้นทาง "%"', v_pair using errcode = '23514';
  end if;
  if not coalesce(v_flat, false) and v_flat_route then
    raise exception 'เส้นทาง "%" ใช้กับสินค้าผ้าผืนเท่านั้น · เสื้อผ้าและสินค้าอื่นเลือกเส้นทาง "%" (รีดฟิล์มก่อนเย็บ)',
      (select r.name from public.routes r where r.code = new.route_code), v_pair using errcode = '23514';
  end if;
  return new;
end $$;
revoke all on function private.guard_flat_dtf() from public, anon, authenticated;
