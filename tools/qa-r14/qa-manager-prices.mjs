// ผู้บริหารใส่ราคาได้ครบทุกที่: ใบจัดซื้อ · ค่าใช้จ่ายของงาน + ใบเสร็จ · สต็อก · แต่สั่งซื้อ รับของ และแนบบิลไม่ได้
import assert from 'node:assert/strict'
import { startLocalStack } from './server.mjs'
import { openChrome, waitFor } from './chrome.mjs'
import { createClient } from '../qa-suite/lib/client.mjs'

const stack = await startLocalStack()
const chrome = await openChrome({ origin: stack.origin, filesOrigin: stack.filesOrigin })
const tab = chrome.main
const t = chrome.wrap(tab)
const results = []
const step = async (id, fn) => {
  try { console.log(`PASS ${id} ${(await fn()) ?? ''}`); results.push(true) } catch (e) { console.log(`FAIL ${id} · ${e.message}`); results.push(false) }
}
const sql = async (query, params = []) => (await stack.db.execSuper(query, params)).rows
const client = createClient(stack)
const rpc = async (who, fn, args) => { const r = await client.rpc(who, fn, args); assert.ok(r.ok, `${fn}: ${JSON.stringify(r.body)}`); return r.body }
const noSideScroll = async () => assert.ok(await t.ev(() => document.documentElement.scrollWidth <= window.innerWidth), 'หน้าล้นด้านข้าง')

const call = rpc
const day = n => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() + n * 86_400_000))
const at = n => new Date(Date.now() + n * 86_400_000).toISOString()
const small = () => t.ev(() => [...document.querySelectorAll('main button, main input:not([type=file]), [role="dialog"] button, [role="dialog"] input:not([type=file])')]
  .filter(b => b.getClientRects().length && b.getBoundingClientRect().height < 47.5).map(b => b.textContent || b.placeholder))
const okLayout = async () => { await noSideScroll(); assert.deepEqual(await small(), [], 'ปุ่มหรือช่องเตี้ยกว่า 48 px') }
const field = (label, value) => t.ev((l, v) => {
  const lab = [...document.querySelectorAll('[role="dialog"] label')].find(x => x.textContent.trim().startsWith(l))
  const el = lab && (lab.control ?? document.getElementById(lab.htmlFor))
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, v)
  el.dispatchEvent(new Event('input', { bubbles: true }))
}, label, value)

try {
  await fetch(stack.origin + '/__qa/reset', { method: 'POST' })
  await sql('update public.production_settings set materials_check = true')
  const job = await call('admin1', 'receive_job', {
    p_confirmation_no: 'SC790501', p_customer_name: 'ลูกค้าทดสอบราคา', p_job_name: 'เสื้อทีม', p_product_type_code: 'tshirt', p_qty: 50, p_unit: 'ตัว', p_due_date: day(20),
    p_route_code: 'plain', p_confirmation_pdf_path: null, p_spare_qty: 0, p_confirmation_rev: 0, p_spec: {}, p_needs_sample: false,
  })
  const cloth = Number(await call('admin1', 'add_job_material', { p_job: job, p_name: 'ผ้าคอตตอน 32', p_eta: at(1) }))
  const po = await call('prod1', 'issue_purchase_order', { p_job: job, p_lines: [{ material_id: cloth, qty: 30, unit: 'หลา' }] })
  await call('buyer', 'mark_po_ordered', { p_po: po.id, p_eta: at(2), p_supplier: 'ร้านผ้า ก' })
  const item = await call('admin1', 'save_stock_item', { p_id: null, p_kind: 'fabric', p_name: 'ผ้าจูติ', p_variant: 'ขาว', p_roll_m: null, p_reorder_at: 0, p_active: true })
  const move = await call('prod1', 'receive_stock', { p_item: item, p_qty: 100, p_rolls: null, p_supplier: null, p_unit_price: null, p_note: null })
  await call('prod1', 'issue_stock', { p_item: item, p_qty: 12, p_job: job, p_reason: null, p_note: null })
  const managerId = (await sql("select user_id from public.profiles where role = 'manager'"))[0].user_id

  for (const width of [375, 768, 1440]) {
    await step(`manager-sees-every-price-entry-${width}`, async () => {
      await t.goto('manager', `#/expenses?id=${job}`, width)
      await t.waitText('ยังขาดราคา 2 รายการ')
      const links = await t.ev(() => [...document.querySelectorAll('[data-gap] a')].map(a => a.textContent.trim()).sort())
      assert.deepEqual(links, ['ใส่ราคาที่ใบจัดซื้อ', 'ใส่ราคาที่หน้าสต็อก'].sort())
      await okLayout()
      await t.screenshot(`manager-prices-expenses-${width}`, { fullPage: true })
      await t.goto('manager', '#/stock', width)
      await t.waitText('รับของแล้ว รอใส่ราคา 1 รายการ')
      await noSideScroll()
      await t.screenshot(`manager-prices-stock-${width}`)
      await t.goto('manager', `#/purchase?id=${job}`, width)
      await t.waitText('SC790501')
      if (width === 375) await t.clickButton('ใส่ราคา', { exact: true })
      await waitFor(() => t.ev(() => [...document.querySelectorAll('[data-po] input[placeholder="ราคาก่อน VAT"]')].some(i => i.getClientRects().length)), 'ช่องราคา')
      await okLayout()
      await t.screenshot(`manager-prices-purchase-${width}`, { fullPage: true })
    })
  }

  await step('manager-prices-purchase-order', async () => {
    await t.goto('manager', `#/purchase?id=${job}`, 1440)
    await waitFor(() => t.ev(() => !!document.querySelector('[data-po] input[placeholder="ราคาก่อน VAT"]')), 'ช่องราคา')
    await t.fillInput('[data-po] input[placeholder="ราคาก่อน VAT"]', '4500')
    await t.ev(() => document.querySelector('[data-po] input[placeholder="ราคาก่อน VAT"]').form.requestSubmit())
    await t.waitText('บันทึกราคา "ผ้าคอตตอน 32" 4,500 บาท')
    const [row] = await sql('select price::float8 p, set_by from public.purchase_order_prices')
    assert.deepEqual(row, { p: 4500, set_by: managerId })
    const buttons = await t.ev(() => [...document.querySelectorAll('[data-po] button')].map(b => b.textContent.trim()))
    assert.ok(!buttons.some(b => /สั่งซื้อแล้ว|เลื่อนวัน|แก้รายการ|ยกเลิกใบ/.test(b)), buttons.join('|'))
  })

  await step('manager-prices-and-fixes-stock', async () => {
    await t.goto('manager', '#/stock', 375)
    await t.waitText('รับของแล้ว รอใส่ราคา 1 รายการ')
    await t.ev(() => document.querySelector('section[aria-label="รับของแล้ว รอใส่ราคา"] button').click())
    await t.waitText('ใส่ราคารับเข้า')
    assert.equal(await t.ev(() => !!document.querySelector('[role="dialog"] input[type=file]')), false, 'ผู้บริหารแนบรูปบิลไม่ได้ จึงต้องไม่มีปุ่ม')
    await field('ราคาต่อ', '80')
    await field('ร้านที่ซื้อ', 'ร้านผ้า ก')
    await okLayout()
    await t.screenshot('manager-prices-stock-dialog-375')
    await t.clickButton('บันทึกราคา', { exact: true, inside: '[role="dialog"]' })
    await t.waitText('ใส่ราคา ผ้าจูติ · ขาว แล้ว')
    await t.clickButton('ประวัติ', { exact: true })
    await t.waitText('80 บาท/หลา')
    const buttons = await t.ev(() => [...document.querySelectorAll('main button')].map(b => b.getAttribute('aria-label') || b.textContent.trim()))
    assert.ok(!buttons.some(b => /^(คืนของ|ยกเลิกรายการ|แนบรูปบิล|ชนิดของ|เพิ่มรายการ)/.test(b)), buttons.join('|'))
    await t.clickButton('แก้ราคา', { exact: true })
    await field('ราคาใหม่ต่อ', '85')
    await field('เหตุผลที่แก้', 'พิมพ์ผิด')
    await t.clickButton('บันทึกราคาใหม่', { exact: true, inside: '[role="dialog"]' })
    await t.waitText('แก้ราคา ผ้าจูติ · ขาว เป็น 85 บาท/หลา แล้ว')
    assert.equal((await sql('select unit_price::float8 p from public.stock_costs where move_id = $1', [move]))[0].p, 85)
  })

  await step('manager-records-and-voids-expense-with-receipt', async () => {
    await t.goto('manager', `#/expenses?id=${job}`, 375)
    await t.waitText('รายการที่ระบบรู้มีราคาครบแล้ว')
    await t.clickButton('บันทึกค่าใช้จ่าย', { exact: true })
    await t.clickButton('ขนส่ง')
    await t.fillInput('[data-expense-form] input[inputmode="decimal"]', '1070')
    await t.clickButton(/^รวม VAT/, { inside: '[data-expense-form]' })
    await t.ev(async () => {
      const c = Object.assign(document.createElement('canvas'), { width: 300, height: 400 })
      c.getContext('2d').fillRect(20, 20, 200, 80)
      const blob = await new Promise(r => c.toBlob(r, 'image/jpeg'))
      const dt = new DataTransfer()
      dt.items.add(new File([blob], 'receipt.jpg', { type: 'image/jpeg' }))
      const input = [...document.querySelectorAll('[data-expense-form] input[type=file]')].at(-1)
      input.files = dt.files
      input.dispatchEvent(new Event('change', { bubbles: true }))
    })
    await waitFor(async () => (await sql("select count(*)::int n from private.file_objects where path like 'expense-receipts/%'"))[0].n === 1, 'อัปโหลดรูปใบเสร็จ', 15000)
    await waitFor(() => t.ev(() => ![...document.querySelectorAll('[data-expense-form] button[type=submit]')].some(b => b.disabled)), 'ปุ่มบันทึกพร้อม')
    await okLayout()
    await t.ev(() => document.querySelector('[data-expense-form]').requestSubmit())
    await t.waitText('รวม 1,000 บาท', 15000)
    const [row] = await sql('select amount::float8 amount, created_by, receipt_path is not null receipt from public.job_expenses where job_id = $1', [job])
    assert.deepEqual(row, { amount: 1000, created_by: managerId, receipt: true })
    await t.screenshot('manager-prices-expense-saved-375', { fullPage: true })
    await t.clickButton('ยกเลิกรายการนี้', { exact: true })
    await t.fillInput('[data-expense] input', 'ใส่ผิดงาน')
    await t.clickButton('ยืนยันยกเลิก', { exact: true })
    await t.waitText('รายการที่ยกเลิก (1)')
    assert.equal((await sql('select voided_by from public.job_expenses where job_id = $1', [job]))[0].voided_by, managerId)
  })

  await step('production-still-cannot-price', async () => {
    await t.goto('prod1', `#/purchase?id=${job}`, 1440)
    await t.waitText('SC790501')
    assert.equal(await t.ev(() => document.body.innerText.includes('4,500') || !!document.querySelector('input[placeholder="ราคาก่อน VAT"]')), false)
    await t.goto('prod1', '#/stock', 1440)
    await t.waitText('ผ้าจูติ')
    assert.equal(await t.ev(() => document.body.innerText.includes('บาท') || document.body.innerText.includes('รอใส่ราคา')), false)
  })

  assert.deepEqual(chrome.externalAttempts, [])
  assert.deepEqual(tab.logs, [])
} finally {
  await chrome.close()
  await stack.close()
}
console.log(`${results.filter(Boolean).length}/${results.length} ผ่าน`)
if (results.some(r => !r)) process.exitCode = 1
