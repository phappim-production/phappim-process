import { readFileSync } from 'node:fs'

export async function stockKindsTests({ db, ok }) {
  const file = '20261231150000_stock_kinds.sql'
  // ไฟล์รุ่นหลังเพิ่มช่องรหัสคำขอให้คำสั่งสต็อก · รันไฟล์เดิมซ้ำจะได้ 2 แบบชนกัน
  await db.exec('drop function if exists public.receive_stock(bigint, numeric, int, text, numeric, text, uuid)')
  try { await db.exec(readFileSync(new URL(`../migrations/${file}`, import.meta.url), 'utf8')); ok(`รันซ้ำบนฐานที่ลงแล้วได้: ${file}`, true) }
  catch (e) { ok(`รันซ้ำบนฐานที่ลงแล้วได้: ${file}`, false, e.message.split('\n')[0]) }
  const U = {
    admin: '00000000-0000-0000-0000-00000000cc01', prod: '00000000-0000-0000-0000-00000000cc02',
    qc: '00000000-0000-0000-0000-00000000cc03', manager: '00000000-0000-0000-0000-00000000cc04', staff: '00000000-0000-0000-0000-00000000cc05',
  }
  const val = async (sql, args = []) => Object.values((await db.query(sql, args)).rows[0] ?? {})[0]
  let sp = 0
  const call = async (uid, sql) => {
    const name = 'kd' + (++sp)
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
    const name = 'kdr' + (++sp)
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
      insert into auth.users values ('${U.admin}','kd-admin@test'),('${U.prod}','kd-prod@test'),('${U.qc}','kd-qc@test'),('${U.manager}','kd-mgr@test'),('${U.staff}','kd-staff@test');
      insert into public.profiles (user_id,name,role,active) values ('${U.admin}','แอดมิน KD','admin',true),('${U.prod}','ฝ่ายผลิต KD','production',true),
        ('${U.qc}','QC KD','qc',true),('${U.manager}','ผู้บริหาร KD','manager',true),('${U.staff}','พนักงาน KD','staff',true);
    `)

    const builtIn = await rows(U.qc, `select code, unit, pack_unit, whole from public.stock_kinds where built_in order by sort`)
    ok('ชนิดตั้งต้น 4 ชนิดหน่วยเดิม · QC อ่านได้', JSON.stringify(builtIn) === JSON.stringify([
      { code: 'fabric', unit: 'หลา', pack_unit: null, whole: false }, { code: 'paper', unit: 'เมตร', pack_unit: 'ม้วน', whole: false },
      { code: 'bag', unit: 'ใบ', pack_unit: 'แพ็ค', whole: true }, { code: 'sack', unit: 'ใบ', pack_unit: null, whole: true },
    ]), JSON.stringify(builtIn))

    const ink = await pass('แอดมินเพิ่มชนิด หมึก นับเป็นขวด', U.admin, `public.save_stock_kind(null, 'หมึก KD', 'ขวด', null, true, 'สี')`)
    ok('ชนิดใหม่ได้รหัสจากระบบ', /^k\d+$/.test(ink ?? ''), ink)
    await reject('ฝ่ายผลิตเพิ่มชนิดไม่ได้', U.prod, `public.save_stock_kind(null, 'กาว KD', 'หลอด')`, /บทบาทของคุณ \(production\)/)
    await reject('ชนิดไม่ใส่ชื่อบอกตัวอย่าง', U.admin, `public.save_stock_kind(null, ' ', 'ขวด')`, /ใส่ชื่อชนิดของ เช่น/)
    await reject('ชนิดไม่ใส่หน่วยบอกตัวอย่าง', U.admin, `public.save_stock_kind(null, 'กาว KD', '')`, /ใส่หน่วยที่นับ เช่น/)
    await reject('หน่วยรับเข้าซ้ำหน่วยนับบอกให้เว้นว่าง', U.admin, `public.save_stock_kind(null, 'กาว KD', 'หลอด', 'หลอด')`, /เว้นช่องนี้ว่าง/)
    await reject('ชื่อชนิดซ้ำชนิดตั้งต้นไม่ได้', U.admin, `public.save_stock_kind(null, 'ผ้า', 'ม้วน')`, /มีชนิด "ผ้า" แล้ว/)
    await reject('ชนิดตั้งต้นแก้ไม่ได้', U.admin, `public.save_stock_kind('fabric', 'ผ้าใหม่', 'เมตร')`, /ชนิดตั้งต้นของระบบ \(ผ้า\) แก้ไม่ได้/)
    await reject('ชนิดที่ไม่มีในระบบบอกชนิดที่เลือกได้', U.admin, `public.save_stock_item(null, 'box', 'กล่อง KD')`, /เลือกชนิดของ: ผ้า · กระดาษ · ถุงแพ็ค · กระสอบ · หมึก KD/)

    const black = await pass('เพิ่มรายการในชนิดใหม่', U.prod, `public.save_stock_item(null, '${ink}', 'หมึกซับลิเมชั่น KD', 'ดำ', 99, 2)`)
    ok('ชนิดไม่มีแพ็คไม่เก็บจำนวนต่อแพ็ค', await val('select roll_m from public.stock_items where id = $1', [black]) === null)
    await reject('ไม่ใส่ชื่อรายการบอกชื่อชนิด', U.prod, `public.save_stock_item(null, '${ink}', ' ')`, /ใส่ชื่อหมึก KD/)
    await pass('นับหมึก 5 ขวด', U.qc, `public.count_stock(${black}, 5)`)
    await reject('นับหมึกเป็นทศนิยมบอกหน่วยของชนิด', U.qc, `public.count_stock(${black}, 2.5)`, /ยอดที่นับได้ต้องเป็นจำนวนเต็ม \(นับเป็นขวด\)/)
    await reject('รับหมึกเป็นแพ็คไม่ได้', U.admin, `public.receive_stock(${black}, null, 1, 'ร้านหมึก', 300)`, /หมึก KDรับเป็นขวด ไม่ใช่แพ็ค/)
    await reject('แอดมินรับหมึกไม่ใส่ราคาบอกราคาต่อขวด', U.admin, `public.receive_stock(${black}, 2, null, 'ร้านหมึก', null)`, /ใส่ราคาต่อขวด/)
    await pass('ฝ่ายผลิตเบิกหมึก 4 ขวด', U.prod, `public.issue_stock(${black}, 4, null, 'เติมเครื่อง')`)
    ok('แจ้งเตือนใกล้หมดบอกหน่วยขวด', /เหลือ 1 ขวด · จุดสั่งซื้อ 2 ขวด/.test(
      await val(`select body from public.inbox_messages where kind = 'stock_low' and title like '%หมึกซับลิเมชั่น KD%' order by id desc limit 1`) ?? ''))

    const tape = await pass('เพิ่มชนิดที่รับเป็นลัง นับเป็นม้วน', U.admin, `public.save_stock_kind(null, 'เทปกาว KD', 'ม้วน', 'ลัง', true)`)
    await reject('รายการในชนิดที่มีลังต้องใส่ม้วนต่อลัง', U.admin, `public.save_stock_item(null, '${tape}', 'เทปใส KD', '2 นิ้ว')`, /ม้วนต่อลัง/)
    await reject('ม้วนต่อลังเป็นทศนิยมไม่ได้', U.admin, `public.save_stock_item(null, '${tape}', 'เทปใส KD', '2 นิ้ว', 7.5)`, /จำนวนม้วนต่อลังต้องเป็นจำนวนเต็ม/)
    const clear = await pass('เพิ่มเทปใส 72 ม้วนต่อลัง', U.admin, `public.save_stock_item(null, '${tape}', 'เทปใส KD', '2 นิ้ว', 72)`)
    await pass('รับเทป 2 ลัง ลังละ 500 บาท', U.admin, `public.receive_stock(${clear}, null, 2, 'ร้านเทป KD', 500)`)
    ok('รับ 2 ลังได้ 144 ม้วน', await onHand(clear) === 144)
    await reject('รับเทปไม่ใส่จำนวนลังบอกหน่วยลัง', U.admin, `public.receive_stock(${clear}, 10, null, 'ร้านเทป KD', 500)`, /ใส่จำนวนลังที่รับ/)

    await reject('ชนิดที่มีรายการแล้วเปลี่ยนหน่วยไม่ได้', U.admin, `public.save_stock_kind('${tape}', 'เทปกาว KD', 'ชิ้น', 'ลัง', true)`, /เปลี่ยนหน่วยไม่ได้/)
    await pass('ชนิดที่มีรายการแล้วเปลี่ยนชื่อได้', U.admin, `public.save_stock_kind('${tape}', 'เทป KD', 'ม้วน', 'ลัง', true, 'หน้ากว้าง')`)
    await reject('ปิดชนิดที่ยังมีรายการเปิดใช้ไม่ได้', U.admin, `public.save_stock_kind('${ink}', 'หมึก KD', 'ขวด', null, true, 'สี', false)`, /ปิดใช้ทุกรายการก่อน/)
    await pass('นับหมึกเป็น 0 แล้วปิดรายการ', U.admin, `public.count_stock(${black}, 0)`)
    await pass('ปิดรายการหมึก', U.admin, `public.save_stock_item(${black}, '${ink}', 'หมึกซับลิเมชั่น KD', 'ดำ', null, 2, false)`)
    await pass('ปิดชนิดหมึกได้เมื่อไม่มีรายการเปิดใช้', U.admin, `public.save_stock_kind('${ink}', 'หมึก KD', 'ขวด', null, true, 'สี', false)`)
    await reject('เพิ่มรายการในชนิดที่ปิดแล้วไม่ได้', U.prod, `public.save_stock_item(null, '${ink}', 'หมึกแดง KD', 'แดง')`, /ชนิด "หมึก KD" ปิดใช้แล้ว/)
    try { await rows(U.admin, `insert into public.stock_kinds (code, name, unit) values ('xx', 'ตรง', 'ชิ้น')`); ok('ใส่ชนิดลงตารางตรงไม่ได้', false, 'ควรถูกปฏิเสธแต่ผ่าน') }
    catch (e) { ok('ใส่ชนิดลงตารางตรงไม่ได้', /permission denied/.test(e.message), e.message.split('\n')[0]) }

    const fabric = await call(U.admin, `public.save_stock_item(null, 'fabric', 'ไหมอิตาลี KD', 'ขาว')`)
    await call(U.admin, `public.count_stock(${fabric}, 100)`)
    const prodRecv = await pass('ฝ่ายผลิตรับผ้าเข้าโดยไม่ใส่ร้านและราคา', U.prod, `public.receive_stock(${fabric}, 50, null, null, null)`)
    ok('รับเข้ายังไม่มีราคา', await val('select count(*)::int from public.stock_costs where move_id = $1', [prodRecv]) === 0 && await onHand(fabric) === 150)
    await reject('ฝ่ายผลิตใส่ราคาไม่ได้', U.prod, `public.receive_stock(${fabric}, 5, null, 'ร้านผ้า', 80)`, /ราคาให้แอดมินใส่ทีหลัง/)
    const qcRecv = await pass('QC รับของเข้าได้ ใส่ร้านได้', U.qc, `public.receive_stock(${fabric}, 10, null, 'ร้านผ้า KD', null)`)
    await reject('พนักงานสถานีรับของไม่ได้', U.staff, `public.receive_stock(${fabric}, 1, null, null, null)`, /บทบาทของคุณ \(staff\)/)

    const unpriced = (await rows(U.admin, 'select move_id from public.stock_unpriced()')).map(r => Number(r.move_id))
    ok('รายการรอใส่ราคามีของที่ฝ่ายผลิต/QC รับ', unpriced.includes(Number(prodRecv)) && unpriced.includes(Number(qcRecv)), JSON.stringify(unpriced))
    ok('ฝ่ายผลิตเห็นรายการรอใส่ราคาเพื่อยกเลิกเองได้', (await rows(U.prod, 'select move_id from public.stock_unpriced()')).some(r => Number(r.move_id) === Number(prodRecv)))
    await reject('พนักงานสถานีดูรายการรอใส่ราคาไม่ได้', U.staff, `(select count(*) from public.stock_unpriced())`, /บทบาทของคุณ \(staff\)/)
    await reject('ฝ่ายผลิตใส่ราคาทีหลังไม่ได้', U.prod, `public.set_stock_cost(${prodRecv}, 80, 'ร้านผ้า')`, /บทบาทของคุณ \(production\)/)
    await reject('ใส่ราคาทีหลังต้องใส่ร้านถ้าตอนรับไม่ได้ใส่', U.admin, `public.set_stock_cost(${prodRecv}, 80)`, /ใส่ชื่อร้านที่ซื้อ/)
    await reject('ใส่ราคาทีหลังต้องใส่ราคา', U.admin, `public.set_stock_cost(${prodRecv}, null, 'ร้านผ้า KD')`, /ใส่ราคาต่อหลา/)
    await pass('แอดมินใส่ราคา 80 + ร้านทีหลัง', U.admin, `public.set_stock_cost(${prodRecv}, 80, 'ร้านผ้า KD')`)
    const cost = (await db.query('select unit_price::float8 p, supplier_id, priced_by from public.stock_costs where move_id = $1', [prodRecv])).rows[0]
    ok('ราคาเก็บร้านและคนใส่ราคา', cost?.p === 80 && cost?.supplier_id !== null && cost?.priced_by === U.admin, JSON.stringify(cost))
    await pass('รับที่มีร้านแล้วใส่แค่ราคา', U.admin, `public.set_stock_cost(${qcRecv}, 110)`)
    ok('ร้านที่ QC ใส่ไม่ถูกเก็บซ้ำในราคา', await val('select supplier_id from public.stock_costs where move_id = $1', [qcRecv]) === null)
    await reject('ใส่ราคาซ้ำไม่ได้', U.admin, `public.set_stock_cost(${prodRecv}, 90, 'ร้านผ้า KD')`, /มีราคาแล้ว/)
    await reject('ใส่ราคาให้รายการที่ไม่ใช่รับเข้าไม่ได้', U.admin,
      `public.set_stock_cost((select id from public.stock_moves where item_id = ${fabric} and type = 'count' limit 1), 80, 'ร้าน')`, /เฉพาะรายการรับเข้า/)
    ok('รายการรอใส่ราคาหายเมื่อใส่แล้ว', !(await rows(U.manager, 'select move_id from public.stock_unpriced()')).some(r => [Number(prodRecv), Number(qcRecv)].includes(Number(r.move_id))))

    await reject('ฝ่ายผลิตยกเลิกรับเข้าที่มีราคาแล้วไม่ได้', U.prod, `public.void_stock_move(${prodRecv}, 'รับผิด')`, /แอดมินใส่ราคารายการนี้แล้ว/)
    const wrong = await call(U.prod, `public.receive_stock(${fabric}, 7, null, null, null)`)
    await pass('ฝ่ายผลิตยกเลิกรับเข้าที่ยังไม่มีราคาได้', U.prod, `public.void_stock_move(${wrong}, 'ใส่จำนวนผิด')`)
    await reject('ใส่ราคาให้รับเข้าที่ยกเลิกแล้วไม่ได้', U.admin, `public.set_stock_cost(${wrong}, 80, 'ร้าน')`, /ถูกยกเลิกแล้ว/)

    await reject('สั่งของต้องใส่วันที่คาดว่าถึง', U.admin, `public.mark_stock_ordered(${clear}, null)`, /ใส่วันที่คาดว่าของจะถึง/)
    await reject('วันที่คาดว่าถึงย้อนหลังไม่ได้', U.admin, `public.mark_stock_ordered(${clear}, current_date - 3)`, /วันนี้ถึงภายใน 1 ปี/)
    await reject('ฝ่ายผลิตบันทึกสั่งของไม่ได้', U.prod, `public.mark_stock_ordered(${clear}, current_date + 3)`, /บทบาทของคุณ \(production\)/)
    await pass('แอดมินบันทึกว่าสั่งแล้ว ถึงอีก 3 วัน', U.admin, `public.mark_stock_ordered(${clear}, current_date + 3, 'สั่งร้านเทป KD')`)
    const ord = (await rows(U.prod, `select ordered_at is not null o, (order_eta - current_date) d, order_note n from public.stock_items where id = ${clear}`))[0]
    ok('ฝ่ายผลิตเห็นว่าสั่งแล้วรอของ', ord?.o === true && ord?.d === 3 && ord?.n === 'สั่งร้านเทป KD', JSON.stringify(ord))
    await pass('รับของเข้าแล้วสถานะสั่งแล้วหายเอง', U.prod, `public.receive_stock(${clear}, null, 1, null, null)`)
    ok('สถานะสั่งแล้วล้างหลังรับเข้า', await val('select ordered_at from public.stock_items where id = $1', [clear]) === null)
    await reject('ยกเลิกสั่งของที่ไม่ได้สั่งไม่ได้', U.admin, `public.cancel_stock_order(${clear})`, /ไม่ได้บันทึกว่าสั่งแล้ว/)
    await call(U.admin, `public.mark_stock_ordered(${clear}, current_date)`)
    await pass('แอดมินยกเลิกสถานะสั่งแล้วได้', U.admin, `public.cancel_stock_order(${clear})`)

    const paper = await call(U.admin, `public.save_stock_item(null, 'paper', 'กระดาษส่วนต่าง KD', '64 นิ้ว', 100)`)
    await call(U.admin, `public.receive_stock(${paper}, null, 2, 'ร้านกระดาษ KD', 1000)`)
    await call(U.prod, `public.issue_stock(${paper}, 50, null, 'ทดสอบเครื่อง')`)
    await call(U.prod, `public.count_stock(${paper}, 140)`)
    await call(U.prod, `public.count_stock(${paper}, 142)`)
    const sack = await call(U.admin, `public.save_stock_item(null, 'sack', 'กระสอบตั้งต้น KD', '55×94 ซม.')`)
    await call(U.admin, `public.count_stock(${sack}, 10)`)
    const diff = await rows(U.manager, `select item_id, month = date_trunc('month', now() at time zone 'Asia/Bangkok')::date as this_month, counts, unit,
      lost::float8 lost, found::float8 found, unit_cost::float8 unit_cost, lost_cost::float8 lost_cost
      from public.stock_count_diff(current_date - 1, current_date + 1)`)
    const p = diff.find(r => Number(r.item_id) === Number(paper))
    ok('ส่วนต่างตอนนับ: หาย 10 เมตร เจอ 2 เมตร ต้นทุน 10 บาท/เมตร', p?.this_month && p.counts === 2 && p.unit === 'เมตร' && p.lost === 10 && p.found === 2
      && p.unit_cost === 10 && p.lost_cost === 100, JSON.stringify(p))
    ok('นับครั้งแรก (ยอดตั้งต้น) ไม่เป็นส่วนต่าง', !diff.some(r => Number(r.item_id) === Number(sack)))
    ok('ผ้าที่นับตั้งต้นครั้งเดียวไม่ขึ้น · หมึกที่นับลดเป็น 0 ขึ้นแต่ไม่มีราคา',
      !diff.some(r => Number(r.item_id) === Number(fabric)) && diff.find(r => Number(r.item_id) === Number(black))?.lost_cost === null)
    await reject('ฝ่ายผลิตดูรายงานส่วนต่างไม่ได้', U.prod, `(select count(*) from public.stock_count_diff(current_date, current_date))`, /บทบาทของคุณ \(production\)/)
    await reject('รายงานส่วนต่างวันที่สลับบอกให้แก้', U.admin, `(select count(*) from public.stock_count_diff(current_date, current_date - 1))`, /ไม่ก่อนวันเริ่ม/)

    const usage = await rows(U.manager, `select unit_cost::float8 c from public.stock_usage(current_date - 1, current_date + 1) where item_id = ${fabric}`)
    ok('ต้นทุนเฉลี่ยใช้ราคาที่ใส่ทีหลัง (ยังไม่มีการเบิกผ้าให้งาน)', usage.length === 0)
    const avg = await val(`select per_unit::float8 from private.stock_avg_cost() where item_id = ${fabric}`)
    ok('ต้นทุนเฉลี่ยผ้า = (50×80 + 10×110) ÷ 60 = 85', avg === 85, String(avg))
  } finally {
    await db.exec('rollback')
  }
}
