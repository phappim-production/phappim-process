-- ปิดแล้วเปิดระบบรูปใหม่ไม่ยกเว้นงานที่เริ่มไปแล้ว: นับจากวันเปิดใช้ครั้งแรก (required_since) ไม่ใช่ครั้งล่าสุด
alter table public.station_photo_settings add column if not exists required_since timestamptz;

update public.station_photo_settings s set required_since = coalesce(
  (select min((a.new_row->>'enabled_at')::timestamptz) from public.audit_log a
    where a.table_name = 'station_photo_settings' and a.new_row->>'enabled_at' is not null),
  s.enabled_at)
where s.required_since is null;

create or replace function private.photo_gate_on(j public.jobs) returns boolean
language sql stable security definer set search_path = '' as $$
  select j.phase in ('sample', 'production') and j.station_seq is not null and j.station_started_at is not null
    and coalesce(private.station_at(j.route_code, j.station_seq), 'outside') <> 'outside'
    and exists (select 1 from public.station_photo_settings s
      where s.enabled_at is not null and j.station_started_at >= coalesce(s.required_since, s.enabled_at))
$$;
revoke all on function private.photo_gate_on(public.jobs) from public, anon, authenticated;

create or replace function public.set_station_photos_enabled(p_on boolean, p_remind_minutes int default null) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_role('owner');
  update public.station_photo_settings set
    enabled_at = case when p_on then coalesce(enabled_at, now()) else null end,
    required_since = case when p_on then coalesce(required_since, enabled_at, now()) else required_since end,
    remind_minutes = coalesce(p_remind_minutes, remind_minutes)
  where id;
end $$;
revoke all on function public.set_station_photos_enabled(boolean, int) from public, anon;
grant execute on function public.set_station_photos_enabled(boolean, int) to authenticated;
