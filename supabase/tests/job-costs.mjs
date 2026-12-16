import { readFileSync } from 'node:fs'

export async function jobCostTests({ db, ok }) {
  for (const file of ['20261231370000_job_costs.sql', '20261231380000_job_cost_fixes.sql', '20261231400000_expense_receipts.sql', '20261231420000_manager_prices.sql', '20261231430000_expense_payer.sql', '20261231440000_cost_checks.sql']) {
    try { await db.exec(readFileSync(new URL(`../migrations/${file}`, import.meta.url), 'utf8')); ok(`รันซ้ำบนฐานที่ลงแล้วได้: ${file}`, true) }
    catch (e) { ok(`รันซ้ำบนฐานที่ลงแล้วได้: ${file}`, false, e.message.split('\n')[0]) }
  }

  const ids = { owner: 1, admin: 2, prod: 3, buy: 4, mgr: 5, qc: 6, staff: 7, sup: 8, off: 9 }
  const U = Object.fromEntries(Object.entries(ids).map(([k, n]) => [k, `00000000-0000-0000-0000-00000000ca0${n}`]))
  const one = async (sql, args = []) => (await db.query(sql, args)).rows[0]
  let sp = 0
  const call = async (uid, sql) => {
    const name = 'jc' + (++sp)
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
  const receive = (no, route = 'plain', qty = 100) => call(U.admin, `public.receive_job(p_confirmation_no => '${no}', p_customer_name => 'ลูกค้าต้นทุน', p_job_name => 'เสื้อทีม',
    p_product_type_code => 'tshirt', p_qty => ${qty}, p_unit => 'ตัว', p_due_date => current_date + 30, p_route_code => '${route}',
    p_confirmation_pdf_path => null, p_spare_qty => 0, p_confirmation_rev => 0, p_spec => '{}'::jsonb, p_needs_sample => false)::text`)
  const today = `(now() at time zone 'Asia/Bangkok')::date`
  const add = (job, category, amount, extra = '') => `public.add_job_expense('${job}', '${category}', ${amount}, ${today}${extra})`
  const costs = async job => (await call(U.mgr, `public.job_costs(p_job => '${job}')`))[0]
  const gaps = job => call(U.admin, `public.job_cost_gaps('${job}')`)
  const usage = async job => {
    await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${U.mgr}', true)`)
    const r = (await db.query(`select item, cost::float8 cost, unit_cost::float8 unit_cost, qty::float8 qty from public.stock_usage(null, null, '${job}')`)).rows
    await db.exec('reset role')
    return r
  }
  const sum = lines => lines.reduce((s, l) => s + Number(l.amount ?? 0), 0)

  await db.exec('begin')
  try {
    const roles = { owner: 'owner', admin: 'admin', prod: 'production', buy: 'purchasing', mgr: 'manager', qc: 'qc', staff: 'staff', sup: 'supervisor', off: 'admin' }
    for (const [k, role] of Object.entries(roles)) {
      await db.query('insert into auth.users values ($1, $2)', [U[k], `cost-${k}@test`])
      await db.query('insert into public.profiles (user_id, name, role, section, active) values ($1, $2, $3, $4, $5)', [U[k], `ต้นทุน ${k}`, role, role === 'supervisor' ? 1 : null, k !== 'off'])
    }
    await db.exec('update public.production_settings set materials_check = true')

    const a = await receive('SC-COST-A')
    for (const [who, uid] of [['ฝ่ายผลิต', U.prod], ['QC', U.qc], ['พนักงานสถานี', U.staff], ['ผู้ควบคุมงาน', U.sup]]) {
      await reject(`${who}บันทึกค่าใช้จ่ายไม่ได้`, uid, add(a, 'shipping', 100), /บทบาทของคุณ/)
    }
    await reject('บัญชีที่ปิดใช้บันทึกค่าใช้จ่ายไม่ได้', U.off, add(a, 'shipping', 100), /บัญชีที่ใช้งานอยู่/)
    for (const [who, uid] of [['แอดมิน', U.admin], ['จัดซื้อ', U.buy], ['ฝ่ายผลิต', U.prod], ['QC', U.qc], ['พนักงานสถานี', U.staff], ['ผู้ควบคุมงาน', U.sup]]) {
      await reject(`${who}ดูรายงานต้นทุนรวมไม่ได้`, uid, `public.job_costs(p_job => '${a}')`, /บทบาทของคุณ/)
    }
    for (const [who, uid] of [['ฝ่ายผลิต', U.prod], ['QC', U.qc], ['พนักงานสถานี', U.staff]]) {
      await reject(`${who}ดูรายการที่ขาดราคาไม่ได้`, uid, `public.job_cost_gaps('${a}')`, /บทบาทของคุณ/)
    }
    await reject('เขียนตารางค่าใช้จ่ายตรงไม่ได้', U.admin, `(with x as (insert into public.job_expenses (job_id, category, amount, spent_on) values ('${a}', 'other', 1, current_date) returning 1) select count(*) from x)`, /permission denied|must be at the top level|WITH/i)
    ok('บัญชีทั่วไปมีสิทธิ์อ่านตารางอย่างเดียว', (await one(`select has_table_privilege('authenticated','public.job_expenses','insert,update,delete,truncate') w, has_table_privilege('anon','public.job_expenses','select') a`)).w === false)

    await reject('หมวดไม่ถูกต้อง', U.admin, add(a, 'food', 1), /เลือกหมวดค่าใช้จ่าย/)
    await reject('ไม่ใส่จำนวนเงิน', U.admin, add(a, 'shipping', 'null'), /ใส่จำนวนเงิน/)
    await reject('จำนวนเงินติดลบ', U.admin, add(a, 'shipping', -1), /ใส่จำนวนเงิน/)
    await reject('จำนวนเงินไม่ใช่ตัวเลข', U.admin, add(a, 'shipping', `'NaN'`), /ใส่จำนวนเงิน/)
    await reject('จำนวนเงินเกิน 100 ล้าน', U.admin, add(a, 'shipping', 100000001), /สูงเกินไป/)
    await reject('ทศนิยมเกิน 2 ตำแหน่ง', U.admin, add(a, 'shipping', 1.005), /ทศนิยม/)
    await reject('หมวดอื่น ๆ ต้องบอกว่าค่าอะไร', U.admin, add(a, 'other', 1), /ค่าอะไร/)
    await reject('วันที่จ่ายเป็นอนาคต (รวมพิมพ์ปี พ.ศ.)', U.admin, `public.add_job_expense('${a}', 'shipping', 1, '2569-12-01')`, /ไม่เกินวันนี้/)
    await reject('วันที่จ่ายเก่าเกิน 2 ปี', U.admin, `public.add_job_expense('${a}', 'shipping', 1, '2001-01-01')`, /ไม่เกิน 2 ปี/)
    await reject('งานที่ไม่มีอยู่', U.admin, add('00000000-0000-4000-8000-0000000000ff', 'shipping', 1), /ไม่พบงานนี้/)

    const req = '00000000-0000-4000-8000-00000000ca99'
    const ship = await pass('จัดซื้อบันทึกค่าขนส่ง', U.buy, add(a, 'shipping', 350.5, `, ' ขนส่งจำลอง ', null, null, null, '${req}'`))
    ok('ส่งคำขอเดิมซ้ำได้รายการเดิม ไม่บันทึกสองครั้ง', String(await call(U.buy, add(a, 'shipping', 350.5, `, 'ขนส่งจำลอง', null, null, null, '${req}'`))) === String(ship)
      && (await one('select count(*)::int n from public.job_expenses where job_id = $1', [a])).n === 1)
    ok('ประวัติงานไม่มีจำนวนเงิน', (await one(`select count(*)::int n from public.events where job_id = $1 and payload::text ~ '350'`, [a])).n === 0)
    const seen = async uid => call(uid, `(select count(*)::int from public.job_expenses where job_id = '${a}')`)
    ok('เจ้าของ ผู้บริหาร แอดมิน จัดซื้อ อ่านค่าใช้จ่ายได้', (await Promise.resolve([await seen(U.owner), await seen(U.mgr), await seen(U.admin), await seen(U.buy)])).every(n => n === 1))
    ok('ฝ่ายผลิต ผู้ควบคุม QC พนักงาน บัญชีปิด อ่านไม่ได้', [await seen(U.prod), await seen(U.sup), await seen(U.qc), await seen(U.staff), await seen(U.off)].every(n => n === 0))

    await reject('ฝ่ายผลิตยกเลิกค่าใช้จ่ายไม่ได้', U.prod, `public.void_job_expense(${ship}, 'ผิด')`, /บทบาทของคุณ/)
    await reject('ยกเลิกต้องมีเหตุผล', U.admin, `public.void_job_expense(${ship}, ' ')`, /ใส่เหตุผล/)
    await pass('แอดมินยกเลิกค่าใช้จ่าย', U.admin, `public.void_job_expense(${ship}, 'ใส่ผิดงาน')`)
    await reject('ยกเลิกซ้ำไม่ได้', U.admin, `public.void_job_expense(${ship}, 'ใส่ผิดงาน')`, /ถูกยกเลิกไปแล้ว/)
    ok('รายการที่ยกเลิกไม่นับเป็นต้นทุน', (await costs(a)).lines.length === 0)

    const have = await call(U.admin, `public.add_job_material('${a}', 'ด้ายจากลูกค้า', null, true)`)
    const order = await call(U.admin, `public.add_job_material('${a}', 'ผ้าสั่งพิเศษ', now() + interval '5 days')`)
    ok('ของที่ได้รับแล้วไม่มีราคา = ขาดราคา · ของที่ยังไม่มาไม่นับ', (await gaps(a)).map(g => g.item).join() === 'ด้ายจากลูกค้า', JSON.stringify(await gaps(a)))
    await reject('ผูกวัตถุดิบกับหมวดอื่นไม่ได้', U.admin, add(a, 'shipping', 1, `, null, null, null, ${have}`), /หมวดวัตถุดิบเท่านั้น/)
    const b = await receive('SC-COST-B')
    await reject('ผูกวัตถุดิบของงานอื่นไม่ได้', U.admin, add(b, 'material', 1, `, null, null, null, ${have}`), /ไม่พบวัตถุดิบนี้ในงาน/)
    await pass('ของที่ไม่เสียเงินใส่ 0 บาท', U.admin, add(a, 'material', 0, `, null, 'ลูกค้าให้มา', null, ${have}`))
    ok('ใส่ 0 บาทแล้วไม่ขาดราคา', (await gaps(a)).length === 0)
    await reject('ใส่ราคาวัตถุดิบเดิมซ้ำไม่ได้', U.admin, add(a, 'material', 5, `, null, null, null, ${have}`), /ใส่ราคาแล้ว/)

    const po = await call(U.admin, `public.issue_purchase_order('${a}', '[{"material_id": ${order}, "qty": 60, "unit": "หลา"}]'::jsonb, 'ร้านผ้า ก')`)
    ok('ใบรอสั่งซื้อยังไม่นับ', !(await costs(a)).lines.some(l => l.source === 'po'))
    await call(U.buy, `public.mark_po_ordered(${po.id}, now() + interval '3 days')`)
    ok('ใบที่สั่งแล้วไม่มีราคา = ขาดราคา', (await gaps(a)).some(g => g.source === 'po' && g.item === 'ผ้าสั่งพิเศษ' && g.detail.includes('SC-COST-A')))
    await reject('ของในใบจัดซื้อใส่ราคาที่ค่าใช้จ่ายไม่ได้ (กันนับซ้ำ)', U.admin, add(a, 'material', 5, `, null, null, null, ${order}`), /อยู่ในใบจัดซื้อแล้ว/)
    const poLine = (await one('select id from public.purchase_order_lines where po_id = $1', [po.id])).id
    await call(U.buy, `public.set_po_price(${poLine}, 4500)`)
    await call(U.buy, `public.receive_po_line(${poLine})`)
    ok('ได้รับของในใบแล้วไม่นับซ้ำ', (await costs(a)).lines.filter(l => l.item === 'ผ้าสั่งพิเศษ').length === 1 && sum((await costs(a)).lines) === 4500)

    const fabric = await call(U.admin, `public.save_stock_item(null, 'fabric', 'ผ้าต้นทุน', 'ขาว')`)
    await call(U.admin, `public.receive_stock(${fabric}, 100, null, 'ร้านผ้า ก', 50)`)
    const issue = await call(U.prod, `public.issue_stock(${fabric}, 30, '${b}')`)
    ok('เบิก 30 หลา หลาละ 50 = 1,500', (await usage(b))[0]?.cost === 1500)
    await call(U.admin, `public.receive_stock(${fabric}, 100, null, 'ร้านผ้า ก', 70)`)
    ok('รับผ้าราคาใหม่แล้วงานเดิมยัง 1,500', (await usage(b))[0]?.cost === 1500, JSON.stringify(await usage(b)))
    const c = await receive('SC-COST-C')
    await call(U.prod, `public.issue_stock(${fabric}, 30, '${c}')`)
    ok('งานที่เบิกหลังรับราคาใหม่ใช้ราคาเฉลี่ย 60 = 1,800', (await usage(c))[0]?.cost === 1800)
    const back = await call(U.prod, `public.return_stock(${issue}, 10)`)
    ok('คืน 10 หลาหักราคาเดิมที่เบิก = 1,000', (await usage(b))[0]?.cost === 1000 && (await usage(b))[0]?.unit_cost === 50)
    await call(U.prod, `public.void_stock_move(${back}, 'คืนผิด')`)
    ok('ยกเลิกการคืนกลับเป็น 1,500', (await usage(b))[0]?.cost === 1500)
    ok('ยอดสต็อกในรายงานงาน = หน้าสต็อก', sum((await costs(b)).lines.filter(l => l.source === 'stock')) === 1500)
    await call(U.prod, `public.void_stock_move(${issue}, 'ผิดงาน')`)
    ok('ยกเลิกการเบิกแล้วไม่มีต้นทุน', (await usage(b)).length === 0 && (await costs(b)).lines.length === 0)

    const late = await call(U.admin, `public.save_stock_item(null, 'fabric', 'ผ้าราคาทีหลัง', 'ดำ')`)
    await call(U.admin, `public.count_stock(${late}, 40)`)
    await call(U.prod, `public.issue_stock(${late}, 10, '${b}')`)
    ok('ของที่ยังไม่เคยมีราคา = ขาดราคา', (await gaps(b)).some(g => g.source === 'stock' && g.item.includes('ผ้าราคาทีหลัง')))
    const unpriced = await call(U.prod, `public.receive_stock(${late}, 100, null, 'ร้านผ้า ข', null)`)
    await call(U.admin, `public.set_stock_cost(${unpriced}, 20)`)
    const first = (await costs(b)).lines.find(l => l.source === 'stock')
    ok('ยอดตั้งต้นไม่มีราคา ใช้ราคารับเข้าครั้งแรกหลังเบิก และบอกว่าประมาณ', Number(first?.amount) === 200 && first?.estimated === true, JSON.stringify(first))
    await call(U.admin, `public.receive_stock(${late}, 100, null, 'ร้านผ้า ข', 90)`)
    ok('รับเข้าครั้งถัดไปไม่เปลี่ยนราคาประมาณ', Number((await costs(b)).lines.find(l => l.source === 'stock')?.amount) === 200)

    const out = await receive('SC-COST-OUT')
    await db.query(`update public.job_materials set checked_at = now() where job_id = $1`, [out])
    const vendor = (await one(`insert into public.vendors (name, stations) values ('บริษัทตัดต้นทุน', '{cut}') returning id`)).id
    const run = await pass('ส่งงานไปบริษัทนอก', U.admin, `public.send_out('${out}', ${vendor}, 'cut', now() + interval '1 day', 2, now() + interval '4 days', null)`)
    const runGap = (await gaps(out)).find(g => g.source === 'outsource')
    ok('รอบส่งไม่มีค่าจ้าง = ขาดราคา พร้อมชื่อบริษัท', String(runGap?.ref) === String(run) && runGap?.detail === 'บริษัทตัดต้นทุน', JSON.stringify(runGap))
    await reject('ใช้รอบส่งกับหมวดอื่นไม่ได้', U.admin, add(out, 'shipping', 1, `, null, null, ${run}`), /หมวดจ้างบริษัทนอกเท่านั้น/)
    await reject('ใช้รอบส่งของงานอื่นไม่ได้', U.admin, add(b, 'outsource', 1, `, null, null, ${run}`), /ไม่พบรอบส่ง/)
    const wage = await pass('ใส่ค่าจ้างของรอบส่ง', U.buy, add(out, 'outsource', 2000, `, null, null, ${run}`))
    ok('ผู้รับเงินใช้ชื่อบริษัทให้เอง', (await one('select payee from public.job_expenses where id = $1', [wage]))?.payee === 'บริษัทตัดต้นทุน')
    ok('ใส่ค่าจ้างแล้วไม่ขาดราคา นับครั้งเดียว', (await gaps(out)).every(g => g.source !== 'outsource') && sum((await costs(out)).lines) === 2000)
    await reject('ใส่ค่าจ้างรอบเดิมซ้ำไม่ได้', U.admin, add(out, 'outsource', 1, `, null, null, ${run}`), /ใส่ค่าจ้างแล้ว/)
    await pass('จ่ายเพิ่มโดยไม่ผูกรอบส่งได้', U.admin, add(out, 'outsource', 500))
    await call(U.admin, `public.void_job_expense(${wage}, 'ตัวเลขผิด')`)
    ok('ยกเลิกค่าจ้างแล้วกลับมาขาดราคา', (await gaps(out)).some(g => g.source === 'outsource'))

    const film = await receive('SC-COST-FILM', 'dtf')
    ok('ฟิล์มยังไม่มา ยังไม่ขาดราคา', !(await gaps(film)).some(g => g.source === 'film'))
    await db.query(`update public.jobs set dtf_film_ordered_at = now() - interval '1 day', dtf_film_received_at = now() - interval '1 hour' where id = $1`, [film])
    await db.query(`update public.job_materials set checked_at = now() where job_id = $1`, [film])
    ok('ได้ฟิล์มแล้วไม่มีราคา = ขาดราคาครั้งเดียว (ไม่นับแถวฟิล์มในเช็คลิสต์ซ้ำ)', (await gaps(film)).length === 1 && (await gaps(film))[0].source === 'film', JSON.stringify(await gaps(film)))
    const child = await receive('SC-COST-FILM-2', 'dtf')
    await db.query(`update public.jobs set dtf_film_ordered_at = now() - interval '1 day', dtf_film_received_at = now() - interval '1 hour' where id = $1`, [child])
    await db.query(`insert into public.events (job_id, type, payload) values ($1, 'job_split_from', '{"parent":"SC-COST-FILM"}')`, [child])
    ok('งานที่แบ่งหลังได้ฟิล์มไม่ขาดค่าฟิล์มซ้ำ', (await gaps(child)).every(g => g.source !== 'film') && (await costs(child)).split_from === 'SC-COST-FILM')
    await pass('ใส่ค่าฟิล์ม', U.admin, add(film, 'film', 800))
    ok('ใส่ค่าฟิล์มแล้วครบ', (await gaps(film)).length === 0)

    const gapSources = async job => (await gaps(job)).map(g => g.source)
    const d = await receive('SC-FIX-PO')
    const button = await call(U.admin, `public.add_job_material('${d}', 'กระดุมหน้าร้าน', now() + interval '5 days')`)
    const pending = await call(U.admin, `public.issue_purchase_order('${d}', '[{"material_id": ${button}, "qty": 60, "unit": "เม็ด"}]'::jsonb, 'ร้านกระดุม')`)
    const pendingLine = (await one('select id from public.purchase_order_lines where po_id = $1', [pending.id])).id
    ok('ใบรอสั่งที่ของยังไม่มาไม่นับ', (await costs(d)).lines.length === 0)
    await call(U.admin, `public.check_material(${button}, true)`)
    ok('ได้ของแล้วทั้งที่ใบยังรอสั่ง = ขาดราคา ไม่หายเงียบ', (await gapSources(d)).join() === 'po', JSON.stringify(await gaps(d)))
    await call(U.buy, `public.set_po_price(${pendingLine}, 4500)`)
    ok('ใส่ราคาในใบรอสั่งที่ได้ของแล้วนับเงิน', sum((await costs(d)).lines) === 4500 && (await gaps(d)).length === 0)

    const g = await receive('SC-FIX-LINK')
    const body = await call(U.admin, `public.add_job_material('${g}', 'ผ้าตัวเสื้อ', null, true)`)
    const bodyCost = await call(U.buy, add(g, 'material', 1500, `, null, null, null, ${body}`))
    await reject('วัตถุดิบที่ใส่ราคาแล้วผูกสต็อกไม่ได้ (กันนับซ้ำ)', U.admin, `public.set_material_stock(${body}, ${fabric}, 5)`, /ใส่ราคาในค่าใช้จ่ายของงานแล้ว/)
    await call(U.admin, `public.check_material(${body}, false)`)
    await call(U.admin, `public.issue_purchase_order('${g}', '[{"material_id": ${body}, "qty": 5, "unit": "หลา"}]'::jsonb, 'ร้านผ้า ก')`)
    await call(U.admin, `public.check_material(${body}, true)`)
    ok('ใส่ราคาเป็นค่าใช้จ่ายแล้วออกใบทีหลัง ไม่ขึ้นว่าขาดราคาซ้ำ', (await gaps(g)).length === 0 && sum((await costs(g)).lines) === 1500, JSON.stringify(await gaps(g)))
    await call(U.buy, `public.void_job_expense(${bodyCost}, 'ใช้ราคาในใบ')`)
    ok('ยกเลิกค่าใช้จ่ายแล้วใบกลับมาขาดราคา', (await gapSources(g)).join() === 'po')

    const typo = await call(U.admin, `public.save_stock_item(null, 'fabric', 'ผ้าราคาผิด', 'แดง')`)
    const wrong = await call(U.admin, `public.receive_stock(${typo}, 100, null, 'ร้านผ้า ก', 500)`)
    const f = await receive('SC-FIX-PRICE')
    await call(U.prod, `public.issue_stock(${typo}, 30, '${f}')`)
    await call(U.admin, `public.count_stock(${typo}, 70)`)
    for (const [who, uid] of [['ฝ่ายผลิต', U.prod], ['จัดซื้อ', U.buy], ['QC', U.qc], ['พนักงานสถานี', U.staff]]) {
      await reject(`${who}แก้ราคาสต็อกไม่ได้`, uid, `public.fix_stock_cost(${wrong}, 50, 'พิมพ์ผิด')`, /บทบาทของคุณ/)
    }
    await reject('แก้ราคาต้องมีเหตุผล', U.admin, `public.fix_stock_cost(${wrong}, 50, ' ')`, /ใส่เหตุผล/)
    await reject('แก้ราคาเท่าเดิมไม่ได้', U.admin, `public.fix_stock_cost(${wrong}, 500, 'พิมพ์ผิด')`, /เท่าเดิม/)
    await reject('แก้ราคาติดลบไม่ได้', U.admin, `public.fix_stock_cost(${wrong}, -1, 'พิมพ์ผิด')`, /ใส่ราคาต่อ/)
    await pass('แก้ราคาที่ใส่ผิดได้แม้เบิกและนับไปแล้ว', U.admin, `public.fix_stock_cost(${wrong}, 50, 'พิมพ์ผิด')`)
    ok('แก้ราคาแล้วต้นทุนงานถูกต้อง ไม่ขึ้นว่าประมาณ', sum((await costs(f)).lines) === 1500 && (await costs(f)).lines[0].estimated === false)
    const fixRow = await one('select old_price::float8 o, new_price::float8 n, reason, fixed_by::text who from public.stock_cost_fixes where move_id = $1', [wrong])
    ok('เก็บราคาเดิม เหตุผล และคนแก้', fixRow?.o === 500 && fixRow.n === 50 && fixRow.reason === 'พิมพ์ผิด' && fixRow.who === U.admin, JSON.stringify(fixRow))
    ok('ฝ่ายผลิตและจัดซื้อไม่เห็นประวัติแก้ราคา', [await call(U.prod, '(select count(*)::int from public.stock_cost_fixes)'), await call(U.buy, '(select count(*)::int from public.stock_cost_fixes)')].every(n => n === 0))
    await db.exec('savepoint direct')
    let blocked = ''
    try { await db.query('update public.stock_costs set unit_price = 1 where move_id = $1', [wrong]) } catch (e) { blocked = e.message }
    await db.exec('rollback to savepoint direct')
    ok('แก้ตารางราคาตรงไม่ได้ แม้เพิ่งแก้ผ่านฟังก์ชัน', /แก้ตรงไม่ได้/.test(blocked), blocked)

    const again = await call(U.admin, `public.save_stock_item(null, 'fabric', 'ผ้ารับใหม่', 'ฟ้า')`)
    await call(U.admin, `public.receive_stock(${again}, 100, null, 'ร้านผ้า ก', 50)`)
    const void2 = await call(U.admin, `public.receive_stock(${again}, 100, null, 'ร้านผ้า ก', 70)`)
    const h = await receive('SC-FIX-VOID')
    await call(U.prod, `public.issue_stock(${again}, 60, '${h}')`)
    ok('ก่อนยกเลิกรับเข้าเป็นราคาจริง', (await costs(h)).lines[0].estimated === false)
    await call(U.admin, `public.void_stock_move(${void2}, 'จำนวนผิด')`)
    ok('ยกเลิกรับเข้าที่งานใช้ไปแล้ว ต้นทุนขึ้นว่าประมาณ', (await costs(h)).lines[0].estimated === true)
    await reject('รับเข้าที่ยกเลิกแล้วแก้ราคาไม่ได้', U.admin, `public.fix_stock_cost(${void2}, 5, 'พิมพ์ผิด')`, /ถูกยกเลิกแล้ว/)

    const open = await call(U.admin, `public.save_stock_item(null, 'fabric', 'ผ้ายอดตั้งต้น', 'เทา')`)
    const opening = await call(U.admin, `public.count_stock(${open}, 100)`)
    const waiting = async uid => {
      await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${uid}', true)`)
      const r = (await db.query('select move_id::int id from public.stock_opening_unpriced()')).rows
      await db.exec('reset role')
      return r.find(x => x.id === Number(opening))
    }
    ok('ยอดตั้งต้นที่ยังไม่ได้ใช้ ไม่ต้องใส่ราคา', !(await waiting(U.admin)))
    await reject('ฝ่ายผลิตดูยอดตั้งต้นที่รอราคาไม่ได้', U.prod, '(select count(*) from public.stock_opening_unpriced())', /บทบาทของคุณ/)
    const k = await receive('SC-FIX-COUNT')
    await call(U.prod, `public.issue_stock(${open}, 30, '${k}')`)
    ok('เบิกยอดตั้งต้นให้งานแล้ว ขึ้นรายการรอใส่ราคา', !!(await waiting(U.admin)) && (await gapSources(k)).join() === 'stock')
    await reject('ยอดตั้งต้นยังไม่มีราคา แก้ราคาไม่ได้', U.admin, `public.fix_stock_cost(${opening}, 5, 'พิมพ์ผิด')`, /ยังไม่มีราคา/)
    await pass('ใส่ราคายอดตั้งต้นโดยไม่ต้องมีร้าน', U.admin, `public.set_stock_cost(${opening}, 40)`)
    ok('ยอดตั้งต้นมีราคาแล้ว งานคิดเงินได้และไม่รอใส่ราคาอีก', sum((await costs(k)).lines) === 1200 && (await gaps(k)).length === 0 && !(await waiting(U.admin)))
    const extra = await call(U.admin, `public.count_stock(${typo}, 80)`)
    await reject('นับเจอเกินหลังรับเข้าแล้ว ใส่ราคาไม่ได้', U.admin, `public.set_stock_cost(${extra}, 40)`, /ยอดตั้งต้น/)

    const early = await receive('SC-FIX-FILM', 'dtf')
    const filmRow = (await one(`select id from public.job_materials where job_id = $1 and key = 'dtf_film'`, [early])).id
    await call(U.admin, `public.check_material(${filmRow}, true)`)
    await call(U.mgr, `public.cancel_job('${early}', 'ลูกค้ายกเลิก')`)
    ok('ได้ฟิล์มแล้วงานถูกยกเลิกก่อนปล่อย = ยังขาดค่าฟิล์ม', (await gapSources(early)).join() === 'film', JSON.stringify(await gaps(early)))
    const own = await receive('SC-FIX-OWN', 'dtf')
    await db.exec('alter table public.jobs disable trigger user')
    await db.query(`update public.jobs set spec = '{"product":"svc_dtf","p":{"svc_dtf":{"film_source":"ลูกค้าส่งฟิล์มมาเอง"}}}', dtf_film_received_at = now() where id = $1`, [own])
    await db.exec('alter table public.jobs enable trigger user')
    ok('ลูกค้าส่งฟิล์มมาเอง ไม่ขาดค่าฟิล์ม', (await gaps(own)).length === 0, JSON.stringify(await gaps(own)))

    const whole = await receive('SC-FIX-SPLIT', 'dtf')
    await db.query(`update public.job_materials set checked_at = now() where job_id = $1`, [whole])
    await db.query(`update public.jobs set phase = 'production', station_seq = 1, station_status = 'queued', dtf_film_ordered_at = now() - interval '1 day', dtf_film_received_at = null where id = $1`, [whole])
    const part = await pass('แบ่งงานหลังสั่งฟิล์ม', U.admin, `public.split_job('${whole}', 40)::text`)
    await db.query(`update public.jobs set dtf_film_received_at = now() + interval '1 minute' where id = any($1::uuid[])`, [[whole, part]])
    ok('แบ่งงานระหว่างรอฟิล์ม ค่าฟิล์มขาดที่ใบเดิมใบเดียว', (await gapSources(whole)).includes('film') && !(await gapSources(part)).includes('film'))
    ok('ใบเดิมบอกว่าแบ่งไปใบไหน', (await costs(whole)).split_to.join() === 'SC-FIX-SPLIT-2' && (await costs(part)).split_to.length === 0)

    await reject('รายงานไม่เลือกกลุ่มงาน', U.mgr, `public.job_costs('x')`, /เลือกกลุ่มงาน/)
    await reject('รายงานงานเสร็จต้องมีช่วงวันที่', U.mgr, `public.job_costs('done')`, /เลือกช่วงวันที่/)
    await reject('รายงานวันที่สลับ', U.mgr, `public.job_costs('done', ${today}, ${today} - 1)`, /ไม่ก่อนวันเริ่ม/)
    await reject('รายงานเกิน 1 ปี', U.mgr, `public.job_costs('done', ${today} - 400, ${today})`, /ไม่เกิน 1 ปี/)
    const nos = async (scope, from = 'null', to = 'null') => (await call(U.owner, `public.job_costs('${scope}', ${from}, ${to})`)).map(j => j.no)
    ok('งานที่ยังไม่มีค่าใช้จ่ายก็ขึ้นในกลุ่มกำลังผลิต', (await nos('active')).includes('SC-COST-B') && (await costs(c)).lines.length === 1)
    await call(U.admin, `public.receive_back(${run})`)
    await pass('ผู้บริหารยกเลิกงานที่จ่ายเงินแล้ว', U.mgr, `public.cancel_job('${out}', 'ลูกค้ายกเลิก')`)
    ok('งานยกเลิกอยู่ในกลุ่มยกเลิกพร้อมยอดที่จ่ายไปแล้ว', (await nos('cancelled', today, today)).includes('SC-COST-OUT') && !(await nos('active')).includes('SC-COST-OUT') && sum((await costs(out)).lines) === 500)
    await db.query(`update public.jobs set phase = 'done', station_seq = null, station_status = null, finished_at = now() where id = $1`, [a])
    ok('งานเสร็จอยู่ตามวันที่เสร็จ (วันไทย)', (await nos('done', today, today)).includes('SC-COST-A') && !(await nos('done', `${today} - 5`, `${today} - 1`)).includes('SC-COST-A'))
    await pass('บันทึกบิลที่มาหลังงานเสร็จได้', U.buy, add(a, 'labor', 250))
    await pass('บันทึกบิลของงานที่ยกเลิกได้', U.buy, add(out, 'shipping', 90))
  } finally {
    await db.exec('rollback')
  }
}
