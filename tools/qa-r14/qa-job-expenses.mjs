// ค่าใช้จ่ายของงาน: เปิดจากรายละเอียดงานและใบจัดซื้อ · ใส่ราคาที่ขาด · บันทึก/ยกเลิก · บทบาทที่ไม่เกี่ยวเปิดไม่ได้ · 375 / 768 / 1440 · ระบบจำลองในเครื่องเท่านั้น
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { startLocalStack } from './server.mjs'
import { openChrome, waitFor } from './chrome.mjs'
import { createClient } from '../qa-suite/lib/client.mjs'

const BILL = fileURLToPath(new URL('./demo-img/mockup-back.jpg', import.meta.url))
const stack = await startLocalStack()
if (!/^http:\/\/127\.0\.0\.1:/.test(stack.origin)) throw new Error('ต้องเป็นระบบในเครื่องเท่านั้น')
const chrome = await openChrome({ origin: stack.origin, filesOrigin: stack.filesOrigin })
const tab = chrome.main
const t = chrome.wrap(tab)
const client = createClient(stack)
const sql = async (query, params = []) => (await stack.db.execSuper(query, params)).rows
const call = async (role, name, args) => { const r = await client.rpc(role, name, args); assert.ok(r.ok, name + ' ' + JSON.stringify(r.body)); return r.body }
const results = []
const step = async (id, fn) => {
  const before = tab.logs.length
  try {
    const d = await fn()
    const errs = tab.logs.slice(before).filter(e => !String(e.text ?? '').startsWith("Blocked attempt to show a 'beforeunload'"))
    if (errs.length) throw new Error('console: ' + JSON.stringify(errs).slice(0, 400))
    console.log(`PASS ${id} ${d ?? ''}`); results.push(true)
  } catch (e) {
    console.log(`FAIL ${id} · ${e.message}`); results.push(false)
    await t.screenshot(`expenses-fail-${id}`, { fullPage: true }).catch(() => {})
  }
}
const day = n => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() + n * 86_400_000))
const at = n => new Date(Date.now() + n * 86_400_000).toISOString()
const receive = (no, customer, name, route) => call('admin1', 'receive_job', {
  p_confirmation_no: no, p_customer_name: customer, p_job_name: name, p_product_type_code: 'tshirt', p_qty: 120, p_unit: 'ตัว', p_due_date: day(20),
  p_route_code: route, p_confirmation_pdf_path: null, p_spare_qty: 0, p_confirmation_rev: 0, p_spec: {}, p_needs_sample: false,
})
const gapSources = () => t.ev(() => [...document.querySelectorAll('[data-gap]')].map(g => g.dataset.gap))
const layout = () => t.ev(() => ({
  over: document.documentElement.scrollWidth - innerWidth,
  small: [...document.querySelectorAll('main button, main input:not([type=file]), main label[aria-disabled], main select, main summary, main a')].filter(b => b.getClientRects().length && b.getBoundingClientRect().height < 47.5).map(b => b.textContent || b.placeholder || b.tagName),
}))
async function open(role, hash, [width, height]) {
  await t.goto(role, hash, width)
  await tab.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width <= 480 })
}
const okLayout = async () => { const m = await layout(); assert.ok(m.over <= 1, `หน้าล้นด้านข้าง ${m.over}px`); assert.deepEqual(m.small, [], 'ปุ่มหรือช่องเตี้ยกว่า 48 px') }
const gapButton = (source, label) => t.ev((s, l) => {
  const b = [...document.querySelectorAll(`[data-gap="${s}"] button, [data-gap="${s}"] a`)].find(x => x.textContent.trim() === l)
  if (!b) return false
  b.scrollIntoView({ block: 'center' }); b.click(); return true
}, source, label)
const submit = () => t.ev(() => document.querySelector('[data-expense-form]').requestSubmit())
const noticeSeen = () => waitFor(() => t.ev(() => {
  const n = [...document.querySelectorAll('main p[role]')].find(p => /แล้ว$|ไม่|อินเทอร์เน็ต/.test(p.textContent) && p.className.includes('sticky'))
  if (!n) return false
  const b = n.getBoundingClientRect()
  return b.top >= 0 && b.bottom <= innerHeight && document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2) === n
}), 'ข้อความผลบันทึกอยู่ในจอ')
const AMOUNT = '[data-expense-form] input[inputmode="decimal"]'
const vat = label => t.clickButton(label, { inside: '[data-expense-form]' })
const SIZES = [[375, 812], [768, 1024], [1440, 900]]

try {
  await fetch(stack.origin + '/__qa/reset', { method: 'POST' })
  await sql('update public.production_settings set materials_check = true')
  const job = await receive('SC790001', 'ร้านตัวอย่างต้นทุน', 'เสื้อวิ่งการกุศลประจำปี', 'dtf')
  const button = Number(await call('admin1', 'add_job_material', { p_job: job, p_name: 'กระดุมพิเศษ', p_eta: at(1) }))
  const cloth = Number(await call('admin1', 'add_job_material', { p_job: job, p_name: 'ผ้าคอตตอน 32', p_eta: at(1) }))
  const po = await call('prod1', 'issue_purchase_order', { p_job: job, p_lines: [{ material_id: cloth, qty: 30, unit: 'หลา' }] })
  await call('buyer', 'mark_po_ordered', { p_po: po.id, p_eta: at(2), p_supplier: 'ร้านผ้า ก' })
  const item = await call('admin1', 'save_stock_item', { p_id: null, p_kind: 'fabric', p_name: 'ผ้าจูติ', p_variant: 'ขาว', p_roll_m: null, p_reorder_at: 0, p_active: true })
  await call('prod1', 'receive_stock', { p_item: item, p_qty: 100, p_rolls: null, p_supplier: null, p_unit_price: null, p_note: null })
  await call('prod1', 'issue_stock', { p_item: item, p_qty: 12, p_job: job, p_reason: null, p_note: null })
  const vendor = (await sql("insert into public.vendors (name, stations) values ('บริษัทตัดเย็บตัวอย่าง', '{cut}') returning id"))[0].id
  await sql('update public.job_materials set checked_at = now() where job_id = $1', [job])
  await sql("update public.jobs set dtf_film_ordered_at = now() - interval '1 day', dtf_film_received_at = now() - interval '1 hour' where id = $1", [job])
  await call('admin1', 'send_out', { p_job: job, p_vendor: vendor, p_last_station: 'cut', p_arrive_at: at(1), p_lead_days: 2, p_back_at: at(4), p_note: null })
  const clean = await receive('SC790002', 'ลูกค้าไม่มีรายการ', 'เสื้อพนักงาน', 'normal')
  await sql("update public.jobs set phase = 'done', finished_at = now() where id = $1", [clean])

  for (const size of SIZES) {
    await step(`gaps-${size[0]}`, async () => {
      await open('buyer', `#/expenses?id=${job}`, size)
      await t.waitText('ยังขาดราคา 5 รายการ')
      assert.deepEqual((await gapSources()).sort(), ['film', 'material', 'outsource', 'po', 'stock'])
      await t.waitText('แอดมินหรือผู้บริหารใส่ราคาที่หน้าสต็อก')
      await okLayout()
      await t.screenshot(`expenses-gaps-${size[0]}`, { fullPage: true })
    })
  }

  await step('price-outsource-gap', async () => {
    await open('buyer', `#/expenses?id=${job}`, SIZES[0])
    await t.waitText('ยังขาดราคา 5 รายการ')
    assert.ok(await gapButton('outsource', 'ใส่ราคา'))
    await waitFor(() => t.ev(() => !!document.querySelector('[data-gap="outsource"] [data-expense-form]')), 'ฟอร์มอยู่ในรายการนั้น')
    await submit()
    await t.waitText('ใส่จำนวนเงิน')
    await t.fillInput(AMOUNT, '๒,๕๐๐.๕๐')
    await submit()
    await t.waitText('เลือกว่ายอดนี้รวม VAT หรือไม่รวม VAT')
    await vat('ไม่รวม VAT')
    await okLayout()
    await t.screenshot('expenses-form-375', { fullPage: true })
    await submit()
    await t.waitText('บันทึกจ้างบริษัทนอก 2,500.50 บาทแล้ว')
    await t.waitText('ยังขาดราคา 4 รายการ')
    const [row] = await sql('select amount::float8 amount, payee, outsource_run_id, spent_on::text spent_on from public.job_expenses where job_id = $1', [job])
    assert.equal(row.amount, 2500.5); assert.equal(row.payee, 'บริษัทตัดเย็บตัวอย่าง'); assert.ok(row.outsource_run_id); assert.equal(row.spent_on, day(0))
    return 'เลขไทย · ผูกรอบส่งให้เอง'
  })

  await step('no-cost-one-tap', async () => {
    assert.ok(await gapButton('material', 'ไม่มีค่าใช้จ่าย'))
    await t.waitText('ยังขาดราคา 3 รายการ')
    const [row] = await sql('select amount::float8 amount, note from public.job_expenses where material_id = $1', [button])
    assert.deepEqual({ ...row }, { amount: 0, note: 'ไม่มีค่าใช้จ่าย' })
  })

  await step('add-free-expense', async () => {
    await t.clickButton('บันทึกค่าใช้จ่าย')
    await waitFor(() => t.ev(() => !!document.querySelector('[data-expense-form]')), 'ฟอร์ม')
    await t.screenshot('expenses-new-375', { fullPage: true })
    await t.clickButton('อื่น ๆ')
    await t.fillInput(AMOUNT, '300')
    await vat('ไม่รวม VAT')
    await submit()
    await t.waitText('ใส่ชื่อรายการว่าเป็นค่าอะไร')
    await t.clickButton('ขนส่ง')
    await okLayout()
    await submit()
    await t.waitText('บันทึกขนส่ง 300 บาทแล้ว')
    await noticeSeen()
    await t.screenshot('expenses-saved-375')
    await t.waitText('รวม 2,800.50 บาท')
  })

  await step('double-submit-once', async () => {
    await t.clickButton('บันทึกค่าใช้จ่าย')
    await t.clickButton('ค่าแรงเหมา')
    await t.fillInput(AMOUNT, '700')
    await vat('ไม่รวม VAT')
    await t.ev(() => { const f = document.querySelector('[data-expense-form]'); f.requestSubmit(); f.requestSubmit() })
    await t.waitText('บันทึกค่าแรงเหมา 700 บาทแล้ว')
    assert.equal((await sql("select count(*)::int n from public.job_expenses where job_id = $1 and category = 'labor'", [job]))[0].n, 1)
  })

  await step('void-needs-reason', async () => {
    const row = await waitFor(() => t.ev(() => [...document.querySelectorAll('[data-expense]')].find(e => e.innerText.includes('จ้างบริษัทนอก'))?.dataset.expense), 'รายการจ้างนอก')
    await t.clickButton('ยกเลิกรายการนี้', { inside: `[data-expense="${row}"]` })
    assert.equal(await t.ev(() => [...document.querySelectorAll('button')].find(b => b.textContent === 'ยืนยันยกเลิก').disabled), true)
    await t.waitText('ใส่เหตุผลก่อน')
    await t.fillInput(`[data-expense="${row}"] input`, 'ตัวเลขผิด')
    await okLayout()
    await t.clickButton('ยืนยันยกเลิก')
    await t.waitText('ยกเลิกจ้างบริษัทนอก 2,500.50 บาทแล้ว')
    await noticeSeen()
    await t.waitText('ยังขาดราคา 4 รายการ')
    await t.waitText('รวม 1,000 บาท')
    await t.clickButton('รายการที่ยกเลิก (1)')
    await t.waitText('ตัวเลขผิด')
    await t.screenshot('expenses-list-375', { fullPage: true })
    return 'ยกเลิกแล้วกลับมาอยู่ในรายการที่ขาด'
  })

  await step('free-form-asks-which-gap', async () => {
    await t.clickButton('บันทึกค่าใช้จ่าย')
    await t.clickButton('วัตถุดิบ', { inside: '[data-expense-form]' })
    await t.waitText('จะนับเงินซ้ำ')
    assert.equal(await t.ev(() => !!document.querySelector('[aria-label="เป็นค่าของรายการไหน"]')), false, 'วัตถุดิบไม่มีรายการรอราคาแล้ว ไม่ต้องถาม')
    await t.clickButton('จ้างบริษัทนอก', { inside: '[data-expense-form]' })
    await t.fillInput(AMOUNT, '2,500.50')
    await vat('ไม่รวม VAT')
    await submit()
    await t.waitText('เลือกว่าเป็นค่าของรายการไหน')
    await okLayout()
    await t.screenshot('expenses-which-gap-375', { fullPage: true })
    await t.clickButton(/บริษัทตัดเย็บตัวอย่าง/, { inside: '[data-expense-form]' })
    await submit()
    await t.waitText('บันทึกจ้างบริษัทนอก 2,500.50 บาทแล้ว')
    await t.waitText('ยังขาดราคา 3 รายการ')
    const rows = await sql("select id, outsource_run_id is not null linked, payee, voided_at is null live from public.job_expenses where job_id = $1 and category = 'outsource' order by id", [job])
    assert.deepEqual(rows.map(r => [r.linked, r.payee, r.live]), [[true, 'บริษัทตัดเย็บตัวอย่าง', false], [true, 'บริษัทตัดเย็บตัวอย่าง', true]])
    await call('buyer', 'void_job_expense', { p_expense: rows[1].id, p_reason: 'คืนค่าเดิมให้ขั้นถัดไป' })
    await open('buyer', `#/expenses?id=${job}`, SIZES[0])
    await t.waitText('ยังขาดราคา 4 รายการ')
  })

  for (const size of SIZES) {
    await step(`receipt-vat-${size[0]}`, async () => {
      const no = `IV-69-${size[0]}`
      await open('buyer', `#/expenses?id=${clean}`, size)
      await t.clickButton('บันทึกค่าใช้จ่าย')
      await t.clickButton('ขนส่ง', { inside: '[data-expense-form]' })
      await t.fillInput(AMOUNT, '1,070')
      await vat('รวม VAT แล้ว')
      await t.waitText('นับเป็นต้นทุน 1,000 บาท (ถอด VAT 7% แล้ว)')
      await t.fillInput('[data-payee]', 'ขนส่งตัวอย่าง')
      await t.fillInput('[data-receipt-no]', no)
      if (size[0] === 375) {
        await t.uploadFiles('[data-receipt-file]', [BILL])
        await waitFor(() => t.ev(() => document.querySelector('[data-expense-form] [data-receipt-photo] img')?.naturalWidth > 0), 'รูปใบเสร็จในฟอร์ม', 20000)
      }
      await okLayout()
      await t.screenshot(`expenses-receipt-${size[0]}`, { fullPage: true })
      await submit()
      await t.waitText('บันทึกขนส่ง 1,070 บาท (รวม VAT) แล้ว')
      await t.waitText(`ใบเสร็จ ${no}`)
      await t.waitText('ในใบ 1,070 บาท รวม VAT')
      const [row] = await sql('select amount::float8 amount, receipt_amount::float8 paid, vat_included vat, payee, receipt_path path from public.job_expenses where receipt_no = $1', [no])
      assert.deepEqual([row.amount, row.paid, row.vat, row.payee], [1000, 1070, true, 'ขนส่งตัวอย่าง'])
      if (size[0] === 375) {
        assert.match(row.path, /^expense-receipts\/[A-Za-z0-9]+\.jpg$/)
        await waitFor(() => t.ev(() => document.querySelector('[data-expense] [data-receipt-photo] img')?.naturalWidth > 0), 'รูปใบเสร็จในรายการ', 20000)
      }
      await okLayout()
    })
  }

  await step('other-own-name', async () => {
    await open('buyer', `#/expenses?id=${clean}`, SIZES[0])
    for (const round of [1, 2]) {
      await t.clickButton('บันทึกค่าใช้จ่าย')
      await t.clickButton('อื่น ๆ', { inside: '[data-expense-form]' })
      if (round === 2) await waitFor(() => t.ev(() => [...document.querySelectorAll('[data-expense-form] datalist option')].some(o => o.value === 'ค่าที่จอดรถ')), 'ชื่อรายการที่เคยใช้')
      await t.fillInput('[data-item]', 'ค่าที่จอดรถ')
      await t.fillInput(AMOUNT, String(round * 40))
      await vat('ไม่รวม VAT')
      await okLayout()
      if (round === 1) await t.screenshot('expenses-other-375', { fullPage: true })
      await submit()
      await t.waitText(`บันทึกค่าที่จอดรถ ${round * 40} บาทแล้ว`)
    }
    await t.waitText('อื่น ๆ · ค่าที่จอดรถ')
    assert.equal((await sql("select count(*)::int n from public.job_expenses where job_id = $1 and category = 'other' and item = 'ค่าที่จอดรถ'", [clean]))[0].n, 2)
  })

  await step('receipt-already-used', async () => {
    await open('buyer', `#/expenses?id=${job}`, SIZES[0])
    await t.clickButton('บันทึกค่าใช้จ่าย')
    await t.clickButton('ขนส่ง', { inside: '[data-expense-form]' })
    await t.fillInput(AMOUNT, '500')
    await vat('ไม่รวม VAT')
    await waitFor(() => t.ev(() => [...document.querySelectorAll('[data-expense-form] datalist option')].some(o => o.value === 'ขนส่งตัวอย่าง')), 'ร้านที่เคยจ่าย')
    await t.fillInput('[data-receipt-no]', 'iv 69 375')
    await submit()
    await t.waitText('ใบเสร็จนี้อาจบันทึกไปแล้ว')
    await t.waitText('งาน SC790002 · ขนส่งตัวอย่าง · 1,070 บาท')
    assert.equal((await sql("select count(*)::int n from public.job_expenses where job_id = $1 and amount = 500", [job]))[0].n, 0)
    await okLayout()
    await t.screenshot('expenses-receipt-used-375', { fullPage: true })
    await t.clickButton('ไม่ซ้ำ บันทึกรายการนี้')
    await t.waitText('บันทึกขนส่ง 500 บาทแล้ว')
    const [row] = await sql("select id from public.job_expenses where job_id = $1 and amount = 500", [job])
    await call('buyer', 'void_job_expense', { p_expense: row.id, p_reason: 'คืนค่าเดิมให้ขั้นถัดไป' })
    await sql('delete from public.job_expenses where job_id = $1', [clean])
  })

  await step('po-gap-link', async () => {
    assert.ok(await gapButton('po', 'ใส่ราคาที่ใบจัดซื้อ'))
    await t.waitText('ผ้าคอตตอน 32')
    await waitFor(() => t.ev(id => location.hash === `#/purchase?id=${id}`, job), 'หน้าใบจัดซื้อของงาน')
    assert.ok(await t.ev(id => !!document.querySelector(`a[href="#/expenses?id=${id}"]`), job), 'ไม่มีทางกลับไปหน้าค่าใช้จ่าย')
    const [line] = await sql('select id from public.purchase_order_lines where po_id = $1', [po.id])
    await call('buyer', 'set_po_price', { p_line: line.id, p_price: 4500 })
    await open('buyer', `#/expenses?id=${job}`, SIZES[0])
    await t.waitText('ยังขาดราคา 3 รายการ')
    assert.ok(!(await gapSources()).includes('po'))
  })

  await step('find-done-job', async () => {
    await open('buyer', '#/purchase', SIZES[0])
    await waitFor(() => t.ev(() => !!document.querySelector('a[href="#/expenses"]')), 'ลิงก์บันทึกค่าใช้จ่ายของงานอื่น')
    await t.screenshot('expenses-from-purchase-375', { fullPage: true })
    await open('buyer', '#/expenses', SIZES[0])
    await t.fillInput('main input', '790002')
    await t.waitText('งานเสร็จแล้ว')
    await okLayout()
    await t.screenshot('expenses-search-375')
    await t.ev(() => document.querySelector('main ul a').click())
    await t.waitText('รายการที่ระบบรู้มีราคาครบแล้ว')
    await t.waitText('ยังไม่มีค่าใช้จ่ายที่บันทึก')
  })

  await step('offline-keeps-form', async () => {
    await open('buyer', `#/expenses?id=${clean}`, SIZES[0])
    await t.clickButton('บันทึกค่าใช้จ่าย')
    await t.clickButton('ฟิล์ม')
    await t.fillInput(AMOUNT, '450')
    await vat('ไม่รวม VAT')
    await t.setOffline(true)
    await submit()
    await noticeSeen()
    assert.equal(await t.ev(s => document.querySelector(s)?.value, AMOUNT), '450', 'ค่าที่พิมพ์หาย')
    await t.screenshot('expenses-offline-375')
    await t.setOffline(false)
    await submit()
    await t.waitText('บันทึกฟิล์ม 450 บาทแล้ว')
    assert.equal((await sql('select count(*)::int n from public.job_expenses where job_id = $1', [clean]))[0].n, 1)
    tab.logs.length = 0
    return 'เน็ตหลุดแล้วบันทึกใหม่ได้แถวเดียว'
  })

  const tabBack = () => t.ev(() => document.dispatchEvent(new Event('visibilitychange')))
  const loseReply = () => t.ev(() => {
    const real = window.fetch
    window.fetch = async (...a) => {
      const r = await real(...a)
      if (!String(a[0]?.url ?? a[0]).includes('/rpc/add_job_expense')) return r
      window.fetch = real
      throw new TypeError('Failed to fetch')
    }
  })
  const rowsOf = async no => (await sql('select count(*)::int n from public.job_expenses where receipt_no = $1', [no]))[0].n

  await step('saved-but-no-reply-then-retry-is-one-row', async () => {
    await open('buyer', `#/expenses?id=${clean}`, SIZES[0])
    await t.clickButton('บันทึกค่าใช้จ่าย')
    await t.clickButton('ฟิล์ม')
    await t.fillInput(AMOUNT, '321')
    await t.fillInput('[data-receipt-no]', 'LOST-0001')
    await vat('ไม่รวม VAT')
    await loseReply()
    await submit()
    await noticeSeen()
    assert.equal(await rowsOf('LOST-0001'), 1, 'รอบแรกต้องบันทึกไปแล้ว')
    assert.equal(await t.ev(s => document.querySelector(s)?.value, AMOUNT), '321', 'ฟอร์มต้องยังอยู่')
    await submit()
    await t.waitText('บันทึกฟิล์ม 321 บาทแล้ว')
    assert.equal(await rowsOf('LOST-0001'), 1, 'บันทึกซ้ำ')
  })

  await step('no-reply-then-changed-amount-warns-first', async () => {
    await t.clickButton('บันทึกค่าใช้จ่าย')
    await t.clickButton('ฟิล์ม')
    await t.fillInput(AMOUNT, '322')
    await t.fillInput('[data-receipt-no]', 'LOST-0002')
    await vat('ไม่รวม VAT')
    await loseReply()
    await submit()
    await noticeSeen()
    await t.fillInput(AMOUNT, '3220')
    await submit()
    await t.waitText('ใบเสร็จนี้อาจบันทึกไปแล้ว')
    assert.equal(await rowsOf('LOST-0002'), 1)
    await t.fillInput(AMOUNT, '322')
    await submit()
    await t.waitText('บันทึกฟิล์ม 322 บาทแล้ว')
    assert.equal(await rowsOf('LOST-0002'), 1, 'แก้ตัวเลขไปมาแล้วบันทึกเป็น 2 รายการ')
    tab.logs.length = 0
  })

  await step('new-day-moves-only-the-untouched-date', async () => {
    const date = () => t.ev(() => document.querySelector('[data-expense-form] [data-date-input]')?.dataset.value)
    const nextDay = () => t.ev(() => {
      const Real = Date
      window.Date = class extends Real { constructor(...a) { if (a.length) super(...a); else super(Real.now() + 86_400_000) } static now() { return Real.now() + 86_400_000 } }
      document.dispatchEvent(new Event('visibilitychange'))
    })
    const openForm = async () => { await open('buyer', `#/expenses?id=${clean}`, SIZES[0]); await t.clickButton('บันทึกค่าใช้จ่าย'); await t.clickButton('ฟิล์ม'); await t.fillInput(AMOUNT, '9') }
    await openForm()
    assert.equal(await date(), day(0))
    await nextDay()
    await waitFor(async () => await date() === day(1), 'วันที่เลื่อนตามวันใหม่')
    assert.equal(await t.ev(s => document.querySelector(s).value, AMOUNT), '9', 'ค่าที่พิมพ์หาย')
    await openForm()
    await t.ev(() => {
      for (const part of ['d', 'm']) {
        const box = document.querySelector(`[data-expense-form] [data-part="${part}"]`)
        const other = [...box.options].find(o => o.value && !o.disabled && o.value !== box.value)
        if (!other) continue
        Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(box, other.value)
        box.dispatchEvent(new Event('change', { bubbles: true }))
        return
      }
    })
    const chosen = await date()
    assert.ok(chosen && chosen !== day(0))
    await nextDay()
    await new Promise(r => setTimeout(r, 800))
    assert.equal(await date(), chosen, 'วันที่ที่คนเลือกต้องไม่เปลี่ยน')
    assert.ok(await t.ev(() => !!document.querySelector('[data-unsaved]')), 'ฟอร์มต้องกันการโหลดรุ่นใหม่เอง')
    await t.clickButton('ยกเลิก', { exact: true })
    assert.ok(await t.ev(() => !document.querySelector('[data-unsaved]')), 'ปิดฟอร์มแล้วต้องอัปเดตได้')
  })

  await step('gap-priced-by-someone-else-keeps-the-form', async () => {
    const late = await receive('SC790009', 'ร้านตัวอย่างต้นทุน', 'เสื้อพนักงานรุ่นสอง', 'plain')
    const run = (await sql("insert into public.outsource_runs (job_id, vendor_id, from_seq, to_seq, stations, qty, arrive_at, lead_days, back_at) values ($1, $2, 1, 1, '{cut}', 10, now(), 1, now() + interval '2 days') returning id", [late, vendor]))[0].id
    await open('buyer', `#/expenses?id=${late}`, SIZES[0])
    await t.waitText('ยังขาดราคา')
    assert.ok(await gapButton('outsource', 'ใส่ราคา'))
    await t.fillInput(AMOUNT, '777')
    await call('admin1', 'add_job_expense', { p_job: late, p_category: 'outsource', p_amount: 500, p_spent_on: day(0), p_run: run })
    await tabBack()
    await t.waitText('รายการนี้ไม่ขาดราคาแล้ว')
    assert.equal(await t.ev(s => document.querySelector(s)?.value, AMOUNT), '777', 'ค่าที่พิมพ์หาย')
    await okLayout()
    await t.screenshot('expenses-gap-gone-375', { fullPage: true })
    await vat('ไม่รวม VAT')
    await submit()
    await t.waitText('รอบส่งนี้ใส่ค่าจ้างแล้ว')
    assert.equal((await sql('select count(*)::int n from public.job_expenses where job_id = $1', [late]))[0].n, 1)
    tab.logs.length = 0
  })

  await step('missing', async () => {
    await open('buyer', '#/expenses?id=00000000-0000-4000-8000-000000000000', SIZES[0])
    await t.waitText('ไม่พบงานนี้')
    await open('buyer', '#/expenses?id=zzz', SIZES[0])
    await t.waitText('ไม่พบงานนี้')
  })

  await step('admin-from-drawer', async () => {
    for (const size of SIZES) {
      await open('admin1', `#/board?job=${job}`, size)
      await waitFor(() => t.ev(id => !!document.querySelector(`a[href="#/expenses?id=${id}"]`), job), `ลิงก์ในรายละเอียดงาน ${size[0]}`)
    }
    await t.ev(id => document.querySelector(`a[href="#/expenses?id=${id}"]`).click(), job)
    await t.waitText('ใส่ราคาที่หน้าสต็อก')
    await t.screenshot('expenses-admin-1440', { fullPage: true })
  })

  await step('other-roles', async () => {
    await open('manager', `#/expenses?id=${job}`, SIZES[0])
    await t.waitText('รวม 1,000 บาท')
    await t.waitText('บันทึกค่าใช้จ่าย')
    await okLayout()
    for (const role of ['prod1', 'qc', 'sup1', 'staff_single']) {
      await open(role, `#/expenses?id=${job}`, SIZES[0])
      const text = await t.ev(() => document.body.innerText)
      assert.ok(!text.includes('ยังขาดราคา') && !text.includes('1,000 บาท'), `${role} เห็นค่าใช้จ่าย`)
    }
    await open('prod1', `#/board?job=${job}`, SIZES[2])
    await t.waitText('SC790001')
    assert.ok(!(await t.ev(() => !!document.querySelector('a[href^="#/expenses"]'))), 'ฝ่ายผลิตเห็นลิงก์ค่าใช้จ่าย')
  })
} finally {
  await chrome.close()
  await stack.close?.()
}
const failed = results.filter(r => !r).length
console.log(failed ? `ไม่ผ่าน ${failed}` : `ผ่านทั้งหมด ${results.length}`)
process.exit(failed ? 1 : 0)
