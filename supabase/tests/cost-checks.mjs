export async function costCheckTests({ db, ok }) {
  const roles = { admin: 'admin', prod: 'production', buy: 'purchasing', mgr: 'manager', qc: 'qc', sup: 'supervisor' }
  const U = Object.fromEntries(Object.keys(roles).map((k, i) => [k, `00000000-0000-0000-0000-00000000be0${i + 1}`]))
  const one = async (sql, args = []) => (await db.query(sql, args)).rows[0]
  let sp = 0
  const call = async (uid, sql) => {
    const name = 'cc' + (++sp)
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
      await db.query('insert into auth.users values ($1, $2)', [U[k], `costck-${k}@test`])
      await db.query('insert into public.profiles (user_id, name, role, section, active) values ($1, $2, $3, $4, true)', [U[k], `ตรวจต้นทุน ${k}`, role, role === 'supervisor' ? 1 : null])
    }
    await db.exec('update public.production_settings set materials_check = true')
    const job = await call(U.admin, `public.receive_job(p_confirmation_no => 'SC-COSTCK', p_customer_name => 'ลูกค้าทดสอบราคา', p_job_name => 'เสื้อทีม', p_product_type_code => 'tshirt',
      p_qty => 10, p_unit => 'ตัว', p_due_date => current_date + 30, p_route_code => 'plain', p_confirmation_pdf_path => null, p_spare_qty => 0, p_confirmation_rev => 0, p_spec => '{}'::jsonb, p_needs_sample => false)::text`)


    const clean = async text => (await one('select private.clean_text($1) x', [text])).x
    ok('ข้อความที่มีแต่อักขระมองไม่เห็นถือว่าว่าง', (await Promise.all([null, '', ' \n\t', '\u00a0\u00a0', '\u200b', '\u200b \ufeff', '\u00ad', '\u200d'].map(clean))).every(x => x === null))
    ok('ตัดช่องว่างหัวท้ายและยุบช่องว่างซ้อน ข้อความอื่นไม่เปลี่ยน', await clean('\u00a0ร้าน  ผ้า\u200b ก \n') === 'ร้าน ผ้า ก' && await clean('ค่ารถ 👨‍👩‍👧 ၅') === 'ค่ารถ 👨‍👩‍👧 ၅')

    const key = async no => (await one('select private.receipt_key($1) x', [no])).x
    const same = ['IV-2026/0001', 'iv 2026 0001', 'IV\u20132026.0001', 'IV\u20112026_0001', 'IV\u00a02026\u200b0001', 'ＩＶ２０２６０００１', 'IV๒๐๒๖๐๐๐๑', 'IV:2026#0001']
    ok('เลขใบเสร็จเดียวกันที่เขียนต่างกันถือว่าเลขเดียวกัน', new Set(await Promise.all(same.map(key))).size === 1 && await key(same[0]) === 'IV20260001')
    ok('เลขคนละใบไม่ปนกัน และ O กับ 0 ไม่ถือว่าเหมือนกัน', await key('IV-20260001') !== await key('IV-20260002') && await key('IVO1') !== await key('IV01'))
    ok('เลขที่เป็นตัวอักษรไทยยังต่างกัน', await key('เล่ม ก 12') === 'เล่มก12' && await key('เล่ม ข 12') !== await key('เล่ม ก 12'))
    ok('ไม่มีเลขที่ใบ = ไม่เทียบ', (await Promise.all([null, '', ' ', '-', '--/', '\u200b'].map(key))).every(x => x === null))

    const day = `(now() at time zone 'Asia/Bangkok')::date`
    const bill = (no, more = '') => `public.add_job_expense('${job}', 'shipping', 100, ${day}, p_payee => 'ร้านขนส่ง ก', p_receipt_no => '${no}'${more})`
    await pass('บันทึกใบเสร็จใบแรก', U.buy, bill('IV-2026/0001'))
    await reject('ใบเดียวกันที่พิมพ์ขีดคนละแบบบันทึกซ้ำไม่ได้', U.buy, bill('IV\u20132026 0001'), /บันทึกไว้แล้วที่งาน SC-COSTCK/)
    await pass('ยืนยันว่าใบเดียวแบ่งหลายรายการแล้วบันทึกได้', U.buy, bill('IV\u20132026 0001', ', p_receipt_shared => true'))
    await pass('ใบถัดไปบันทึกได้', U.buy, bill('IV-2026/0002'))
    await pass('เลขที่มีแต่ขีดสองครั้งไม่ถือว่าซ้ำ', U.buy, bill('-'))
    await pass('เลขที่มีแต่ขีดสองครั้งไม่ถือว่าซ้ำ (ครั้งที่ 2)', U.buy, bill('-'))

    await reject('หมวดอื่น ๆ ใส่ชื่อรายการเป็นอักขระมองไม่เห็นไม่ได้', U.buy, `public.add_job_expense('${job}', 'other', 5, ${day}, p_item => '\u200b\u00a0', p_note => '\ufeff')`, /ต้องใส่ชื่อรายการ/)
    const other = await pass('หมวดอื่น ๆ ใส่ชื่อจริงได้', U.buy, `public.add_job_expense('${job}', 'other', 5, ${day}, p_item => '\u00a0ค่าที่จอดรถ ', p_payer => '\u200b')`)
    ok('เก็บชื่อที่ตัดช่องว่างแล้ว และช่องว่างแฝงไม่กลายเป็นชื่อผู้โอน', await (async () => { const e = await one('select item, payer from public.job_expenses where id = $1', [other]); return e.item === 'ค่าที่จอดรถ' && e.payer === null })())
    await reject('ยกเลิกด้วยเหตุผลที่มองไม่เห็นไม่ได้', U.buy, `public.void_job_expense(${other}, '\u200b\u00a0')`, /ใส่เหตุผล/)
    await pass('ยกเลิกด้วยเหตุผลจริงได้', U.buy, `public.void_job_expense(${other}, 'ใส่ผิดงาน')`)

    const mat = (await one(`insert into public.job_materials (job_id, name, dept) values ($1, 'ซิป', 'production') returning id`, [job])).id
    await call(U.prod, `public.issue_purchase_order('${job}', ${lit([{ material_id: Number(mat), qty: 10, unit: 'เส้น' }])})`)
    const poLine = (await one('select l.id from public.purchase_order_lines l join public.purchase_orders po on po.id = l.po_id where po.job_id = $1', [job])).id
    await reject('ราคาใบจัดซื้อเกิน 2 ตำแหน่งไม่ปัดเอง', U.buy, `public.set_po_price(${poLine}, 10.005)`, /ไม่เกิน 2 ตำแหน่ง/)
    await reject('ราคาใบจัดซื้อที่ไม่ใช่ตัวเลข', U.buy, `public.set_po_price(${poLine}, 'NaN')`, /0 ขึ้นไป/)
    await pass('ราคาใบจัดซื้อ 2 ตำแหน่งได้', U.buy, `public.set_po_price(${poLine}, 10.05)`)
    await pass('ลบราคาใบจัดซื้อได้เหมือนเดิม', U.buy, `public.set_po_price(${poLine}, null)`)

    const item = await call(U.admin, `public.save_stock_item(null, 'fabric', 'ผ้าตรวจต้นทุน', 'ขาว', null, 0)`)
    const recv = await call(U.prod, `public.receive_stock(${item}, 50, null, null, null)`)
    await call(U.admin, `public.set_stock_cost(${recv}, 80, 'ร้านผ้าทดสอบ')`)
    await reject('แก้ราคาสต็อกด้วยเหตุผลที่มองไม่เห็นไม่ได้', U.admin, `public.fix_stock_cost(${recv}, 85, '\u200b')`, /ใส่เหตุผล/)
    const linked = (await one(`insert into public.job_materials (job_id, name, dept) values ($1, 'ผ้าตัวเสื้อ', 'production') returning id`, [job])).id
    const link = id => `public.set_material_stock(${linked}, ${id}, ${id === 'null' ? 'null' : 20})`
    await pass('ผูกวัตถุดิบกับสต็อก', U.admin, link(item))
    await pass('ยังไม่เบิก เลิกตัดสต็อกได้', U.admin, link('null'))
    await pass('ผูกกลับได้', U.admin, link(item))
    const issue = await call(U.prod, `public.issue_stock(${item}, 20, '${job}')`)
    await reject('เบิกของให้งานแล้ว เลิกตัดสต็อกไม่ได้', U.admin, link('null'), /เบิก "ผ้าตรวจต้นทุน · ขาว" ให้งานนี้ไปแล้ว 20 หลา/)
    await pass('คืนของบางส่วน', U.prod, `public.return_stock(${issue}, 5)`)
    await reject('คืนไม่หมดยังเลิกตัดสต็อกไม่ได้', U.admin, link('null'), /ไปแล้ว 15 หลา/)
    await pass('คืนของครบ', U.prod, `public.return_stock(${issue}, 15)`)
    await pass('คืนครบแล้วเลิกตัดสต็อกได้', U.admin, link('null'))

    const pending = async () => (await call(U.mgr, `public.job_costs(p_job => '${job}')`))[0].qty_pending
    ok('งานที่รู้จำนวนแน่แล้วไม่ขึ้นว่ารอนับ', await pending() === false)
    await db.query('update public.jobs set count_after_cut = true, cut_counted_at = null where id = $1', [job])
    ok('งานที่รอนับหลังตัดบอกว่าจำนวนยังเป็นประมาณ', await pending() === true)
    await db.query('update public.jobs set cut_counted_at = now() where id = $1', [job])
    ok('นับหลังตัดแล้วกลับมาคิดต่อชิ้นได้', await pending() === false)
    ok('คนไม่ล็อกอินและผู้ใช้ทั่วไปเรียกตัวช่วยภายในไม่ได้', (await one(`select bool_or(has_function_privilege(r, p.oid, 'execute')) x from pg_proc p, unnest(array['anon', 'authenticated']) r
      where p.pronamespace = 'private'::regnamespace and p.proname = 'clean_text'`)).x === false)
  } finally {
    await db.exec('rollback')
  }
}
