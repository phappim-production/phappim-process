// กด QC + Packing เสร็จพร้อมหมายเหตุ (ไม่บังคับ) · เก็บใน events.payload.note · เรียกแบบเดิม 2 ค่ายังได้
import { readFileSync } from 'node:fs'
import { requiredSteps, substepSql } from './steps.mjs'

export async function finishNoteTests({ db, ok }) {
  const file = '20261221000000_finish_note.sql'
  try { await db.exec(readFileSync(new URL(`../migrations/${file}`, import.meta.url), 'utf8')); ok(`รันซ้ำบนฐานที่ลงแล้วได้: ${file}`, true) }
  catch (e) { ok(`รันซ้ำบนฐานที่ลงแล้วได้: ${file}`, false, e.message.split('\n')[0]) }
  const U = { admin: '00000000-0000-0000-0000-0000000f0e01', qc: '00000000-0000-0000-0000-0000000f0e02' }
  const one = async (sql, args = []) => (await db.query(sql, args)).rows[0]
  let sp = 0
  const call = async (uid, sql) => {
    const name = 'fn' + (++sp)
    await db.exec(`savepoint ${name}; set role authenticated; select set_config('request.jwt.claim.sub', '${uid}', true)`)
    try {
      const r = await db.query(`select ${sql} as r`)
      await db.exec(`reset role; release savepoint ${name}`)
      return r.rows[0]?.r
    } catch (e) {
      await db.exec(`rollback to savepoint ${name}; reset role`)
      throw e
    }
  }
  const pass = async (name, uid, sql) => { try { const v = await call(uid, sql); ok(name, true); return v } catch (e) { ok(name, false, e.message.split('\n')[0]); return null } }
  const reject = async (name, uid, sql, re) => {
    try { await call(uid, sql); ok(name, false, 'ควรถูกปฏิเสธแต่ผ่าน') } catch (e) { ok(name, re.test(e.message), e.message.split('\n')[0]) }
  }
  const atQc = async no => {
    const id = await call(U.admin, `public.receive_job('${no}', 'ลูกค้าหมายเหตุ', 'เสื้อทีม', 'tshirt', 5, 'ตัว', '2026-12-31', 'normal', null, 0, 0, '{}'::jsonb, false)`)
    await db.query(`update public.jobs set station_seq = private.last_seq(route_code), station_status = 'doing', station_started_at = now(), first_piece_ok = true where id = $1`, [id])
    for (const [k, v] of await requiredSteps(db, 'qc_pack', 'production')) await call(U.qc, substepSql(id, k, v))
    await call(U.qc, `public.record_qc('${id}', 5, null)`)
    return id
  }
  const doneEvent = id => one(`select payload from public.events where job_id = $1 and type = 'station_done' order by at desc, id desc limit 1`, [id])

  await db.exec('begin')
  try {
    await db.exec(`
      insert into auth.users values ('${U.admin}','fn-admin@test'),('${U.qc}','fn-qc@test');
      insert into public.profiles (user_id,name,role,active) values ('${U.admin}','แอดมิน หมายเหตุ','admin',true),('${U.qc}','QC หมายเหตุ','qc',true);
      update public.production_settings set materials_check = false;
    `)
    ok('finish_station มีแบบเดียว (uuid, text, text)', (await one(`select count(*)::int n from pg_proc where proname = 'finish_station' and pronamespace = 'public'::regnamespace`)).n === 1)
    ok('คนไม่ล็อกอินเรียก finish_station ไม่ได้', (await one(`select has_function_privilege('anon', 'public.finish_station(uuid, text, text)', 'execute') v`)).v === false)

    const a = await atQc('SC-FN-1')
    await reject('หมายเหตุยาวเกิน 500 ตัวอักษร ถูกปฏิเสธ (ภาษาไทย บอกให้ย่อ)', U.qc, `public.finish_station('${a}', 'qc_pack', repeat('ก', 501))`, /หมายเหตุยาวเกิน 500 ตัวอักษร/)
    ok('ถูกปฏิเสธแล้วงานยังอยู่ QC ไม่เสร็จ', (await one(`select phase from public.jobs where id = $1`, [a])).phase === 'production')
    await pass('QC กดเสร็จพร้อมหมายเหตุ', U.qc, `public.finish_station('${a}', 'qc_pack', E'\n  แพ็คกล่องรวม 1 กล่อง · ลูกค้ารับเอง  \n')`)
    ok('งานเสร็จ', (await one(`select phase from public.jobs where id = $1`, [a])).phase === 'done')
    const pa = await doneEvent(a)
    ok('หมายเหตุอยู่ในประวัติ QC + Packing เสร็จ (ตัดช่องว่างหัวท้าย)', pa?.payload?.note === 'แพ็คกล่องรวม 1 กล่อง · ลูกค้ารับเอง', JSON.stringify(pa?.payload))

    const b = await atQc('SC-FN-2')
    await pass('หมายเหตุมีแต่ช่องว่าง/ขึ้นบรรทัด กดเสร็จได้', U.qc, `public.finish_station('${b}', 'qc_pack', E'  \n\t \n')`)
    const pb = await doneEvent(b)
    ok('หมายเหตุว่าง = ไม่เก็บช่อง note', pb && !('note' in pb.payload), JSON.stringify(pb?.payload))

    const c = await atQc('SC-FN-3')
    await pass('เรียกแบบเดิม 2 ค่า (หน้าสถานีรุ่นก่อน) ยังกดเสร็จได้', U.qc, `public.finish_station('${c}', 'qc_pack')`)
    ok('เรียกแบบเดิมไม่มีช่อง note', !('note' in ((await doneEvent(c))?.payload ?? { note: 1 })))
  } finally {
    await db.exec('rollback')
  }
}
