import { readFileSync } from 'node:fs'

// ปิดแล้วเปิดระบบรูปใหม่: งานที่เริ่มหลังเปิดครั้งแรกยังต้องส่งรูป · งานที่เริ่มก่อนเปิดครั้งแรกไม่ต้อง
export async function photoRequiredSinceTests({ db, ok }) {
  const file = '20261231290000_photo_required_since.sql'
  try { await db.exec(readFileSync(new URL(`../migrations/${file}`, import.meta.url), 'utf8')); ok(`รันซ้ำบนฐานที่ลงแล้วได้: ${file}`, true) }
  catch (e) { ok(`รันซ้ำบนฐานที่ลงแล้วได้: ${file}`, false, e.message) }
  const owner = '00000000-0000-0000-0000-000000000001'
  const admin = '00000000-0000-0000-0000-000000000b61'
  let sp = 0
  const call = async (uid, sql) => {
    const name = 'prs' + (++sp)
    await db.exec(`savepoint ${name}; set role authenticated; select set_config('request.jwt.claim.sub', '${uid}', true)`)
    try { const r = await db.query(`select ${sql}`); await db.exec(`reset role; release savepoint ${name}`); return r }
    catch (e) { await db.exec(`rollback to savepoint ${name}; reset role`); throw e }
  }
  const val = async sql => Object.values((await db.query(sql)).rows[0] ?? {})[0]
  const settings = async () => (await db.query(`select enabled_at, required_since, remind_minutes from public.station_photo_settings`)).rows[0]
  const job = async (no, startedAgo) => (await db.query(`
    insert into public.jobs (confirmation_no, customer_name, job_name, product_type_code, qty, unit, due_date,
      route_code, confirmation_pdf_path, phase, station_seq, station_status, station_started_at, dtf_film_received_at)
    values ('${no}','ลูกค้าเปิดรูป','งานทดสอบเปิดรูป','tshirt',10,'ตัว','2026-12-31','normal','x.pdf','production',
      (select seq from public.route_stations where route_code = 'normal' and station_code = 'qc_pack'),'doing', now() - interval '${startedAgo}', now())
    returning id`)).rows[0].id
  const gate = id => val(`select private.photo_gate_on(j) from public.jobs j where j.id = '${id}'`)
  const missing = id => val(`select array_to_string(private.photo_gate_missing('${id}'), ' · ')`)
  await db.exec('begin')
  try {
    await db.exec(`insert into auth.users values ('${admin}','prs1@test');
      insert into public.profiles (user_id, name, role, active) values ('${admin}','แอดมิน เปิดรูป','admin',true);
      update public.station_photo_settings set enabled_at = null, required_since = null`)
    const old = await job('SC-PRS-OLD', '3 hours')
    await db.exec(`update public.station_photo_settings set enabled_at = now() - interval '2 hours', required_since = now() - interval '2 hours'`)
    const mid = await job('SC-PRS-MID', '1 hour')
    ok('เปิดครั้งแรก: งานที่เริ่มก่อนเปิดไม่ต้องส่งรูป · เริ่มหลังเปิดต้องส่ง', await gate(old) === false && await gate(mid) === true)

    try { await call(admin, `public.set_station_photos_enabled(false)`); ok('แอดมินปิดระบบรูปไม่ได้', false, 'ควรถูกปฏิเสธแต่ผ่าน') }
    catch (e) { ok('แอดมินปิดระบบรูปไม่ได้', /ทำขั้นนี้ไม่ได้/.test(e.message), e.message.split('\n')[0]) }

    const first = (await settings()).required_since
    await call(owner, `public.set_station_photos_enabled(false)`)
    const off = await settings()
    ok('ปิด: ไม่ต้องส่งรูป · วันเปิดครั้งแรกยังอยู่', off.enabled_at === null && +off.required_since === +first && await gate(mid) === false && await missing(mid) === '')
    const duringOff = await job('SC-PRS-OFF', '1 minute')

    await call(owner, `public.set_station_photos_enabled(true)`)
    const on = await settings()
    ok('เปิดใหม่: วันเปิดครั้งแรกไม่เปลี่ยน · เวลาเปิดล่าสุดเป็นตอนนี้', +on.required_since === +first && +on.enabled_at > +first)
    ok('เปิดใหม่: งานที่เริ่มก่อนเปิดใหม่ยังต้องส่งรูปก่อนกดเสร็จ', await gate(mid) === true && /ถ่ายรูปงานเสร็จอย่างน้อย 1 รูป/.test(await missing(mid)))
    ok('เปิดใหม่: งานที่เริ่มตอนปิดอยู่ก็ต้องส่งรูป', await gate(duringOff) === true)
    ok('เปิดใหม่: งานที่เริ่มก่อนเปิดครั้งแรกยังไม่ต้องส่งรูป', await gate(old) === false)

    await call(owner, `public.set_station_photos_enabled(true, 30)`)
    const tuned = await settings()
    ok('เปลี่ยนนาทีเตือนตอนเปิดอยู่: เวลาเปิดไม่เปลี่ยน', +tuned.enabled_at === +on.enabled_at && +tuned.required_since === +first && tuned.remind_minutes === 30)

    await db.exec(`update public.station_photo_settings set enabled_at = null, required_since = null`)
    await call(owner, `public.set_station_photos_enabled(true)`)
    const fresh = await settings()
    ok('เปิดครั้งแรกด้วยปุ่ม: ตั้งวันเปิดครั้งแรกเป็นตอนนี้', fresh.required_since !== null && +fresh.required_since === +fresh.enabled_at)
  } catch (e) { ok('ปิดแล้วเปิดระบบรูปใหม่: ทดสอบจบได้', false, e.message.split('\n')[0]) }
  finally { await db.exec('rollback') }
}
