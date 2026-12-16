// สต็อกวัตถุดิบ: รายการ · นับ · รับเข้า (ร้าน + ราคา) · เบิก (เลขงานหรือเหตุผล) · ยกเลิกรายการ · สิทธิ์ · แจ้งเตือนใกล้หมด
import { readFileSync } from 'node:fs'

export async function stockTests({ db, ok }) {
  const file = '20261222000000_stock.sql'
  // เฟส 3 เปลี่ยน stock_apply เป็น 10 อาร์กิวเมนต์ · รันไฟล์เฟส 1 ซ้ำจะได้ 2 แบบชนกัน
  await db.exec('drop function if exists private.stock_apply(public.stock_items, text, numeric, int, uuid, text, bigint, text, bigint, bigint)')
  // ไฟล์รุ่นหลังเพิ่มช่องรหัสคำขอให้ 2 คำสั่งนี้ · รันไฟล์เฟส 1 ซ้ำจะได้ 2 แบบชนกัน
  await db.exec(`drop function if exists public.receive_stock(bigint, numeric, int, text, numeric, text, uuid);
    drop function if exists public.issue_stock(bigint, numeric, uuid, text, text, uuid)`)
  // ไฟล์เฟส 1 ตั้งรายการชนิดข้อความแจ้งเตือนชุดเก่า · ลบชนิดที่เพิ่มทีหลังก่อนรันซ้ำ
  await db.exec("delete from public.inbox_messages where kind = 'job_plan'")
  try { await db.exec(readFileSync(new URL(`../migrations/${file}`, import.meta.url), 'utf8')); ok(`รันซ้ำบนฐานที่ลงแล้วได้: ${file}`, true) }
  catch (e) { ok(`รันซ้ำบนฐานที่ลงแล้วได้: ${file}`, false, e.message.split('\n')[0]) }
  const U = {
    owner: '00000000-0000-0000-0000-00000000c701', admin: '00000000-0000-0000-0000-00000000c702',
    prod: '00000000-0000-0000-0000-00000000c703', sup: '00000000-0000-0000-0000-00000000c704',
    mgr: '00000000-0000-0000-0000-00000000c705', staff: '00000000-0000-0000-0000-00000000c706',
    qc: '00000000-0000-0000-0000-00000000c707', off: '00000000-0000-0000-0000-00000000c708',
  }
  const val = async (sql, args = []) => Object.values((await db.query(sql, args)).rows[0] ?? {})[0]
  let sp = 0
  const call = async (uid, sql) => {
    const name = 'st' + (++sp)
    await db.exec(`savepoint ${name}; set role ${uid ? 'authenticated' : 'anon'}; select set_config('request.jwt.claim.sub', '${uid ?? ''}', true)`)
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
    await db.exec(`savepoint rd; set role authenticated; select set_config('request.jwt.claim.sub', '${uid}', true)`)
    try { return (await db.query(sql)).rows } finally { await db.exec('rollback to savepoint rd; reset role') }
  }
  const pass = async (name, uid, sql) => { try { const v = await call(uid, sql); ok(name, true); return v } catch (e) { ok(name, false, e.message.split('\n')[0]); return null } }
  const reject = async (name, uid, sql, re) => {
    try { await call(uid, sql); ok(name, false, 'ควรถูกปฏิเสธแต่ผ่าน') } catch (e) { ok(name, re.test(e.message), e.message.split('\n')[0]) }
  }
  const onHand = id => val('select on_hand::text from public.stock_items where id = $1', [id])

  await db.exec('begin')
  try {
    await db.exec(`
      insert into auth.users values ('${U.owner}','st-owner@test'),('${U.admin}','st-admin@test'),('${U.prod}','st-prod@test'),
        ('${U.sup}','st-sup@test'),('${U.mgr}','st-mgr@test'),('${U.staff}','st-staff@test'),('${U.qc}','st-qc@test'),('${U.off}','st-off@test');
      insert into public.profiles (user_id,name,role,active) values ('${U.owner}','เจ้าของ สต็อก','owner',true),('${U.admin}','แอดมิน สต็อก','admin',true),
        ('${U.prod}','ฝ่ายผลิต สต็อก','production',true),('${U.sup}','หัวหน้า สต็อก','supervisor',true),('${U.mgr}','ผู้บริหาร สต็อก','manager',true),
        ('${U.staff}','พนักงาน สต็อก','staff',true),('${U.qc}','QC สต็อก','qc',true),('${U.off}','ปิดแล้ว สต็อก','admin',false);
      update public.production_settings set materials_check = false;
      delete from public.inbox_messages where kind like 'stock_%';
    `)

    ok('คนไม่ล็อกอินเรียกคำสั่งสต็อกไม่ได้', (await val(`select bool_or(has_function_privilege('anon', p.oid, 'execute')) from pg_proc p
      where p.pronamespace = 'public'::regnamespace and p.proname in ('save_stock_item','count_stock','receive_stock','issue_stock','void_stock_move')`)) === false)

    await reject('ชนิดของผิด ถูกปฏิเสธ', U.admin, `public.save_stock_item(null, 'ink', 'หมึกดำ')`, /เลือกชนิดของ: กระดาษ หรือ ผ้า/)
    await reject('ผ้าไม่มีชื่อ ถูกปฏิเสธ', U.admin, `public.save_stock_item(null, 'fabric', '  ')`, /ใส่ชื่อผ้า/)
    await reject('กระดาษไม่ใส่เมตรต่อม้วน ถูกปฏิเสธ', U.admin, `public.save_stock_item(null, 'paper', 'กระดาษซับ 100 แกรม', '44 นิ้ว')`, /เมตรต่อม้วน/)
    await reject('จุดสั่งซื้อติดลบ ถูกปฏิเสธ', U.admin, `public.save_stock_item(null, 'fabric', 'ไมโครเรียบ', 'ขาว', null, -1)`, /จุดสั่งซื้อต้องเป็น 0 ขึ้นไป/)
    for (const [who, uid] of [['หัวหน้างาน', U.sup], ['ผู้บริหาร', U.mgr], ['พนักงานสถานี', U.staff], ['QC', U.qc], ['บัญชีที่ปิดแล้ว', U.off]]) {
      await reject(`${who}เพิ่มรายการสต็อกไม่ได้`, uid, `public.save_stock_item(null, 'fabric', 'ไมโครเรียบ', 'ดำ')`, /ทำขั้นนี้ไม่ได้|ต้องเข้าสู่ระบบ/)
    }
    const fabric = await pass('แอดมินเพิ่มผ้า ไมโครเรียบ · ขาว จุดสั่งซื้อ 50 หลา', U.admin, `public.save_stock_item(null, 'fabric', ' ไมโครเรียบ ', ' ขาว ', 99, 50)`)
    ok('ผ้าไม่เก็บเมตรต่อม้วน · ตัดช่องว่างชื่อ', await val(`select name || '|' || variant || '|' || coalesce(roll_m::text, '-') from public.stock_items where id = $1`, [fabric]) === 'ไมโครเรียบ|ขาว|-')
    const paper = await pass('ฝ่ายผลิตเพิ่มกระดาษ หน้า 44 นิ้ว ม้วนละ 100 เมตร', U.prod, `public.save_stock_item(null, 'paper', 'กระดาษซับลิเมชั่น 100 แกรม', '44 นิ้ว', 100, 150)`)
    await reject('ชื่อ + สีซ้ำ (ตัวพิมพ์ต่างกัน) ถูกปฏิเสธ', U.prod, `public.save_stock_item(null, 'fabric', 'ไมโครเรียบ', 'ขาว')`, /มี "ไมโครเรียบ · ขาว" ในสต็อกแล้ว/)
    await pass('ผ้าชื่อเดียวกันคนละสี เพิ่มได้', U.prod, `public.save_stock_item(null, 'fabric', 'ไมโครเรียบ', 'ดำ')`)
    await reject('เปลี่ยนชนิดของรายการเดิมไม่ได้', U.admin, `public.save_stock_item(${fabric}, 'paper', 'ไมโครเรียบ', 'ขาว', 100, 0)`, /เปลี่ยนชนิดของไม่ได้/)

    for (const sql of [`insert into public.stock_items (kind, name) values ('fabric', 'แอบเพิ่ม')`, `update public.stock_items set on_hand = 999 where id = ${fabric}`,
      `insert into public.stock_moves (item_id, type, qty, balance) values (${fabric}, 'receive', 5, 5)`]) {
      let blocked = false
      await db.exec(`savepoint w; set role authenticated; select set_config('request.jwt.claim.sub', '${U.owner}', true)`)
      try { const r = await db.query(sql); blocked = r.affectedRows === 0 } catch { blocked = true }
      await db.exec('rollback to savepoint w; reset role')
      ok(`เขียนตารางสต็อกตรงไม่ได้ (ต้องผ่านคำสั่ง): ${sql.split(' ').slice(0, 3).join(' ')}`, blocked)
    }

    await reject('นับติดลบ ถูกปฏิเสธ', U.prod, `public.count_stock(${fabric}, -1)`, /ใส่ยอดที่นับได้/)
    await reject('นับทศนิยม 3 ตำแหน่ง ถูกปฏิเสธ', U.prod, `public.count_stock(${fabric}, 1.234)`, /ทศนิยมไม่เกิน 2 ตำแหน่ง/)
    await reject('พนักงานสถานีนับสต็อกไม่ได้', U.staff, `public.count_stock(${fabric}, 10)`, /ทำขั้นนี้ไม่ได้/)
    await pass('ฝ่ายผลิตนับผ้าได้ 120.5 หลา', U.prod, `public.count_stock(${fabric}, 120.5, 'นับตั้งต้น')`)
    ok('ยอดคงเหลือ = 120.5 · บันทึกวันนับ', await onHand(fabric) === '120.50' && await val('select counted_at is not null from public.stock_items where id = $1', [fabric]))
    ok('รายการนับเก็บส่วนต่าง + ยอดหลังนับ', await val(`select qty::text || '/' || balance::text from public.stock_moves where item_id = $1 and type = 'count'`, [fabric]) === '120.50/120.50')

    await reject('ฝ่ายผลิตรับของเข้าไม่ได้ (แอดมินเท่านั้น)', U.prod, `public.receive_stock(${fabric}, 10, null, 'ร้านผ้า ก', 85)`, /ทำขั้นนี้ไม่ได้/)
    await reject('รับเข้าไม่ใส่ร้าน ถูกปฏิเสธ', U.admin, `public.receive_stock(${fabric}, 10, null, ' ', 85)`, /ใส่ชื่อร้านที่ซื้อ/)
    await reject('รับเข้าไม่ใส่ราคา ถูกปฏิเสธ', U.admin, `public.receive_stock(${fabric}, 10, null, 'ร้านผ้า ก', null)`, /ใส่ราคาต่อหลา/)
    await reject('รับผ้า 0 หลา ถูกปฏิเสธ', U.admin, `public.receive_stock(${fabric}, 0, null, 'ร้านผ้า ก', 85)`, /ใส่จำนวนหลาที่รับ มากกว่า 0/)
    await reject('รับผ้าเป็นม้วน ถูกปฏิเสธ', U.admin, `public.receive_stock(${fabric}, 10, 2, 'ร้านผ้า ก', 85)`, /ผ้ารับเป็นหลา/)
    await reject('รับกระดาษไม่ใส่จำนวนม้วน ถูกปฏิเสธ', U.admin, `public.receive_stock(${paper}, 300, null, 'ร้านกระดาษ ข', 2500)`, /ใส่จำนวนม้วนที่รับ/)
    const recv = await pass('แอดมินรับผ้า 100 หลา จากร้านใหม่ ราคา 85 บาท/หลา', U.admin, `public.receive_stock(${fabric}, 100, null, ' ร้านผ้า ก ', 85, 'บิล 001')`)
    ok('ยอดคงเหลือ 220.5', await onHand(fabric) === '220.50')
    ok('ร้านใหม่ถูกเพิ่มเป็นร้านขายวัตถุดิบ (ไม่ขึ้นในรายการส่งออก)', await val(`select kind from public.vendors where name = 'ร้านผ้า ก'`) === 'supplier')
    await pass('รับครั้งที่ 2 ร้านเดิม (พิมพ์ตัวเล็ก/ใหญ่ต่างกันก็เป็นร้านเดิม)', U.owner, `public.receive_stock(${fabric}, 10, null, 'ร้านผ้า ก', 80)`)
    ok('ร้านไม่ซ้ำ', await val(`select count(*)::int from public.vendors where lower(name) = 'ร้านผ้า ก'`) === 1)
    const recvPaper = await pass('รับกระดาษ 3 ม้วน', U.admin, `public.receive_stock(${paper}, null, 3, 'ร้านกระดาษ ข', 2500)`)
    ok('กระดาษ 3 ม้วน × 100 = 300 เมตร · จำม้วน', await onHand(paper) === '300.00' && await val('select rolls from public.stock_moves where id = $1', [recvPaper]) === 3)

    ok('ราคา: แอดมินเห็น', (await rows(U.admin, `select unit_price from public.stock_costs where move_id = ${recv}`)).length === 1)
    ok('ราคา: ผู้บริหารเห็น', (await rows(U.mgr, `select unit_price from public.stock_costs where move_id = ${recv}`)).length === 1)
    ok('ราคา: ฝ่ายผลิตไม่เห็น', (await rows(U.prod, `select unit_price from public.stock_costs`)).length === 0)
    ok('สต็อก: ฝ่ายผลิต / หัวหน้างาน / ผู้บริหาร เห็น', (await rows(U.prod, 'select id from public.stock_moves')).length > 0
      && (await rows(U.sup, 'select id from public.stock_items')).length > 0 && (await rows(U.mgr, 'select id from public.stock_items')).length > 0)
    ok('สต็อก: พนักงานสถานี / QC / บัญชีปิด ไม่เห็น', (await rows(U.staff, 'select id from public.stock_items')).length === 0
      && (await rows(U.qc, 'select id from public.stock_moves')).length === 0 && (await rows(U.off, 'select id from public.stock_items')).length === 0)

    const job = await call(U.admin, `public.receive_job(p_confirmation_no => 'SC-ST-1', p_customer_name => 'ลูกค้าสต็อก', p_job_name => 'เสื้อทีม',
      p_product_type_code => 'tshirt', p_qty => 50, p_unit => 'ตัว', p_due_date => current_date + 30, p_route_code => 'plain',
      p_confirmation_pdf_path => null, p_spare_qty => 0, p_confirmation_rev => 0, p_spec => '{}'::jsonb, p_needs_sample => false)::text`)
    await reject('เบิกไม่ใส่งานและไม่ใส่เหตุผล ถูกปฏิเสธ', U.prod, `public.issue_stock(${fabric}, 10)`, /เลือกเลขงาน หรือใส่เหตุผลที่เบิก/)
    await reject('เบิกเกินยอดคงเหลือ ถูกปฏิเสธ (บอกยอดเหลือ)', U.prod, `public.issue_stock(${fabric}, 231, '${job}')`, /ยอดคงเหลือไม่พอ: เหลือ 230.5 หลา/)
    await reject('เบิก 0 ถูกปฏิเสธ', U.prod, `public.issue_stock(${fabric}, 0, '${job}')`, /มากกว่า 0/)
    await reject('หัวหน้างานเบิกไม่ได้', U.sup, `public.issue_stock(${fabric}, 1, '${job}')`, /ทำขั้นนี้ไม่ได้/)
    await reject('เบิกให้งานที่ไม่มีอยู่ ถูกปฏิเสธ', U.prod, `public.issue_stock(${fabric}, 1, '00000000-0000-0000-0000-000000000bad')`, /ไม่พบงานนี้/)
    const issue = await pass('ฝ่ายผลิตเบิกผ้า 30.25 หลา ให้งาน SC-ST-1', U.prod, `public.issue_stock(${fabric}, 30.25, '${job}')`)
    ok('ยอดคงเหลือ 200.25', await onHand(fabric) === '200.25')
    const ev = (await db.query(`select payload from public.events where job_id = $1 and type = 'stock_issued'`, [job])).rows[0]?.payload
    ok('ประวัติงานมีรายการเบิก (ชื่อของ + จำนวน + หน่วย)', ev?.item === 'ไมโครเรียบ · ขาว' && Number(ev?.qty) === 30.25 && ev?.unit === 'หลา', JSON.stringify(ev))
    await pass('ฝ่ายผลิตเบิกกระดาษ 12.5 เมตร ทดสอบเครื่อง (ไม่ระบุงาน)', U.prod, `public.issue_stock(${paper}, 12.5, null, 'ทดสอบเครื่อง')`)
    ok('กระดาษเหลือ 287.5', await onHand(paper) === '287.50')

    ok('สมุดรายการแก้ไม่ได้', await (async () => { try { await db.exec(`savepoint x; update public.stock_moves set qty = 1 where id = ${issue}`); await db.exec('release savepoint x'); return false } catch (e) { await db.exec('rollback to savepoint x'); return /แก้หรือลบไม่ได้/.test(e.message) } })())
    ok('สมุดรายการลบไม่ได้', await (async () => { try { await db.exec(`savepoint x; delete from public.stock_moves where id = ${issue}`); await db.exec('release savepoint x'); return false } catch (e) { await db.exec('rollback to savepoint x'); return /แก้หรือลบไม่ได้/.test(e.message) } })())

    await reject('ยกเลิกไม่ใส่เหตุผล ถูกปฏิเสธ', U.prod, `public.void_stock_move(${issue}, ' ')`, /ใส่เหตุผลที่ยกเลิก/)
    await reject('ฝ่ายผลิตยกเลิกรายการรับเข้าไม่ได้', U.prod, `public.void_stock_move(${recv}, 'ใส่ผิด')`, /ทำขั้นนี้ไม่ได้/)
    const voidIssue = await pass('ฝ่ายผลิตยกเลิกรายการเบิกที่ใส่ผิด', U.prod, `public.void_stock_move(${issue}, 'ใส่จำนวนผิด')`)
    ok('ยกเลิกแล้วยอดกลับเป็น 230.5', await onHand(fabric) === '230.50')
    ok('ประวัติงานบอกว่ายกเลิกการเบิก', await val(`select count(*)::int from public.events where job_id = $1 and type = 'stock_issue_voided'`, [job]) === 1)
    await reject('ยกเลิกซ้ำ ถูกปฏิเสธ', U.prod, `public.void_stock_move(${issue}, 'ซ้ำ')`, /ถูกยกเลิกไปแล้ว/)
    await reject('ยกเลิกรายการยกเลิก ถูกปฏิเสธ', U.prod, `public.void_stock_move(${voidIssue}, 'ซ้ำ')`, /เป็นการยกเลิกอยู่แล้ว/)
    const countMove = await val(`select id from public.stock_moves where item_id = $1 and type = 'count'`, [fabric])
    await reject('ยกเลิกการนับไม่ได้', U.prod, `public.void_stock_move(${countMove}, 'นับผิด')`, /นับใหม่อีกครั้งแทน/)
    await pass('เบิกกระดาษ 280 เมตรให้งาน', U.prod, `public.issue_stock(${paper}, 280, '${job}')`)
    await reject('ยกเลิกรับกระดาษที่ถูกเบิกไปแล้ว ถูกปฏิเสธ (ยอดจะติดลบ)', U.admin, `public.void_stock_move(${recvPaper}, 'รับผิด')`, /ยกเลิกไม่ได้ เพราะเหลือแค่ 7.5 เมตร/)
    await pass('นับกระดาษใหม่ 10 เมตร', U.prod, `public.count_stock(${paper}, 10)`)
    const lateIssue = await val(`select id from public.stock_moves where item_id = $1 and type = 'issue' and job_id is not null`, [paper])
    await reject('ยกเลิกรายการก่อนนับครั้งล่าสุดไม่ได้', U.prod, `public.void_stock_move(${lateIssue}, 'ใส่ผิด')`, /นับสต็อกหลังรายการนี้แล้ว/)

    const alerts = async () => (await db.query(`select title from public.inbox_messages where kind like 'stock_%' order by id`)).rows.map(r => r.title)
    ok('กระดาษลงต่ำกว่าจุดสั่งซื้อ 150 → เตือนครั้งเดียว', (await alerts()).filter(t => t === 'ใกล้หมด: กระดาษซับลิเมชั่น 100 แกรม · 44 นิ้ว').length === 1, JSON.stringify(await alerts()))
    ok('เตือนถึงแอดมิน + ฝ่ายผลิต + ผู้บริหาร', await val(`select audience::text from public.inbox_messages where kind like 'stock_%' limit 1`) === '{admin,production,manager}')
    await pass('เบิกผ้าเหลือ 60 (ยังไม่ถึงจุดสั่งซื้อ 50)', U.prod, `public.issue_stock(${fabric}, 170.5, null, 'ของเสีย')`)
    ok('ยังไม่ถึงจุดสั่งซื้อ ไม่เตือน', !(await alerts()).some(t => t.includes('ไมโครเรียบ')))
    await pass('เบิกผ้าเหลือ 50 (เท่าจุดสั่งซื้อ)', U.prod, `public.issue_stock(${fabric}, 10, '${job}')`)
    ok('ถึงจุดสั่งซื้อ → เตือน "ใกล้หมด"', (await alerts()).includes('ใกล้หมด: ไมโครเรียบ · ขาว'))
    await pass('เบิกผ้าอีก 5', U.prod, `public.issue_stock(${fabric}, 5, '${job}')`)
    ok('ต่ำกว่าจุดสั่งซื้ออยู่แล้ว ไม่เตือนซ้ำ', (await alerts()).filter(t => t === 'ใกล้หมด: ไมโครเรียบ · ขาว').length === 1)
    await pass('เบิกจนหมด 45 หลา', U.prod, `public.issue_stock(${fabric}, 45, '${job}')`)
    ok('หมด → เตือน "หมดสต็อก" (ประเภทหมด สีแดง)', (await alerts()).includes('หมดสต็อก: ไมโครเรียบ · ขาว')
      && await val(`select kind from public.inbox_messages where title = 'หมดสต็อก: ไมโครเรียบ · ขาว'`) === 'stock_out')
    ok('ข้อความเตือนไม่ผูกกับงาน (job_id ว่าง)', await val(`select bool_and(job_id is null) from public.inbox_messages where kind like 'stock_%'`) === true)

    await reject('ปิดใช้รายการที่ยังมีของ ถูกปฏิเสธ', U.admin, `public.save_stock_item(${paper}, 'paper', 'กระดาษซับลิเมชั่น 100 แกรม', '44 นิ้ว', 100, 150, false)`, /ยังมีของเหลือ 10 เมตร/)
    await pass('ปิดใช้ผ้าที่หมดแล้ว', U.admin, `public.save_stock_item(${fabric}, 'fabric', 'ไมโครเรียบ', 'ขาว', null, 50, false)`)
    await reject('เบิกรายการที่ปิดใช้ ถูกปฏิเสธ', U.prod, `public.issue_stock(${fabric}, 1, '${job}')`, /ปิดใช้แล้ว/)
    await reject('รับเข้ารายการที่ปิดใช้ ถูกปฏิเสธ', U.admin, `public.receive_stock(${fabric}, 1, null, 'ร้านผ้า ก', 80)`, /ปิดใช้แล้ว/)
    await pass('เปิดใช้อีกครั้ง + แก้จุดสั่งซื้อ', U.prod, `public.save_stock_item(${fabric}, 'fabric', 'ไมโครเรียบ', 'ขาว', null, 40, true)`)
    ok('แก้จุดสั่งซื้อแล้ว', await val('select reorder_at::text from public.stock_items where id = $1', [fabric]) === '40.00')

    ok('บันทึกเวลารายการล่าสุด (แยกของที่ไม่เคยเคลื่อนไหวกับของหมด)', await val('select moved_at is not null from public.stock_items where id = $1', [fabric]) === true)
    await pass('เบิกกระดาษเหลือ 0 (ปิดใช้ต่อไม่ได้ถ้ายังมีของ)', U.prod, `public.issue_stock(${paper}, 10, null, 'ทดสอบเครื่อง')`)
    await pass('ปิดใช้กระดาษ', U.admin, `public.save_stock_item(${paper}, 'paper', 'กระดาษซับลิเมชั่น 100 แกรม', '44 นิ้ว', 100, 150, false)`)
    const paperIssue = await val(`select max(id) from public.stock_moves where item_id = $1 and type = 'issue'`, [paper])
    await reject('ยกเลิกรายการของรายการที่ปิดใช้ ถูกปฏิเสธ', U.prod, `public.void_stock_move(${paperIssue}, 'ใส่ผิด')`, /ปิดใช้แล้ว · เปิดใช้ก่อนยกเลิกรายการ/)

    const lowStart = await pass('เพิ่มผ้าใหม่ จุดสั่งซื้อ 20', U.prod, `public.save_stock_item(null, 'fabric', 'ไมโครสปอร์ต', 'แดง', null, 20)`)
    await pass('นับครั้งแรกได้ 5 (ต่ำกว่าจุดสั่งซื้ออยู่แล้ว)', U.prod, `public.count_stock(${lowStart}, 5)`)
    ok('นับตั้งต้นต่ำกว่าจุดสั่งซื้อ → เตือน', (await alerts()).includes('ใกล้หมด: ไมโครสปอร์ต · แดง'))
    await pass('นับซ้ำได้ 4 (ยังต่ำอยู่)', U.prod, `public.count_stock(${lowStart}, 4)`)
    ok('นับซ้ำตอนต่ำอยู่แล้ว ไม่เตือนซ้ำ', (await alerts()).filter(t => t === 'ใกล้หมด: ไมโครสปอร์ต · แดง').length === 1)
    const raise = await pass('เพิ่มผ้าอีกชนิด นับ 30 จุดสั่งซื้อ 10', U.prod, `public.save_stock_item(null, 'fabric', 'ผ้ารังผึ้ง', '', null, 10)`)
    await pass('นับ 30', U.prod, `public.count_stock(${raise}, 30)`)
    ok('มากกว่าจุดสั่งซื้อ ไม่เตือน', !(await alerts()).some(t => t.includes('ผ้ารังผึ้ง')))
    await pass('ยกจุดสั่งซื้อเป็น 40 (ของมี 30)', U.admin, `public.save_stock_item(${raise}, 'fabric', 'ผ้ารังผึ้ง', '', null, 40)`)
    ok('ยกจุดสั่งซื้อจนของต่ำกว่า → เตือน', (await alerts()).filter(t => t === 'ใกล้หมด: ผ้ารังผึ้ง').length === 1)
    await pass('แก้จุดสั่งซื้อเป็น 50 (ยังต่ำอยู่)', U.admin, `public.save_stock_item(${raise}, 'fabric', 'ผ้ารังผึ้ง', '', null, 50)`)
    ok('ต่ำอยู่แล้ว แก้จุดสั่งซื้ออีก ไม่เตือนซ้ำ', (await alerts()).filter(t => t === 'ใกล้หมด: ผ้ารังผึ้ง').length === 1)

    await db.exec(`insert into public.vendors (name, kind, active) values ('บริษัทเย็บปิดแล้ว', 'outsource', false)`)
    await pass('รับเข้าจากชื่อที่ตรงกับบริษัทรับงานภายนอกที่ปิดไว้', U.admin, `public.receive_stock(${raise}, 1, null, 'บริษัทเย็บปิดแล้ว', 10)`)
    ok('ไม่เปิดบริษัทรับงานภายนอกที่ปิดไว้กลับมา', await val(`select active::text || kind from public.vendors where name = 'บริษัทเย็บปิดแล้ว'`) === 'falseoutsource')

    const issuedEvent = await val(`select id from public.events where job_id = $1 and type = 'stock_issued' limit 1`, [job])
    await reject('แจ้งว่ากดผิดที่รายการเบิกวัตถุดิบ ถูกปฏิเสธ (ให้ยกเลิกที่หน้าสต็อก)', U.owner, `public.correct_event('${job}', ${issuedEvent}, 'ผิด')`, /แก้ที่หน้าสต็อก/)

    await db.exec(`savepoint cancel_case; update public.jobs set phase = 'cancelled' where id = '${job}'`)
    await reject('เบิกให้งานที่ยกเลิกแล้ว ถูกปฏิเสธ', U.prod, `public.issue_stock(${raise}, 1, '${job}')`, /งานนี้ถูกยกเลิกแล้ว/)
    await db.exec('rollback to savepoint cancel_case')

    ok('ยอดคงเหลือ = ผลรวมสมุดรายการ ทุกรายการ', await val(`select bool_and(i.on_hand = coalesce((select sum(m.qty) from public.stock_moves m where m.item_id = i.id), 0)) from public.stock_items i`) === true)
    ok('ยอดหลังรายการล่าสุด = ยอดคงเหลือ', await val(`select bool_and(i.on_hand = coalesce((select m.balance from public.stock_moves m where m.item_id = i.id order by m.id desc limit 1), 0)) from public.stock_items i`) === true)
  } finally {
    await db.exec('rollback')
  }
}
