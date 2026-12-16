import { readFileSync } from 'node:fs'

export async function bugCheckTests({ db, ok }) {
  const file = '20261231410000_bug_check_fixes.sql'
  try { await db.exec(readFileSync(new URL(`../migrations/${file}`, import.meta.url), 'utf8')); ok(`รันซ้ำบนฐานที่ลงแล้วได้: ${file}`, true) }
  catch (e) { ok(`รันซ้ำบนฐานที่ลงแล้วได้: ${file}`, false, e.message.split('\n')[0]) }

  const U = Object.fromEntries(['admin', 'prod', 'buy', 'mgr'].map((k, i) => [k, `00000000-0000-0000-0000-00000000bc0${i + 1}`]))
  const one = async (sql, args = []) => (await db.query(sql, args)).rows[0]
  let sp = 0
  const call = async (uid, sql) => {
    const name = 'bc' + (++sp)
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
  const receive = (no, { product = 'tshirt', route = 'plain', qty = 100, unit = 'ตัว', spec = {} } = {}) => `public.receive_job(p_confirmation_no => '${no}', p_customer_name => 'ลูกค้าตรวจบั๊ก', p_job_name => 'งานตรวจบั๊ก',
    p_product_type_code => '${product}', p_qty => ${qty}, p_unit => '${unit}', p_due_date => current_date + 30, p_route_code => '${route}',
    p_confirmation_pdf_path => null, p_spare_qty => 0, p_confirmation_rev => 0, p_spec => ${lit(spec)}, p_needs_sample => false)::text`
  const material = async (job, name) => {
    await call(U.admin, `public.add_job_material('${job}', '${name}', now() + interval '2 days')`)
    return (await one('select id from public.job_materials where job_id = $1 and name = $2', [job, name])).id
  }
  const line = (id, qty = 10, unit = 'หลา') => ({ material_id: id, qty, unit, note: null })
  const issuePo = async (job, lines) => (await call(U.admin, `public.issue_purchase_order('${job}', ${lit(lines)}, null, null)`))?.id
  const lineOf = async (po, mat) => (await one('select id from public.purchase_order_lines where po_id = $1 and material_id = $2', [po, mat]))?.id
  const priceOf = async (po, mat) => (await one(`select p.price::float8 price from public.purchase_order_prices p join public.purchase_order_lines l on l.id = p.line_id
    where l.po_id = $1 and l.material_id = $2`, [po, mat]))?.price ?? null
  const gaps = job => call(U.admin, `public.job_cost_gaps('${job}')`)
  const lines = async job => (await call(U.mgr, `public.job_costs(p_job => '${job}')`))[0].lines
  const finish = job => db.query(`update public.jobs set phase = 'done', finished_at = now() where id = $1`, [job])
  const expense = (job, mat, amount) => `public.add_job_expense('${job}', 'material', ${amount}, (now() at time zone 'Asia/Bangkok')::date, p_material => ${mat})`

  await db.exec('begin')
  try {
    for (const [k, role] of Object.entries({ admin: 'admin', prod: 'production', buy: 'purchasing', mgr: 'manager' })) {
      await db.query('insert into auth.users values ($1, $2)', [U[k], `bug-${k}@test`])
      await db.query('insert into public.profiles (user_id, name, role, active) values ($1, $2, $3, true)', [U[k], `ตรวจบั๊ก ${k}`, role])
    }
    await db.exec('update public.production_settings set materials_check = true')

    const a = await call(U.admin, receive('SC-BC-A'))
    const cloth = await material(a, 'ผ้าใบรอสั่ง')
    const typed = await material(a, 'ซิปไม่ได้ติ๊ก')
    const poA = await issuePo(a, [line(cloth)])
    ok('งานยังไม่เสร็จ ของที่ยังไม่ได้รับไม่นับว่าขาดราคา', (await gaps(a)).length === 0)
    await finish(a)
    ok('งานเสร็จแล้ว ใบจัดซื้อที่ลืมกดสั่งและของที่ลืมติ๊ก ขึ้นว่าขาดราคา', JSON.stringify((await gaps(a)).map(g => g.source)) === '["material","po"]')
    await pass('ใส่ราคาใบจัดซื้อหลังงานเสร็จ', U.buy, `public.set_po_price(${await lineOf(poA, cloth)}, 5000)`)
    ok('ราคาใบรอสั่งของงานที่เสร็จแล้วเข้ารายงานต้นทุน', (await lines(a)).some(l => l.source === 'po' && Number(l.amount) === 5000))
    await pass('ใส่ราคาของที่ลืมติ๊กหลังงานเสร็จได้', U.admin, expense(a, typed, 300))
    ok('ใส่ครบแล้วไม่เหลือรายการขาดราคา และไม่นับซ้ำ', (await gaps(a)).length === 0 && (await lines(a)).reduce((s, l) => s + Number(l.amount), 0) === 5300)

    const b = await call(U.admin, receive('SC-BC-B'))
    const [m1, m2] = [await material(b, 'ผ้าหนึ่ง'), await material(b, 'ผ้าสอง')]
    const poB = await issuePo(b, [line(m1), line(m2)])
    for (const m of [m1, m2]) await call(U.buy, `public.set_po_price(${await lineOf(poB, m)}, 1000)`)
    await pass('แก้จำนวนในใบจัดซื้อที่ใส่ราคาแล้ว', U.prod, `public.update_purchase_order(${poB}, ${lit([line(m1, 100), line(m2)])}, 'ร้านใหม่', 'ด่วน')`)
    ok('จำนวนเปลี่ยน ราคารวมเดิมถูกล้าง', (await priceOf(poB, m1)) === null)
    ok('จำนวนเท่าเดิม ราคาไม่หาย', (await priceOf(poB, m2)) === 1000)
    await call(U.prod, `public.update_purchase_order(${poB}, ${lit([line(m1, 100), line(m2, 10, 'ม้วน')])}, null, null)`)
    ok('หน่วยเปลี่ยน ราคารวมเดิมถูกล้าง', (await priceOf(poB, m2)) === null)

    const m3 = await material(b, 'ผ้าจ่ายแล้ว')
    await call(U.admin, `public.check_material(${m3})`)
    const paid = await call(U.admin, expense(b, m3, 3000))
    await call(U.admin, `public.check_material(${m3}, false)`)
    await reject('ของที่ใส่ราคาในค่าใช้จ่ายแล้ว ออกใบจัดซื้อไม่ได้', U.admin, `public.issue_purchase_order('${b}', ${lit([line(m3)])}, null, null)`, /ใส่ราคาในค่าใช้จ่ายของงานแล้ว.*ยกเลิกค่าใช้จ่ายนั้นก่อน/)
    await call(U.buy, `public.void_job_expense(${paid}, 'จะออกใบจัดซื้อแทน')`)
    await pass('ยกเลิกค่าใช้จ่ายแล้วออกใบจัดซื้อได้', U.admin, `public.issue_purchase_order('${b}', ${lit([line(m3)])}, null, null)`)

    const item = (await one(`insert into public.stock_items (kind, name) values ('fabric', 'ผ้าตรวจบั๊ก') returning id`)).id
    const onHand = async () => Number((await one('select on_hand from public.stock_items where id = $1', [item])).on_hand)
    const req = n => `p_request => '00000000-0000-4000-8000-00000000bc0${n}'`
    const recv = (n, qty = 100, price = 50) => `public.receive_stock(p_item => ${item}, p_qty => ${qty}, p_rolls => null, p_supplier => 'ร้านตรวจบั๊ก', p_unit_price => ${price}, ${req(n)})`
    const r1 = await pass('รับเข้าครั้งแรก', U.admin, recv(1))
    ok('ส่งรับเข้าซ้ำรหัสเดิม ได้รายการเดิม ยอดไม่เพิ่ม', (await call(U.admin, recv(1))) === r1 && (await onHand()) === 100)
    const out = n => `public.issue_stock(p_item => ${item}, p_qty => 30, p_job => '${b}', ${req(n)})`
    const i1 = await pass('เบิกให้งาน', U.prod, out(2))
    ok('ส่งเบิกซ้ำรหัสเดิม ยอดไม่ลดซ้ำ', (await call(U.prod, out(2))) === i1 && (await onHand()) === 70)
    const back = n => `public.return_stock(p_issue => ${i1}, p_qty => 10, ${req(n)})`
    const b1 = await pass('คืนของ', U.prod, back(3))
    ok('ส่งคืนซ้ำรหัสเดิม ยอดไม่เพิ่มซ้ำ', (await call(U.prod, back(3))) === b1 && (await onHand()) === 80)
    await pass('รหัสใหม่ = รายการใหม่', U.prod, out(4))
    ok('รหัสใหม่ตัดยอดตามปกติ', (await onHand()) === 50)
    await reject('บทบาทที่รับเข้าไม่ได้ ใช้รหัสคำขอเดิมก็ไม่ผ่าน', U.buy, recv(1), /บทบาท/)
    ok('หน้าเว็บรุ่นเดิมที่ไม่ส่งรหัสยังเรียกได้', (await call(U.prod, `public.issue_stock(p_item => ${item}, p_qty => 5, p_job => null, p_reason => 'ทดสอบเครื่อง', p_note => '')`)) > 0 && (await onHand()) === 45)
    ok('คนไม่ล็อกอินเรียกคำสั่งสต็อกไม่ได้', (await one(`select bool_or(has_function_privilege('anon', p.oid, 'execute')) x, count(*)::int n from pg_proc p
      join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'public' and p.proname in ('receive_stock', 'issue_stock', 'return_stock')`)).n === 3
      && !(await one(`select bool_or(has_function_privilege('anon', p.oid, 'execute')) x from pg_proc p
      join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'public' and p.proname in ('receive_stock', 'issue_stock', 'return_stock')`)).x)

    const c = await call(U.admin, receive('SC-BC-C'))
    const shelf = (await one(`insert into public.stock_items (kind, name) values ('fabric', 'ผ้าข้ามเดือน') returning id`)).id
    await call(U.admin, `public.receive_stock(p_item => ${shelf}, p_qty => 100, p_rolls => null, p_supplier => 'ร้านตรวจบั๊ก', p_unit_price => 50)`)
    const old = await call(U.prod, `public.issue_stock(p_item => ${shelf}, p_qty => 10, p_job => '${c}')`)
    await db.exec(`alter table public.stock_moves disable trigger user; update public.stock_moves set at = now() - interval '40 days' where item_id = ${shelf}; alter table public.stock_moves enable trigger user`)
    await call(U.admin, `public.receive_stock(p_item => ${shelf}, p_qty => 100, p_rolls => null, p_supplier => 'ร้านตรวจบั๊ก', p_unit_price => 90)`)
    await call(U.prod, `public.return_stock(p_issue => ${old}, p_qty => 10)`)
    await call(U.prod, `public.issue_stock(p_item => ${shelf}, p_qty => 10, p_job => '${c}')`)
    const cost = async (from, to) => {
      await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${U.mgr}', true)`)
      const r = (await db.query(`select qty::float8 qty, unit_cost, cost::float8 cost from public.stock_usage(current_date - ${from}, current_date - ${to}) where job_id = '${c}'`)).rows
      await db.exec('reset role')
      return r
    }
    const [before, now] = [await cost(60, 20), await cost(5, -1)]
    ok('คืนแล้วเบิกใหม่คนละราคา: เดือนนี้ยังขึ้นส่วนต่างเงินแม้จำนวนสุทธิ 0', now.length === 1 && now[0].qty === 0 && now[0].unit_cost === null && now[0].cost > 0, JSON.stringify(now))
    const whole = (await lines(c)).reduce((s, l) => s + Number(l.amount), 0)
    ok('ยอดรายเดือนรวมกันเท่าต้นทุนของงาน', Math.abs(before[0].cost + now[0].cost - whole) < 0.01, `${before[0]?.cost} + ${now[0]?.cost} / ${whole}`)

    const cutAll = no => ({ product: 'svc_cut_sew', h: { doc_no: no }, p: { svc_cut_sew: { garment_code: 'tshirt', cut_all: ['ตัดจนผ้าลูกค้าหมด (นับจำนวนหลังตัด)'] } } })
    const d = await call(U.admin, receive('SC-BC-D', { route: 'cut_sew', qty: 0, spec: cutAll('SC-BC-D') }))
    await db.query(`insert into public.qc_results (job_id, passed, failed) values ($1, 2, 0)`, [d])
    const revise = (rev, qty) => `public.revise_job_spec('${d}', ${lit({ ...cutAll('SC-BC-D'), note: String(rev) })}, ${rev}, 'ลูกค้าตรวจบั๊ก', 'งานตรวจบั๊ก', ${qty}, 0, current_date + 40, false, array[]::text[])`
    await pass('ตัดจนผ้าหมด + หักตัวอย่างแล้ว: บันทึกใบแก้ก่อนนับได้ (จำนวนว่าง)', U.admin, revise(1, 0))
    await pass('ตัดจนผ้าหมด + หักตัวอย่างแล้ว: ใส่ยอดประมาณได้', U.admin, revise(2, 50))
    await pass('ตัดจนผ้าหมด + หักตัวอย่างแล้ว: กลับเป็นจำนวนว่างได้', U.admin, revise(3, 0))
    const fixed = await call(U.admin, receive('SC-BC-E'))
    await db.query(`insert into public.qc_results (job_id, passed, failed) values ($1, 20, 0)`, [fixed])
    await reject('งานปกติ: ลดจำนวนต่ำกว่าที่ QC ผ่านยังไม่ได้', U.admin,
      `public.revise_job_spec('${fixed}', ${lit({ product: 'tshirt', h: { doc_no: 'SC-BC-E' }, p: {} })}, 1, 'ลูกค้าตรวจบั๊ก', 'งานตรวจบั๊ก', 10, 0, current_date + 40, false, array[]::text[])`, /QC ผ่านไปแล้ว 20 ชิ้น/)

    const svc = (no, product, part) => ({ product, h: { doc_no: no }, p: { [product]: part } })
    await reject('ใบพิมพ์อย่างเดียวที่ยังไม่เลือกว่าลูกค้าได้อะไร รับงานไม่ได้', U.admin,
      receive('SC-BC-P', { product: 'svc_print', route: 'print_only', unit: 'หลา', spec: svc('SC-BC-P', 'svc_print', {}) }), /ยังไม่ได้เลือก "ลูกค้าได้อะไรกลับ"/)
    await reject('ใบ DTF อย่างเดียวที่ยังไม่เลือกคนจัดหาฟิล์ม รับงานไม่ได้', U.admin,
      receive('SC-BC-F', { product: 'svc_dtf', route: 'dtf_only', unit: 'ชิ้น', spec: svc('SC-BC-F', 'svc_dtf', {}) }), /ยังไม่ได้เลือกว่าใครจัดหาฟิล์ม/)
    await pass('เลือกแล้วรับงานได้', U.admin,
      receive('SC-BC-P', { product: 'svc_print', route: 'print_only', unit: 'หลา', spec: svc('SC-BC-P', 'svc_print', { print_output: 'ส่งกระดาษให้ลูกค้า (ลูกค้ารีดเอง)' }) }))
  } finally {
    await db.exec('rollback')
  }
}
