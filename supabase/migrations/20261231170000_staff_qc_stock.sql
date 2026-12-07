-- พนักงานสถานี (staff) ที่จับคู่สถานี QC + Packing ใช้สต็อกได้เท่าบทบาท QC (ดู นับ รับเข้า เบิก คืน ยกเลิก) · staff สถานีอื่นยังใช้ไม่ได้

create or replace function private.staff_at_qc_pack() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(private.my_role() = 'staff', false)
    and exists (select 1 from public.staff_stations ss where ss.user_id = (select auth.uid()) and ss.station_code = 'qc_pack')
$$;
revoke all on function private.staff_at_qc_pack() from public, anon;
grant execute on function private.staff_at_qc_pack() to authenticated;

create or replace function private.stock_reader() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(private.my_role() in ('owner', 'manager', 'admin', 'production', 'supervisor', 'qc'), false)
    or private.staff_at_qc_pack()
$$;

create or replace function private.require_stock_role(variadic p_roles text[]) returns text
language plpgsql stable security definer set search_path = '' as $$
begin
  if private.my_role() = 'staff' and not ('qc' = any (p_roles) and private.staff_at_qc_pack()) then
    raise exception 'บทบาทของคุณ (staff) ทำขั้นนี้ไม่ได้' using errcode = '42501';
  end if;
  return private.require_role(variadic p_roles);
end $$;
revoke all on function private.require_stock_role(text[]) from public, anon;
