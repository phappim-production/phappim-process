// ปล่อยเข้าไลน์การผลิตโดยไม่มีรูปวัตถุดิบได้ · ยังต้องมีรายการและติ๊กครบ
import { readFileSync } from 'node:fs'

export async function materialsPhotoOptionalTests({ db, ok }) {
  for (const file of ['20261231210000_materials_photo_optional.sql', '20261231220000_materials_late_text.sql']) {
    try { await db.exec(readFileSync(new URL(`../migrations/${file}`, import.meta.url), 'utf8')); ok(`รันซ้ำบนฐานที่ลงแล้วได้: ${file}`, true) }
    catch (e) { ok(`รันซ้ำบนฐานที่ลงแล้วได้: ${file}`, false, e.message.split('\n')[0]) }
  }
  const U = { admin: '00000000-0000-0000-0000-00000000f301', prod: '00000000-0000-0000-0000-00000000f302' }
  const val = async (sql, args = []) => Object.values((await db.query(sql, args)).rows[0] ?? {})[0]
  const run = async (uid, sql) => {
    await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${uid}', true);`)
    const r = await db.query(`select ${sql}`)
    await db.exec('reset role')
    return r
  }
  const keep = async (uid, sql) => {
    await db.exec('savepoint mp')
    try { const r = await run(uid, sql); await db.exec('release savepoint mp'); return r.rows[0] ? Object.values(r.rows[0])[0] : null }
    catch (e) { await db.exec('rollback to savepoint mp; reset role'); throw e }
  }
  const attempt = async (uid, sql) => { try { await keep(uid, sql); return null } catch (e) { return e.message.split('\n')[0] } }
  const receive = no => keep(U.admin, `public.receive_job(p_confirmation_no => '${no}', p_customer_name => 'ลูกค้ารูปไม่บังคับ', p_job_name => 'เสื้อทีม',
    p_product_type_code => 'tshirt', p_qty => 100, p_unit => 'ตัว', p_due_date => current_date + 30, p_route_code => 'normal',
    p_confirmation_pdf_path => null, p_spare_qty => 0, p_confirmation_rev => 0, p_spec => '{}'::jsonb, p_needs_sample => false)::text`)

  await db.exec('begin')
  try {
    await db.exec(`
      insert into auth.users values ('${U.admin}','mp-admin@test'),('${U.prod}','mp-prod@test');
      insert into public.profiles (user_id,name,role,active) values ('${U.admin}','แอดมิน รูปไม่บังคับ','admin',true),('${U.prod}','ฝ่ายผลิต รูปไม่บังคับ','production',true);
      update public.production_settings set materials_check = true;
    `)
    const a = await receive('SC-MP-A')
    let err = await attempt(U.admin, `public.release_job('${a}')`)
    ok('ยังไม่มีรายการวัตถุดิบ ปล่อยไม่ได้', /เพิ่มรายการวัตถุดิบที่ต้องเช็คอย่างน้อย 1 รายการ/.test(err ?? ''), err ?? 'ควรถูกปฏิเสธแต่ผ่าน')
    await keep(U.admin, `public.add_job_material('${a}', 'ผ้าคอตตอน 60 หลา', null, true)`)
    await keep(U.admin, `public.add_job_material('${a}', 'ด้าย', now() + interval '1 day')`)
    await keep(U.admin, `public.check_material((select min(id) from public.job_materials where job_id = '${a}'), true)`)
    err = await attempt(U.admin, `public.release_job('${a}')`)
    ok('ยังติ๊กไม่ครบ ปล่อยไม่ได้', /ยังไม่ได้ติ๊กวัตถุดิบ: ด้าย/.test(err ?? ''), err ?? 'ควรถูกปฏิเสธแต่ผ่าน')
    await keep(U.admin, `public.check_material((select max(id) from public.job_materials where job_id = '${a}'), true)`)
    err = await attempt(U.prod, `public.release_job('${a}')`)
    ok('ฝ่ายผลิตปล่อยเข้าไลน์ไม่ได้', /บทบาทของคุณ \(production\)/.test(err ?? ''), err ?? 'ควรถูกปฏิเสธแต่ผ่าน')
    err = await attempt(U.admin, `public.release_job('${a}')`)
    ok('ติ๊กครบแต่ไม่มีรูปวัตถุดิบ แอดมินปล่อยเข้าไลน์ได้', err === null, err)
    const s = (await db.query('select phase, station_seq, station_status from public.jobs where id = $1', [a])).rows[0]
    ok('ปล่อยแล้วเข้าสถานีแรก รอคิว', s.phase === 'production' && s.station_seq === 1 && s.station_status === 'queued', JSON.stringify(s))
    const ev = await val(`select payload from public.events where job_id = $1 and type = 'released'`, [a])
    ok('event ปล่อยงานบันทึกจำนวนรูป 0', ev?.manual === true && ev?.materials === 2 && ev?.photos === 0, JSON.stringify(ev))

    const late = await receive('SC-MP-B')
    await keep(U.admin, `public.add_job_material('${late}', 'ผ้า', now() + interval '1 day')`)
    await db.query(`update public.jobs set stage_entered_at = now() - interval '6 days' where id = $1`, [late])
    await db.query('select private.inbox_scan_all()')
    const body = await val(`select body from public.inbox_messages where kind = 'materials_late' and job_id = $1`, [late])
    ok('เตือนรอผลิตนาน: บอกให้เช็ควัตถุดิบแล้วปล่อย ไม่บอกให้ถ่ายรูป', /เช็ควัตถุดิบ แล้วกดปล่อยเข้าไลน์/.test(body ?? '') && !/ถ่ายรูป/.test(body ?? '') && /ยังไม่ได้ติ๊ก 1 รายการ/.test(body ?? ''), body)
  } finally {
    await db.exec('rollback')
  }
}
