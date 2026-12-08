// ใบงานบริการ "ตัดจนผ้าลูกค้าหมด": รับงานโดยไม่ใส่จำนวน · สถานีตัด/ฝ่ายผลิตบันทึกจำนวนที่นับได้ · ก่อนนับ QC/ตัดเสร็จ/แบ่งงานไม่ได้
import { readFileSync } from 'node:fs'

export async function cutCountTests({ db, ok }) {
  const file = '20261231190000_cut_count_later.sql'
  try { await db.exec(readFileSync(new URL(`../migrations/${file}`, import.meta.url), 'utf8')); ok(`รันซ้ำบนฐานที่ลงแล้วได้: ${file}`, true) }
  catch (e) { ok(`รันซ้ำบนฐานที่ลงแล้วได้: ${file}`, false, e.message.split('\n')[0]) }
  const U = {
    admin: '00000000-0000-0000-0000-00000000cc01', prod: '00000000-0000-0000-0000-00000000cc02',
    qc: '00000000-0000-0000-0000-00000000cc03', cutter: '00000000-0000-0000-0000-00000000cc04',
    printer: '00000000-0000-0000-0000-00000000cc05', manager: '00000000-0000-0000-0000-00000000cc06',
  }
  const CUT_ALL = 'ตัดจนผ้าลูกค้าหมด (นับจำนวนหลังตัด)'
  const q = s => s.replace(/'/g, "''")
  const run = async (uid, sql) => {
    await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${uid}', true);`)
    const r = await db.query(`select ${sql}`)
    await db.exec('reset role')
    return r
  }
  const tryOnly = async (uid, sql) => {
    await db.exec('savepoint sv')
    try { await run(uid, sql); return null } catch (e) { return e.message.split('\n')[0] }
    finally { await db.exec('rollback to savepoint sv; reset role') }
  }
  const keep = async (uid, sql) => {
    await db.exec('savepoint sv')
    try { const r = await run(uid, sql); await db.exec('release savepoint sv'); return r.rows[0] ? Object.values(r.rows[0])[0] : null }
    catch (e) { await db.exec('rollback to savepoint sv; reset role'); throw e }
  }
  const pass = async (name, uid, sql) => { try { await keep(uid, sql); ok(name, true) } catch (e) { ok(name, false, e.message.split('\n')[0]) } }
  const reject = async (name, uid, sql, re) => { const err = await tryOnly(uid, sql); ok(name, !!err && re.test(err), err ?? 'ควรถูกปฏิเสธแต่ผ่าน') }
  const spec = (no, cutAll, extra = {}) => ({ app: 'phappim-confirm', v: 1, product: 'service', h: { doc_no: no, customer: 'ลูกค้าตัดผ้า' },
    p: { service: { services: ['ตัดผ้าเลเซอร์'], ...(cutAll ? { cut_all: [CUT_ALL] } : {}), ...extra } } })
  const receive = (no, s, qty) => `public.receive_job(p_confirmation_no => '${no}', p_customer_name => 'ลูกค้าตัดผ้า', p_job_name => 'ตัดผ้าลูกค้า',
    p_product_type_code => 'service', p_qty => ${qty}, p_unit => 'ชิ้น', p_due_date => current_date + 20, p_route_code => 'plain',
    p_confirmation_pdf_path => null, p_spare_qty => 0, p_confirmation_rev => 0, p_spec => '${q(JSON.stringify(s))}'::jsonb, p_needs_sample => false)::text`
  const revise = (id, s, rev, qty) => `public.revise_job_spec('${id}', '${q(JSON.stringify(s))}'::jsonb, ${rev}, 'ลูกค้าตัดผ้า', 'ตัดผ้าลูกค้า', ${qty}, 0, current_date + 20, false, array[]::text[])`
  const job = async id => (await db.query('select qty, count_after_cut, cut_counted_at, current_station, station_status, phase from public.job_live where id = $1', [id])).rows[0]
  const lastEvent = async (id, type) => (await db.query('select payload, by from public.events where job_id = $1 and type = $2 order by at desc, id desc limit 1', [id, type])).rows[0]
  const toStation = (id, seq) => db.exec(`select private.enter_station('${id}', ${seq})`)

  await db.exec('begin')
  try {
    await db.exec(`
      insert into auth.users values ('${U.admin}','cc-admin@test'),('${U.prod}','cc-prod@test'),('${U.qc}','cc-qc@test'),
        ('${U.cutter}','cc-cut@test'),('${U.printer}','cc-print@test'),('${U.manager}','cc-mgr@test');
      insert into public.profiles (user_id,name,role,active) values ('${U.admin}','แอดมิน ตัด','admin',true),('${U.prod}','ฝ่ายผลิต ตัด','production',true),
        ('${U.qc}','QC ตัด','qc',true),('${U.cutter}','พนักงานตัด','staff',true),('${U.printer}','พนักงานพิมพ์','staff',true),('${U.manager}','ผู้จัดการ ตัด','manager',true);
      insert into public.staff_stations (user_id, station_code) values ('${U.cutter}','cut'),('${U.printer}','print');
      update public.production_settings set materials_check = false;
    `)

    ok('อ่านตัวเลือกตัดจนผ้าหมดจากใบ', (await db.query(`select private.spec_cut_all($1::jsonb) a, private.spec_cut_all($2::jsonb) b, private.spec_cut_all('{}'::jsonb) c`,
      [JSON.stringify(spec('X', true)), JSON.stringify(spec('X', false))])).rows.map(r => `${r.a}${r.b}${r.c}`).join() === 'truefalsefalse')

    await reject('ใบไม่ได้ติ๊กตัดจนผ้าหมด: จำนวน 0 รับงานไม่ได้', U.admin, receive('CC-NO', spec('CC-NO', false), 0), /จำนวนต้องมากกว่า 0/)
    await reject('ตัดจนผ้าหมด: ยอดประมาณติดลบไม่ได้', U.admin, receive('CC-NEG', spec('CC-NEG', true), -5), /ติดลบไม่ได้/)
    const a = await keep(U.admin, receive('CC-A', spec('CC-A', true), 0))
    let j = await job(a)
    ok('ตัดจนผ้าหมด: รับงานได้โดยไม่ใส่จำนวน (qty 0 รอนับ) เข้าสถานีตัด', j.qty === 0 && j.count_after_cut && !j.cut_counted_at && j.current_station === 'cut', JSON.stringify(j))
    ok('บันทึกการรับงานว่านับหลังตัด', (await lastEvent(a, 'received')).payload.count_after_cut === true)
    const est = await keep(U.admin, receive('CC-EST', spec('CC-EST', true), 300))
    ok('ตัดจนผ้าหมด: ใส่ยอดประมาณได้ (ยังรอนับ)', (await job(est)).qty === 300 && (await job(est)).count_after_cut)
    ok('ข้อความจำนวนรอนับ', (await db.query(`select private.job_qty_text(0,'ชิ้น',true) a, private.job_qty_text(300,'ชิ้น',true) b, private.job_qty_text(1200,'ชิ้น',false) c`)).rows
      .map(r => [r.a, r.b, r.c].join('|')).join() === 'รอนับหลังตัด|รอนับหลังตัด (ประมาณ 300 ชิ้น)|1,200 ชิ้น')

    await reject('งานรอนับ: แบ่งงานไม่ได้', U.admin, `public.split_job('${a}', 1)::text`, /ยังไม่ได้นับจำนวนหลังตัด แบ่งงานไม่ได้/)
    await db.exec(`update public.jobs set queue_seq = (select min(queue_seq) - 10 from public.jobs) where id = '${a}'`)
    await pass('สถานีตัด: พนักงานตัดเริ่มงานได้', U.cutter, `public.start_station('${a}')`)
    await reject('สถานีตัด: กดตัดเสร็จไม่ได้ถ้ายังไม่บันทึกจำนวน', U.cutter, `public.finish_station('${a}')`, /ยังไม่ได้บันทึกจำนวนที่นับได้หลังตัด/)
    await reject('บันทึกจำนวน: 0 ไม่ได้', U.cutter, `public.record_cut_count('${a}', 0)`, /ต้องมากกว่า 0/)
    await reject('บันทึกจำนวน: เกิน 100,000 ไม่ได้', U.cutter, `public.record_cut_count('${a}', 100001)`, /มากเกินไป/)
    await reject('บันทึกจำนวน: ฝ่าย QC บันทึกไม่ได้', U.qc, `public.record_cut_count('${a}', 480)`, /ฝ่าย QC บันทึกจำนวนหลังตัดไม่ได้/)
    await reject('บันทึกจำนวน: พนักงานสถานีอื่นบันทึกไม่ได้', U.printer, `public.record_cut_count('${a}', 480)`, /สถานี|ไม่ได้/)
    await reject('บันทึกจำนวน: ผู้จัดการบันทึกไม่ได้', U.manager, `public.record_cut_count('${a}', 480)`, /บทบาท/)
    await pass('สถานีตัด: พนักงานตัดบันทึกจำนวนที่นับได้', U.cutter, `public.record_cut_count('${a}', 480)`)
    j = await job(a)
    ok('นับแล้ว: จำนวนงานเป็นยอดที่นับได้ ไม่ต้องทำใบแก้', j.qty === 480 && !!j.cut_counted_at, JSON.stringify(j))
    const ev = await lastEvent(a, 'cut_counted')
    ok('บันทึกประวัติว่าใครนับได้เท่าไร', ev?.payload.qty === 480 && ev.payload.from === null && ev.by === U.cutter, JSON.stringify(ev))
    await pass('สถานีตัด: นับแล้วกดตัดเสร็จได้', U.cutter, `public.finish_station('${a}')`)
    ok('ตัดเสร็จแล้วไปสถานีเย็บ', (await job(a)).current_station === 'sew')
    await pass('นับผิด: ฝ่ายผลิตแก้จำนวนที่รายละเอียดงานได้', U.prod, `public.record_cut_count('${a}', 482)`)
    ok('แก้จำนวน: บันทึกยอดเดิม → ใหม่', (await lastEvent(a, 'cut_counted')).payload.from === 480 && (await job(a)).qty === 482)
    await reject('แก้จำนวน: พนักงานตัดแก้ไม่ได้เมื่องานออกจากสถานีตัดแล้ว', U.cutter, `public.record_cut_count('${a}', 481)`, /สถานี/)

    const nocut = await keep(U.admin, receive('CC-PLAIN', spec('CC-PLAIN', false), 50))
    await reject('งานปกติ: บันทึกจำนวนหลังตัดไม่ได้ (ต้องทำใบแก้)', U.prod, `public.record_cut_count('${nocut}', 60)`, /ไม่ได้สั่งแบบ "ตัดจนผ้าลูกค้าหมด"/)

    await toStation(est, 3)
    await reject('งานรอนับ: QC เริ่มไม่ได้', U.qc, `public.start_station('${est}')`, /ยังไม่ได้บันทึกจำนวนที่นับได้หลังตัด เริ่ม QC ไม่ได้/)
    await db.exec(`update public.jobs set station_status = 'doing', station_started_at = now() where id = '${est}'`)
    await reject('งานรอนับ: QC บันทึกผ่านไม่ได้', U.qc, `public.record_qc('${est}', 10)`, /ยังไม่ได้บันทึกจำนวนที่นับได้หลังตัด/)
    await reject('งานรอนับ: QC ส่งแก้ไม่ได้', U.qc, `public.send_rework('${est}', 1, 'ขาด', 'cut')`, /ยังไม่ได้บันทึกจำนวนที่นับได้หลังตัด/)
    await reject('งานรอนับ: QC กดเสร็จไม่ได้', U.qc, `public.finish_station('${est}')`, /ยังไม่ได้บันทึกจำนวนที่นับได้หลังตัด/)
    await pass('ไม่มีสถานีตัดในตอนนี้: ฝ่ายผลิตบันทึกจำนวนที่นับได้', U.prod, `public.record_cut_count('${est}', 290)`)
    ok('ยอดประมาณถูกแทนด้วยยอดที่นับได้', (await job(est)).qty === 290 && (await lastEvent(est, 'cut_counted')).payload.estimate === 300)
    await pass('นับแล้ว: QC บันทึกผ่านได้ตามยอดที่นับ', U.qc, `public.record_qc('${est}', 290)`)
    await reject('QC ผ่านแล้ว: แก้จำนวนให้น้อยกว่ายอดที่ผ่านไม่ได้', U.admin, `public.record_cut_count('${est}', 200)`, /QC ผ่านไปแล้ว 290/)

    const r1 = spec('CC-A', true, { work_detail: 'ตัดตามแบบ' })
    await pass('ใบแก้หลังนับ: ใบยังว่างจำนวนก็บันทึกได้', U.admin, revise(a, r1, 1, 0))
    ok('ใบแก้หลังนับ: จำนวนยังเป็นยอดที่นับได้', (await job(a)).qty === 482 && !!(await job(a)).cut_counted_at)
    await pass('ใบแก้: เอาติ๊กตัดจนผ้าหมดออกแล้วใส่จำนวนจริง', U.admin, revise(a, spec('CC-A', false), 2, 500))
    j = await job(a)
    ok('เอาติ๊กออก: งานกลับเป็นจำนวนปกติ', j.qty === 500 && !j.count_after_cut, JSON.stringify(j))
    await reject('ใบแก้ไม่ติ๊กตัดจนผ้าหมด: จำนวน 0 ไม่ได้', U.admin, revise(a, spec('CC-A', false, { note: 'x' }), 3, 0), /จำนวนต้องมากกว่า 0/)

    const b = await keep(U.admin, receive('CC-B', spec('CC-B', false), 40))
    await pass('ใบแก้: งานปกติเปลี่ยนเป็นตัดจนผ้าหมด (ยังไม่เริ่ม QC) ได้', U.admin, revise(b, spec('CC-B', true), 1, 0))
    j = await job(b)
    ok('เปลี่ยนเป็นตัดจนผ้าหมด: กลับเป็นรอนับ', j.qty === 0 && j.count_after_cut && !j.cut_counted_at, JSON.stringify(j))
    const sv = await lastEvent(b, 'spec_revised')
    ok('ประวัติใบแก้บอกจำนวนเป็นรอนับ', (sv.payload.summary ?? []).some(s => s === 'จำนวน 40 → รอนับหลังตัด'), JSON.stringify(sv.payload.summary))
    await pass('ใบแก้ก่อนนับ: ใส่ยอดประมาณได้', U.admin, revise(b, spec('CC-B', true, { note: 'ประมาณ' }), 2, 120))
    ok('ก่อนนับ: ยอดประมาณเปลี่ยนตามใบแก้ ยังรอนับ', (await job(b)).qty === 120 && !(await job(b)).cut_counted_at)
    await db.exec(`insert into public.qc_results (job_id, passed, failed, by) values ('${nocut}', 5, 0, '${U.qc}')`)
    await reject('ใบแก้: งานที่ QC ผ่านบางส่วนแล้วเปลี่ยนเป็นตัดจนผ้าหมดไม่ได้', U.admin, revise(nocut, spec('CC-PLAIN', true), 1, 0), /ผ่าน QC หรือแบ่งงานไปแล้ว/)

    const rawError = async sql => {
      await db.exec('savepoint raw')
      try { await db.exec(sql); return null } catch (e) { return e.message.split('\n')[0] } finally { await db.exec('rollback to savepoint raw') }
    }
    ok('ตารางงาน: qty 0 ใช้ได้เฉพาะงานรอนับ', /jobs_qty_check/.test(await rawError(`update public.jobs set qty = 0 where id = '${nocut}'`) ?? ''))
    ok('ตารางงาน: นับแล้ว qty ต้องมากกว่า 0', /jobs_qty_check/.test(await rawError(`update public.jobs set qty = 0 where id = '${est}'`) ?? ''))
  } finally {
    await db.exec('rollback')
  }
}
