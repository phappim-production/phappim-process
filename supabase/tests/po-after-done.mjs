// ใบจัดซื้อหลังงานเสร็จ: แจ้งจัดซื้อ · สั่ง เลื่อนวัน รับของ ยกเลิกต่อได้ · แก้รายการ/ออกใบใหม่ไม่ได้ · วันของในรายการวัตถุดิบกับใบตรงกัน
import { readFileSync } from 'node:fs'

export async function poAfterDoneTests({ db, ok }) {
  const file = '20261231470000_po_after_done.sql'
  const migrate = () => db.exec(readFileSync(new URL(`../migrations/${file}`, import.meta.url), 'utf8'))
  try { await migrate(); ok(`รันซ้ำบนฐานที่ลงแล้วได้: ${file}`, true) }
  catch (e) { ok(`รันซ้ำบนฐานที่ลงแล้วได้: ${file}`, false, e.message.split('\n')[0]) }
  const U = {
    admin: '00000000-0000-0000-0000-00000000bd01', prod: '00000000-0000-0000-0000-00000000bd02',
    buy: '00000000-0000-0000-0000-00000000bd03', mgr: '00000000-0000-0000-0000-00000000bd04', qc: '00000000-0000-0000-0000-00000000bd05',
  }
  const one = async (sql, args = []) => (await db.query(sql, args)).rows[0]
  let sp = 0
  const call = async (uid, sql) => {
    const name = 'pad' + (++sp)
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
  const at = days => `(date_trunc('hour', now()) + interval '${days} days')`
  const receive = no => call(U.admin, `public.receive_job(p_confirmation_no => '${no}', p_customer_name => 'ลูกค้าของมาช้า', p_job_name => 'เสื้อทีม',
    p_product_type_code => 'tshirt', p_qty => 100, p_unit => 'ตัว', p_due_date => current_date + 30, p_route_code => 'normal',
    p_confirmation_pdf_path => null, p_spare_qty => 0, p_confirmation_rev => 0, p_spec => '{}'::jsonb, p_needs_sample => false)::text`)
  const add = (job, name) => call(U.admin, `public.add_job_material('${job}', '${name}', ${at(5)})`)
  const lines = ids => `'${JSON.stringify(ids.map(id => ({ material_id: Number(id), qty: 10, unit: 'หลา' })))}'::jsonb`
  const issue = async (job, ids, supplier = 'ร้านผ้าจำลอง') => (await call(U.admin, `public.issue_purchase_order('${job}', ${lines(ids)}, '${supplier}')`)).id
  const lineOf = async (po, mat) => (await one('select id from public.purchase_order_lines where po_id = $1 and material_id = $2', [po, mat])).id
  const finish = job => db.query(`update public.jobs set phase = 'done', station_seq = null, station_status = null, finished_at = now() where id = $1`, [job])
  const mail = key => one('select kind, title, body, audience, job_id from public.inbox_messages where dedupe_key = $1', [key])
  const etaIs = async (po, sql) => (await one(`select eta = ${sql} as same from public.purchase_orders where id = $1`, [po])).same

  await db.exec('begin')
  try {
    await db.exec(`
      insert into auth.users values ('${U.admin}','pad-admin@test'),('${U.prod}','pad-prod@test'),('${U.buy}','pad-buy@test'),('${U.mgr}','pad-mgr@test'),('${U.qc}','pad-qc@test');
      insert into public.profiles (user_id,name,role,active) values
        ('${U.admin}','แอดมิน ของมาช้า','admin',true),('${U.prod}','ฝ่ายผลิต ของมาช้า','production',true),
        ('${U.buy}','จัดซื้อ ของมาช้า','purchasing',true),('${U.mgr}','ผู้บริหาร ของมาช้า','manager',true),('${U.qc}','QC ของมาช้า','qc',true);`)

    const a = await receive('SC-PAD-A')
    const [fabric, label, thread, zip, extra] = [await add(a, 'ผ้าคอตตอน'), await add(a, 'ป้ายคอ'), await add(a, 'ด้าย'), await add(a, 'ซิป'), await add(a, 'ของนอกใบ')]
    const po = await issue(a, [fabric, label])
    const pending = await issue(a, [thread])
    const full = await issue(a, [zip])
    await call(U.buy, `public.mark_po_ordered(${po}, ${at(3)})`)
    await call(U.buy, `public.mark_po_ordered(${full}, ${at(3)})`)
    await call(U.buy, `public.receive_po_line(${await lineOf(full, zip)})`)

    await call(U.admin, `public.set_material_eta(${label}, ${at(6)})`)
    ok('เลื่อนวันบางรายการ วันในใบยังเป็นของที่ถึงก่อน', await etaIs(po, at(3)))
    await call(U.admin, `public.set_material_eta(${fabric}, ${at(4)})`)
    ok('แอดมินเลื่อนวันในรายการวัตถุดิบ วันในใบเปลี่ยนตาม', await etaIs(po, at(4)))
    ok('เลื่อนวันของที่อยู่ในใบอื่น ไม่กระทบใบที่ยังไม่สั่ง', (await one('select eta from public.purchase_orders where id = $1', [pending])).eta === null)
    await call(U.admin, `public.set_material_eta(${extra}, ${at(1)})`)
    ok('เลื่อนวันของที่ไม่อยู่ในใบ ใบไม่เปลี่ยน', await etaIs(po, at(4)))
    await call(U.buy, `public.receive_po_line(${await lineOf(po, fabric)})`)
    ok('รับของที่ถึงก่อนแล้ว วันในใบเป็นของรายการที่เหลือ', await etaIs(po, at(6)))

    ok('งานยังไม่เสร็จ ไม่แจ้งงานเสร็จ', !(await mail(`po:job_done:${po}`)))
    await finish(a)
    const m = await mail(`po:job_done:${po}`)
    ok('งานเสร็จแต่ของไม่ครบ แจ้งจัดซื้อ', m?.audience?.join() === 'purchasing' && m.job_id === a, JSON.stringify(m))
    ok('ข้อความบอกเฉพาะของที่ยังไม่มา และร้าน', !!m && m.body.includes('ป้ายคอ') && !m.body.includes('ผ้าคอตตอน') && m.body.includes('ร้านผ้าจำลอง'), m?.body)
    const mp = await mail(`po:job_done:${pending}`)
    ok('ใบที่ยังไม่สั่ง แจ้งจัดซื้อและแอดมิน (แอดมินเป็นคนยกเลิกใบ)', mp?.audience?.join() === 'purchasing,admin' && mp.body.includes('ยังไม่ได้สั่งซื้อ: ด้าย'), JSON.stringify(mp))
    ok('ใบที่ได้รับครบแล้ว ไม่แจ้ง', !(await mail(`po:job_done:${full}`)))
    ok('จัดซื้ออ่านข้อความได้ QC ไม่เห็น', (await call(U.buy, `(select count(*)::int from public.inbox_messages where dedupe_key = 'po:job_done:${po}')`)) === 1
      && (await call(U.qc, `(select count(*)::int from public.inbox_messages where dedupe_key = 'po:job_done:${po}')`)) === 0)

    await reject('งานเสร็จแล้ว ออกใบใหม่ไม่ได้', U.admin, `public.issue_purchase_order('${a}', ${lines([extra])})`, /งานนี้เสร็จแล้ว ออกใบจัดซื้อไม่ได้/)
    await reject('งานเสร็จแล้ว แก้รายการในใบไม่ได้', U.admin, `public.update_purchase_order(${pending}, ${lines([thread])})`, /เสร็จแล้ว · แก้รายการในใบจัดซื้อไม่ได้/)
    await reject('งานเสร็จแล้ว เลื่อนวันโดยไม่มีเหตุผลไม่ได้', U.buy, `public.mark_po_ordered(${po}, ${at(9)})`, /ใส่เหตุผลที่เลื่อนวันของถึง/)
    await reject('QC กดได้รับไม่ได้', U.qc, `public.receive_po_line(${await lineOf(po, label)})`, /บทบาทของคุณ \(qc\)/)
    await reject('ผู้บริหารกดได้รับไม่ได้', U.mgr, `public.receive_po_line(${await lineOf(po, label)})`, /บทบาทของคุณ \(manager\)/)

    await db.query(`update public.job_materials set eta = now() - interval '1 day' where id = $1`, [label])
    const lateMails = async () => (await one(`select count(*)::int n from public.inbox_messages where dedupe_key like $1`, [`po:late:${po}:%`])).n
    await db.query('select private.purchase_scan()')
    ok('งานเสร็จแล้ว ของเลยวันถึงยังเตือนจัดซื้อ', (await lateMails()) === 1)
    const lateKey = (await one(`select dedupe_key from public.inbox_messages where dedupe_key like $1`, [`po:late:${po}:%`])).dedupe_key
    ok('เตือนครั้งเดียวต่อวันนัด ไม่ซ้ำทุกวัน', lateKey.includes(':done:') && !/\d{4}-\d{2}-\d{2}/.test(lateKey), lateKey)
    await pass('งานเสร็จแล้ว จัดซื้อเลื่อนวันของถึงได้', U.buy, `public.mark_po_ordered(${po}, ${at(9)}, null, 'ร้านส่งช้า')`)
    await db.query(`update public.job_materials set eta = now() - interval '2 hours' where id = $1`, [label])
    await db.query('select private.purchase_scan()')
    ok('เลื่อนแล้วเลยวันใหม่ เตือนอีกครั้ง', (await lateMails()) === 2)

    await pass('งานเสร็จแล้ว จัดซื้อกดได้รับของได้', U.buy, `public.receive_po_line(${await lineOf(po, label)})`)
    const got = await one('select checked_at, checked_by from public.job_materials where id = $1', [label])
    ok('ได้รับ = ติ๊กรายการวัตถุดิบของงาน', !!got.checked_at && got.checked_by === U.buy)
    ok('ประวัติงานบันทึกการรับของหลังงานเสร็จ', (await one(`select payload->>'po' po from public.events where job_id = $1 and type = 'material_checked' and phase = 'done'`, [a]))?.po === 'SC-PAD-A')
    ok('รับของแล้วงานยังเสร็จเหมือนเดิม', (await one('select phase from public.jobs where id = $1', [a])).phase === 'done')
    await pass('กดได้รับผิด ยกเลิกติ๊กได้', U.buy, `public.receive_po_line(${await lineOf(po, label)}, false)`)

    await pass('ใบที่ลืมกดสั่ง บันทึกสั่งซื้อหลังงานเสร็จได้', U.buy, `public.mark_po_ordered(${pending}, ${at(2)})`)
    await pass('ฝ่ายผลิตรับของหลังงานเสร็จแทนจัดซื้อได้', U.prod, `public.receive_po_line(${await lineOf(pending, thread)})`)

    const b = await receive('SC-PAD-B')
    const bItem = await add(b, 'ผ้าไม่ใช้แล้ว')
    const bPo = await issue(b, [bItem])
    await finish(b)
    await pass('ใบที่ไม่ต้องใช้แล้ว แอดมินยกเลิกหลังงานเสร็จได้', U.admin, `public.cancel_purchase_order(${bPo}, 'ใช้ของเดิมแทน')`)

    const c = await receive('SC-PAD-C')
    const [c1, c2] = [await add(c, 'ผ้า ค'), await add(c, 'ซิป ค')]
    const cPo = await issue(c, [c1, c2])
    await call(U.buy, `public.mark_po_ordered(${cPo}, ${at(3)})`)
    await call(U.buy, `public.receive_po_line(${await lineOf(cPo, c1)})`)
    await call(U.mgr, `public.cancel_job('${c}', 'ลูกค้ายกเลิกงานทดสอบ')`)
    await reject('งานที่ยกเลิก ยังรับของต่อไม่ได้', U.buy, `public.receive_po_line(${await lineOf(cPo, c2)})`, /ถูกยกเลิกแล้ว · ใบจัดซื้อนี้ทำต่อไม่ได้/)
    ok('งานที่ยกเลิก ไม่แจ้งงานเสร็จ', !(await mail(`po:job_done:${cPo}`)))

    const d = await receive('SC-PAD-D')
    const dItem = await add(d, 'ผ้าวันไม่ตรง')
    const dPo = await issue(d, [dItem])
    await call(U.buy, `public.mark_po_ordered(${dPo}, ${at(3)})`)
    await db.query(`update public.purchase_orders set eta = ${at(1)} where id = $1`, [dPo])
    await migrate()
    ok('ลง migration แล้ว ใบเดิมที่วันไม่ตรงได้วันจากรายการวัตถุดิบ', await etaIs(dPo, at(3)))
  } finally {
    await db.exec('rollback')
  }
}
