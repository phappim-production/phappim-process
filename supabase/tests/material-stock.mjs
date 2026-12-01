// เช็คลิสต์รอผลิตเลือกของจากสต็อก + จำนวน · ปล่อยเข้าไลน์แล้วเบิกให้งานอัตโนมัติ
import { readFileSync } from 'node:fs'

export async function materialStockTests({ db, ok }) {
  const file = '20261227000000_material_stock_qty.sql'
  try { await db.exec(readFileSync(new URL(`../migrations/${file}`, import.meta.url), 'utf8')); ok(`รันซ้ำบนฐานที่ลงแล้วได้: ${file}`, true) }
  catch (e) { ok(`รันซ้ำบนฐานที่ลงแล้วได้: ${file}`, false, e.message.split('\n')[0]) }
  const U = {
    owner: '00000000-0000-0000-0000-00000000c901', admin: '00000000-0000-0000-0000-00000000c902',
    prod: '00000000-0000-0000-0000-00000000c903', mgr: '00000000-0000-0000-0000-00000000c904',
  }
  const val = async (sql, args = []) => Object.values((await db.query(sql, args)).rows[0] ?? {})[0]
  const num = async (sql, args = []) => Number(await val(sql, args))
  let sp = 0
  const call = async (uid, sql) => {
    const name = 'ms' + (++sp)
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
  const pass = async (name, uid, sql) => { try { const v = await call(uid, sql); ok(name, true); return v } catch (e) { ok(name, false, e.message.split('\n')[0]); return null } }
  const reject = async (name, uid, sql, re) => {
    try { await call(uid, sql); ok(name, false, 'ควรถูกปฏิเสธแต่ผ่าน') } catch (e) { ok(name, re.test(e.message), e.message.split('\n')[0]) }
  }
  const newJob = async no => {
    await db.exec('update public.production_settings set materials_check = true')
    const id = await call(U.admin, `public.receive_job(p_confirmation_no => '${no}', p_customer_name => 'ลูกค้าตัดสต็อก', p_job_name => 'เสื้อทีม',
      p_product_type_code => 'tshirt', p_qty => 50, p_unit => 'ตัว', p_due_date => current_date + 30, p_route_code => 'plain',
      p_confirmation_pdf_path => null, p_spare_qty => 0, p_confirmation_rev => 0, p_spec => '{}'::jsonb, p_needs_sample => false)::text`)
    const photo = (await val(`select private.mockup_folder($1)`, [no])) + '/ms1.jpg'
    await db.query(`insert into private.file_objects (kind, path, size, content_type) values ('mockups', $1, 40, 'image/jpeg')`, [photo])
    return { id, photo }
  }
  const onHand = item => num('select on_hand from public.stock_items where id = $1', [item])

  await db.exec('begin')
  try {
    ok('ผูกดูยอดอย่างเดียวแบบเดิม (link_material_stock) ถูกลบแล้ว',
      await val(`select count(*)::int from pg_proc where proname = 'link_material_stock' and pronamespace = 'public'::regnamespace`) === 0)
    await db.exec(`
      insert into auth.users values ('${U.owner}','ms-owner@test'),('${U.admin}','ms-admin@test'),('${U.prod}','ms-prod@test'),('${U.mgr}','ms-mgr@test');
      insert into public.profiles (user_id,name,role,active) values ('${U.owner}','เจ้าของ มส','owner',true),('${U.admin}','แอดมิน มส','admin',true),
        ('${U.prod}','ฝ่ายผลิต มส','production',true),('${U.mgr}','ผู้บริหาร มส','manager',true);
      insert into private.file_settings(record_secret) values (repeat('r', 32)) on conflict do nothing;
    `)
    const fabric = await call(U.admin, `public.save_stock_item(null, 'fabric', 'ผ้าตัดสต็อก', 'ขาว', null, 0)`)
    const bag = await call(U.admin, `public.save_stock_item(null, 'bag', 'ถุงตัดสต็อก', '20×30 ซม.', 100, 100)`)
    const spare = await call(U.admin, `public.save_stock_item(null, 'fabric', 'ผ้าสำรอง', 'ดำ', null, 0)`)
    await call(U.prod, `public.count_stock(${fabric}, 100)`)
    await call(U.prod, `public.count_stock(${bag}, 250)`)
    await call(U.prod, `public.count_stock(${spare}, 10)`)

    const a = await newJob('SC-MS-1')
    await reject('ฝ่ายผลิตเพิ่มของจากสต็อกในเช็คลิสต์ไม่ได้ (แอดมินเท่านั้น)', U.prod, `public.add_stock_material('${a.id}', ${fabric}, 40)`, /ทำขั้นนี้ไม่ได้/)
    await reject('ไม่ใส่จำนวน ถูกปฏิเสธ', U.admin, `public.add_stock_material('${a.id}', ${fabric}, null)`, /หลาที่งานนี้ใช้ มากกว่า 0/)
    await reject('จำนวน 0 ถูกปฏิเสธ', U.admin, `public.add_stock_material('${a.id}', ${fabric}, 0)`, /มากกว่า 0/)
    await reject('ทศนิยมเกิน 2 ตำแหน่ง ถูกปฏิเสธ', U.admin, `public.add_stock_material('${a.id}', ${fabric}, 1.234)`, /ทศนิยมได้ไม่เกิน 2/)
    await reject('ถุงจำนวนไม่เต็ม ถูกปฏิเสธ', U.admin, `public.add_stock_material('${a.id}', ${bag}, 1.5)`, /จำนวนเต็ม/)
    await reject('ของที่ไม่มีในสต็อก ถูกปฏิเสธ', U.admin, `public.add_stock_material('${a.id}', 999999, 1)`, /ไม่พบรายการนี้ในสต็อก/)
    await reject('ไม่มีของและไม่ใส่วันคาดว่าได้รับ ถูกปฏิเสธ', U.admin, `public.add_stock_material('${a.id}', ${fabric}, 40, null, false)`, /วันเวลาที่คาดว่าจะได้รับ/)
    const before = await onHand(fabric)
    const m1 = await pass('แอดมินเพิ่มผ้าจากสต็อก 40 หลา (มีของแล้ว)', U.admin, `public.add_stock_material('${a.id}', ${fabric}, 40)`)
    const row1 = (await db.query('select name, stock_item_id, stock_qty, checked_at is not null as got, eta from public.job_materials where id = $1', [m1])).rows[0]
    ok('ชื่อรายการ = ชื่อของในสต็อก', row1?.name === 'ผ้าตัดสต็อก · ขาว')
    ok('เก็บของ + จำนวน', Number(row1?.stock_item_id) === Number(fabric) && Number(row1?.stock_qty) === 40)
    ok('มีของแล้ว = ติ๊กเลย ไม่มีวันคาดว่าได้รับ', row1?.got === true && row1?.eta === null)
    ok('เพิ่มในเช็คลิสต์ยังไม่ตัดสต็อก', await onHand(fabric) === before)
    ok('ประวัติงานบันทึกของ + จำนวน', await val(`select payload->>'qty' from public.events where job_id = $1 and type = 'material_added'`, [a.id]) === '40')
    await reject('เพิ่มของเดิมซ้ำ ถูกปฏิเสธ', U.admin, `public.add_stock_material('${a.id}', ${fabric}, 5)`, /อยู่ใน|ในรายการแล้ว · แก้จำนวน/)
    const m2 = await pass('เพิ่มถุงจากสต็อกพร้อมวันที่ของจะมา (ยังไม่ติ๊ก)', U.admin,
      `public.add_stock_material('${a.id}', ${bag}, 300, now() + interval '1 day', false)`)
    ok('ของที่ยังไม่มาไม่ถูกติ๊ก', await val('select checked_at from public.job_materials where id = $1', [m2]) === null)
    const typed = await call(U.admin, `public.add_job_material('${a.id}', 'ด้ายพิเศษ', null, true)`)
    ok('รายการที่พิมพ์เองยังใช้ได้ ไม่ตัดสต็อก', await val('select stock_item_id from public.job_materials where id = $1', [typed]) === null)
    await reject('ผูกรายการพิมพ์เองกับของที่อยู่ในรายการอื่นแล้ว ถูกปฏิเสธ', U.admin, `public.set_material_stock(${typed}, ${fabric}, 3)`, /อยู่ในรายการอื่น/)
    await reject('ผูกโดยไม่ใส่จำนวน ถูกปฏิเสธ', U.admin, `public.set_material_stock(${typed}, ${spare}, null)`, /มากกว่า 0/)
    await reject('ฝ่ายผลิตแก้จำนวนไม่ได้', U.prod, `public.set_material_stock(${m1}, ${fabric}, 30)`, /ทำขั้นนี้ไม่ได้/)
    await pass('ผูกรายการพิมพ์เองกับของในสต็อก + จำนวน', U.admin, `public.set_material_stock(${typed}, ${spare}, 4)`)
    ok('ผูกแล้วชื่อที่พิมพ์ไว้ไม่เปลี่ยน', await val('select name from public.job_materials where id = $1', [typed]) === 'ด้ายพิเศษ')
    await pass('เลิกตัดสต็อกรายการนั้น', U.admin, `public.set_material_stock(${typed}, null, null)`)
    ok('เลิกแล้วของ + จำนวนว่าง', (await val('select (stock_item_id is null and stock_qty is null)::text from public.job_materials where id = $1', [typed])) === 'true')
    const evBefore = await num(`select count(*) from public.events where job_id = $1 and type = 'material_stock_linked'`, [a.id])
    await pass('เลิกซ้ำ ไม่เพิ่มประวัติ', U.admin, `public.set_material_stock(${typed}, null, null)`)
    ok('เลิกซ้ำ ไม่เพิ่มประวัติ (นับ)', await num(`select count(*) from public.events where job_id = $1 and type = 'material_stock_linked'`, [a.id]) === evBefore)
    await pass('เปลี่ยนของของรายการที่เพิ่มจากสต็อก', U.admin, `public.set_material_stock(${m1}, ${spare}, 4)`)
    ok('เปลี่ยนของ = เปลี่ยนชื่อตามของใหม่', await val('select name from public.job_materials where id = $1', [m1]) === 'ผ้าสำรอง · ดำ')
    await pass('เปลี่ยนกลับเป็นผ้าเดิม 40 หลา', U.admin, `public.set_material_stock(${m1}, ${fabric}, 40)`)
    ok('ชื่อกลับเป็นผ้าเดิม', await val('select name from public.job_materials where id = $1', [m1]) === 'ผ้าตัดสต็อก · ขาว')
    ok('จำนวนโดยไม่มีของ ฐานข้อมูลไม่รับ', await (async () => {
      await db.exec('savepoint c')
      try { await db.query('update public.job_materials set stock_item_id = null where id = $1', [m1]); return false }
      catch { return true } finally { await db.exec('rollback to savepoint c') }
    })())
    ok('แก้ตาราง job_materials ตรงไม่ได้', await (async () => {
      await db.exec(`savepoint w; set role authenticated; select set_config('request.jwt.claim.sub', '${U.owner}', true)`)
      try { await db.query('update public.job_materials set stock_qty = 1 where id = $1', [m1]); return (await db.query('select stock_qty from public.job_materials where id = $1', [m1])).rows[0]?.stock_qty !== '1' }
      catch { return true } finally { await db.exec('rollback to savepoint w; reset role') }
    })())

    await call(U.admin, `public.check_material(${m2})`)
    await call(U.admin, `public.add_material_photos('${a.id}', array['${a.photo}'])`)
    const bagBefore = await onHand(bag)
    await reject('ยอดในสต็อกไม่พอ ปล่อยเข้าไลน์ไม่ได้ (บอกยอดที่เหลือ)', U.admin, `public.release_job('${a.id}')`, /ถุงตัดสต็อก · 20×30 ซม\." เหลือ 250 ใบ ไม่พอ \(งานนี้ใช้ 300\)/)
    ok('ปล่อยไม่สำเร็จ = งานยังรอผลิต ไม่ตัดสต็อก', await val('select phase from public.jobs where id = $1', [a.id]) === 'materials'
      && await onHand(bag) === bagBefore && await onHand(fabric) === 100)
    await call(U.admin, `public.set_material_stock(${m2}, ${bag}, 200)`)
    await pass('ยอดพอ ปล่อยเข้าไลน์ได้', U.admin, `public.release_job('${a.id}')`)
    ok('ปล่อยแล้วตัดผ้า 40 หลา', await onHand(fabric) === 60)
    ok('ปล่อยแล้วตัดถุง 200 ใบ', await onHand(bag) === 50)
    const moves = (await db.query(`select type, qty, job_id::text as job, reason, by::text as by from public.stock_moves where job_id = $1 order by id`, [a.id])).rows
    ok('รายการเบิก 2 รายการผูกงาน บันทึกว่าใครกดปล่อย', moves.length === 2 && moves.every(m => m.type === 'issue' && m.by === U.admin && m.reason === 'ตัดอัตโนมัติตอนปล่อยเข้าไลน์'))
    const evs = (await db.query(`select type, payload from public.events where job_id = $1 and type in ('released', 'stock_issued') order by id`, [a.id])).rows
    ok('ประวัติงาน: ปล่อยเข้าไลน์ แล้วเบิกวัตถุดิบ 2 รายการ (อัตโนมัติ)', evs.map(e => e.type).join() === 'released,stock_issued,stock_issued' && evs.slice(1).every(e => e.payload.auto === true))
    ok('ถุงลงถึงจุดสั่งซื้อ = เตือนกล่องจดหมาย', await num(`select count(*) from public.inbox_messages where kind = 'stock_low'`) >= 1)
    await reject('ปล่อยซ้ำ ไม่ตัดซ้ำ', U.admin, `public.release_job('${a.id}')`, /ปล่อยเข้าไลน์การผลิตไปแล้ว/)
    ok('ปล่อยซ้ำแล้วยอดเท่าเดิม', await onHand(fabric) === 60)
    await reject('ปล่อยแล้วแก้จำนวนไม่ได้', U.admin, `public.set_material_stock(${m1}, ${fabric}, 1)`, /ปล่อยเข้าไลน์การผลิตแล้ว/)
    await reject('ปล่อยแล้วเพิ่มของจากสต็อกไม่ได้', U.admin, `public.add_stock_material('${a.id}', ${spare}, 1)`, /ปล่อยเข้าไลน์การผลิตแล้ว/)
    const fabricMove = await val(`select id from public.stock_moves where job_id = $1 and item_id = $2`, [a.id, fabric])
    await pass('ฝ่ายผลิตคืนผ้าที่เหลือจากรายการเบิกอัตโนมัติได้', U.prod, `public.return_stock(${fabricMove}, 5)`)
    ok('คืนแล้วยอดกลับ', await onHand(fabric) === 65)
    const bagMove = await val(`select id from public.stock_moves where job_id = $1 and item_id = $2`, [a.id, bag])
    await pass('ฝ่ายผลิตยกเลิกรายการเบิกอัตโนมัติได้', U.prod, `public.void_stock_move(${bagMove}, 'จำนวนผิด')`)
    ok('ยกเลิกแล้วยอดกลับ', await onHand(bag) === 250)

    const b = await newJob('SC-MS-2')
    await call(U.admin, `public.add_stock_material('${b.id}', ${spare}, 11, now() + interval '1 day', false)`)
    await db.exec('update public.production_settings set materials_check = false')
    await reject('ปิดขั้นเช็ควัตถุดิบ: ยอดไม่พอก็ยังปล่อยไม่ได้', U.admin, `public.release_job('${b.id}')`, /ผ้าสำรอง · ดำ" เหลือ 10 หลา ไม่พอ/)
    await call(U.admin, `public.set_material_stock((select id from public.job_materials where job_id = '${b.id}'), ${spare}, 10)`)
    await pass('ปิดขั้นเช็ควัตถุดิบ: ไม่ติ๊กไม่ถ่ายรูปก็ปล่อยได้ และตัดสต็อก', U.admin, `public.release_job('${b.id}')`)
    ok('ตัดผ้าสำรองจนหมด', await onHand(spare) === 0)
    ok('หมด = เตือนกล่องจดหมาย', await num(`select count(*) from public.inbox_messages where kind = 'stock_out'`) >= 1)

    const c = await newJob('SC-MS-3')
    const m3 = await call(U.admin, `public.add_stock_material('${c.id}', ${spare}, 1, now() + interval '1 day', false)`)
    await db.exec('update public.production_settings set materials_check = false')
    await call(U.admin, `public.save_stock_item(${spare}, 'fabric', 'ผ้าสำรอง', 'ดำ', null, 0, false)`)
    await reject('ของถูกปิดใช้หลังเพิ่มในเช็คลิสต์ ปล่อยไม่ได้', U.admin, `public.release_job('${c.id}')`, /ปิดใช้ในสต็อกแล้ว/)
    await reject('เลือกของที่ปิดใช้ ถูกปฏิเสธ', U.admin, `public.set_material_stock(${m3}, ${spare}, 1)`, /ปิดใช้ในสต็อกแล้ว/)
    await pass('เลิกตัดสต็อกรายการนั้นแล้วปล่อยได้', U.admin, `public.set_material_stock(${m3}, null, null)`)
    await pass('ปล่อยงานที่ไม่มีของจากสต็อก (ไม่ตัดอะไร)', U.admin, `public.release_job('${c.id}')`)
    ok('งานที่ไม่มีของจากสต็อกไม่มีรายการเบิก', await num('select count(*) from public.stock_moves where job_id = $1', [c.id]) === 0)

    const d = await newJob('SC-MS-4')
    await call(U.admin, `public.add_stock_material('${d.id}', ${fabric}, 1)`)
    await call(U.mgr, `public.cancel_job('${d.id}', 'ลูกค้ายกเลิก')`).catch(() => null)
    if (await val('select phase from public.jobs where id = $1', [d.id]) === 'cancelled') {
      await reject('งานยกเลิกแล้ว ปล่อยไม่ได้ ไม่ตัดสต็อก', U.admin, `public.release_job('${d.id}')`, /ถูกยกเลิกแล้ว/)
      await reject('งานยกเลิกแล้ว เพิ่มของจากสต็อกไม่ได้', U.admin, `public.add_stock_material('${d.id}', ${bag}, 1)`, /ถูกยกเลิกแล้ว/)
    } else ok('ยกเลิกงานที่รอผลิตได้ (เตรียมทดสอบ)', false, 'cancel_job ไม่สำเร็จ')
    const e = await newJob('SC-MS-5')
    await call(U.prod, `public.count_stock(${fabric}, 100)`)
    await pass('ฝ่ายผลิตเบิกให้งานที่ยังรอผลิตเองไปก่อน 15 หลา', U.prod, `public.issue_stock(${fabric}, 15, '${e.id}')`)
    await pass('เจ้าของเพิ่มของจากสต็อกในเช็คลิสต์ได้', U.owner, `public.add_stock_material('${e.id}', ${fabric}, 40)`)
    await db.exec('update public.production_settings set materials_check = false')
    await pass('ปล่อยงานที่เบิกไปบางส่วนแล้ว', U.admin, `public.release_job('${e.id}')`)
    ok('ตัดเฉพาะส่วนที่ขาด (40 − 15 = 25) ไม่ตัดซ้ำ', await onHand(fabric) === 60)
    ok('งานนี้ใช้ผ้าสุทธิ 40 หลา', await num(`select -sum(qty) from public.stock_moves where job_id = $1`, [e.id]) === 40)
    ok('ประวัติบอกจำนวนที่วางแผน + ที่เบิกไปแล้ว', await val(`select concat_ws('/', (payload->>'qty')::numeric::float8, (payload->>'planned')::numeric::float8, (payload->>'already')::numeric::float8)
      from public.events where job_id = $1 and type = 'stock_issued' and payload->>'auto' = 'true'`, [e.id]) === '25/40/15')
    const f = await newJob('SC-MS-6')
    await call(U.prod, `public.issue_stock(${fabric}, 50, '${f.id}')`)
    await call(U.admin, `public.add_stock_material('${f.id}', ${fabric}, 40)`)
    await db.exec('update public.production_settings set materials_check = false')
    await pass('เบิกไปแล้วเกินจำนวนในเช็คลิสต์ ปล่อยได้ ไม่ตัดเพิ่ม', U.admin, `public.release_job('${f.id}')`)
    ok('ไม่มีรายการเบิกอัตโนมัติเมื่อเบิกครบแล้ว', await num(`select count(*) from public.stock_moves where job_id = $1`, [f.id]) === 1 && await onHand(fabric) === 10)
    await call(U.prod, `public.count_stock(${fabric}, 5)`)
    const g = await newJob('SC-MS-7')
    await call(U.prod, `public.issue_stock(${fabric}, 2, '${g.id}')`)
    await call(U.admin, `public.add_stock_material('${g.id}', ${fabric}, 20)`)
    await db.exec('update public.production_settings set materials_check = false')
    await reject('ส่วนที่ขาดเกินยอด ปล่อยไม่ได้ บอกที่เบิกไปแล้ว', U.admin, `public.release_job('${g.id}')`,
      /เหลือ 3 หลา ไม่พอ \(งานนี้ใช้ 20 · เบิกไปแล้ว 2 · ต้องตัดอีก 18\)/)

    const h = await newJob('SC-MS-8')
    await db.query(`insert into public.job_materials (job_id, name, dept, checked_at, stock_item_id) values ($1, 'ผ้าผูกแบบเก่า', 'admin', now(), $2)`, [h.id, fabric])
    await db.exec('update public.production_settings set materials_check = false')
    await reject('รายการผูกแบบเก่าที่ไม่มีจำนวน ปล่อยไม่ได้ บอกให้ใส่จำนวน', U.admin, `public.release_job('${h.id}')`, /ใส่จำนวนที่งานนี้ใช้ของ "ผ้าผูกแบบเก่า"/)

    const k = await newJob('SC-MS-9')
    const km = await call(U.admin, `public.add_stock_material('${k.id}', ${fabric}, 1)`)
    await call(U.admin, `public.add_job_material('${k.id}', 'ถุงตัดสต็อก · 20×30 ซม.', null, true)`)
    await reject('เปลี่ยนของแล้วชื่อใหม่ชนกับรายการพิมพ์เอง ถูกปฏิเสธ (ชื่อกับของต้องตรงกัน)', U.admin, `public.set_material_stock(${km}, ${bag}, 1)`, /มีรายการชื่อ "ถุงตัดสต็อก · 20×30 ซม\." ในงานนี้แล้ว/)
    ok('ถูกปฏิเสธแล้วรายการเดิมไม่เปลี่ยน', Number(await val('select stock_item_id from public.job_materials where id = $1', [km])) === Number(fabric))

    await db.exec('update public.production_settings set materials_check = true')
    const v = await newJob('SC-MS-10')
    await call(U.admin, `public.add_stock_material('${v.id}', ${bag}, 10)`)
    const vendor = await val(`insert into public.vendors (name) values ('บริษัทรับผลิตตัดสต็อก') returning id`)
    const bagBeforeOut = await onHand(bag)
    await pass('ส่งออกบริษัทภายนอกจากรอผลิตได้', U.admin, `public.send_out('${v.id}', ${vendor}, null, now() + interval '1 hour', 2, now() + interval '3 days', 'ส่งจากรอผลิต')`)
    ok('ส่งออกบริษัทภายนอก ไม่ตัดสต็อก (บริษัทจัดหาเอง)', await onHand(bag) === bagBeforeOut && await num('select count(*) from public.stock_moves where job_id = $1', [v.id]) === 0)

    ok('ยอดสต็อก = ผลรวมสมุดรายการทุกของ', await val(`select bool_and(s.on_hand = coalesce((select sum(m.qty) from public.stock_moves m where m.item_id = s.id), 0))::text
      from public.stock_items s where s.id in (${fabric}, ${bag}, ${spare})`) === 'true')
  } finally {
    await db.exec('rollback')
  }
}
