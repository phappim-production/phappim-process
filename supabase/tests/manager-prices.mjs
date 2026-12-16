import { readFileSync } from 'node:fs'

export async function managerPriceTests({ db, ok }) {
  for (const file of ['20261231420000_manager_prices.sql', '20261231430000_expense_payer.sql', '20261231440000_cost_checks.sql']) {
    try { await db.exec(readFileSync(new URL(`../migrations/${file}`, import.meta.url), 'utf8')); ok(`รันซ้ำบนฐานที่ลงแล้วได้: ${file}`, true) }
    catch (e) { ok(`รันซ้ำบนฐานที่ลงแล้วได้: ${file}`, false, e.message.split('\n')[0]) }
  }

  const roles = { admin: 'admin', prod: 'production', buy: 'purchasing', mgr: 'manager', qc: 'qc', sup: 'supervisor' }
  const U = Object.fromEntries(Object.keys(roles).map((k, i) => [k, `00000000-0000-0000-0000-00000000bd0${i + 1}`]))
  const one = async (sql, args = []) => (await db.query(sql, args)).rows[0]
  let sp = 0
  const call = async (uid, sql) => {
    const name = 'mp' + (++sp)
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
  const reject = async (name, uid, sql, re = /บทบาทของคุณ/) => {
    try { await call(uid, sql); ok(name, false, 'ควรถูกปฏิเสธแต่ผ่าน') } catch (e) { ok(name, re.test(e.message), e.message.split('\n')[0]) }
  }
  const lit = v => `'${JSON.stringify(v).replace(/'/g, "''")}'::jsonb`

  await db.exec('begin')
  try {
    for (const [k, role] of Object.entries(roles)) {
      await db.query('insert into auth.users values ($1, $2)', [U[k], `mprice-${k}@test`])
      await db.query('insert into public.profiles (user_id, name, role, section, active) values ($1, $2, $3, $4, true)', [U[k], `ราคา ${k}`, role, role === 'supervisor' ? 1 : null])
    }
    const job = await call(U.admin, `public.receive_job(p_confirmation_no => 'SC-MPRICE', p_customer_name => 'ลูกค้าทดสอบราคา', p_job_name => 'เสื้อทีม', p_product_type_code => 'tshirt',
      p_qty => 10, p_unit => 'ตัว', p_due_date => current_date + 30, p_route_code => 'plain', p_confirmation_pdf_path => null, p_spare_qty => 0, p_confirmation_rev => 0, p_spec => '{}'::jsonb, p_needs_sample => false)::text`)

    const mat = (await one(`insert into public.job_materials (job_id, name, dept) values ($1, 'ด้าย', 'production') returning id`, [job])).id
    await call(U.prod, `public.issue_purchase_order('${job}', ${lit([{ material_id: Number(mat), qty: 10, unit: 'หลอด' }])})`)
    const line = (await one('select l.id from public.purchase_order_lines l join public.purchase_orders po on po.id = l.po_id where po.job_id = $1', [job])).id
    const price = async () => (await one('select price::float8 p, set_by from public.purchase_order_prices where line_id = $1', [line]))
    await pass('ผู้บริหารใส่ราคาใบจัดซื้อ', U.mgr, `public.set_po_price(${line}, 250)`)
    ok('ราคาใบจัดซื้อบันทึกว่าผู้บริหารเป็นคนใส่', (await price())?.p === 250 && (await price()).set_by === U.mgr)
    await pass('จัดซื้อแก้ราคาที่ผู้บริหารใส่ได้', U.buy, `public.set_po_price(${line}, 260)`)
    await pass('ผู้บริหารแก้ราคาใบจัดซื้อได้', U.mgr, `public.set_po_price(${line}, 270)`)
    const po = (await one('select id from public.purchase_orders where job_id = $1', [job])).id
    await reject('ผู้บริหารบันทึกสั่งซื้อแทนจัดซื้อไม่ได้', U.mgr, `public.mark_po_ordered(${po}, now() + interval '2 days')`)
    await reject('ผู้บริหารยกเลิกใบจัดซื้อไม่ได้', U.mgr, `public.cancel_purchase_order(${po}, 'ทดสอบ')`)

    const spend = amount => `public.add_job_expense('${job}', 'shipping', ${amount}, (now() at time zone 'Asia/Bangkok')::date)`
    const exp = await pass('ผู้บริหารบันทึกค่าใช้จ่ายของงาน', U.mgr, spend(120))
    await pass('ผู้บริหารตรวจใบเสร็จซ้ำได้', U.mgr, `public.expense_receipt_uses('IV-1')`)
    await pass('ผู้บริหารยกเลิกค่าใช้จ่ายได้', U.mgr, `public.void_job_expense(${exp}, 'ใส่ผิด')`)
    ok('ค่าใช้จ่ายบันทึกชื่อคนใส่และคนยกเลิก', await (async () => { const e = await one('select created_by, voided_by from public.job_expenses where id = $1', [exp]); return e.created_by === U.mgr && e.voided_by === U.mgr })())

    const item = await call(U.admin, `public.save_stock_item(null, 'fabric', 'ผ้าทดสอบราคา', 'ขาว', null, 0)`)
    const recv = await call(U.prod, `public.receive_stock(${item}, 50, null, null, null)`)
    await reject('ผู้บริหารใส่ราคาต้องมีชื่อร้านเหมือนแอดมิน', U.mgr, `public.set_stock_cost(${recv}, 80, '')`, /ใส่ชื่อร้าน/)
    await pass('ผู้บริหารใส่ราคารับเข้า', U.mgr, `public.set_stock_cost(${recv}, 80, 'ร้านผ้าทดสอบ')`)
    await reject('ใส่ราคาซ้ำไม่ได้ ต้องกดแก้ราคา', U.mgr, `public.set_stock_cost(${recv}, 90, 'ร้านผ้าทดสอบ')`, /มีราคาแล้ว/)
    await reject('แก้ราคาต้องมีเหตุผล', U.mgr, `public.fix_stock_cost(${recv}, 85, ' ')`, /ใส่เหตุผล/)
    await pass('ผู้บริหารแก้ราคาสต็อก', U.mgr, `public.fix_stock_cost(${recv}, 85, 'พิมพ์ผิด')`)
    ok('ราคาใหม่ใช้แล้ว และเก็บราคาเดิมไว้', (await one('select unit_price::float8 p from public.stock_costs where move_id = $1', [recv])).p === 85
      && (await one('select old_price::float8 p from public.stock_cost_fixes where move_id = $1', [recv])).p === 80)
    await pass('ผู้บริหารเห็นยอดตั้งต้นที่รอราคา', U.mgr, '(select count(*) from public.stock_opening_unpriced())')

    for (const [name, sql] of [['รับของเข้า', `public.receive_stock(${item}, 5, null, 'ร้านผ้าทดสอบ', 1)`], ['นับ', `public.count_stock(${item}, 5)`], ['เบิก', `public.issue_stock(${item}, 5, '${job}')`],
      ['ยกเลิกรับเข้า', `public.void_stock_move(${recv}, 'ทดสอบ')`], ['เพิ่มรายการสต็อก', `public.save_stock_item(null, 'fabric', 'ผ้าอีกแบบ', 'ดำ', null, 0)`]]) {
      await reject(`ผู้บริหาร${name}ไม่ได้เหมือนเดิม`, U.mgr, sql)
    }
    for (const who of ['prod', 'qc', 'sup']) {
      await reject(`${who} ใส่ราคาใบจัดซื้อไม่ได้`, U[who], `public.set_po_price(${line}, 1)`)
      await reject(`${who} บันทึกค่าใช้จ่ายไม่ได้`, U[who], spend(1))
      await reject(`${who} แก้ราคาสต็อกไม่ได้`, U[who], `public.fix_stock_cost(${recv}, 1, 'x')`)
    }
    await reject('จัดซื้อใส่ราคาสต็อกไม่ได้เหมือนเดิม', U.buy, `public.fix_stock_cost(${recv}, 1, 'x')`)
    const upload = path => `public.file_upload_allowed('mockups', '${path}', 40, 'image/jpeg')`
    await reject('ผู้บริหารอัปโหลดรูปบิลสต็อกไม่ได้', U.mgr, upload('stock-bills/b1.jpg'))
    await reject('ผู้บริหารอัปโหลดม็อคอัพไม่ได้', U.mgr, upload('SC1/a.jpg'))
    ok('คนไม่ล็อกอินเรียกฟังก์ชันราคาไม่ได้', (await one(`select bool_or(has_function_privilege('anon', p.oid, 'execute')) x from pg_proc p where p.pronamespace = 'public'::regnamespace
      and p.proname in ('set_po_price', 'add_job_expense', 'void_job_expense', 'expense_receipt_uses', 'set_stock_cost', 'fix_stock_cost', 'stock_opening_unpriced')`)).x === false)
  } finally {
    await db.exec('rollback')
  }
}
