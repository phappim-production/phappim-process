// QC ใช้สต็อกได้เหมือนฝ่ายผลิต (ดู นับ เบิก คืน ยกเลิกเบิก) · ไม่เห็นราคา ไม่รับเข้า ไม่แก้รายการ · staff ยังใช้ไม่ได้
import { readFileSync } from 'node:fs'

export async function qcStockTests({ db, ok }) {
  const file = '20261231130000_qc_stock.sql'
  // ไฟล์รุ่นหลังเพิ่มช่องรหัสคำขอให้คำสั่งสต็อก · รันไฟล์เดิมซ้ำจะได้ 2 แบบชนกัน
  await db.exec('drop function if exists public.issue_stock(bigint, numeric, uuid, text, text, uuid), public.return_stock(bigint, numeric, text, uuid)')
  try { await db.exec(readFileSync(new URL(`../migrations/${file}`, import.meta.url), 'utf8')); ok(`รันซ้ำบนฐานที่ลงแล้วได้: ${file}`, true) }
  catch (e) { ok(`รันซ้ำบนฐานที่ลงแล้วได้: ${file}`, false, e.message.split('\n')[0]) }
  const U = {
    admin: '00000000-0000-0000-0000-00000000ca01', qc: '00000000-0000-0000-0000-00000000ca02',
    staff: '00000000-0000-0000-0000-00000000ca03', staffQc: '00000000-0000-0000-0000-00000000ca04',
    prod: '00000000-0000-0000-0000-00000000ca05',
  }
  const val = async (sql, args = []) => Object.values((await db.query(sql, args)).rows[0] ?? {})[0]
  let sp = 0
  const call = async (uid, sql) => {
    const name = 'qs' + (++sp)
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
    const name = 'qsr' + (++sp)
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
      insert into auth.users values ('${U.admin}','qs-admin@test'),('${U.qc}','qs-qc@test'),('${U.staff}','qs-staff@test'),
        ('${U.staffQc}','qs-staffqc@test'),('${U.prod}','qs-prod@test');
      insert into public.profiles (user_id,name,role,active) values ('${U.admin}','แอดมิน QS','admin',true),('${U.qc}','QC สต็อก QS','qc',true),
        ('${U.staff}','พนักงาน QS','staff',true),('${U.staffQc}','พนักงานแพ็ค QS','staff',true),('${U.prod}','ฝ่ายผลิต QS','production',true);
      insert into public.staff_stations (user_id, station_code) values ('${U.staffQc}','qc_pack');
    `)
    const fabric = await call(U.admin, `public.save_stock_item(null, 'fabric', 'ผ้า QS', 'ขาว', null, 0)`)
    const recv = await call(U.admin, `public.receive_stock(${fabric}, 100, null, 'ร้านผ้า QS', 90)`)

    ok('QC เห็นรายการและสมุดสต็อก', (await rows(U.qc, `select id from public.stock_items where id = ${fabric}`)).length === 1
      && (await rows(U.qc, `select id from public.stock_moves where item_id = ${fabric}`)).length === 1)
    ok('QC ไม่เห็นราคารับเข้า', (await rows(U.qc, `select unit_price from public.stock_costs where move_id = ${recv}`)).length === 0)
    ok('QC ไม่เห็นรูปบิล', (await rows(U.qc, 'select id from public.stock_move_photos')).length === 0)
    ok('พนักงานสถานี (รวมคนประจำ QC + Packing) ไม่เห็นสต็อก', (await rows(U.staff, 'select id from public.stock_items')).length === 0
      && (await rows(U.staffQc, 'select id from public.stock_moves')).length === 0)

    await pass('QC นับสต็อก', U.qc, `public.count_stock(${fabric}, 98, 'นับประจำสัปดาห์')`)
    ok('ยอดเป็น 98 หลังนับ', await onHand(fabric) === 98)
    const issued = await pass('QC เบิกผ้า 10 หลา พร้อมเหตุผล', U.qc, `public.issue_stock(${fabric}, 10, null, 'แพ็คงาน')`)
    ok('ยอดเหลือ 88', await onHand(fabric) === 88)
    await pass('QC คืนของ 3 หลาจากรายการเบิก', U.qc, `public.return_stock(${issued}, 3)`)
    const returned = await val(`select id from public.stock_moves where return_of = $1`, [issued])
    await pass('QC ยกเลิกรายการคืน', U.qc, `public.void_stock_move(${returned}, 'คืนผิด')`)
    await pass('QC ยกเลิกรายการเบิก', U.qc, `public.void_stock_move(${issued}, 'เบิกผิด')`)
    ok('ยอดกลับเป็น 98', await onHand(fabric) === 98)

    const job = await call(U.admin, `public.receive_job(p_confirmation_no => 'SC-QS-1', p_customer_name => 'ลูกค้า QS', p_job_name => 'เสื้อทีม',
      p_product_type_code => 'tshirt', p_qty => 20, p_unit => 'ตัว', p_due_date => current_date + 30, p_route_code => 'plain',
      p_confirmation_pdf_path => null, p_spare_qty => 0, p_confirmation_rev => 0, p_spec => '{}'::jsonb, p_needs_sample => false)::text`)
    await pass('QC เบิกให้งาน', U.qc, `public.issue_stock(${fabric}, 5, '${job}')`)
    ok('เบิกให้งานโดย QC ลงประวัติงานในชื่อ QC', await val(`select by::text from public.events where job_id = $1 and type = 'stock_issued'`, [job]) === U.qc)

    await reject('QC รับเข้าไม่ได้', U.qc, `public.receive_stock(${fabric}, 10, null, 'ร้าน', 1)`, /ทำขั้นนี้ไม่ได้/)
    await reject('QC ยกเลิกรายการรับเข้าไม่ได้', U.qc, `public.void_stock_move(${recv}, 'ผิด')`, /ทำขั้นนี้ไม่ได้/)
    await reject('QC เพิ่มรายการสต็อกไม่ได้', U.qc, `public.save_stock_item(null, 'fabric', 'ผ้าใหม่ QS')`, /ทำขั้นนี้ไม่ได้/)
    await reject('QC ดูรายงานใช้ต่องานไม่ได้', U.qc, `public.stock_usage()`, /ทำขั้นนี้ไม่ได้/)

    for (const [who, uid] of [['พนักงานสถานี', U.staff], ['พนักงานประจำ QC + Packing ', U.staffQc]]) {
      await reject(`${who}นับสต็อกไม่ได้`, uid, `public.count_stock(${fabric}, 1)`, /บทบาทของคุณ \(staff\) ทำขั้นนี้ไม่ได้/)
      await reject(`${who}เบิกไม่ได้`, uid, `public.issue_stock(${fabric}, 1, null, 'ทดสอบ')`, /บทบาทของคุณ \(staff\) ทำขั้นนี้ไม่ได้/)
    }
    const prodIssue = await call(U.prod, `public.issue_stock(${fabric}, 2, null, 'ทดสอบ')`)
    await reject('พนักงานสถานีคืนของไม่ได้', U.staffQc, `public.return_stock(${prodIssue}, 1)`, /บทบาทของคุณ \(staff\) ทำขั้นนี้ไม่ได้/)
    await reject('พนักงานสถานียกเลิกเบิกไม่ได้', U.staffQc, `public.void_stock_move(${prodIssue}, 'ผิด')`, /บทบาทของคุณ \(staff\) ทำขั้นนี้ไม่ได้/)
    await pass('ฝ่ายผลิตยังนับได้เหมือนเดิม', U.prod, `public.count_stock(${fabric}, 91)`)
  } finally {
    await db.exec('rollback')
  }
}
