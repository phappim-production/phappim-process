export async function expenseReceiptTests({ db, ok }) {
  const ids = { owner: 1, admin: 2, prod: 3, buy: 4, mgr: 5, qc: 6, staff: 7 }
  const U = Object.fromEntries(Object.entries(ids).map(([k, n]) => [k, `00000000-0000-0000-0000-00000000cb0${n}`]))
  const one = async (sql, args = []) => (await db.query(sql, args)).rows[0]
  let sp = 0
  const call = async (uid, sql) => {
    const name = 'er' + (++sp)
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
  const same = (name, got, want) => ok(name, JSON.stringify(got) === JSON.stringify(want), JSON.stringify(got))
  const receive = no => call(U.admin, `public.receive_job(p_confirmation_no => '${no}', p_customer_name => 'ลูกค้าใบเสร็จ', p_job_name => 'เสื้อทีม',
    p_product_type_code => 'tshirt', p_qty => 100, p_unit => 'ตัว', p_due_date => current_date + 30, p_route_code => 'plain',
    p_confirmation_pdf_path => null, p_spare_qty => 0, p_confirmation_rev => 0, p_spec => '{}'::jsonb, p_needs_sample => false)::text`)
  const add = (job, amount, extra = '') => `public.add_job_expense(p_job => '${job}', p_category => 'shipping', p_amount => ${amount}, p_spent_on => (now() at time zone 'Asia/Bangkok')::date${extra})`
  const row = id => one('select amount::float8 amount, receipt_amount::float8 paid, vat_included vat, receipt_no no, receipt_path path from public.job_expenses where id = $1', [id])
  const PHOTO = 'expense-receipts/bill1.jpg'

  await db.exec('begin')
  try {
    const roles = { owner: 'owner', admin: 'admin', prod: 'production', buy: 'purchasing', mgr: 'manager', qc: 'qc', staff: 'staff' }
    for (const [k, role] of Object.entries(roles)) {
      await db.query('insert into auth.users values ($1, $2)', [U[k], `receipt-${k}@test`])
      await db.query('insert into public.profiles (user_id, name, role, active) values ($1, $2, $3, true)', [U[k], `ใบเสร็จ ${k}`, role])
    }
    if (!(await one('select private.r2_enabled() r')).r) await db.exec("insert into private.file_settings (record_secret) values (repeat('x', 40))")
    await db.query("insert into private.file_objects (kind, path, size, content_type) values ('mockups', $1, 40, 'image/jpeg') on conflict do nothing", [PHOTO])
    const a = await receive('SC-RCPT-A'), b = await receive('SC-RCPT-B')

    const inc = await pass('ยอดรวม VAT', U.buy, add(a, 1070, `, p_vat_included => true, p_payee => 'ร้านฟิล์ม', p_receipt_no => ' IV-69001 ', p_receipt_path => '${PHOTO}'`))
    same('ยอดรวม VAT เก็บต้นทุนก่อน VAT และยอดในใบ', await row(inc), { amount: 1000, paid: 1070, vat: true, no: 'IV-69001', path: PHOTO })
    const ex = await pass('ยอดไม่รวม VAT', U.admin, add(a, 1070, ', p_vat_included => false'))
    same('ยอดไม่รวม VAT เก็บตามที่ใส่', await row(ex), { amount: 1070, paid: 1070, vat: false, no: null, path: null })
    const old = await pass('หน้าเว็บรุ่นเดิมไม่ส่งเรื่อง VAT', U.admin, add(a, 50))
    same('ไม่ส่งเรื่อง VAT = เก็บตามที่ใส่', await row(old), { amount: 50, paid: 50, vat: null, no: null, path: null })
    const odd = await pass('ถอด VAT แล้วมีเศษ', U.admin, add(a, 99.99, ', p_vat_included => true'))
    same('ถอด VAT ปัด 2 ตำแหน่ง', (await row(odd)).amount, 93.45)
    const cost = (await call(U.mgr, `public.job_costs(p_job => '${a}')`))[0].lines.reduce((s, l) => s + Number(l.amount), 0)
    same('รายงานต้นทุนใช้ยอดก่อน VAT', Math.round(cost * 100) / 100, 2213.45)

    await reject('ใบเดิมของงานอื่นถูกเตือนพร้อมเลขงาน', U.buy, add(b, 10, `, p_payee => 'ร้านฟิล์ม', p_receipt_no => 'iv 69001'`), /SC-RCPT-A.*แบ่งหลายงาน/)
    await reject('เลขยาวเตือนแม้พิมพ์ชื่อร้านไม่เหมือนกัน', U.buy, add(b, 10, `, p_payee => 'บจก.ร้านฟิล์ม', p_receipt_no => 'IV69001'`), /SC-RCPT-A/)
    await reject('เลขไทยเท่ากับเลขอารบิก', U.buy, add(b, 10, `, p_receipt_no => 'IV-๖๙๐๐๑'`), /SC-RCPT-A/)
    await reject('รูปใบเดิมถูกเตือนแม้ไม่ใส่เลขที่', U.buy, add(b, 10, `, p_receipt_path => '${PHOTO}'`), /SC-RCPT-A/)
    const uses = await pass('ถามใบซ้ำก่อนบันทึก', U.buy, `public.expense_receipt_uses('IV69001', 'ร้านฟิล์ม')`)
    same('บอกงาน ร้าน และยอดในใบ', uses?.map(u => [u.job, u.payee, Number(u.amount)]), [['SC-RCPT-A', 'ร้านฟิล์ม', 1070]])
    const shared = await pass('ยืนยันว่าใบเดียวแบ่งหลายงาน', U.buy, add(b, 10, `, p_payee => 'ร้านฟิล์ม', p_receipt_no => 'IV-69001', p_receipt_shared => true`))
    await pass('เลขสั้นใบแรก', U.buy, add(a, 10, `, p_payee => 'ร้าน ก', p_receipt_no => '12'`))
    await pass('เลขสั้นของอีกร้านไม่ถือว่าซ้ำ', U.buy, add(b, 10, `, p_payee => 'ร้าน ข', p_receipt_no => '12'`))
    await reject('เลขสั้นร้านเดิมถือว่าซ้ำ', U.buy, add(b, 10, `, p_payee => 'ร้านก', p_receipt_no => '12'`), /SC-RCPT-A/)
    await call(U.buy, `public.void_job_expense(${inc}, 'ใส่ผิด')`); await call(U.buy, `public.void_job_expense(${shared}, 'ใส่ผิด')`)
    await pass('ยกเลิกแล้วใส่ใบเดิมใหม่ได้', U.buy, add(a, 1070, `, p_vat_included => true, p_payee => 'ร้านฟิล์ม', p_receipt_no => 'IV-69001', p_receipt_path => '${PHOTO}'`))

    const slip = await pass('เก็บชื่อผู้โอนจากสลิป', U.mgr, add(b, 93, `, p_payee => 'ร้านขนส่ง', p_payer => ' นายทดสอบ ก*** ', p_receipt_no => 'A0000000000000001'`))
    const payer = async id => (await one('select payer from public.job_expenses where id = $1', [id])).payer
    same('ตัดช่องว่างหัวท้ายชื่อผู้โอน', await payer(slip), 'นายทดสอบ ก***')
    same('ไม่ใส่ผู้โอน = ว่าง', await payer(ex), null)
    same('ผู้โอนเป็นช่องว่าง = ว่าง', await payer(await pass('ผู้โอนเป็นช่องว่าง', U.buy, add(b, 5, `, p_payer => '  '`))), null)
    await reject('ชื่อผู้โอนยาวเกิน', U.buy, add(b, 10, `, p_payer => repeat('ก', 81)`), /ชื่อผู้โอนยาวเกิน 80/)
    await reject('สลิปเดิมใช้กับงานอื่นถูกเตือน', U.buy, add(a, 93, `, p_receipt_no => 'A0000000000000001'`), /SC-RCPT-B/)
    for (const who of ['prod', 'qc', 'staff']) await reject(`${who} บันทึกพร้อมผู้โอนไม่ได้`, U[who], add(b, 10, `, p_payer => 'ก'`), /บทบาทของคุณ/)
    same('มีฟังก์ชันบันทึกค่าใช้จ่ายแบบเดียว', (await one("select count(*)::int n from pg_proc where proname = 'add_job_expense'")).n, 1)
    same('ไม่ล็อกอินเรียกบันทึกไม่ได้', (await one("select has_function_privilege('anon', oid, 'execute') x from pg_proc where proname = 'add_job_expense'")).x, false)

    const other = (extra = '') => add(b, 60, extra).replace("'shipping'", "'other'")
    const named = await pass('หมวดอื่น ๆ ตั้งชื่อรายการเอง', U.buy, other(`, p_item => ' ค่าที่จอดรถ '`))
    same('เก็บชื่อรายการที่ตั้งเอง', (await one('select item from public.job_expenses where id = $1', [named])).item, 'ค่าที่จอดรถ')
    ok('ชื่อรายการขึ้นในรายงานต้นทุน', (await call(U.mgr, `public.job_costs(p_job => '${b}')`))[0].lines.some(l => l.item === 'ค่าที่จอดรถ'))
    await pass('หน้าเว็บรุ่นเดิมใส่เฉพาะหมายเหตุได้', U.buy, other(`, p_note => 'ค่าบล็อก'`))
    await reject('หมวดอื่น ๆ ไม่มีชื่อและหมายเหตุ', U.buy, other(`, p_item => ' '`), /ชื่อรายการว่าเป็นค่าอะไร/)
    await reject('ชื่อรายการยาวเกิน', U.buy, other(`, p_item => repeat('ก', 81)`), /ยาวเกิน 80/)
    await reject('หมวดอื่นตั้งชื่อรายการเองไม่ได้', U.buy, add(b, 10, `, p_item => 'ค่าที่จอดรถ'`), /เฉพาะหมวดอื่น ๆ/)

    await reject('เลขที่ใบเสร็จยาวเกิน', U.buy, add(b, 10, `, p_receipt_no => repeat('9', 41)`), /ยาวเกิน 40/)
    await reject('รูปที่ยังไม่อัปโหลด', U.buy, add(b, 10, `, p_receipt_path => 'expense-receipts/none.jpg'`), /อัปโหลดไม่สำเร็จ/)
    await reject('รูปนอกโฟลเดอร์ใบเสร็จ', U.buy, add(b, 10, `, p_receipt_path => 'stock-bills/bill1.jpg'`), /อัปโหลดไม่สำเร็จ/)

    const upload = path => `public.file_upload_allowed('mockups', '${path}', 40, 'image/jpeg')`
    for (const who of ['admin', 'buy', 'mgr', 'owner']) await pass(`${who} อัปโหลดรูปใบเสร็จได้`, U[who], upload(PHOTO))
    for (const who of ['prod', 'qc', 'staff']) {
      await reject(`${who} อัปโหลดรูปใบเสร็จไม่ได้`, U[who], upload(PHOTO), /บทบาทของคุณ/)
      await reject(`${who} ถามใบซ้ำไม่ได้`, U[who], `public.expense_receipt_uses('IV69001')`, /บทบาทของคุณ/)
    }
    await reject('จัดซื้ออัปโหลดรูปอื่นไม่ได้เหมือนเดิม', U.buy, upload('SC1/a.jpg'), /บทบาทของคุณ/)
    const read = uid => call(uid, `public.file_read_allowed('mockups', array['${PHOTO}'])`)
    for (const who of ['owner', 'mgr', 'admin', 'buy']) same(`${who} เปิดรูปใบเสร็จได้`, await read(U[who]), [PHOTO])
    for (const who of ['prod', 'qc', 'staff']) same(`${who} เปิดรูปใบเสร็จไม่ได้`, await read(U[who]), [])
  } finally {
    await db.exec('rollback')
  }
}
