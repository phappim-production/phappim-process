// ใบจัดซื้อ: สิทธิ์ทุกบทบาท · รายการจากเช็คลิสต์ (ไม่ใช่สต็อก/ฟิล์ม/ได้รับแล้ว/อยู่ใบอื่น) · สั่งซื้อแล้ว → วันของถึงลงเช็คลิสต์ · ได้รับ = ติ๊กเช็คลิสต์ · ราคาเห็นเฉพาะบางบทบาท · เตือนของเลยวันถึง
import { readFileSync } from 'node:fs'

export async function purchaseOrderTests({ db, ok }) {
  for (const file of ['20261231340000_purchase_orders.sql', '20261231350000_purchase_order_fixes.sql', '20261231360000_po_number_from_job.sql', '20261231470000_po_after_done.sql']) {
    try { await db.exec(readFileSync(new URL(`../migrations/${file}`, import.meta.url), 'utf8')); ok(`รันซ้ำบนฐานที่ลงแล้วได้: ${file}`, true) }
    catch (e) { ok(`รันซ้ำบนฐานที่ลงแล้วได้: ${file}`, false, e.message.split('\n')[0]) }
  }
  const U = {
    admin: '00000000-0000-0000-0000-00000000b901', prod: '00000000-0000-0000-0000-00000000b902',
    buy: '00000000-0000-0000-0000-00000000b903', mgr: '00000000-0000-0000-0000-00000000b904',
    qc: '00000000-0000-0000-0000-00000000b905', staff: '00000000-0000-0000-0000-00000000b906',
    sup: '00000000-0000-0000-0000-00000000b907',
  }
  const one = async (sql, args = []) => (await db.query(sql, args)).rows[0]
  let sp = 0
  const call = async (uid, sql) => {
    const name = 'po' + (++sp)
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
  const lit = v => `'${JSON.stringify(v).replace(/'/g, "''")}'::jsonb`
  const receive = (no, route = 'normal') => call(U.admin, `public.receive_job(p_confirmation_no => '${no}', p_customer_name => 'ลูกค้าใบจัดซื้อ', p_job_name => 'เสื้อทีม',
    p_product_type_code => 'tshirt', p_qty => 100, p_unit => 'ตัว', p_due_date => current_date + 30, p_route_code => '${route}',
    p_confirmation_pdf_path => null, p_spare_qty => 0, p_confirmation_rev => 0, p_spec => '{}'::jsonb, p_needs_sample => false)::text`)
  const add = (job, name) => call(U.admin, `public.add_job_material('${job}', '${name}', now() + interval '5 days')`)
  const line = (id, qty = 60, unit = 'หลา', note = null) => ({ material_id: Number(id), qty, unit, note })
  const issue = (job, lines, supplier = null) => `public.issue_purchase_order('${job}', ${lit(lines)}${supplier ? `, '${supplier}'` : ''})`
  const tomorrow = `((date_trunc('day', now() at time zone 'Asia/Bangkok') + interval '1 day 10 hours') at time zone 'Asia/Bangkok')`

  await db.exec('begin')
  try {
    await db.exec(`
      insert into auth.users values ('${U.admin}','po-admin@test'),('${U.prod}','po-prod@test'),('${U.buy}','po-buy@test'),('${U.mgr}','po-mgr@test'),
        ('${U.qc}','po-qc@test'),('${U.staff}','po-staff@test'),('${U.sup}','po-sup@test');
      insert into public.profiles (user_id,name,role,section,active) values
        ('${U.admin}','แอดมิน ใบจัดซื้อ','admin',null,true),('${U.prod}','ฝ่ายผลิต ใบจัดซื้อ','production',null,true),
        ('${U.buy}','จัดซื้อ ทดสอบ','purchasing',null,true),('${U.mgr}','ผู้บริหาร ใบจัดซื้อ','manager',null,true),
        ('${U.qc}','QC ใบจัดซื้อ','qc',null,true),('${U.staff}','พนักงาน ใบจัดซื้อ','staff',null,true),('${U.sup}','ผู้ควบคุม ใบจัดซื้อ','supervisor',1,true);
      update public.production_settings set materials_check = true;
    `)
    ok('บันทึกบทบาทจัดซื้อได้', (await one(`select role from public.profiles where user_id = $1`, [U.buy]))?.role === 'purchasing')

    const a = await receive('SC-PO-A')
    const fabric = await add(a, 'ผ้าคอตตอน')
    const label = await add(a, 'ป้ายคอ')
    const thread = await add(a, 'ด้ายสีดำ')
    const have = await call(U.admin, `public.add_job_material('${a}', 'ถุงแพ็ค', null, true)`)
    const stockId = (await one(`insert into public.stock_items (kind, name, on_hand) values ('fabric', 'ผ้าสต็อกใบจัดซื้อ', 100) returning id`)).id
    const stocked = await call(U.admin, `public.add_stock_material('${a}', ${stockId}, 10)`)

    for (const [who, uid] of [['จัดซื้อ', U.buy], ['ผู้บริหาร', U.mgr], ['QC', U.qc], ['พนักงานสถานี', U.staff], ['ผู้ควบคุมงาน', U.sup]]) {
      await reject(`${who}ออกใบจัดซื้อไม่ได้`, uid, issue(a, [line(fabric)]), /บทบาทของคุณ/)
    }
    await reject('ไม่เลือกรายการ ออกใบไม่ได้', U.admin, issue(a, []), /เลือกวัตถุดิบที่จะซื้ออย่างน้อย 1 รายการ/)
    await reject('จำนวน 0 ออกใบไม่ได้', U.admin, issue(a, [line(fabric, 0)]), /ใส่จำนวนที่จะซื้อของ "ผ้าคอตตอน"/)
    await reject('จำนวนไม่ใช่ตัวเลข ออกใบไม่ได้', U.admin, issue(a, [{ material_id: Number(fabric), qty: 'สิบ', unit: 'หลา' }]), /ใส่จำนวนที่จะซื้อ/)
    await reject('ไม่ใส่หน่วย ออกใบไม่ได้', U.admin, issue(a, [line(fabric, 60, '  ')]), /ใส่หน่วยของ "ผ้าคอตตอน"/)
    await reject('เลือกรายการซ้ำในใบเดียว ออกใบไม่ได้', U.admin, issue(a, [line(fabric), line(fabric)]), /เลือก "ผ้าคอตตอน" ซ้ำ/)
    await reject('รายการที่ได้รับแล้ว ออกใบไม่ได้', U.admin, issue(a, [line(have, 1, 'แพ็ค')]), /ติ๊กว่าได้รับแล้ว ไม่ต้องซื้อ/)
    await reject('รายการเบิกจากสต็อก ออกใบไม่ได้', U.admin, issue(a, [line(stocked)]), /เบิกจากสต็อก ไม่ต้องซื้อ/)
    const other = await receive('SC-PO-OTHER')
    const otherItem = await add(other, 'ผ้างานอื่น')
    await reject('รายการของงานอื่น ออกใบไม่ได้', U.admin, issue(a, [line(otherItem)]), /ไม่ใช่ของงานนี้/)
    await reject('รหัสรายการไม่ใช่จำนวนเต็ม บอกเป็นภาษาไทย', U.admin, issue(a, [{ material_id: 1.5, qty: 1, unit: 'หลา' }]), /โหลดหน้าใหม่/)
    await reject('รหัสรายการใหญ่เกิน บอกเป็นภาษาไทย', U.admin, `public.issue_purchase_order('${a}', '[{"material_id": 1e30, "qty": 1, "unit": "หลา"}]'::jsonb)`, /โหลดหน้าใหม่/)

    const first = await pass('ฝ่ายผลิตออกใบจัดซื้อตอนงานรอผลิต', U.prod, issue(a, [line(fabric, 60, 'หลา', 'สีดำ'), line(label, 120, 'ชิ้น')], 'ร้านผ้าจำลอง'))
    ok('เลขที่ใบ = เลข SC ของงาน', first?.doc_no === 'SC-PO-A', first?.doc_no)
    const po = first?.id
    const lines = (await db.query(`select id, name, qty::text, unit, note from public.purchase_order_lines where po_id = $1 order by seq`, [po])).rows
    ok('ใบเก็บรายการตามลำดับพร้อมจำนวน/หน่วย', lines.length === 2 && lines[0].name === 'ผ้าคอตตอน' && lines[0].qty === '60' && lines[0].note === 'สีดำ' && lines[1].unit === 'ชิ้น', JSON.stringify(lines))
    ok('ใบใหม่สถานะรอสั่งซื้อ', (await one(`select status, supplier from public.purchase_orders where id = $1`, [po]))?.status === 'pending')
    const msg = await one(`select title, body, audience from public.inbox_messages where dedupe_key = $1`, ['po:new:' + po])
    ok('แจ้งจัดซื้อเมื่อออกใบ', msg?.audience?.join() === 'purchasing' && msg.title.includes(first?.doc_no) && msg.body.includes('ผ้าคอตตอน'), JSON.stringify(msg))
    ok('จัดซื้ออ่านข้อความแจ้งได้', (await call(U.buy, `(select count(*)::int from public.inbox_messages where dedupe_key = 'po:new:${po}')`)) === 1)
    ok('QC ไม่เห็นข้อความแจ้งใบจัดซื้อ', (await call(U.qc, `(select count(*)::int from public.inbox_messages where dedupe_key = 'po:new:${po}')`)) === 0)
    ok('ประวัติงานมี "ออกใบจัดซื้อ"', !!(await one(`select 1 from public.events where job_id = $1 and type = 'po_issued' and payload->>'doc_no' = $2`, [a, first?.doc_no])))
    await reject('รายการที่อยู่ในใบอื่นแล้ว ออกซ้ำไม่ได้', U.admin, issue(a, [line(fabric)]), new RegExp(`อยู่ในใบจัดซื้อ ${first?.doc_no} แล้ว`))
    const second = await pass('แอดมินออกใบที่ 2 ของงานเดียวกัน', U.admin, issue(a, [line(thread, 5, 'หลอด')]))
    ok('ใบที่ 2 ของงานเดียวกัน = เลข SC/2', second?.doc_no === 'SC-PO-A/2', second?.doc_no)

    for (const [who, uid, n] of [['จัดซื้อ', U.buy, 2], ['ผู้ควบคุมงาน', U.sup, 2], ['ผู้บริหาร', U.mgr, 2], ['QC', U.qc, 0], ['พนักงานสถานี', U.staff, 0]]) {
      ok(`${who}${n ? 'อ่าน' : 'ไม่เห็น'}ใบจัดซื้อ`, (await call(uid, `(select count(*)::int from public.purchase_orders where job_id = '${a}')`)) === n)
    }
    ok('จัดซื้ออ่านงานและรายการวัตถุดิบของใบได้', (await call(U.buy, `(select count(*)::int from public.jobs where id = '${a}')`)) === 1
      && (await call(U.buy, `(select count(*)::int from public.job_materials where id = ${fabric})`)) === 1)
    ok('จัดซื้อดูสต็อกได้ แต่ไม่เห็นราคาสต็อก', (await call(U.buy, `(select count(*)::int from public.stock_items where id = ${stockId})`)) === 1
      && (await call(U.buy, `(select count(*)::int from public.stock_costs)`)) === 0)
    ok('จัดซื้อและผู้ควบคุมงานเปิดหน้าสต็อกได้ (รายการรอใส่ราคาไม่ปฏิเสธ)', await (async () => {
      try { await call(U.buy, '(select count(*) from public.stock_unpriced())'); await call(U.sup, '(select count(*) from public.stock_unpriced())'); return true } catch { return false }
    })())
    await reject('จัดซื้อรับของเข้าสต็อกไม่ได้', U.buy, `public.receive_stock(${stockId}, 5, null, 'ร้านทดสอบ', 1)`, /บทบาท|สิทธิ์/)
    const direct = async (uid, sql) => {
      await db.exec(`savepoint direct; set role authenticated; select set_config('request.jwt.claim.sub', '${uid}', true)`)
      try { await db.exec(sql); return false } catch (e) { return /permission denied|row-level security/.test(e.message) } finally { await db.exec('rollback to savepoint direct; reset role') }
    }
    ok('จัดซื้อแก้ตารางใบตรงไม่ได้ (ต้องผ่าน RPC)', await direct(U.buy, `update public.purchase_orders set status = 'ordered'`))
    ok('แอดมินเพิ่มรายการในใบตรงไม่ได้', await direct(U.admin, `insert into public.purchase_order_lines (po_id, seq, name, qty, unit) values (${po}, 9, 'x', 1, 'ชิ้น')`))

    await pass('แก้รายการใบที่ยังไม่สั่ง (เปลี่ยนจำนวนผ้า เอาป้ายคอออก)', U.admin,
      `public.update_purchase_order(${po}, ${lit([line(fabric, 65, 'หลา')])}, 'ร้านผ้าจำลอง', 'ด่วน')`)
    ok('แก้แล้วเหลือ 1 รายการ จำนวนใหม่', (await one(`select count(*)::int n, max(qty)::text q from public.purchase_order_lines where po_id = $1`, [po]))?.q === '65')
    await reject('จัดซื้อแก้รายการในใบไม่ได้', U.buy, `public.update_purchase_order(${po}, ${lit([line(fabric)])})`, /บทบาทของคุณ \(purchasing\)/)
    const third = await pass('ป้ายคอที่เอาออกจากใบแล้ว ออกใบใหม่ได้', U.admin, issue(a, [line(label, 120, 'ชิ้น')]))

    const fabricLine = (await one(`select id from public.purchase_order_lines where po_id = $1`, [po])).id
    await reject('ยังไม่สั่งซื้อ กดได้รับไม่ได้', U.buy, `public.receive_po_line(${fabricLine})`, /ยังไม่ได้กด "สั่งซื้อแล้ว"/)
    await reject('วันของถึงก่อนวันนี้ บันทึกสั่งซื้อไม่ได้', U.buy, `public.mark_po_ordered(${po}, now() - interval '2 days')`, /ต้องหลังเวลานี้/)
    await reject('วันของถึงเป็นเวลาที่ผ่านไปแล้วของวันนี้ บันทึกสั่งซื้อไม่ได้', U.buy, `public.mark_po_ordered(${po}, now() - interval '1 minute')`, /ต้องหลังเวลานี้/)
    await reject('ไม่ใส่วันของถึง บันทึกสั่งซื้อไม่ได้', U.buy, `public.mark_po_ordered(${po}, null)`, /เลือกวันเวลาที่คาดว่าของจะถึง/)
    await reject('QC บันทึกสั่งซื้อไม่ได้', U.qc, `public.mark_po_ordered(${po}, ${tomorrow})`, /บทบาทของคุณ \(qc\)/)
    await pass('จัดซื้อบันทึกสั่งซื้อแล้ว + วันของถึง + ร้าน', U.buy, `public.mark_po_ordered(${po}, ${tomorrow}, 'ร้านผ้าสยาม')`)
    const ordered = await one(`select status, eta, supplier, ordered_by from public.purchase_orders where id = $1`, [po])
    ok('ใบเป็นสั่งแล้ว เก็บร้านและคนสั่ง', ordered?.status === 'ordered' && ordered.supplier === 'ร้านผ้าสยาม' && ordered.ordered_by === U.buy, JSON.stringify(ordered))
    const fabricEta = (await one(`select eta from public.job_materials where id = $1`, [fabric]))?.eta
    ok('วันของถึงเขียนลงเช็คลิสต์วัตถุดิบ', fabricEta?.getTime() === ordered?.eta?.getTime(), String(fabricEta))
    ok('ประวัติงานมี "สั่งซื้อแล้ว"', !!(await one(`select 1 from public.events where job_id = $1 and type = 'po_ordered'`, [a])))
    await reject('เลื่อนวันของถึงโดยไม่มีเหตุผลไม่ได้', U.buy, `public.mark_po_ordered(${po}, ${tomorrow} + interval '2 days')`, /ใส่เหตุผลที่เลื่อนวันของถึง/)
    await pass('เลื่อนวันของถึงพร้อมเหตุผล', U.buy, `public.mark_po_ordered(${po}, ${tomorrow} + interval '2 days', null, 'ร้านของหมด')`)
    ok('เลื่อนแล้วเช็คลิสต์ตามวันใหม่', (await one(`select (m.eta = po.eta) same from public.job_materials m, public.purchase_orders po where m.id = $1 and po.id = $2`, [fabric, po]))?.same === true)
    ok('ประวัติงานมี "เลื่อนวันของถึง" พร้อมเหตุผล', (await one(`select payload->>'reason' r from public.events where job_id = $1 and type = 'po_eta_changed'`, [a]))?.r === 'ร้านของหมด')
    await reject('ใบที่สั่งแล้ว แก้รายการไม่ได้', U.admin, `public.update_purchase_order(${po}, ${lit([line(fabric)])})`, /สั่งซื้อ แล้ว แก้รายการไม่ได้/)

    await reject('ฝ่ายผลิตใส่ราคาไม่ได้', U.prod, `public.set_po_price(${fabricLine}, 4500)`, /บทบาทของคุณ \(production\)/)
    await pass('จัดซื้อใส่ราคา', U.buy, `public.set_po_price(${fabricLine}, 4500.5)`)
    await reject('ราคาเกิน 100 ล้าน บอกว่าสูงเกินไป', U.buy, `public.set_po_price(${fabricLine}, 100000001)`, /ราคาสูงเกินไป/)
    await reject('ราคาติดลบไม่ได้', U.buy, `public.set_po_price(${fabricLine}, -1)`, /ราคาต้องเป็น 0 ขึ้นไป/)
    ok('จัดซื้อเห็นราคา', (await call(U.buy, `(select price::text from public.purchase_order_prices where line_id = ${fabricLine})`)) === '4500.50')
    ok('ผู้บริหารเห็นราคา', (await call(U.mgr, `(select count(*)::int from public.purchase_order_prices where line_id = ${fabricLine})`)) === 1)
    ok('ฝ่ายผลิตไม่เห็นราคา', (await call(U.prod, `(select count(*)::int from public.purchase_order_prices where line_id = ${fabricLine})`)) === 0)

    await db.query(`update public.job_materials set eta = now() - interval '1 day' where id = $1`, [fabric])
    const lateEta = `(select eta from public.purchase_orders where id = ${po})`
    await pass('ใบเลยวันถึง แก้ชื่อร้านโดยไม่เลื่อนวันได้', U.buy, `public.mark_po_ordered(${po}, ${lateEta}, 'ร้านผ้าสยาม')`)
    await reject('ใบเลยวันถึง เลื่อนไปวันที่ผ่านแล้วไม่ได้', U.buy, `public.mark_po_ordered(${po}, now() - interval '2 hours', null, 'ร้านช้า')`, /ต้องหลังเวลานี้/)
    await db.query(`select private.purchase_scan()`)
    const late = await one(`select audience, body from public.inbox_messages where dedupe_key like $1`, [`po:late:${po}:%`])
    ok('ของเลยวันถึง เตือนจัดซื้อ', late?.audience?.join() === 'purchasing' && late.body.includes('ผ้าคอตตอน') && late.body.includes('ร้านผ้าสยาม'), JSON.stringify(late))
    ok('เตือนของเลยวันถึงวันละครั้ง', (await db.query(`select private.purchase_scan() n`)).rows[0].n === 0)

    await pass('จัดซื้อกดได้รับผ้า', U.buy, `public.receive_po_line(${fabricLine})`)
    const got = await one(`select checked_at, checked_by from public.job_materials where id = $1`, [fabric])
    ok('ได้รับ = ติ๊กเช็คลิสต์วัตถุดิบ', !!got?.checked_at && got.checked_by === U.buy, JSON.stringify(got))
    ok('ประวัติงานบอกว่ามาจากใบจัดซื้อ', (await one(`select payload->>'po' po from public.events where job_id = $1 and type = 'material_checked' order by id desc limit 1`, [a]))?.po === first?.doc_no)
    ok('ได้รับครบแล้ว ไม่เตือนของเลยวันถึงอีก', await (async () => {
      await db.query(`delete from public.inbox_messages where dedupe_key like 'po:late:%'`)
      return (await db.query(`select private.purchase_scan() n`)).rows[0].n === 0
    })())
    await reject('ได้รับของแล้ว ยกเลิกใบไม่ได้', U.admin, `public.cancel_purchase_order(${po}, 'ลูกค้ายกเลิก')`, /ได้รับของแล้วบางรายการ \(ผ้าคอตตอน\)/)
    const evBefore = (await one(`select count(*)::int n from public.events where job_id = $1`, [a])).n
    await pass('กดได้รับโดยไม่ระบุค่า = ได้รับ', U.buy, `public.receive_po_line(${fabricLine}, null)`)
    ok('กดได้รับซ้ำโดยไม่ระบุค่า ไม่เพิ่มประวัติผิด', (await one(`select count(*)::int n from public.events where job_id = $1`, [a])).n === evBefore)
    await pass('ยกเลิกติ๊กได้รับ', U.buy, `public.receive_po_line(${fabricLine}, false)`)
    ok('ยกเลิกติ๊กแล้วเช็คลิสต์กลับเป็นยังไม่ได้รับ', (await one(`select checked_at from public.job_materials where id = $1`, [fabric]))?.checked_at === null)

    const keep = (await db.query(`select name from public.job_materials where job_id = $1 and id <> $2 order by id`, [a, fabric])).rows.map(r => `'${r.name}'`).join(', ')
    await reject('ลบวัตถุดิบที่อยู่ในใบจัดซื้อไม่ได้', U.admin,
      `public.set_job_materials('${a}', array[${keep}])`, new RegExp(`"ผ้าคอตตอน" อยู่ในใบจัดซื้อ ${first?.doc_no}`))
    await reject('จัดซื้อยกเลิกใบไม่ได้', U.buy, `public.cancel_purchase_order(${po}, 'ไม่ซื้อแล้ว')`, /บทบาทของคุณ \(purchasing\)/)
    await reject('ยกเลิกใบโดยไม่มีเหตุผลไม่ได้', U.admin, `public.cancel_purchase_order(${po}, '  ')`, /ใส่เหตุผลที่ยกเลิกใบจัดซื้อ/)
    await pass('แอดมินยกเลิกใบพร้อมเหตุผล', U.admin, `public.cancel_purchase_order(${po}, 'ลูกค้าส่งผ้ามาเอง')`)
    ok('ยกเลิกใบแล้วแจ้งจัดซื้อ (สั่งร้านไปแล้ว ให้แจ้งร้าน)', await (async () => {
      const m = await one(`select audience, body from public.inbox_messages where dedupe_key = $1`, [`po:cancelled:${po}`])
      return m?.audience?.join() === 'purchasing' && m.body.includes('ลูกค้าส่งผ้ามาเอง') && m.body.includes('แจ้งร้าน')
    })())
    ok('ใบเป็นยกเลิก เก็บเหตุผล', (await one(`select status, cancel_reason from public.purchase_orders where id = $1`, [po]))?.cancel_reason === 'ลูกค้าส่งผ้ามาเอง')
    await reject('ใบที่ยกเลิกแล้ว กดได้รับไม่ได้', U.buy, `public.receive_po_line(${fabricLine})`, /ถูกยกเลิกแล้ว/)
    await reject('ยกเลิกซ้ำไม่ได้', U.admin, `public.cancel_purchase_order(${po}, 'ซ้ำ')`, /ถูกยกเลิกไปแล้ว/)
    await pass('ยกเลิกใบแล้ว ลบวัตถุดิบนั้นได้', U.admin, `public.set_job_materials('${a}', array[${keep}])`)
    ok('ใบที่ยกเลิกยังเก็บชื่อรายการเดิม', (await one(`select name, material_id from public.purchase_order_lines where id = $1`, [fabricLine]))?.name === 'ผ้าคอตตอน')

    const film = await receive('SC-PO-FILM', 'dtf')
    const filmItem = (await one(`select id from public.job_materials where job_id = $1 and key is not null`, [film]))?.id
    await reject('รายการฟิล์ม ออกใบจัดซื้อไม่ได้ (ขั้นตอนฟิล์มเดิม)', U.admin, issue(film, [line(filmItem, 1, 'แผ่น')]), /ขั้นตอนฟิล์มเดิม/)

    const c = await receive('SC-PO-CANCEL')
    const cItem = await add(c, 'ผ้าโพลี')
    const cPo = (await call(U.admin, issue(c, [line(cItem)])))?.id
    const cItem2 = await add(c, 'ผ้าซับ')
    const cItem3 = await add(c, 'กระดุม')
    const cOrdered = (await call(U.admin, issue(c, [line(cItem2)], 'ร้านซับใน')))?.id
    await call(U.buy, `public.mark_po_ordered(${cOrdered}, ${tomorrow})`)
    const cGot = (await call(U.admin, issue(c, [line(cItem3, 50, 'เม็ด')])))?.id
    await call(U.buy, `public.mark_po_ordered(${cGot}, ${tomorrow})`)
    await call(U.buy, `public.receive_po_line((select id from public.purchase_order_lines where po_id = ${cGot}))`)
    await call(U.mgr, `public.cancel_job('${c}', 'ลูกค้ายกเลิกงานทดสอบใบจัดซื้อ')`)
    const cStatus = async id => (await one(`select status, cancel_reason from public.purchase_orders where id = $1`, [id]))
    ok('ยกเลิกงาน = ใบรอสั่งซื้อยกเลิกตาม', (await cStatus(cPo))?.status === 'cancelled' && (await cStatus(cPo))?.cancel_reason === 'งานถูกยกเลิก')
    ok('ยกเลิกงาน = ใบสั่งแล้วที่ยังไม่ได้ของยกเลิกตาม', (await cStatus(cOrdered))?.status === 'cancelled')
    ok('ยกเลิกงาน = ใบที่ได้รับของแล้วคงไว้', (await cStatus(cGot))?.status === 'ordered')
    ok('ยกเลิกงานแล้วแจ้งจัดซื้อทุกใบที่ยกเลิกตาม', await (async () => {
      const rows = (await db.query(`select dedupe_key, body from public.inbox_messages where dedupe_key in ($1, $2) and audience = array['purchasing']`, [`po:cancelled:${cPo}`, `po:cancelled:${cOrdered}`])).rows
      return rows.length === 2 && rows.some(r => r.body.includes('แจ้งร้าน ร้านซับใน'))
    })())
    ok('ประวัติงานมียกเลิกใบตามงาน', (await one(`select count(*)::int n from public.events where job_id = $1 and type = 'po_cancelled'`, [c])).n === 2)
    await reject('งานที่ยกเลิก ออกใบจัดซื้อไม่ได้', U.admin, issue(c, [line(cItem)]), /งานนี้ถูกยกเลิกแล้ว/)
    await reject('งานที่ยกเลิก บันทึกสั่งซื้อไม่ได้', U.buy, `public.mark_po_ordered(${cGot}, ${tomorrow} + interval '1 day', null, 'เลื่อน')`, /ถูกยกเลิกแล้ว · ใบจัดซื้อนี้ทำต่อไม่ได้/)
    await reject('ใบที่ยกเลิกตามงาน ยกเลิกซ้ำไม่ได้', U.prod, `public.cancel_purchase_order(${cPo}, 'ซ้ำ')`, /ถูกยกเลิกไปแล้ว/)

    const d = await receive('SC-PO-FIX')
    const dFab = await add(d, 'ผ้าร่ม')
    const dZip = await add(d, 'ซิป')
    const dPo = (await call(U.admin, issue(d, [line(dFab), line(dZip, 100, 'เส้น')])))?.id
    const dLine = async mat => (await one(`select id from public.purchase_order_lines where po_id = $1 and material_id = $2`, [dPo, mat]))?.id
    await call(U.buy, `public.set_po_price(${await dLine(dFab)}, 3000)`)
    await pass('แก้ใบรอสั่ง (เปลี่ยนหมายเหตุ)', U.admin, `public.update_purchase_order(${dPo}, ${lit([line(dFab), line(dZip, 120, 'เส้น')])}, null, 'ด่วน')`)
    ok('แก้ใบแล้วราคาที่ใส่ไว้ไม่หาย', (await one(`select p.price::text, p.set_by from public.purchase_order_prices p where p.line_id = $1`, [await dLine(dFab)]))?.price === '3000.00')
    ok('ราคายังเป็นของคนใส่เดิม', (await one(`select p.set_by from public.purchase_order_prices p where p.line_id = $1`, [await dLine(dFab)]))?.set_by === U.buy)
    const stock2 = (await one(`insert into public.stock_items (kind, name, on_hand) values ('fabric', 'ผ้าร่มสต็อก', 50) returning id`)).id
    await reject('ของที่อยู่ในใบจัดซื้อ ผูกสต็อกไม่ได้', U.admin, `public.set_material_stock(${dFab}, ${stock2}, 5)`, /อยู่ในใบจัดซื้อ SC-PO-FIX.*ยกเลิกใบหรือเอาออกจากใบก่อน/)
    await pass('ติ๊กของในใบรอสั่งจากเช็คลิสต์ (ของมาจากที่อื่น)', U.admin, `public.check_material(${dZip})`)
    await pass('ใบรอสั่งที่มีของติ๊กแล้ว ยังแก้ร้านได้', U.admin, `public.update_purchase_order(${dPo}, ${lit([line(dFab), line(dZip, 120, 'เส้น')])}, 'ร้านร่ม')`)
    await pass('ใบรอสั่งที่มีของติ๊กแล้ว ยังยกเลิกได้', U.prod, `public.cancel_purchase_order(${dPo}, 'ได้ของจากที่อื่น')`)
    await pass('ยกเลิกใบแล้ว ผูกสต็อกได้', U.admin, `public.set_material_stock(${dFab}, ${stock2}, 5)`)

    const delJob = await receive('SC-PO-DEL')
    const delItem = await add(delJob, 'ผ้าลบงาน')
    await call(U.admin, issue(delJob, [line(delItem)]))
    try { await db.exec(`alter table public.events disable trigger events_append_only; delete from public.jobs where id = '${delJob}'; alter table public.events enable trigger events_append_only`); ok('ลบทั้งงานที่มีใบจัดซื้อได้ (ทดสอบล้างข้อมูล)', true) }
    catch (e) { ok('ลบทั้งงานที่มีใบจัดซื้อได้ (ทดสอบล้างข้อมูล)', false, e.message.split('\n')[0]) }

    const legacyJob = await receive('SC691600-0001')
    const legacyA = await add(legacyJob, 'ผ้าเลขเดิม 1')
    const legacyB = await add(legacyJob, 'ผ้าเลขเดิม 2')
    const la = (await call(U.admin, issue(legacyJob, [line(legacyA)])))?.id
    const lb = (await call(U.admin, issue(legacyJob, [line(legacyB)])))?.id
    await db.query(`update public.purchase_orders set doc_no = 'PO-2612-0' || id, issued_at = now() - interval '1 day' + (id - $1) * interval '1 minute' where id in ($1, $2)`, [la, lb])
    await db.exec(readFileSync(new URL('../migrations/20261231360000_po_number_from_job.sql', import.meta.url), 'utf8'))
    const renamed = (await db.query(`select doc_no from public.purchase_orders where id in ($1, $2) order by issued_at`, [la, lb])).rows.map(r => r.doc_no)
    ok('ใบเลขเดิม PO-ปีเดือน เปลี่ยนเป็นเลข SC ตามลำดับที่ออก', renamed.join() === 'SC691600-0001,SC691600-0001/2', renamed.join())
    ok('ไม่มีใบเลขแบบ PO- เหลือ', !(await one(`select 1 from public.purchase_orders where doc_no like 'PO-%'`)))

    ok('ใบที่ 3 ยังรอสั่งซื้อ', (await one(`select status from public.purchase_orders where id = $1`, [third?.id]))?.status === 'pending')
  } finally {
    await db.exec('rollback')
  }
}
