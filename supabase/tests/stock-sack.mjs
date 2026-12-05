import { readFileSync } from 'node:fs'

export async function stockSackTests({ db, ok }) {
  const file = '20261231140000_stock_sack.sql'
  try { await db.exec(readFileSync(new URL(`../migrations/${file}`, import.meta.url), 'utf8')); ok(`รันซ้ำบนฐานที่ลงแล้วได้: ${file}`, true) }
  catch (e) { ok(`รันซ้ำบนฐานที่ลงแล้วได้: ${file}`, false, e.message.split('\n')[0]) }
  const U = {
    admin: '00000000-0000-0000-0000-00000000cb01', prod: '00000000-0000-0000-0000-00000000cb02',
    qc: '00000000-0000-0000-0000-00000000cb03', manager: '00000000-0000-0000-0000-00000000cb04',
  }
  const val = async (sql, args = []) => Object.values((await db.query(sql, args)).rows[0] ?? {})[0]
  let sp = 0
  const call = async (uid, sql) => {
    const name = 'sk' + (++sp)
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
  const rows = async (uid, sql) => {
    const name = 'skr' + (++sp)
    await db.exec(`savepoint ${name}; set role authenticated; select set_config('request.jwt.claim.sub', '${uid}', true)`)
    try { const r = (await db.query(sql)).rows; await db.exec(`reset role; release savepoint ${name}`); return r }
    catch (e) { await db.exec(`rollback to savepoint ${name}; reset role`); throw e }
  }
  const pass = async (name, uid, sql) => { try { const v = await call(uid, sql); ok(name, true); return v } catch (e) { ok(name, false, e.message.split('\n')[0]); return null } }
  const reject = async (name, uid, sql, re) => {
    try { await call(uid, sql); ok(name, false, 'ควรถูกปฏิเสธแต่ผ่าน') } catch (e) { ok(name, re.test(e.message), e.message.split('\n')[0]) }
  }
  const onHand = id => val('select on_hand::float8 from public.stock_items where id = $1', [id])

  await db.exec('begin')
  try {
    await db.exec(`
      insert into auth.users values ('${U.admin}','sk-admin@test'),('${U.prod}','sk-prod@test'),('${U.qc}','sk-qc@test'),('${U.manager}','sk-mgr@test');
      insert into public.profiles (user_id,name,role,active) values ('${U.admin}','แอดมิน SK','admin',true),('${U.prod}','ฝ่ายผลิต SK','production',true),
        ('${U.qc}','QC SK','qc',true),('${U.manager}','ผู้บริหาร SK','manager',true);
    `)
    const sack = await pass('แอดมินเพิ่มถุงกระสอบได้โดยไม่ต้องใส่จำนวนต่อแพ็ค', U.admin,
      `public.save_stock_item(null, 'sack', 'ถุงกระสอบ SK', '55×94 ซม.', null, 0)`)
    const row = (await db.query('select kind, roll_m, variant from public.stock_items where id = $1', [sack])).rows[0]
    ok('กระสอบเก็บเป็นชนิด sack ไม่มีจำนวนต่อแพ็ค', row?.kind === 'sack' && row?.roll_m === null && row?.variant === '55×94 ซม.')
    const sack2 = await pass('ใส่จำนวนต่อแพ็คมากับกระสอบ ระบบไม่เก็บ', U.prod, `public.save_stock_item(null, 'sack', 'ถุงกระสอบ SK', '40×60 ซม.', 50, 0)`)
    ok('กระสอบที่ส่งจำนวนต่อแพ็คมาก็ยังไม่มีแพ็ค', await val('select roll_m from public.stock_items where id = $1', [sack2]) === null)
    await reject('ชนิดที่ไม่รู้จักบอกชนิดที่เลือกได้', U.admin, `public.save_stock_item(null, 'box', 'กล่อง SK')`, /ผ้า กระดาษ ถุงแพ็ค หรือ กระสอบ/)
    await reject('กระสอบไม่ใส่ชื่อบอกตัวอย่างชื่อ', U.admin, `public.save_stock_item(null, 'sack', '  ')`, /ใส่ชื่อกระสอบ เช่น ถุงกระสอบ/)
    await reject('จุดสั่งซื้อกระสอบต้องเป็นจำนวนเต็ม', U.admin, `public.save_stock_item(${sack}, 'sack', 'ถุงกระสอบ SK', '55×94 ซม.', null, 2.5)`, /จำนวนเต็ม/)
    await reject('ถุงแพ็คยังต้องใส่จำนวนใบต่อแพ็ค', U.admin, `public.save_stock_item(null, 'bag', 'ถุงแพ็ค SK', '17×25 ซม.', null, 0)`, /ใบต่อแพ็ค/)

    await pass('นับยอดตั้งต้นกระสอบ 10 ใบ', U.admin, `public.count_stock(${sack}, 10, 'ยอดตั้งต้น')`)
    ok('ยอดเป็น 10 ใบ', await onHand(sack) === 10)
    await reject('นับกระสอบเป็นทศนิยมไม่ได้', U.admin, `public.count_stock(${sack}, 2.5)`, /จำนวนเต็ม \(นับเป็นใบ\)/)
    await pass('QC นับกระสอบได้', U.qc, `public.count_stock(${sack}, 10)`)

    const recv = await pass('รับกระสอบเข้า 5 ใบ ราคาใบละ 25 บาท', U.admin, `public.receive_stock(${sack}, 5, null, 'ร้านกระสอบ SK', 25)`)
    ok('ยอดเป็น 15 ใบ และรายการรับไม่มีจำนวนแพ็ค', await onHand(sack) === 15
      && await val('select rolls from public.stock_moves where id = $1', [recv]) === null)
    await reject('รับกระสอบเป็นแพ็คไม่ได้', U.admin, `public.receive_stock(${sack}, null, 2, 'ร้านกระสอบ SK', 25)`, /กระสอบรับเป็นใบ ไม่ใช่แพ็ค/)
    await reject('รับกระสอบเป็นทศนิยมไม่ได้', U.admin, `public.receive_stock(${sack}, 1.5, null, 'ร้านกระสอบ SK', 25)`, /จำนวนเต็ม/)
    await reject('รับกระสอบไม่ใส่จำนวนบอกหน่วยเป็นใบ', U.admin, `public.receive_stock(${sack}, null, null, 'ร้านกระสอบ SK', 25)`, /ใบที่รับ/)
    await reject('รับกระสอบไม่ใส่ราคาบอกราคาต่อใบ', U.admin, `public.receive_stock(${sack}, 5, null, 'ร้านกระสอบ SK', null)`, /ใส่ราคาต่อใบ/)

    const job = await call(U.admin, `public.receive_job(p_confirmation_no => 'SC-SK-1', p_customer_name => 'ลูกค้า SK', p_job_name => 'เสื้อทีม',
      p_product_type_code => 'tshirt', p_qty => 20, p_unit => 'ตัว', p_due_date => current_date + 30, p_route_code => 'plain',
      p_confirmation_pdf_path => null, p_spare_qty => 0, p_confirmation_rev => 0, p_spec => '{}'::jsonb, p_needs_sample => false)::text`)
    await pass('ฝ่ายผลิตเบิกกระสอบ 3 ใบให้งาน', U.prod, `public.issue_stock(${sack}, 3, '${job}')`)
    await reject('เบิกกระสอบเป็นทศนิยมไม่ได้', U.prod, `public.issue_stock(${sack}, 1.5, null, 'แพ็คงาน')`, /จำนวนเต็ม/)
    ok('ประวัติงานบอกหน่วยเป็นใบ', await val(`select payload->>'unit' from public.events where job_id = $1 and type = 'stock_issued'`, [job]) === 'ใบ')
    const usage = (await rows(U.manager, `select unit, qty::float8 as qty, unit_cost::float8 as unit_cost, cost::float8 as cost
      from public.stock_usage(p_job => '${job}')`))[0]
    ok('ใช้ต่องานคิดต้นทุนกระสอบต่อใบ', usage?.unit === 'ใบ' && usage?.qty === 3 && usage?.unit_cost === 25 && usage?.cost === 75,
      JSON.stringify(usage))

    await pass('ตั้งจุดสั่งซื้อกระสอบ 10 ใบ', U.admin, `public.save_stock_item(${sack}, 'sack', 'ถุงกระสอบ SK', '55×94 ซม.', null, 10)`)
    await pass('เบิกกระสอบจนต่ำกว่าจุดสั่งซื้อ', U.prod, `public.issue_stock(${sack}, 3, null, 'แพ็คงาน')`)
    ok('แจ้งเตือนใกล้หมดบอกหน่วยเป็นใบ', /เหลือ 9 ใบ · จุดสั่งซื้อ 10 ใบ/.test(
      await val(`select body from public.inbox_messages where kind = 'stock_low' and title like '%ถุงกระสอบ SK%' order by id desc limit 1`) ?? ''))
  } finally {
    await db.exec('rollback')
  }
}
