// สต็อกเฟส 3: ถุงแพ็ค (ใบ · รับเป็นแพ็ค · จำนวนเต็ม) · คืนของตามรายการเบิก · รายงานใช้ต่องาน + ต้นทุนเฉลี่ยถ่วงน้ำหนัก
import { readFileSync } from 'node:fs'

export async function stockPhase3Tests({ db, ok }) {
  const file = '20261226000000_stock_phase3.sql'
  // ไฟล์รุ่นหลังเพิ่มช่องรหัสคำขอให้คำสั่งสต็อก · รันไฟล์เดิมซ้ำจะได้ 2 แบบชนกัน
  await db.exec('drop function if exists public.issue_stock(bigint, numeric, uuid, text, text, uuid), public.return_stock(bigint, numeric, text, uuid), public.receive_stock(bigint, numeric, int, text, numeric, text, uuid)')
  try { await db.exec(readFileSync(new URL(`../migrations/${file}`, import.meta.url), 'utf8')); ok(`รันซ้ำบนฐานที่ลงแล้วได้: ${file}`, true) }
  catch (e) { ok(`รันซ้ำบนฐานที่ลงแล้วได้: ${file}`, false, e.message.split('\n')[0]) }
  const U = {
    owner: '00000000-0000-0000-0000-00000000c901', admin: '00000000-0000-0000-0000-00000000c902',
    prod: '00000000-0000-0000-0000-00000000c903', sup: '00000000-0000-0000-0000-00000000c904',
    mgr: '00000000-0000-0000-0000-00000000c905',
  }
  const val = async (sql, args = []) => Object.values((await db.query(sql, args)).rows[0] ?? {})[0]
  let sp = 0
  const call = async (uid, sql) => {
    const name = 's3' + (++sp)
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
    const name = 's3r' + (++sp)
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
      insert into auth.users values ('${U.owner}','s3-owner@test'),('${U.admin}','s3-admin@test'),('${U.prod}','s3-prod@test'),
        ('${U.sup}','s3-sup@test'),('${U.mgr}','s3-mgr@test');
      insert into public.profiles (user_id,name,role,active) values ('${U.owner}','เจ้าของ ส3','owner',true),('${U.admin}','แอดมิน ส3','admin',true),
        ('${U.prod}','ฝ่ายผลิต ส3','production',true),('${U.sup}','หัวหน้า ส3','supervisor',true),('${U.mgr}','ผู้บริหาร ส3','manager',true);
      update public.production_settings set materials_check = false;
    `)
    ok('stock_apply มีแบบเดียว (10 อาร์กิวเมนต์)', await val(`select count(*)::int from pg_proc where proname = 'stock_apply'`) === 1)

    await reject('ถุงไม่ใส่ใบต่อแพ็ค ถูกปฏิเสธ', U.admin, `public.save_stock_item(null, 'bag', 'ถุงแพ็ค 1:1', '17×25 ซม.')`, /ใบต่อแพ็ค/)
    await reject('ใบต่อแพ็คเป็นทศนิยม ถูกปฏิเสธ', U.admin, `public.save_stock_item(null, 'bag', 'ถุงแพ็ค 1:1', '17×25 ซม.', 100.5, 100)`, /จำนวนเต็ม/)
    await reject('จุดสั่งซื้อถุงเป็นทศนิยม ถูกปฏิเสธ', U.admin, `public.save_stock_item(null, 'bag', 'ถุงแพ็ค 1:1', '17×25 ซม.', 100, 50.5)`, /จุดสั่งซื้อของถุงต้องเป็นจำนวนเต็ม/)
    const bag = await pass('แอดมินเพิ่มถุงแพ็ค 1:1 17×25 ซม. แพ็คละ 100 ใบ จุดสั่งซื้อ 100', U.admin, `public.save_stock_item(null, 'bag', 'ถุงแพ็ค 1:1', '17×25 ซม.', 100, 100)`)
    await pass('ขนาดอื่นชื่อเดียวกันเพิ่มได้', U.admin, `public.save_stock_item(null, 'bag', 'ถุงแพ็ค 1:1', '25×35 ซม.', 100, 100)`)
    await reject('รับถุงไม่ใส่จำนวนแพ็ค ถูกปฏิเสธ', U.admin, `public.receive_stock(${bag}, 200, null, 'ร้านถุง', 150)`, /ใส่จำนวนแพ็คที่รับ/)
    await reject('รับถุงไม่ใส่ราคา บอกว่าราคาต่อแพ็ค', U.admin, `public.receive_stock(${bag}, null, 2, 'ร้านถุง', null)`, /ใส่ราคาต่อแพ็ค/)
    const recvBag = await pass('รับถุง 3 แพ็ค ราคาแพ็คละ 150', U.admin, `public.receive_stock(${bag}, null, 3, 'ร้านถุง', 150)`)
    ok('ถุงเหลือ 300 ใบ · จำ 3 แพ็ค', await onHand(bag) === 300 && await val('select rolls from public.stock_moves where id = $1', [recvBag]) === 3)
    await reject('นับถุงเป็นทศนิยม ถูกปฏิเสธ', U.prod, `public.count_stock(${bag}, 299.5)`, /ยอดที่นับได้ของถุงต้องเป็นจำนวนเต็ม/)
    await reject('เบิกถุงเป็นทศนิยม ถูกปฏิเสธ', U.prod, `public.issue_stock(${bag}, 1.5, null, 'แพ็คงาน')`, /จำนวนที่เบิกของถุงต้องเป็นจำนวนเต็ม/)
    await pass('เบิกถุง 40 ใบ', U.prod, `public.issue_stock(${bag}, 40, null, 'แพ็คงาน')`)
    ok('ถุงเหลือ 260', await onHand(bag) === 260)

    const fabric = await call(U.admin, `public.save_stock_item(null, 'fabric', 'ไมโครเรียบ', 'ขาว ส3', null, 0)`)
    await call(U.admin, `public.receive_stock(${fabric}, 100, null, 'ร้านผ้า ส3', 80)`)
    await call(U.admin, `public.receive_stock(${fabric}, 100, null, 'ร้านผ้า ส3', 100)`)
    const wrong = await call(U.admin, `public.receive_stock(${fabric}, 50, null, 'ร้านผ้า ส3', 1000)`)
    await call(U.admin, `public.void_stock_move(${wrong}, 'ราคาผิด')`)
    const paper = await call(U.admin, `public.save_stock_item(null, 'paper', 'กระดาษซับ ส3', '', 100, 0)`)
    await call(U.admin, `public.receive_stock(${paper}, null, 2, 'ร้านกระดาษ ส3', 2500)`)
    const job = await call(U.admin, `public.receive_job(p_confirmation_no => 'SC-S3-1', p_customer_name => 'ลูกค้าส3', p_job_name => 'เสื้อทีม',
      p_product_type_code => 'tshirt', p_qty => 50, p_unit => 'ตัว', p_due_date => current_date + 30, p_route_code => 'plain',
      p_confirmation_pdf_path => null, p_spare_qty => 0, p_confirmation_rev => 0, p_spec => '{}'::jsonb, p_needs_sample => false)::text`)
    const issued = await pass('ฝ่ายผลิตเบิกผ้า 30 หลาให้งาน', U.prod, `public.issue_stock(${fabric}, 30, '${job}')`)
    await call(U.prod, `public.issue_stock(${paper}, 50, '${job}')`)
    const bagIssue = await call(U.prod, `public.issue_stock(${bag}, 100, '${job}')`)

    await reject('แอดมินคืนของไม่ได้ (ฝ่ายผลิตเป็นคนตัดสต็อก)', U.admin, `public.return_stock(${issued}, 5)`, /ทำขั้นนี้ไม่ได้/)
    await reject('คืนจากรายการที่ไม่ใช่การเบิก ถูกปฏิเสธ', U.prod, `public.return_stock(${recvBag}, 5)`, /คืนของได้เฉพาะรายการเบิก/)
    await reject('คืนเกินที่เบิก ถูกปฏิเสธ (บอกยอดเบิก)', U.prod, `public.return_stock(${issued}, 31)`, /คืนได้ไม่เกิน 30 หลา \(เบิก 30 · คืนแล้ว 0\)/)
    await reject('คืนถุงเป็นทศนิยม ถูกปฏิเสธ', U.prod, `public.return_stock(${bagIssue}, 2.5)`, /จำนวนที่คืนของถุงต้องเป็นจำนวนเต็ม/)
    const back = await pass('ฝ่ายผลิตคืนผ้าที่เหลือ 10 หลา', U.prod, `public.return_stock(${issued}, 10, 'ใช้ไม่หมด')`)
    ok('คืนแล้วยอดผ้ากลับ (250 − 50 ยกเลิก − 30 + 10 = 180)', await onHand(fabric) === 180)
    ok('รายการคืนผูกกับรายการเบิก + งาน', await val('select (return_of = $1 and job_id::text = $2)::text from public.stock_moves where id = $3', [issued, job, back]) === 'true')
    ok('ประวัติงานบันทึกการคืน', await val(`select payload->>'qty' from public.events where job_id = $1 and type = 'stock_returned'`, [job]) === '10')
    await reject('คืนซ้ำเกินที่เหลือ ถูกปฏิเสธ', U.prod, `public.return_stock(${issued}, 21)`, /คืนได้ไม่เกิน 20 หลา \(เบิก 30 · คืนแล้ว 10\)/)
    await reject('ยกเลิกการเบิกที่มีการคืนแล้ว ถูกปฏิเสธ (ไม่งั้นยอดกลับซ้ำ)', U.prod, `public.void_stock_move(${issued}, 'ผิด')`, /ยกเลิกรายการคืนก่อน/)
    const issuedEvent = await val(`select id from public.events where job_id = $1 and type = 'stock_returned' limit 1`, [job])
    await reject('แจ้งว่ากดผิดที่รายการคืน ถูกปฏิเสธ', U.owner, `public.correct_event('${job}', ${issuedEvent}, 'ผิด')`, /แก้ที่หน้าสต็อก/)

    const report = async (uid, args) => (await rows(uid, `select item, unit, qty::float8 qty, unit_cost::float8 unit_cost, cost::float8 cost from public.stock_usage(${args}) order by item`))
    await reject('ฝ่ายผลิตดูรายงานต้นทุนไม่ได้', U.prod, `(select count(*) from public.stock_usage(null, null, '${job}'))`, /ทำขั้นนี้ไม่ได้/)
    await reject('ไม่เลือกช่วงวันที่ ถูกปฏิเสธ', U.mgr, `(select count(*) from public.stock_usage(null, null, null))`, /เลือกช่วงวันที่/)
    const r1 = await report(U.mgr, `null, null, '${job}'`)
    const f = r1.find(r => r.item === 'ไมโครเรียบ · ขาว ส3'), pp = r1.find(r => r.item === 'กระดาษซับ ส3'), bg = r1.find(r => r.item === 'ถุงแพ็ค 1:1 · 17×25 ซม.')
    ok('ผ้า: ใช้สุทธิ 20 หลา (เบิก 30 คืน 10)', f?.qty === 20, JSON.stringify(f))
    ok('ผ้า: ต้นทุนเฉลี่ย 90 บาท/หลา (100@80 + 100@100 · ไม่นับรับเข้าที่ยกเลิก) · รวม 1,800', f?.unit_cost === 90 && f?.cost === 1800, JSON.stringify(f))
    ok('กระดาษ: 2 ม้วน@2500 ม้วนละ 100 ม. = 25 บาท/เมตร · ใช้ 50 = 1,250', pp?.unit_cost === 25 && pp?.cost === 1250 && pp?.unit === 'เมตร', JSON.stringify(pp))
    ok('ถุง: แพ็คละ 150 / 100 ใบ = 1.5 บาท/ใบ · ใช้ 100 = 150', bg?.unit_cost === 1.5 && bg?.cost === 150 && bg?.unit === 'ใบ', JSON.stringify(bg))
    ok('แอดมินดูรายงานได้ (ช่วงวันที่วันนี้)', (await report(U.admin, `(now() at time zone 'Asia/Bangkok')::date, (now() at time zone 'Asia/Bangkok')::date, null`)).length === 3)
    ok('ช่วงวันที่ที่ไม่มีรายการ = ว่าง', (await report(U.owner, `(now() at time zone 'Asia/Bangkok')::date - 30, (now() at time zone 'Asia/Bangkok')::date - 1, null`)).length === 0)

    await pass('ฝ่ายผลิตยกเลิกรายการคืน', U.prod, `public.void_stock_move(${back}, 'คืนผิด')`)
    ok('ยกเลิกการคืนแล้วยอดผ้าลดกลับ 170', await onHand(fabric) === 170)
    ok('ประวัติงานบันทึกยกเลิกการคืน', await val(`select count(*)::int from public.events where job_id = $1 and type = 'stock_return_voided'`, [job]) === 1)
    ok('ใช้สุทธิกลับเป็น 30', (await report(U.mgr, `null, null, '${job}'`)).find(r => r.item === 'ไมโครเรียบ · ขาว ส3')?.qty === 30)
    await pass('ยกเลิกการเบิกได้หลังยกเลิกรายการคืนแล้ว', U.prod, `public.void_stock_move(${issued}, 'ผิดงาน')`)
    await reject('คืนจากรายการเบิกที่ยกเลิกแล้ว ถูกปฏิเสธ', U.prod, `public.return_stock(${issued}, 1)`, /ถูกยกเลิกแล้ว คืนของไม่ได้/)
    ok('ยอดคงเหลือ = ผลรวมสมุดรายการ ทุกรายการ', await val(`select bool_and(i.on_hand = coalesce((select sum(m.qty) from public.stock_moves m where m.item_id = i.id), 0)) from public.stock_items i`) === true)
  } finally {
    await db.exec('rollback')
  }
}
