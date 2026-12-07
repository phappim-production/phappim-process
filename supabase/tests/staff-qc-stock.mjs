import { readFileSync } from 'node:fs'

export async function staffQcStockTests({ db, ok }) {
  const file = '20261231170000_staff_qc_stock.sql'
  try { await db.exec(readFileSync(new URL(`../migrations/${file}`, import.meta.url), 'utf8')); ok(`รันซ้ำบนฐานที่ลงแล้วได้: ${file}`, true) }
  catch (e) { ok(`รันซ้ำบนฐานที่ลงแล้วได้: ${file}`, false, e.message.split('\n')[0]) }
  const U = {
    admin: '00000000-0000-0000-0000-00000000cb01', staffQc: '00000000-0000-0000-0000-00000000cb02',
    staffCut: '00000000-0000-0000-0000-00000000cb03', staffNone: '00000000-0000-0000-0000-00000000cb04',
    prod: '00000000-0000-0000-0000-00000000cb05', staffBoth: '00000000-0000-0000-0000-00000000cb06',
  }
  const val = async (sql, args = []) => Object.values((await db.query(sql, args)).rows[0] ?? {})[0]
  let sp = 0
  const asUser = async (uid, run) => {
    const name = 'sqs' + (++sp)
    await db.exec(`savepoint ${name}; set role authenticated; select set_config('request.jwt.claim.sub', '${uid}', true)`)
    try { const r = await run(); await db.exec(`reset role; release savepoint ${name}`); return r }
    catch (e) { await db.exec(`rollback to savepoint ${name}; reset role`); throw e }
  }
  const call = (uid, sql) => asUser(uid, async () => (await db.query(`select ${sql} as r`)).rows[0]?.r)
  const rows = (uid, sql) => asUser(uid, async () => (await db.query(sql)).rows)
  const pass = async (name, uid, sql) => { try { const v = await call(uid, sql); ok(name, true); return v } catch (e) { ok(name, false, e.message.split('\n')[0]); return null } }
  const reject = async (name, uid, sql, re) => {
    try { await call(uid, sql); ok(name, false, 'ควรถูกปฏิเสธแต่ผ่าน') } catch (e) { ok(name, re.test(e.message), e.message.split('\n')[0]) }
  }
  const onHand = id => val('select on_hand::float8 from public.stock_items where id = $1', [id])
  const staffDenied = /บทบาทของคุณ \(staff\) ทำขั้นนี้ไม่ได้/

  await db.exec('begin')
  try {
    await db.exec(`
      insert into auth.users values ('${U.admin}','sqs-admin@test'),('${U.staffQc}','sqs-qc@test'),('${U.staffCut}','sqs-cut@test'),
        ('${U.staffNone}','sqs-none@test'),('${U.prod}','sqs-prod@test'),('${U.staffBoth}','sqs-both@test');
      insert into public.profiles (user_id,name,role,active) values ('${U.admin}','แอดมิน SQS','admin',true),
        ('${U.staffQc}','พนักงานแพ็ค SQS','staff',true),('${U.staffCut}','พนักงานตัด SQS','staff',true),
        ('${U.staffNone}','พนักงานใหม่ SQS','staff',true),('${U.prod}','ฝ่ายผลิต SQS','production',true),
        ('${U.staffBoth}','พนักงานตัดและแพ็ค SQS','staff',true);
      insert into public.staff_stations (user_id, station_code) values ('${U.staffQc}','qc_pack'),('${U.staffCut}','cut'),
        ('${U.staffBoth}','cut'),('${U.staffBoth}','qc_pack');
    `)
    const fabric = await call(U.admin, `public.save_stock_item(null, 'fabric', 'ผ้า SQS', 'ขาว', null, 0)`)
    const recv = await call(U.admin, `public.receive_stock(${fabric}, 100, null, 'ร้านผ้า SQS', 90)`)

    ok('พนักงานประจำ QC + Packing เห็นรายการ สมุด และชนิดสต็อก',
      (await rows(U.staffQc, `select id from public.stock_items where id = ${fabric}`)).length === 1
      && (await rows(U.staffQc, `select id from public.stock_moves where item_id = ${fabric}`)).length === 1
      && (await rows(U.staffQc, 'select code from public.stock_kinds')).length > 0)
    ok('พนักงานประจำ QC + Packing ไม่เห็นราคารับเข้า', (await rows(U.staffQc, `select unit_price from public.stock_costs where move_id = ${recv}`)).length === 0)
    ok('พนักงานประจำ QC + Packing ไม่เห็นรูปบิล', (await rows(U.staffQc, 'select id from public.stock_move_photos')).length === 0)
    ok('พนักงานสถานีอื่นและคนที่ยังไม่จับคู่ไม่เห็นสต็อก',
      (await rows(U.staffCut, 'select id from public.stock_items')).length === 0
      && (await rows(U.staffNone, 'select id from public.stock_moves')).length === 0
      && (await rows(U.staffCut, 'select code from public.stock_kinds')).length === 0)

    await pass('พนักงานประจำ QC + Packing นับสต็อก', U.staffQc, `public.count_stock(${fabric}, 98, 'นับก่อนแพ็ค')`)
    ok('ยอดเป็น 98 หลังนับ', await onHand(fabric) === 98)
    const received = await pass('พนักงานประจำ QC + Packing รับของเข้าโดยไม่ใส่ราคา', U.staffQc, `public.receive_stock(${fabric}, 10, null, null, null)`)
    ok('ยอดเป็น 108 หลังรับเข้า', await onHand(fabric) === 108)
    await reject('พนักงานประจำ QC + Packing ใส่ราคารับเข้าไม่ได้', U.staffQc, `public.receive_stock(${fabric}, 1, null, null, 10)`, /ราคาให้แอดมินใส่ทีหลัง/)
    await pass('พนักงานประจำ QC + Packing ยกเลิกรายการรับเข้าที่ยังไม่มีราคา', U.staffQc, `public.void_stock_move(${received}, 'รับซ้ำ')`)
    ok('ยอดกลับเป็น 98', await onHand(fabric) === 98)

    const issued = await pass('พนักงานประจำ QC + Packing เบิกพร้อมเหตุผล', U.staffQc, `public.issue_stock(${fabric}, 10, null, 'แพ็คงาน')`)
    await pass('พนักงานประจำ QC + Packing คืนของจากรายการเบิก', U.staffQc, `public.return_stock(${issued}, 3)`)
    const returned = await val('select id from public.stock_moves where return_of = $1', [issued])
    await pass('พนักงานประจำ QC + Packing ยกเลิกรายการคืน', U.staffQc, `public.void_stock_move(${returned}, 'คืนผิด')`)
    await pass('พนักงานประจำ QC + Packing ยกเลิกรายการเบิก', U.staffQc, `public.void_stock_move(${issued}, 'เบิกผิด')`)
    ok('ยอดกลับเป็น 98 หลังยกเลิก', await onHand(fabric) === 98)

    const job = await call(U.admin, `public.receive_job(p_confirmation_no => 'SC-SQS-1', p_customer_name => 'ลูกค้า SQS', p_job_name => 'เสื้อทีม',
      p_product_type_code => 'tshirt', p_qty => 20, p_unit => 'ตัว', p_due_date => current_date + 30, p_route_code => 'plain',
      p_confirmation_pdf_path => null, p_spare_qty => 0, p_confirmation_rev => 0, p_spec => '{}'::jsonb, p_needs_sample => false)::text`)
    await pass('พนักงานประจำ QC + Packing เบิกให้งาน', U.staffQc, `public.issue_stock(${fabric}, 5, '${job}')`)
    ok('เบิกให้งานลงประวัติงานในชื่อพนักงานที่กด',
      await val(`select by::text from public.events where job_id = $1 and type = 'stock_issued'`, [job]) === U.staffQc)
    await pass('พนักงานที่จับคู่ทั้งตัดและ QC + Packing นับได้', U.staffBoth, `public.count_stock(${fabric}, 93)`)

    await reject('พนักงานประจำ QC + Packing ยกเลิกรายการรับเข้าที่แอดมินใส่ราคาแล้วไม่ได้', U.staffQc, `public.void_stock_move(${recv}, 'ผิด')`, /ให้แอดมินเป็นคนยกเลิก/)
    await reject('พนักงานประจำ QC + Packing เพิ่มรายการสต็อกไม่ได้', U.staffQc, `public.save_stock_item(null, 'fabric', 'ผ้าใหม่ SQS')`, /ทำขั้นนี้ไม่ได้/)
    await reject('พนักงานประจำ QC + Packing ดูรายงานใช้ต่องานไม่ได้', U.staffQc, 'public.stock_usage()', /ทำขั้นนี้ไม่ได้/)
    await reject('พนักงานประจำ QC + Packing ใส่ราคาไม่ได้', U.staffQc, `public.set_stock_cost(${recv}, 1)`, /ทำขั้นนี้ไม่ได้/)

    const prodIssue = await call(U.prod, `public.issue_stock(${fabric}, 2, null, 'ทดสอบ')`)
    for (const [who, uid] of [['พนักงานตัด', U.staffCut], ['พนักงานที่ยังไม่จับคู่สถานี', U.staffNone]]) {
      await reject(`${who}นับสต็อกไม่ได้`, uid, `public.count_stock(${fabric}, 1)`, staffDenied)
      await reject(`${who}รับเข้าไม่ได้`, uid, `public.receive_stock(${fabric}, 1, null, null, null)`, staffDenied)
      await reject(`${who}เบิกไม่ได้`, uid, `public.issue_stock(${fabric}, 1, null, 'ทดสอบ')`, staffDenied)
      await reject(`${who}คืนของไม่ได้`, uid, `public.return_stock(${prodIssue}, 1)`, staffDenied)
      await reject(`${who}ยกเลิกเบิกไม่ได้`, uid, `public.void_stock_move(${prodIssue}, 'ผิด')`, staffDenied)
    }
    await db.exec(`delete from public.staff_stations where user_id = '${U.staffQc}'`)
    await reject('เอาสถานี QC + Packing ออกแล้วเบิกไม่ได้ทันที', U.staffQc, `public.issue_stock(${fabric}, 1, null, 'ทดสอบ')`, staffDenied)
    ok('เอาสถานี QC + Packing ออกแล้วไม่เห็นสต็อก', (await rows(U.staffQc, 'select id from public.stock_items')).length === 0)
    await pass('ฝ่ายผลิตยังนับได้เหมือนเดิม', U.prod, `public.count_stock(${fabric}, 91)`)
  } finally {
    await db.exec('rollback')
  }
}
