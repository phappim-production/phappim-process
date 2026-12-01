// สต็อกเฟส 2: เบิก/ยกเลิกเบิก = ฝ่ายผลิต · รูปบิลรับเข้า (แอดมินแนบ · ฝ่ายผลิตเปิดไม่ได้) · ผูกเช็คลิสต์รอผลิตกับของในสต็อก
import { readFileSync } from 'node:fs'

export async function stockPhase2Tests({ db, ok }) {
  const file = '20261223000000_stock_phase2.sql'
  try { await db.exec(readFileSync(new URL(`../migrations/${file}`, import.meta.url), 'utf8')); ok(`รันซ้ำบนฐานที่ลงแล้วได้: ${file}`, true) }
  catch (e) { ok(`รันซ้ำบนฐานที่ลงแล้วได้: ${file}`, false, e.message.split('\n')[0]) }
  const U = {
    owner: '00000000-0000-0000-0000-00000000c801', admin: '00000000-0000-0000-0000-00000000c802',
    prod: '00000000-0000-0000-0000-00000000c803', sup: '00000000-0000-0000-0000-00000000c804',
    mgr: '00000000-0000-0000-0000-00000000c805', staff: '00000000-0000-0000-0000-00000000c806',
  }
  const val = async (sql, args = []) => Object.values((await db.query(sql, args)).rows[0] ?? {})[0]
  let sp = 0
  const call = async (uid, sql) => {
    const name = 's2' + (++sp)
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
    await db.exec(`savepoint rd; set role authenticated; select set_config('request.jwt.claim.sub', '${uid}', true)`)
    try { return (await db.query(sql)).rows } finally { await db.exec('rollback to savepoint rd; reset role') }
  }
  const pass = async (name, uid, sql) => { try { const v = await call(uid, sql); ok(name, true); return v } catch (e) { ok(name, false, e.message.split('\n')[0]); return null } }
  const reject = async (name, uid, sql, re) => {
    try { await call(uid, sql); ok(name, false, 'ควรถูกปฏิเสธแต่ผ่าน') } catch (e) { ok(name, re.test(e.message), e.message.split('\n')[0]) }
  }

  await db.exec('begin')
  try {
    await db.exec(`
      insert into auth.users values ('${U.owner}','s2-owner@test'),('${U.admin}','s2-admin@test'),('${U.prod}','s2-prod@test'),
        ('${U.sup}','s2-sup@test'),('${U.mgr}','s2-mgr@test'),('${U.staff}','s2-staff@test');
      insert into public.profiles (user_id,name,role,active) values ('${U.owner}','เจ้าของ ส2','owner',true),('${U.admin}','แอดมิน ส2','admin',true),
        ('${U.prod}','ฝ่ายผลิต ส2','production',true),('${U.sup}','หัวหน้า ส2','supervisor',true),('${U.mgr}','ผู้บริหาร ส2','manager',true),
        ('${U.staff}','พนักงาน ส2','staff',true);
      insert into private.file_settings(record_secret) values (repeat('r', 32)) on conflict do nothing;
      insert into private.file_objects (kind, path, size, content_type) values
        ('mockups', 'stock-bills/bill1.jpg', 40, 'image/jpeg'), ('mockups', 'stock-bills/bill2.png', 40, 'image/png'),
        ('mockups', 'stock-bills/bill3.jpg', 40, 'image/jpeg');
    `)
    const item = await call(U.admin, `public.save_stock_item(null, 'fabric', 'ผ้าเฟสสอง', 'ขาว', null, 0)`)
    await call(U.prod, `public.count_stock(${item}, 100)`)

    await reject('แอดมินเบิกไม่ได้แล้ว (ฝ่ายผลิตเป็นคนตัดสต็อก)', U.admin, `public.issue_stock(${item}, 1, null, 'ทดสอบ')`, /ทำขั้นนี้ไม่ได้/)
    await reject('หัวหน้างานเบิกไม่ได้', U.sup, `public.issue_stock(${item}, 1, null, 'ทดสอบ')`, /ทำขั้นนี้ไม่ได้/)
    const issued = await pass('ฝ่ายผลิตเบิกได้', U.prod, `public.issue_stock(${item}, 5, null, 'ทดสอบ')`)
    await pass('เจ้าของเบิกได้', U.owner, `public.issue_stock(${item}, 1, null, 'ทดสอบ')`)
    await reject('แอดมินยกเลิกการเบิกไม่ได้', U.admin, `public.void_stock_move(${issued}, 'ผิด')`, /ทำขั้นนี้ไม่ได้/)
    await pass('ฝ่ายผลิตยกเลิกการเบิกได้', U.prod, `public.void_stock_move(${issued}, 'ผิด')`)
    const recv = await pass('แอดมินรับเข้า', U.admin, `public.receive_stock(${item}, 10, null, 'ร้านเฟสสอง', 80)`)
    await reject('ฝ่ายผลิตยกเลิกรับเข้าไม่ได้', U.prod, `public.void_stock_move(${recv}, 'ผิด')`, /ทำขั้นนี้ไม่ได้/)

    await reject('ฝ่ายผลิตแนบรูปบิลไม่ได้', U.prod, `public.add_stock_photos(${recv}, array['stock-bills/bill1.jpg'])`, /ทำขั้นนี้ไม่ได้/)
    await reject('แนบรูปบิลกับรายการเบิก ถูกปฏิเสธ', U.admin, `public.add_stock_photos(${issued}, array['stock-bills/bill1.jpg'])`, /เฉพาะรายการรับเข้า/)
    await reject('รูปนอกโฟลเดอร์ stock-bills ถูกปฏิเสธ', U.admin, `public.add_stock_photos(${recv}, array['SC1/bill1.jpg'])`, /ยังอัปโหลดไม่สำเร็จ/)
    await reject('รูปที่ยังไม่อัปโหลด ถูกปฏิเสธ', U.admin, `public.add_stock_photos(${recv}, array['stock-bills/nothere.jpg'])`, /ยังอัปโหลดไม่สำเร็จ/)
    await reject('ไม่เลือกรูป ถูกปฏิเสธ', U.admin, `public.add_stock_photos(${recv}, array[]::text[])`, /อย่างน้อย 1 รูป/)
    await pass('แอดมินแนบรูปบิล 2 รูป', U.admin, `public.add_stock_photos(${recv}, array['stock-bills/bill1.jpg', 'stock-bills/bill2.png'])`)
    await reject('แนบรูปเดิมซ้ำ ถูกปฏิเสธ', U.admin, `public.add_stock_photos(${recv}, array['stock-bills/bill1.jpg'])`, /แนบไว้แล้ว/)
    const recv2 = await call(U.admin, `public.receive_stock(${item}, 1, null, 'ร้านเฟสสอง', 80)`)
    await pass('บิลใบเดียวกันแนบกับรายการรับเข้าอื่นได้ (ร้านเดียวส่งหลายอย่าง)', U.admin, `public.add_stock_photos(${recv2}, array['stock-bills/bill1.jpg'])`)
    await call(U.admin, `public.void_stock_move(${recv2}, 'รับผิด')`)
    await reject('แนบรูปบิลกับรายการรับเข้าที่ยกเลิกแล้ว ถูกปฏิเสธ', U.admin, `public.add_stock_photos(${recv2}, array['stock-bills/bill3.jpg'])`, /ถูกยกเลิกแล้ว/)

    const read = async uid => (await rows(uid, `select public.file_read_allowed('mockups', array['stock-bills/bill1.jpg','stock-bills/bill2.png']) r`))[0].r
    ok('รูปบิล: แอดมินเปิดได้', (await read(U.admin)).length === 2)
    ok('รูปบิล: ผู้บริหาร / เจ้าของเปิดได้', (await read(U.mgr)).length === 2 && (await read(U.owner)).length === 2)
    ok('รูปบิล: ฝ่ายผลิต / หัวหน้างาน / พนักงาน เปิดไม่ได้ (มีราคา)', (await read(U.prod)).length === 0 && (await read(U.sup)).length === 0 && (await read(U.staff)).length === 0)
    ok('ตารางรูปบิล: ฝ่ายผลิตไม่เห็นแถว', (await rows(U.prod, 'select id from public.stock_move_photos')).length === 0)
    ok('ตารางรูปบิล: ผู้บริหารเห็น', (await rows(U.mgr, 'select id from public.stock_move_photos')).length === 3)
    const photo = await val(`select id from public.stock_move_photos where path = 'stock-bills/bill2.png'`)
    await reject('ฝ่ายผลิตลบรูปบิลไม่ได้', U.prod, `public.remove_stock_photo(${photo})`, /ทำขั้นนี้ไม่ได้/)
    await pass('แอดมินลบรูปบิล', U.admin, `public.remove_stock_photo(${photo})`)
    ok('ลบรูปบิล = ซ่อน เก็บว่าใครลบเมื่อไร', await val(`select (removed_at is not null and removed_by = $1)::text from public.stock_move_photos where id = $2`, [U.admin, photo]) === 'true')
    ok('รูปที่ลบแล้วเปิดไม่ได้', !(await read(U.admin)).includes('stock-bills/bill2.png'))
    await reject('ลบซ้ำ ถูกปฏิเสธ', U.admin, `public.remove_stock_photo(${photo})`, /ถูกลบไปแล้ว/)
    await pass('แนบรูปที่ลบไปแล้วกลับมาใหม่ได้', U.admin, `public.add_stock_photos(${recv}, array['stock-bills/bill2.png'])`)
    await db.exec(`savepoint many; insert into private.file_objects (kind, path, size, content_type) select 'mockups', 'stock-bills/m' || g || '.jpg', 40, 'image/jpeg' from generate_series(1, 6) g`)
    await reject('รูปบิลเกิน 6 รูปต่อรายการ ถูกปฏิเสธ', U.admin, `public.add_stock_photos(${recv}, array(select 'stock-bills/m' || g || '.jpg' from generate_series(1, 6) g))`, /ไม่เกิน 6 รูป/)
    await db.exec('rollback to savepoint many')
    ok('เขียนตารางรูปบิลตรงไม่ได้', await (async () => {
      await db.exec(`savepoint w; set role authenticated; select set_config('request.jwt.claim.sub', '${U.owner}', true)`)
      let blocked = false
      try { await db.query(`insert into public.stock_move_photos (move_id, path) values (${recv}, 'stock-bills/bill3.jpg')`) } catch { blocked = true }
      await db.exec('rollback to savepoint w; reset role')
      return blocked
    })())

    await db.exec('update public.production_settings set materials_check = true')
    const job = await call(U.admin, `public.receive_job(p_confirmation_no => 'SC-S2-1', p_customer_name => 'ลูกค้าเฟสสอง', p_job_name => 'เสื้อทีม',
      p_product_type_code => 'tshirt', p_qty => 50, p_unit => 'ตัว', p_due_date => current_date + 30, p_route_code => 'plain',
      p_confirmation_pdf_path => null, p_spare_qty => 0, p_confirmation_rev => 0, p_spec => '{}'::jsonb, p_needs_sample => false)::text`)
    await db.exec('update public.production_settings set materials_check = false')
    const mat = await call(U.admin, `public.add_job_material('${job}', 'ผ้าเฟสสอง ขาว 40 หลา', null, true)`)
    const before = Number(await val(`select on_hand from public.stock_items where id = $1`, [item]))
    await reject('ฝ่ายผลิตผูกเช็คลิสต์กับสต็อกไม่ได้ (แอดมินเท่านั้น)', U.prod, `public.link_material_stock(${mat}, ${item})`, /ทำขั้นนี้ไม่ได้/)
    await reject('ผูกกับรายการที่ไม่มี ถูกปฏิเสธ', U.admin, `public.link_material_stock(${mat}, 999999)`, /ไม่พบรายการนี้ในสต็อก/)
    await pass('แอดมินผูกเช็คลิสต์กับผ้าในสต็อก', U.admin, `public.link_material_stock(${mat}, ${item})`)
    ok('ผูกแล้วไม่ตัดสต็อก', Number(await val(`select on_hand from public.stock_items where id = $1`, [item])) === before)
    ok('ประวัติงานบันทึกการผูก', await val(`select payload->>'item' from public.events where job_id = $1 and type = 'material_stock_linked'`, [job]) === 'ผ้าเฟสสอง · ขาว')
    await pass('ผูกซ้ำของเดิม ไม่เพิ่มประวัติ', U.admin, `public.link_material_stock(${mat}, ${item})`)
    ok('ผูกซ้ำของเดิม ไม่เพิ่มประวัติ (นับ)', await val(`select count(*)::int from public.events where job_id = $1 and type = 'material_stock_linked'`, [job]) === 1)
    await pass('ยกเลิกการผูก', U.admin, `public.link_material_stock(${mat}, null)`)
    ok('ยกเลิกแล้วว่าง', await val('select stock_item_id from public.job_materials where id = $1', [mat]) === null)
    await call(U.admin, `public.check_material(${mat})`)
    const matPhoto = (await val(`select private.mockup_folder('SC-S2-1')`)) + '/abc1.jpg'
    await db.query(`insert into private.file_objects (kind, path, size, content_type) values ('mockups', $1, 40, 'image/jpeg')`, [matPhoto])
    await call(U.admin, `public.add_material_photos('${job}', array['${matPhoto}'])`)
    await call(U.admin, `public.release_job('${job}')`)
    await reject('ปล่อยเข้าไลน์แล้ว ผูกไม่ได้', U.admin, `public.link_material_stock(${mat}, ${item})`, /ปล่อยเข้าไลน์การผลิตแล้ว/)
  } finally {
    await db.exec('rollback')
  }
}
