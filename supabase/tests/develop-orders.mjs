// ใบสั่งงาน Develop: แอดมิน / ผู้บริหาร / ฝ่ายผลิตสั่ง · ฝ่ายผลิตรับและบันทึกผล · QC / พนักงานสถานีไม่เห็น
import { readFileSync } from 'node:fs'

export async function developOrderTests({ db, ok }) {
  // รันไฟล์ส่งเข้าไลน์ต่อทันที: ไฟล์เดิมสร้าง take_develop_order(bigint) คืนมา ซ้อนกับแบบใหม่แล้วเรียกไม่ได้
  for (const file of ['20261231160000_develop_orders.sql', '20261231180000_develop_to_line.sql']) {
    try { await db.exec(readFileSync(new URL(`../migrations/${file}`, import.meta.url), 'utf8')); ok(`รันซ้ำบนฐานที่ลงแล้วได้: ${file}`, true) }
    catch (e) { ok(`รันซ้ำบนฐานที่ลงแล้วได้: ${file}`, false, e.message.split('\n')[0]) }
  }
  const U = {
    owner: '00000000-0000-0000-0000-00000000de01', admin: '00000000-0000-0000-0000-00000000de02',
    mgr: '00000000-0000-0000-0000-00000000de03', prod: '00000000-0000-0000-0000-00000000de04',
    prod2: '00000000-0000-0000-0000-00000000de05', qc: '00000000-0000-0000-0000-00000000de06',
    staff: '00000000-0000-0000-0000-00000000de07',
  }
  let sp = 0
  const call = async (uid, sql) => {
    const name = 'dv' + (++sp)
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
    const name = 'dvr' + (++sp)
    await db.exec(`savepoint ${name}; set role authenticated; select set_config('request.jwt.claim.sub', '${uid}', true)`)
    try { const r = (await db.query(sql)).rows; await db.exec(`reset role; release savepoint ${name}`); return r }
    catch (e) { await db.exec(`rollback to savepoint ${name}; reset role`); throw e }
  }
  const pass = async (name, uid, sql) => { try { const v = await call(uid, sql); ok(name, true); return v } catch (e) { ok(name, false, e.message.split('\n')[0]); return null } }
  const reject = async (name, uid, sql, re) => {
    try { await call(uid, sql); ok(name, false, 'ควรถูกปฏิเสธแต่ผ่าน') } catch (e) { ok(name, re.test(e.message), e.message.split('\n')[0]) }
  }
  const order = async id => (await db.query('select * from public.develop_orders where id = $1', [id])).rows[0]
  const spec = (items = [{ product: 'เสื้อโปโล', tasks: ['แกะแพทเทิร์นจากของจริง'] }]) => `'${JSON.stringify({ purpose: ['พัฒนาสินค้าใหม่'], items })}'::jsonb`
  const save = (id, s = spec(), due = 'null', photos = `'{}'`, urgency = 'normal') =>
    `public.save_develop_order(${id}, '${urgency}', ${due}, ${s}, ${photos}::text[])`

  await db.exec('begin')
  try {
    await db.exec(`
      insert into auth.users values ('${U.owner}','dv-owner@test'),('${U.admin}','dv-admin@test'),('${U.mgr}','dv-mgr@test'),
        ('${U.prod}','dv-prod@test'),('${U.prod2}','dv-prod2@test'),('${U.qc}','dv-qc@test'),('${U.staff}','dv-staff@test');
      insert into public.profiles (user_id,name,role,active) values ('${U.owner}','เจ้าของ DV','owner',true),('${U.admin}','แอดมิน DV','admin',true),
        ('${U.mgr}','ผู้บริหาร DV','manager',true),('${U.prod}','ฝ่ายผลิต DV','production',true),('${U.prod2}','ฝ่ายผลิต DV2','production',true),
        ('${U.qc}','QC DV','qc',true),('${U.staff}','พนักงาน DV','staff',true);
      insert into private.file_settings(record_secret) values (repeat('r', 32)) on conflict do nothing;
      insert into private.file_objects (kind, path, size, content_type) values
        ('mockups', 'develop-orders/ref1.jpg', 40, 'image/jpeg'), ('mockups', 'develop-orders/ref2.png', 40, 'image/png'),
        ('mockups', 'develop-orders/out1.jpg', 40, 'image/jpeg');
    `)
    const month = (await db.query(`select to_char(now() at time zone 'Asia/Bangkok', 'YYMM') m`)).rows[0].m

    const a = await pass('แอดมินสั่งงาน Develop', U.admin, save('null', spec(), 'null', `'{develop-orders/ref1.jpg}'`, 'urgent'))
    const m = await pass('ผู้บริหารสั่งงาน Develop', U.mgr, save('null'))
    const p = await pass('ฝ่ายผลิตสั่งงาน Develop', U.prod, save('null'))
    ok('เลขที่ใบเรียงต่อเดือน', (await order(a))?.doc_no === `DEV-${month}-001` && (await order(p))?.doc_no === `DEV-${month}-003`, (await order(p))?.doc_no)
    ok('ใบใหม่ = รอรับงาน · เก็บรูปและความเร่งด่วน', (await order(a))?.status === 'open' && (await order(a))?.urgency === 'urgent'
      && (await order(a))?.photos?.[0] === 'develop-orders/ref1.jpg')
    ok('ใบใหม่แจ้งฝ่ายผลิตในกล่องจดหมาย', (await db.query(`select 1 from public.inbox_messages where dedupe_key = $1 and audience @> array['production']`, [`dev:new:${a}`])).rows.length === 1)
    ok('บันทึกประวัติการสั่ง', (await db.query(`select 1 from public.develop_order_events where order_id = $1 and kind = 'created'`, [a])).rows.length === 1)

    await reject('QC สั่งงาน Develop ไม่ได้', U.qc, save('null'), /บทบาทของคุณ/)
    await reject('พนักงานสถานีสั่งงาน Develop ไม่ได้', U.staff, save('null'), /บทบาทของคุณ/)
    ok('QC และพนักงานสถานีไม่เห็นใบสั่งงาน Develop', (await rows(U.qc, 'select id from public.develop_orders')).length === 0
      && (await rows(U.staff, 'select id from public.develop_order_events')).length === 0)
    ok('ฝ่ายผลิตเห็นใบที่คนอื่นสั่ง', (await rows(U.prod, `select id from public.develop_orders where id = ${a}`)).length === 1)

    await reject('ไม่มีงานในใบ = ปฏิเสธ', U.admin, save('null', spec([])), /อย่างน้อย 1 งาน/)
    await reject('งานไม่ได้เลือกสินค้า = ปฏิเสธ', U.admin, save('null', spec([{ product: ' ', tasks: ['ขึ้นตัวอย่าง'] }])), /งานที่ 1: เลือกสินค้า/)
    await reject('งานไม่ได้เลือกงานที่ต้องทำ = ปฏิเสธ', U.admin, save('null', spec([{ product: 'หมวก', tasks: [] }])), /เลือกงานที่ต้องทำ/)
    await pass('พิมพ์งานอื่นเองแทนการเลือกปุ่มได้', U.admin, save('null', spec([{ product: 'เป้สะพายหลัง', tasks: [], task_other: 'หาวัสดุกันน้ำ' }])))
    await reject('เกิน 20 งานต่อใบ = ปฏิเสธ', U.admin, save('null', spec(Array.from({ length: 21 }, () => ({ product: 'หมวก', tasks: ['ขึ้นตัวอย่าง'] })))), /ไม่เกิน 20 งาน/)
    await reject('ความเร่งด่วนผิด = ปฏิเสธ', U.admin, save('null', spec(), 'null', `'{}'`, 'asap'), /เลือกความเร่งด่วน/)
    await reject('วันที่ต้องการก่อนวันนี้ = ปฏิเสธ', U.admin, save('null', spec(), `current_date - 3`), /ต้องไม่ก่อนวันนี้/)
    await reject('ปี พ.ศ. ในวันที่ต้องการ = ปฏิเสธ', U.admin, save('null', spec(), `'2569-12-30'::date`), /ปี ค\.ศ\./)
    await reject('รูปที่ยังไม่ได้อัปโหลด = ปฏิเสธ', U.admin, save('null', spec(), 'null', `'{develop-orders/none.jpg}'`), /ยังอัปโหลดไม่สำเร็จ/)
    await reject('รูปนอกโฟลเดอร์ develop-orders = ปฏิเสธ', U.admin, save('null', spec(), 'null', `'{stock-bills/bill1.jpg}'`), /ยังอัปโหลดไม่สำเร็จ/)

    await pass('แก้ใบที่รอรับงาน (เพิ่มงาน เพิ่มรูป)', U.mgr,
      save(a, spec([{ product: 'เสื้อโปโล', tasks: ['ทำไซซ์ (Grading)'] }, { product: 'หมวก (แก๊ป / ตาข่าย / บักเก็ต)', tasks: ['ขึ้นตัวอย่าง'] }]),
        'null', `'{develop-orders/ref1.jpg,develop-orders/ref2.png}'`, 'urgent'))
    ok('แก้แล้วได้ 2 งาน 2 รูป · บันทึกประวัติ', (await order(a))?.spec?.items?.length === 2 && (await order(a))?.photos?.length === 2
      && (await db.query(`select 1 from public.develop_order_events where order_id = $1 and kind = 'edited'`, [a])).rows.length === 1)

    await reject('แอดมินรับงาน Develop ไม่ได้ (ฝ่ายผลิตรับ)', U.admin, `public.take_develop_order(${a})`, /บทบาทของคุณ/)
    await reject('บันทึกผลก่อนรับงานไม่ได้', U.prod, `public.finish_develop_order(${a}, 'pass', null, null)`, /กด "รับงาน" ก่อน/)
    await pass('ฝ่ายผลิตรับงาน', U.prod, `public.take_develop_order(${a})`)
    ok('รับแล้ว = กำลังทำ · จำคนรับ', (await order(a))?.status === 'doing' && (await order(a))?.taken_by === U.prod)
    await reject('รับซ้ำไม่ได้', U.prod2, `public.take_develop_order(${a})`, /กำลังทำแล้ว/)
    await pass('แก้ใบระหว่างกำลังทำได้', U.admin, save(a, spec(), 'null', `'{develop-orders/ref1.jpg}'`, 'normal'))
    await reject('บันทึกผลไม่เลือกผล = ปฏิเสธ', U.prod, `public.finish_develop_order(${a}, null, null, null)`, /เลือกผล/)
    await reject('ผล "ต้องแก้ต่อ" ไม่บอกสาเหตุ = ปฏิเสธ', U.prod, `public.finish_develop_order(${a}, 'rework', null, ' ')`, /ต้องบอกสาเหตุ/)
    await reject('รูปผลงานที่ยังไม่อัปโหลด = ปฏิเสธ', U.prod, `public.finish_develop_order(${a}, 'pass', null, null, '{develop-orders/x.jpg}')`, /รูปผลงานยังอัปโหลดไม่สำเร็จ/)
    await reject('ผู้บริหารบันทึกผลไม่ได้ (ฝ่ายผลิตบันทึก)', U.mgr, `public.finish_develop_order(${a}, 'pass', null, null)`, /บทบาทของคุณ/)
    await pass('ฝ่ายผลิตบันทึกผล "ต้องแก้ต่อ" พร้อมรูป', U.prod2,
      `public.finish_develop_order(${a}, 'rework', 'ไดรฟ์ Develop/2569', 'ไหล่กว้างไป 1 ซม.', '{develop-orders/out1.jpg}')`)
    const done = await order(a)
    ok('บันทึกผลแล้ว = เสร็จ · เก็บผล ที่เก็บ รูป', done?.status === 'done' && done?.result === 'rework' && done?.result_where === 'ไดรฟ์ Develop/2569'
      && done?.result_photos?.[0] === 'develop-orders/out1.jpg' && done?.finished_by === U.prod2)
    ok('งานเสร็จแจ้งคนสั่ง (แอดมิน) และผู้บริหาร', (await db.query(`select audience from public.inbox_messages where dedupe_key = $1`, [`dev:done:${a}`])).rows[0]?.audience?.sort().join() === 'admin,manager')
    await reject('แก้ใบที่เสร็จแล้วไม่ได้', U.admin, save(a), /เสร็จแล้วแล้ว แก้ไม่ได้|เสร็จแล้ว/)
    await reject('ยกเลิกใบที่เสร็จแล้วไม่ได้', U.mgr, `public.cancel_develop_order(${a}, 'ไม่ใช้แล้ว')`, /ยกเลิกไม่ได้/)

    ok('แอดมินเปิดรูปของใบได้', (await call(U.admin, `public.file_read_allowed('mockups', '{develop-orders/ref1.jpg,develop-orders/out1.jpg}')`))?.length === 2)
    ok('QC เปิดรูปของใบไม่ได้', (await call(U.qc, `public.file_read_allowed('mockups', '{develop-orders/ref1.jpg}')`))?.length === 0)
    await pass('ฝ่ายผลิตอัปโหลดรูปเข้าโฟลเดอร์ develop-orders ได้', U.prod, `public.file_upload_allowed('mockups', 'develop-orders/abc.jpg', 100, 'image/jpeg')`)
    await reject('ฝ่ายผลิตอัปโหลดรูปม็อคอัพงานลูกค้าไม่ได้', U.prod, `public.file_upload_allowed('mockups', 'JOB-1/abc.jpg', 100, 'image/jpeg')`, /บทบาทของคุณ/)
    await reject('QC อัปโหลดรูปใบ Develop ไม่ได้', U.qc, `public.file_upload_allowed('mockups', 'develop-orders/abc.jpg', 100, 'image/jpeg')`, /บทบาทของคุณ/)

    await reject('ยกเลิกไม่ใส่เหตุผล = ปฏิเสธ', U.prod, `public.cancel_develop_order(${p}, '  ')`, /ใส่เหตุผล/)
    await reject('ฝ่ายผลิตยกเลิกใบที่คนอื่นสั่งไม่ได้', U.prod, `public.cancel_develop_order(${m}, 'ซ้ำ')`, /เฉพาะคนที่สั่งงาน หรือผู้บริหาร/)
    await pass('คนสั่งยกเลิกใบของตัวเอง', U.prod, `public.cancel_develop_order(${p}, 'สั่งซ้ำ')`)
    ok('ยกเลิกแล้วเก็บเหตุผล', (await order(p))?.status === 'cancelled' && (await order(p))?.cancel_reason === 'สั่งซ้ำ')
    await reject('รับงานที่ยกเลิกแล้วไม่ได้', U.prod2, `public.take_develop_order(${p})`, /ยกเลิกแล้ว/)
    await pass('ผู้บริหารยกเลิกใบที่คนอื่นสั่ง', U.mgr, `public.cancel_develop_order(${m}, 'ไม่ทำแล้ว')`)
    const own = await pass('เจ้าของสั่งงาน', U.owner, save('null'))
    await pass('เจ้าของรับงานและบันทึกผลได้', U.owner, `public.take_develop_order(${own}) is null and public.finish_develop_order(${own}, 'pass', null, null) is null`)

    const rawReject = async (name, uid, sql, re) => {
      try { await rows(uid, sql); ok(name, false, 'ควรถูกปฏิเสธแต่ผ่าน') } catch (e) { ok(name, re.test(e.message), e.message.split('\n')[0]) }
    }
    await rawReject('ประวัติใบ Develop แก้ผ่านบัญชีผู้ใช้ไม่ได้', U.owner, `update public.develop_order_events set kind = 'x'`, /permission denied/)
    try { await db.exec(`savepoint dvdel; delete from public.develop_order_events where order_id = ${a}`); ok('ลบประวัติใบ Develop ไม่ได้แม้เป็นเจ้าของฐาน', false) }
    catch (e) { await db.exec('rollback to savepoint dvdel'); ok('ลบประวัติใบ Develop ไม่ได้แม้เป็นเจ้าของฐาน', /แก้หรือลบไม่ได้/.test(e.message), e.message.split('\n')[0]) }
    await rawReject('เขียนตารางใบ Develop ตรงไม่ได้', U.admin, `insert into public.develop_orders (doc_no) values ('X')`, /permission denied/)
    await rawReject('แก้สถานะใบ Develop ตรงไม่ได้', U.prod, `update public.develop_orders set status = 'done'`, /permission denied/)
  } finally {
    await db.exec('rollback')
  }
}
