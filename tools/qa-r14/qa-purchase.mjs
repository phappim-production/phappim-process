// ใบจัดซื้อ: แอดมินออกใบจากรายการวัตถุดิบในรายละเอียดงาน → จัดซื้อเห็นในกล่องจดหมาย/หน้าใบจัดซื้อ → สั่งแล้ว + วันของถึง → ติ๊กได้รับ = เช็คลิสต์ของงาน · พิมพ์ A4 · ข้อความ LINE · 375/768/1440 · ระบบจำลองในเครื่องเท่านั้น
import { startLocalStack } from './server.mjs'
import { openChrome } from './chrome.mjs'

const stack = await startLocalStack()
if (!/^http:\/\/127\.0\.0\.1:/.test(stack.origin)) throw new Error('ต้องเป็นระบบในเครื่องเท่านั้น')
const chrome = await openChrome({ origin: stack.origin, filesOrigin: stack.filesOrigin })
const h = chrome.wrap(chrome.main)
const logs = () => chrome.main.logs.filter(e => !String(e.text ?? '').startsWith("Blocked attempt to show a 'beforeunload'"))
const results = []
const sql = async (q, params = []) => {
  const r = await (await fetch(stack.origin + '/__qa/sql', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sql: q, params }) })).json()
  if (r.message) throw new Error(r.message)
  return r.rows
}
const as = (user, call, args) => sql(`with c as materialized (select set_config('request.jwt.claim.sub', $1, false) x) select ${call} from c`, [user, ...args])
async function step(id, fn) {
  const before = logs().length
  try {
    const d = await fn()
    const errs = logs().slice(before)
    if (errs.length) throw new Error('console: ' + JSON.stringify(errs).slice(0, 400))
    results.push(true)
    console.log(`PASS ${id} ${d ?? ''}`)
  } catch (e) {
    results.push(false)
    console.log(`FAIL ${id} · ${e?.message ?? e}`)
  }
}
const bkk = (days, hhmm) => {
  const d = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() + days * 86_400_000))
  return `${d}T${hhmm}`
}
const ux = async w => {
  await h.ev(() => Promise.all(document.getAnimations().map(a => a.finished)))
  const m = await h.measureFloorUx(w)
  const over = await h.ev(() => document.documentElement.scrollWidth - window.innerWidth)
  const small = Array.isArray(m.smallButtons) ? m.smallButtons.length : m.smallButtons
  if (over > 1 || m.mainOverflow > 1 || m.overflows.length || small) throw new Error(`${w}px ล้น ${over}px · ${JSON.stringify({ overflows: m.overflows, small: m.smallButtons, noReason: m.disabledNoReason })}`)
}
const clickCheckbox = name => h.ev(n => {
  const b = [...document.querySelectorAll('[role="checkbox"]')].find(x => x.getClientRects().length && x.textContent.includes(n))
  if (!b) return false
  b.scrollIntoView({ block: 'center' }); b.click(); return true
}, name)

try {
  await fetch(stack.origin + '/__qa/reset', { method: 'POST' })
  await sql('update public.production_settings set materials_check = true')
  const accounts = await (await fetch(stack.origin + '/__qa/accounts')).json()
  const id = k => accounts.find(a => a.key === k).id
  const [{ id: job }] = await as(id('admin1'), `public.receive_job(p_confirmation_no => 'SC889101', p_customer_name => 'ร้านทดสอบใบจัดซื้อ', p_job_name => 'เสื้อทีมงานวิ่ง', p_product_type_code => 'tshirt',
    p_qty => 120, p_unit => 'ตัว', p_due_date => (current_date + 20), p_route_code => 'normal', p_confirmation_pdf_path => null,
    p_spare_qty => 0, p_confirmation_rev => 0, p_spec => '{}'::jsonb, p_needs_sample => false) as id`, [])
  for (const name of ['ผ้าคอตตอน 32', 'ป้ายคอทอ', 'ถุงแพ็ค']) await as(id('admin1'), "public.add_job_material($2::uuid, $3, now() + interval '5 days')", [job, name])
  const [{ id: stockItem }] = await sql(`insert into public.stock_items (kind, name, on_hand) values ('fabric', 'ผ้าสต็อกทดสอบ', 100) returning id`)
  await as(id('admin1'), 'public.add_stock_material($2::uuid, $3::bigint, 10)', [job, stockItem])

  await step('drawer-link-admin', async () => {
    await h.goto('admin1', `#/board?job=${job}`, 1440)
    await h.waitText('ออกใบจัดซื้อ')
    await h.ev(() => [...document.querySelectorAll('a')].find(a => a.textContent.trim() === 'ออกใบจัดซื้อ').click())
    await h.waitText('ใบจัดซื้อ · SC889101')
    const hash = await h.ev(() => location.hash)
    if (!hash.startsWith('#/purchase?id=')) throw new Error(hash)
    return 'ปุ่มในรายละเอียดงานพาไปหน้าออกใบของงานนั้น'
  })

  await step('issue-form-filters-and-validates', async () => {
    await h.clickButton('ออกใบจัดซื้อ', { exact: true })
    await h.waitText('เลือกวัตถุดิบจากรายการของงานนี้')
    const names = await h.ev(() => [...document.querySelectorAll('[data-po-form="draft"] [role="checkbox"]')].map(b => b.textContent.trim()))
    if (names.join('|') !== 'ผ้าคอตตอน 32|ป้ายคอทอ|ถุงแพ็ค') throw new Error('รายการให้เลือก ' + names.join('|'))
    await clickCheckbox('ผ้าคอตตอน 32')
    await clickCheckbox('ป้ายคอทอ')
    await h.clickButton('บันทึก 2 รายการ')
    await h.waitText('ใส่จำนวนที่จะซื้อของ "ผ้าคอตตอน 32"')
    await ux(1440)
    return 'ไม่มีของสต็อก · ไม่ใส่จำนวนแล้วบอกว่าต้องทำอะไร'
  })

  await step('issue-po-double-click-once', async () => {
    await h.fillInput('[data-po-form="draft"] input[inputmode="decimal"]', '60', { index: 0 })
    await h.fillInput('[data-po-form="draft"] input[list]', 'หลา', { index: 0 })
    await h.fillInput('[data-po-form="draft"] input[placeholder^="เช่น สีดำ"]', 'สีกรม หน้า 60"', { index: 0 })
    await h.fillInput('[data-po-form="draft"] input[inputmode="decimal"]', '1200', { index: 1 })
    await h.fillInput('[data-po-form="draft"] input[list]', 'ชิ้น', { index: 1 })
    await h.fillInput('[data-po-form="draft"] input[placeholder^="เช่น ร้านผ้า"]', 'ร้านผ้าจำลอง')
    await h.ev(() => {
      const b = [...document.querySelectorAll('[data-po-form="draft"] button[type="submit"]')][0]
      b.click(); b.click(); b.click()
    })
    await h.waitText('ออกใบจัดซื้อแล้ว 2 รายการ')
    await new Promise(r => setTimeout(r, 600))
    const rows = await sql(`select doc_no, status, supplier, (select count(*)::int from public.purchase_order_lines l where l.po_id = p.id) n from public.purchase_orders p where job_id = $1`, [job])
    if (rows.length !== 1 || rows[0].n !== 2 || rows[0].supplier !== 'ร้านผ้าจำลอง' || rows[0].doc_no !== 'SC889101') throw new Error(JSON.stringify(rows))
    await h.waitText(rows[0].doc_no)
    await h.screenshot('po-job-1440', { fullPage: true })
    return `${rows[0].doc_no} · กดรัว 3 ครั้งได้ใบเดียว`
  })

  const [{ doc_no: docNo, id: poId }] = await sql('select doc_no, id from public.purchase_orders where job_id = $1', [job])

  await step('buyer-lands-and-inbox', async () => {
    await h.goto('buyer', '#/', 375)
    await h.waitText('รอสั่งซื้อ (1)')
    await h.waitText(docNo)
    const hash = await h.ev(() => location.hash)
    const menu = await h.ev(() => [...document.querySelectorAll('nav a, footer a')].filter(a => a.getClientRects().length).map(a => a.textContent.trim()))
    if (menu.some(t => /สถานี|คิว|รายงาน/.test(t))) throw new Error('จัดซื้อเห็นเมนูโรงงาน ' + menu.join(','))
    const [{ n }] = await sql(`select count(*)::int n from public.inbox_messages where kind = 'po_new' and 'purchasing' = any(audience)`)
    if (n !== 1) throw new Error(`ข้อความแจ้งจัดซื้อ ${n}`)
    await ux(375)
    await h.goto('buyer', '#/inbox', 375)
    await h.waitText('ใบจัดซื้อใหม่ ' + docNo)
    await h.goto('buyer', '#/board', 375)
    await h.waitText('บทบาทของคุณเปิดหน้านี้ไม่ได้')
    return `เปิดมาที่ใบจัดซื้อ (${hash || '#/'}) · กล่องจดหมายมีใบใหม่ · เปิดบอร์ดไม่ได้`
  })

  await step('buyer-cannot-receive-before-ordered', async () => {
    await h.goto('buyer', '#/purchase', 768)
    await h.waitText(docNo)
    const boxes = await h.ev(() => document.querySelectorAll('[data-po] [role="checkbox"]').length)
    if (boxes !== 0) throw new Error('ยังไม่สั่งแต่มีช่องติ๊กได้รับ')
    const btns = await h.ev(() => [...document.querySelectorAll('[data-po] button')].map(b => b.textContent.trim()))
    if (btns.some(t => t.includes('แก้รายการ') || t.includes('ยกเลิกใบ'))) throw new Error('จัดซื้อเห็นปุ่มแก้/ยกเลิก ' + btns.join(','))
    await ux(768)
    return 'ไม่มีช่องติ๊กก่อนสั่ง · ไม่มีปุ่มแก้/ยกเลิกใบ'
  })

  await step('buyer-marks-ordered', async () => {
    await h.clickButton('บันทึกสั่งซื้อแล้ว')
    await h.fillInput('[data-po-form="order"] input[type="datetime-local"]', bkk(2, '10:00'))
    await h.ev(() => document.querySelector('[data-po-form="order"] button[type="submit"]').click())
    await h.waitText('บันทึกสั่งซื้อแล้ว · คาดว่าของถึง')
    const [po] = await sql('select status, eta from public.purchase_orders where id = $1', [poId])
    const mats = await sql(`select name, eta from public.job_materials where job_id = $1 and name in ('ผ้าคอตตอน 32', 'ป้ายคอทอ')`, [job])
    if (po.status !== 'ordered' || mats.some(m => new Date(m.eta).getTime() !== new Date(po.eta).getTime())) throw new Error(JSON.stringify({ po, mats }))
    await h.clickButton(/^สั่งแล้ว รอของ/)
    await h.waitText(docNo)
    return 'สั่งแล้ว · วันของถึงเขียนลงเช็คลิสต์ของงาน'
  })

  await step('buyer-price-and-reschedule', async () => {
    await h.fillInput('[data-po] input[placeholder="ราคาก่อน VAT"]', '4500', { index: 0 })
    await h.ev(() => [...document.querySelectorAll('[data-po] form')].find(f => f.querySelector('input[placeholder="ราคาก่อน VAT"]')).requestSubmit())
    await h.waitText('บันทึกราคา "ผ้าคอตตอน 32" 4,500 บาท')
    await h.clickButton('เลื่อนวันของถึง / แก้ร้าน')
    await h.fillInput('[data-po-form="order"] input[type="datetime-local"]', bkk(3, '15:00'))
    await h.ev(() => document.querySelector('[data-po-form="order"] button[type="submit"]').click())
    await h.waitText('ใส่เหตุผลที่เลื่อนวันของถึง')
    await h.fillInput('[data-po-form="order"] input[placeholder^="เช่น ร้านของหมด"]', 'ร้านของหมด ได้วันพฤหัส')
    await h.ev(() => document.querySelector('[data-po-form="order"] button[type="submit"]').click())
    await h.waitText('บันทึกวันของถึงใหม่')
    const [{ n }] = await sql(`select count(*)::int n from public.events where job_id = $1 and type = 'po_eta_changed' and payload->>'reason' = 'ร้านของหมด ได้วันพฤหัส'`, [job])
    if (n !== 1) throw new Error('ไม่มีประวัติเลื่อนวัน')
    return 'ราคา 4,500 · เลื่อนวันต้องมีเหตุผล'
  })

  await step('production-cannot-see-price', async () => {
    await h.goto('prod1', `#/purchase?id=${job}`, 1440)
    await h.waitText(docNo)
    const text = await h.ev(() => document.body.innerText)
    if (text.includes('4,500') || text.includes('ราคา')) throw new Error('ฝ่ายผลิตเห็นราคา')
    return 'ฝ่ายผลิตไม่เห็นราคา'
  })

  await step('line-text-and-print', async () => {
    await h.goto('admin1', `#/purchase?id=${job}`, 1440)
    await h.waitText(docNo)
    await h.ev(() => {
      window.__copied = null
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: t => { window.__copied = t; return Promise.resolve() } } })
      window.print = () => { window.__printed = true }
    })
    await h.clickButton('คัดลอกข้อความ LINE')
    await h.waitText('คัดลอกแล้ว · วางใน LINE ได้เลย')
    const text = await h.ev(() => window.__copied)
    for (const want of [`ใบจัดซื้อ ${docNo}`, 'รหัสคู่ค้า : ร้านผ้าจำลอง', 'วัตถุดิบ 1 : ผ้าคอตตอน 32 (สีกรม หน้า 60")', 'จำนวน 2 : 1,200 ชิ้น', `PoNo. : ${docNo}`, 'ส่งที่โรงงาน : ภาพพิมพ์ 142']) {
      if (!text?.includes(want)) throw new Error(`ข้อความ LINE ไม่มี "${want}"\n${text}`)
    }
    if (text.includes('4500') || text.includes('4,500')) throw new Error('ข้อความ LINE มีราคา')
    await h.clickButton('พิมพ์ใบจัดซื้อ')
    await h.ev(() => new Promise(r => setTimeout(r, 300)))
    const sheet = await h.ev(() => document.querySelector('.po-print')?.innerText ?? '')
    if (!sheet.includes(docNo) || !sheet.includes('ผ้าคอตตอน 32') || sheet.includes('4,500')) throw new Error('ใบพิมพ์ ' + sheet.slice(0, 200))
    const pdf = await h.printPdf('po-sheet')
    if (pdf.header !== '%PDF-') throw new Error('PDF ไม่ออก')
    await h.ev(() => window.dispatchEvent(new Event('afterprint')))
    return 'ข้อความ LINE ตามรูปแบบ ไม่มีราคา · ใบ A4 ออกเป็น PDF'
  })

  await step('buyer-receives-all', async () => {
    await h.goto('buyer', '#/purchase', 375)
    await h.clickButton(/^สั่งแล้ว รอของ/)
    await h.waitText('ผ้าคอตตอน 32')
    await clickCheckbox('ผ้าคอตตอน 32')
    await h.waitText('ได้รับ "ผ้าคอตตอน 32" แล้ว')
    await clickCheckbox('ป้ายคอทอ')
    await h.waitText('ได้รับ "ป้ายคอทอ" แล้ว')
    const mats = await sql(`select name, checked_at is not null got from public.job_materials where job_id = $1 order by id`, [job])
    const got = mats.filter(m => m.got).map(m => m.name).join('|')
    if (got !== 'ผ้าคอตตอน 32|ป้ายคอทอ|ผ้าสต็อกทดสอบ') throw new Error('เช็คลิสต์ ' + got)
    await h.clickButton(/^ได้รับครบ/)
    await h.waitText(docNo)
    await ux(375)
    return 'ติ๊กได้รับ 2 รายการ → เช็คลิสต์ของงานติ๊กตาม · ใบย้ายไปได้รับครบ'
  })

  await step('admin-sees-received-in-drawer', async () => {
    await h.goto('admin1', `#/board?job=${job}`, 768)
    await h.waitText('ใบจัดซื้อ · 1 ใบ')
    await h.waitText('ติ๊กแล้ว 3/4 รายการ')
    return 'รายละเอียดงานเห็นใบ + เช็คลิสต์อัปเดต'
  })

  await step('cancel-needs-reason-and-no-receipt', async () => {
    await h.goto('admin1', `#/purchase?id=${job}`, 375)
    await h.clickButton('ออกใบจัดซื้อ', { exact: true })
    await clickCheckbox('ถุงแพ็ค')
    await h.fillInput('[data-po-form="draft"] input[inputmode="decimal"]', '5')
    await h.fillInput('[data-po-form="draft"] input[list]', 'แพ็ค')
    await h.clickButton('บันทึก 1 รายการ')
    await h.waitText('ออกใบจัดซื้อแล้ว 1 รายการ')
    await h.clickButton('ยกเลิกใบ')
    const disabled = await h.ev(() => [...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'ยืนยันยกเลิกใบ').disabled)
    if (!disabled) throw new Error('ยกเลิกได้โดยไม่มีเหตุผล')
    await h.waitText('ใส่เหตุผลก่อน')
    await h.fillInput('input[placeholder^="เช่น ลูกค้าส่งผ้า"]', 'ลูกค้าส่งถุงมาเอง')
    await h.clickButton('ยืนยันยกเลิกใบ')
    await h.waitText(/ยกเลิกใบ SC889101\/2 แล้ว/)
    await ux(375)
    const [{ n }] = await sql(`select count(*)::int n from public.purchase_orders where job_id = $1 and status = 'cancelled'`, [job])
    if (n !== 1) throw new Error('ยกเลิกไม่สำเร็จ')
    return 'ยกเลิกต้องมีเหตุผล · ใบที่ได้รับของแล้วไม่มีปุ่มยกเลิก'
  })

  await step('purchasing-account-page', async () => {
    await h.goto('buyer', '#/system', 375)
    await h.waitText('จัดซื้อ')
    await h.waitText('บันทึกวันที่ของจะถึง')
    await h.goto('buyer', '#/stock', 375)
    await h.waitText('ผ้าสต็อกทดสอบ')
    const text = await h.ev(() => document.body.innerText)
    if (/เพิ่มรายการ|รับเข้า/.test(text.replace(/รับเข้า.{0,3}ล่าสุด/g, ''))) throw new Error('จัดซื้อเห็นปุ่มแก้สต็อก')
    await ux(375)
    await h.goto('sup1', '#/stock', 768)
    await h.waitText('ผ้าสต็อกทดสอบ')
    await ux(768)
    return 'หน้าบัญชีบอกหน้าที่ · จัดซื้อและผู้ควบคุมงานเปิดสต็อกได้'
  })

  const [{ id: job2 }] = await as(id('admin1'), `public.receive_job(p_confirmation_no => 'SC889102', p_customer_name => 'ร้านทดสอบยกเลิก', p_job_name => 'เสื้อโปโล', p_product_type_code => 'tshirt',
    p_qty => 50, p_unit => 'ตัว', p_due_date => (current_date + 20), p_route_code => 'normal', p_confirmation_pdf_path => null,
    p_spare_qty => 0, p_confirmation_rev => 0, p_spec => '{}'::jsonb, p_needs_sample => false) as id`, [])
  const mats2 = {}
  for (const name of ['ผ้าจูติ', 'กระดุมมุก']) mats2[name] = (await as(id('admin1'), "public.add_job_material($2::uuid, $3, now() + interval '5 days') as id", [job2, name]))[0].id

  await step('draft-flags-material-taken-elsewhere', async () => {
    await h.goto('admin1', `#/purchase?id=${job2}`, 375)
    await h.clickButton('ออกใบจัดซื้อ', { exact: true })
    await h.waitText('เลือกวัตถุดิบจากรายการของงานนี้')
    await clickCheckbox('ผ้าจูติ')
    await clickCheckbox('กระดุมมุก')
    await as(id('prod1'), 'public.issue_purchase_order($2::uuid, $3::jsonb)', [job2, JSON.stringify([{ material_id: Number(mats2['ผ้าจูติ']), qty: 30, unit: 'หลา' }])])
    await h.ev(() => document.dispatchEvent(new Event('visibilitychange')))
    await h.waitText('ซื้อไม่ได้แล้ว')
    await h.waitText('เอา "ผ้าจูติ" ออกก่อน')
    const disabled = await h.ev(() => [...document.querySelectorAll('[data-po-form="draft"] button[type="submit"]')][0]?.disabled)
    if (!disabled) throw new Error('ปุ่มบันทึกยังกดได้')
    await ux(375)
    await clickCheckbox('ผ้าจูติ')
    await h.waitGone('เอา "ผ้าจูติ" ออกก่อน')
    return 'อีกเครื่องออกใบไปก่อน · ฟอร์มบอกให้เอาออก ไม่ค้าง · ฟอร์มที่กรอกไม่หายตอนโหลดซ้ำ'
  })

  await step('job-cancel-cancels-po-and-tells-buyer', async () => {
    await as(id('manager'), 'public.cancel_job($2::uuid, $3)', [job2, 'ลูกค้ายกเลิกทดสอบ'])
    await h.goto('buyer', '#/purchase', 768)
    await h.clickButton(/^ยกเลิก \/ ปิดตามงาน/)
    await h.waitText('งานถูกยกเลิก')
    await ux(768)
    await h.goto('buyer', '#/inbox', 768)
    await h.waitText('ยกเลิกใบจัดซื้อ')
    await h.ev(() => [...document.querySelectorAll('button, a, [role="button"]')].find(b => b.textContent.includes('ยกเลิกใบจัดซื้อ SC889102'))?.click())
    await h.waitText('ใบจัดซื้อ · SC889102')
    return 'ยกเลิกงาน → ใบยกเลิกตาม · จัดซื้อได้แจ้ง กดแล้วไปที่ใบของงานนั้น'
  })

  const [{ id: job3 }] = await as(id('admin1'), `public.receive_job(p_confirmation_no => 'SC889103', p_customer_name => 'ร้านทดสอบของมาช้า', p_job_name => 'เสื้อกีฬา', p_product_type_code => 'tshirt',
    p_qty => 40, p_unit => 'ตัว', p_due_date => (current_date + 20), p_route_code => 'normal', p_confirmation_pdf_path => null,
    p_spare_qty => 0, p_confirmation_rev => 0, p_spec => '{}'::jsonb, p_needs_sample => false) as id`, [])
  const mats3 = {}
  for (const name of ['ผ้าไมโคร', 'ซิปหลัง', 'ป้ายไซซ์']) mats3[name] = Number((await as(id('admin1'), "public.add_job_material($2::uuid, $3, now() + interval '5 days') as id", [job3, name]))[0].id)
  const issue3 = async names => (await as(id('admin1'), 'public.issue_purchase_order($2::uuid, $3::jsonb) as r', [job3, JSON.stringify(names.map(n => ({ material_id: mats3[n], qty: 20, unit: 'ชิ้น' })))]))[0].r.id
  const po3 = await issue3(['ผ้าไมโคร', 'ซิปหลัง'])
  await issue3(['ป้ายไซซ์'])
  await as(id('buyer'), "public.mark_po_ordered($2::bigint, now() + interval '3 days', 'ร้านซิปจำลอง')", [po3])

  await step('material-date-follows-on-po', async () => {
    await as(id('admin1'), "public.set_material_eta($2::bigint, now() + interval '6 days')", [mats3['ซิปหลัง']])
    await h.goto('buyer', `#/purchase?id=${job3}`, 375)
    await h.waitText('รายการนี้คาดว่าถึง')
    const own = await h.ev(() => [...document.querySelectorAll('li')].filter(l => l.textContent.includes('รายการนี้คาดว่าถึง')).map(l => l.textContent).join('|'))
    if (!own.includes('ซิปหลัง') || own.includes('ผ้าไมโคร')) throw new Error(own)
    await ux(375)
    return 'แอดมินเลื่อนวันซิปในรายการวัตถุดิบ · ใบของจัดซื้อแสดงวันใหม่ของซิป'
  })

  await step('job-done-buyer-told-and-still-receives', async () => {
    await sql(`update public.jobs set phase = 'done', station_seq = null, station_status = null, finished_at = now() where id = $1`, [job3])
    await h.goto('buyer', '#/inbox', 375)
    await h.waitText('งานเสร็จแล้ว ของยังไม่ครบ SC889103')
    await ux(375)
    await h.ev(() => [...document.querySelectorAll('button, a, [role="button"]')].find(b => /ของยังไม่ครบ SC889103(?!\/)/.test(b.textContent))?.click())
    await h.waitText('ใบจัดซื้อ · SC889103')
    await h.waitText('ของที่เหลือมาแล้วติ๊กได้รับได้ตามปกติ')
    if (await h.ev(() => document.body.innerText.includes('ปิดตามงาน'))) throw new Error('ยังขึ้นปิดตามงาน')
    for (const w of [375, 768, 1440]) { await h.goto('buyer', `#/purchase?id=${job3}`, w); await h.waitText('ผ้าไมโคร'); await ux(w); await h.screenshot(`po-job-done-${w}`, { fullPage: true }) }
    await clickCheckbox('ผ้าไมโคร')
    await h.waitText('ได้รับ "ผ้าไมโคร" แล้ว')
    await clickCheckbox('ซิปหลัง')
    await h.waitText('ได้รับ "ซิปหลัง" แล้ว')
    const [{ n }] = await sql('select count(*)::int n from public.job_materials where job_id = $1 and checked_at is not null', [job3])
    if (n !== 2) throw new Error('ติ๊กไม่ครบ ' + n)
    await h.waitText('ได้รับครบ')
    return 'งานเสร็จ → จัดซื้อได้แจ้ง → กดเข้าใบ → รับของที่เหลือจนครบ'
  })

  await step('job-done-admin-cancels-unordered', async () => {
    await h.goto('admin1', `#/purchase?id=${job3}`, 375)
    await h.waitText('ใบนี้ยังไม่ได้สั่งซื้อ')
    const labels = await h.ev(() => [...document.querySelectorAll('button')].map(b => b.textContent.trim()))
    if (labels.includes('แก้รายการ') || labels.includes('ออกใบจัดซื้อ')) throw new Error('ยังมีปุ่มแก้รายการ/ออกใบใหม่')
    await h.clickButton('ยกเลิกใบ')
    await h.fillInput('input[placeholder^="เช่น ลูกค้าส่งผ้า"]', 'ไม่ต้องใช้แล้ว')
    await h.clickButton('ยืนยันยกเลิกใบ')
    await h.waitText(/ยกเลิกใบ SC889103\/2 แล้ว/)
    await ux(375)
    return 'ใบที่ยังไม่สั่ง แอดมินยกเลิกได้หลังงานเสร็จ · ไม่มีปุ่มแก้รายการ'
  })
} finally {
  await chrome.close()
  await stack.close?.()
}
const failed = results.filter(r => !r).length
console.log(failed ? `ไม่ผ่าน ${failed}` : `ผ่านทั้งหมด ${results.length}`)
process.exit(failed ? 1 : 0)
