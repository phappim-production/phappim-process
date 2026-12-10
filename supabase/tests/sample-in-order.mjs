import { readFileSync } from 'node:fs'

// ตัวอย่างหลายชิ้น + หักจากออร์เดอร์: ตัวอย่างผ่าน = QC นับผ่านเท่าจำนวนตัวอย่าง · ไม่ติ๊ก = แยกจากออร์เดอร์เหมือนเดิม
export async function sampleInOrderTests({ db, ok }) {
  const file = '20261231280000_sample_in_order.sql'
  try { await db.exec(readFileSync(new URL(`../migrations/${file}`, import.meta.url), 'utf8')); ok(`รันซ้ำบนฐานที่ลงแล้วได้: ${file}`, true) }
  catch (e) { ok(`รันซ้ำบนฐานที่ลงแล้วได้: ${file}`, false, e.message) }
  const U = { admin: '00000000-0000-0000-0000-000000000b51', qc: '00000000-0000-0000-0000-000000000b52' }
  let sp = 0
  const run = async (uid, sql) => {
    const name = 'sio' + (++sp)
    await db.exec(`savepoint ${name}; set role authenticated; select set_config('request.jwt.claim.sub', '${uid}', true)`)
    try {
      const r = await db.query(`select ${sql}`)
      await db.exec(`reset role; release savepoint ${name}`)
      return r
    } catch (e) {
      await db.exec(`rollback to savepoint ${name}; reset role`)
      throw e
    }
  }
  const pass = async (name, uid, sql) => { try { await run(uid, sql); ok(name, true) } catch (e) { ok(name, false, e.message.split('\n')[0]) } }
  const reject = async (name, uid, sql, re) => {
    try { await run(uid, sql); ok(name, false, 'ควรถูกปฏิเสธแต่ผ่าน') } catch (e) { ok(name, re.test(e.message), e.message.split('\n')[0]) }
  }
  const one = async (sql, args = []) => (await db.query(sql, args)).rows[0]
  const YES = 'ขึ้นตัวอย่าง (ลูกค้าจ่ายค่าตัวอย่าง)'
  const IN = 'หักจากออร์เดอร์ (ตัวอย่างที่ผ่านนับเป็นของส่งลูกค้า)'
  const APART = 'แยกจากออร์เดอร์ (ไม่นับรวม)'
  const review = async (no, h, qty = 100) => (await one(`
    insert into public.jobs (confirmation_no, customer_name, job_name, product_type_code, qty, unit, due_date,
      route_code, confirmation_pdf_path, phase, needs_sample, spec)
    values ($1,'ลูกค้าตัวอย่างหักออร์เดอร์','งานทดสอบตัวอย่าง','tshirt',$2,'ตัว','2026-12-31','normal','x.pdf','sample_review',true,$3)
    returning id`, [no, qty, { product: 'tshirt', h }])).id
  const passed = async id => (await one(`select qc_passed from public.job_live where id = $1`, [id])).qc_passed
  const passSample = id => `public.record_sample_result('${id}', true, null, null)`

  await db.exec('begin')
  try {
    await db.exec(`
      insert into auth.users values ('${U.admin}','sio1@test'),('${U.qc}','sio2@test');
      insert into public.profiles (user_id, name, role, active) values
        ('${U.admin}','แอดมิน ตัวอย่าง','admin',true),('${U.qc}','QC ตัวอย่าง','qc',true);`)

    ok('อ่านจำนวนตัวอย่างจากใบ: หักจากออร์เดอร์ 2 ชิ้น = 2', (await one(`select private.sample_credit($1::jsonb) v`, [JSON.stringify({ h: { sample: YES, sample_qty: '2', sample_order: IN } })])).v === 2)
    ok('ไม่ใส่จำนวน = 1 ชิ้น', (await one(`select private.sample_credit($1::jsonb) v`, [JSON.stringify({ h: { sample: YES, sample_order: IN } })])).v === 1)
    ok('จำนวนพิมพ์ผิด (ทศนิยม/ตัวอักษร) = 1 ชิ้น', (await one(`select private.sample_credit($1::jsonb) v`, [JSON.stringify({ h: { sample: YES, sample_qty: '2.5', sample_order: IN } })])).v === 1)
    ok('แยกจากออร์เดอร์ = ไม่หัก', (await one(`select private.sample_credit($1::jsonb) v`, [JSON.stringify({ h: { sample: YES, sample_qty: '2', sample_order: APART } })])).v === 0)
    ok('ใบเก่าไม่มีช่องนี้ = ไม่หัก', (await one(`select private.sample_credit($1::jsonb) v`, [JSON.stringify({ h: { sample: YES } })])).v === 0)
    ok('งาน Develop ไม่หัก', (await one(`select private.sample_credit($1::jsonb) v`, [JSON.stringify({ h: { sample: 'ขึ้นตัวอย่าง (งาน Develop · จบที่ตัวอย่าง ไม่ผลิตจริง)', sample_qty: '2', sample_order: IN } })])).v === 0)

    const a = await review('SC-SIO-1', { sample: YES, sample_qty: '2', sample_order: IN })
    await pass('ตัวอย่างไม่ผ่าน บันทึกได้', U.admin, `public.record_sample_result('${a}', false, 'สีเพี้ยน', null)`)
    ok('ตัวอย่างไม่ผ่าน = ยังไม่มียอดผ่าน QC', await passed(a) === 0)
    await db.exec(`update public.jobs set phase = 'sample_review' where id = '${a}'`)
    await pass('ตัวอย่างผ่าน (หักจากออร์เดอร์ 2 ตัว) บันทึกได้', U.admin, passSample(a))
    ok('QC นับตัวอย่าง 2 ตัวเป็นผ่านแล้ว', await passed(a) === 2)
    const ev = await one(`select payload from public.events where job_id = $1 and type = 'sample_result' and (payload->>'pass')::boolean order by id desc limit 1`, [a])
    ok('ประวัติบอกจำนวนที่นับรวมออร์เดอร์', ev?.payload?.in_order === 2, JSON.stringify(ev?.payload))
    const r = await one(`select reasons, by from public.qc_results where job_id = $1 and passed = 2`, [a])
    ok('แถว QC ของตัวอย่างบอกที่มาและคนบันทึก', r?.by === U.admin && JSON.stringify(r.reasons).includes('ตัวอย่าง'), JSON.stringify(r))

    await reject('แบ่งงานจนเหลือน้อยกว่าตัวอย่างที่นับแล้ว ถูกปฏิเสธ', U.admin, `public.split_job('${a}', 99)`, /ตัวอย่างที่นับรวมออร์เดอร์แล้ว 2 ตัว · แบ่งออกได้ไม่เกิน 98 ตัว/)
    await pass('แบ่งงานเหลือเท่ายอดที่นับแล้ว ได้', U.admin, `public.split_job('${a}', 98)`)
    ok('แบ่งแล้ว งานเดิมเหลือ 2 ตัว ผ่านครบแล้ว', (await one(`select qty from public.jobs where id = $1`, [a])).qty === 2 && await passed(a) === 2)

    const b = await review('SC-SIO-2', { sample: YES, sample_qty: '2', sample_order: IN }, 10)
    await run(U.admin, passSample(b))
    const qcSeq = (await one(`select seq from public.route_stations where route_code = 'normal' and station_code = 'qc_pack'`)).seq
    await db.exec(`update public.jobs set station_seq = ${qcSeq}, station_status = 'doing' where id = '${b}'`)
    await reject('QC บันทึกผ่านเกินที่เหลือ (10 − ตัวอย่าง 2) ไม่ได้', U.qc, `public.record_qc('${b}', 9)`, /บันทึกผ่านได้อีกไม่เกิน 8 ชิ้น \(ผ่านแล้ว 2\/10 ชิ้น\)/)
    await pass('QC บันทึกผ่านอีก 8 ได้ = ครบ 10', U.qc, `public.record_qc('${b}', 8)`)
    ok('ผ่านครบ 10 จาก 10', await passed(b) === 10)

    const c = await review('SC-SIO-3', { sample: YES, sample_qty: '2', sample_order: APART })
    await pass('แยกจากออร์เดอร์ ตัวอย่างผ่านบันทึกได้', U.admin, passSample(c))
    ok('แยกจากออร์เดอร์ = QC ยังต้องผ่านครบทั้งออร์เดอร์ (ไม่มียอดตั้งต้น)', await passed(c) === 0)
    ok('แยกจากออร์เดอร์ ประวัติไม่มี in_order', !(await one(`select payload from public.events where job_id = $1 and type = 'sample_result' order by id desc limit 1`, [c])).payload.in_order)

    const d = await review('SC-SIO-4', { sample: YES, sample_qty: '5', sample_order: IN }, 3)
    await run(U.admin, passSample(d))
    ok('ตัวอย่างมากกว่าออร์เดอร์ นับได้ไม่เกินจำนวนสั่ง', await passed(d) === 3)
  } finally {
    await db.exec('rollback')
  }
}
