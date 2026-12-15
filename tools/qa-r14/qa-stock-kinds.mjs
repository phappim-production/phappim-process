// แอดมินเพิ่มชนิดของเอง · ฝ่ายผลิตรับของไม่ใส่ราคา แอดมินใส่ทีหลัง · สั่งแล้วรอของ · รายงานส่วนต่างตอนนับ · ระบบจำลองในเครื่องเท่านั้น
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
  try { console.log(`PASS ${id} ${(await fn()) ?? ''}`); results.push(true) } catch (e) {
    const alerts = await t.ev(() => [...document.querySelectorAll('[role="alert"], [role="status"]')].map(a => a.textContent.trim()).filter(Boolean)).catch(() => [])
    console.log(`FAIL ${id} · ${e.message}${alerts.length ? ` · บนจอ: ${alerts.join(' | ')}` : ''}`)
    results.push(false)
  }
}
const sql = async (query, params = []) => (await stack.db.execSuper(query, params)).rows
const client = createClient(stack)
const rpc = async (who, fn, args) => { const r = await client.rpc(who, fn, args); assert.ok(r.ok, `${fn}: ${JSON.stringify(r.body)}`); return r.body }
const onHand = async id => (await sql('select on_hand::float8 v from public.stock_items where id = $1', [id]))[0].v
const overflow = () => t.ev(() => document.documentElement.scrollWidth - window.innerWidth)
const bodyText = () => t.ev(() => document.body.innerText)
const fill = (label, value) => waitFor(() => t.ev((l, v) => {
  const el = [...document.querySelectorAll('[role="dialog"] label')].find(x => x.textContent.replace(/\s+/g, ' ').trim().startsWith(l))
  const input = el && document.getElementById(el.htmlFor)
  if (!input) return false
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, v)
  input.dispatchEvent(new Event('input', { bubbles: true }))
  input.dispatchEvent(new Event('change', { bubbles: true }))
  return true
}, label, value), `ช่อง "${label}"`)
const tabButton = name => t.clickButton(name, { exact: true, inside: '[role="group"][aria-label="หมวด"]' })
const cardText = name => t.ev(n => [...document.querySelectorAll('li')].find(li => li.querySelector('p')?.textContent === n)?.innerText ?? '', name)
const clickCard = (name, label) => waitFor(() => t.ev((n, l) => {
  const li = [...document.querySelectorAll('li')].find(x => x.querySelector('p')?.textContent === n)
  const b = li && [...li.querySelectorAll('button')].find(x => x.getAttribute('aria-label') === l || x.textContent.trim() === l)
  if (!b) return false
  b.click()
  return true
}, name, label), `ปุ่ม "${label}" ของ ${name}`)
const clickLabel = label => waitFor(() => t.ev(l => {
  const b = [...document.querySelectorAll('main button')].find(x => x.getAttribute('aria-label') === l && x.getClientRects().length)
  if (!b) return false
  b.click()
  return true
}, label), `ปุ่ม "${label}"`)
const plusDays = n => new Date(Date.now() + 7 * 3600_000 + n * 86400_000).toISOString().slice(0, 10)

let inkKind = ''
let tapeKind = ''
let ink = 0
let tape = 0
try {
  await step('admin-adds-kind-without-pack', async () => {
    await t.goto('admin1', '#/stock', 1440)
    await clickLabel('ชนิดของ')
    await t.waitText('ชนิดของในสต็อก')
    await t.waitText('ตั้งต้น')
    await t.clickButton('เพิ่มชนิดของ', { exact: true, inside: '[role="dialog"]' })
    await fill('ชื่อชนิด', 'หมึกจำลอง')
    await fill('นับเป็น (หน่วย)', 'ขวด')
    await t.clickButton('เพิ่มชนิด', { exact: true, inside: '[role="dialog"]' })
    await t.waitText('เพิ่มชนิด "หมึกจำลอง" แล้ว')
    inkKind = (await sql(`select code from public.stock_kinds where name = 'หมึกจำลอง'`))[0].code
    const k = (await sql('select unit, pack_unit, whole from public.stock_kinds where code = $1', [inkKind]))[0]
    assert.deepEqual(k, { unit: 'ขวด', pack_unit: null, whole: true })
    await tabButton('หมึกจำลอง')
    await t.waitText('ยังไม่มีหมึกจำลองในสต็อก')
  })

  await step('admin-adds-kind-with-pack-and-item', async () => {
    await clickLabel('ชนิดของ')
    await t.clickButton('เพิ่มชนิดของ', { exact: true, inside: '[role="dialog"]' })
    await fill('ชื่อชนิด', 'เทปกาวจำลอง')
    await fill('นับเป็น (หน่วย)', 'ม้วน')
    await t.clickButton('รับเป็นแพ็ค/ลัง', { exact: true, inside: '[role="dialog"]' })
    await fill('รับเข้าเป็น (หน่วย)', 'ลัง')
    await fill('แยกรายการตาม', 'หน้ากว้าง')
    await t.clickButton('เพิ่มชนิด', { exact: true, inside: '[role="dialog"]' })
    await t.waitText('เพิ่มชนิด "เทปกาวจำลอง" แล้ว')
    tapeKind = (await sql(`select code from public.stock_kinds where name = 'เทปกาวจำลอง'`))[0].code
    await tabButton('เทปกาวจำลอง')
    await clickLabel('เพิ่มรายการ')
    await t.waitText('จำนวนม้วนต่อลัง')
    await fill('ชื่อเทปกาวจำลอง', 'เทปใส')
    await fill('หน้ากว้าง (ไม่บังคับ)', '2 นิ้ว')
    await fill('จำนวนม้วนต่อลัง', '72')
    await fill('จุดสั่งซื้อ (ม้วน)', '100')
    await t.clickButton('เพิ่มรายการ', { exact: true, inside: '[role="dialog"]' })
    await t.waitText('เพิ่ม "เทปใส · 2 นิ้ว" แล้ว')
    tape = Number((await sql(`select id from public.stock_items where name = 'เทปใส'`))[0].id)
    assert.equal(Number((await sql('select roll_m from public.stock_items where id = $1', [tape]))[0].roll_m), 72)
    ink = await rpc('admin1', 'save_stock_item', { p_id: null, p_kind: inkKind, p_name: 'หมึกดำจำลอง', p_variant: '', p_roll_m: null, p_reorder_at: 2, p_active: true })
  })

  await step('production-counts-and-receives-without-price', async () => {
    await rpc('prod1', 'count_stock', { p_item: tape, p_qty: 50, p_note: null })
    await t.goto('prod1', '#/stock', 1440)
    await tabButton('เทปกาวจำลอง')
    await waitFor(async () => (await cardText('เทปใส')).includes('50'), 'การ์ดเทปขึ้น 50 ม้วน')
    await clickCard('เทปใส', 'รับเข้า')
    await t.waitText('ไม่ต้องใส่ราคา · แอดมินใส่ราคาและรูปบิลทีหลัง')
    assert.equal(await t.ev(() => [...document.querySelectorAll('[role="dialog"] label')].some(l => l.textContent.startsWith('ราคาต่อ'))), false)
    await fill('จำนวนที่รับ (ลัง)', '2')
    await t.waitText('ลังละ 72 ม้วน · รวม 144 ม้วน')
    await t.clickButton('บันทึกรับเข้า', { exact: true, inside: '[role="dialog"]' })
    await t.waitText('รับ เทปใส · 2 นิ้ว 2 ลัง (144 ม้วน) เข้าสต็อกแล้ว · รอแอดมินใส่ราคา')
    assert.equal(await onHand(tape), 194)
    assert.equal((await sql(`select count(*)::int n from public.stock_costs c join public.stock_moves m on m.id = c.move_id where m.item_id = $1`, [tape]))[0].n, 0)
  })

  await step('production-history-shows-waiting-price-and-can-void', async () => {
    await tabButton('ประวัติ')
    await t.waitText('รอแอดมินใส่ราคา')
    const canVoid = await t.ev(() => {
      const li = [...document.querySelectorAll('li')].find(x => x.textContent.includes('รับเข้า · เทปใส') && x.textContent.includes('รอแอดมินใส่ราคา'))
      const b = li && [...li.querySelectorAll('button')].find(x => x.textContent.includes('ยกเลิกรายการ'))
      return b ? !b.disabled : null
    })
    assert.equal(canVoid, true)
    assert.equal(await t.ev(() => [...document.querySelectorAll('button')].some(b => b.textContent.trim() === 'ใส่ราคา')), false)
  })

  await step('admin-prices-later-from-bar', async () => {
    await t.goto('admin1', '#/stock', 1440)
    await t.waitText('รับของแล้ว รอใส่ราคา 1 รายการ')
    await t.screenshot('qa-stock-kinds-unpriced-bar')
    await t.clickButton(/เทปใส · 2 นิ้ว.*ใส่ราคา/, { inside: 'section[aria-label="รับของแล้ว รอใส่ราคา"]' })
    await t.waitText('ใส่ราคารับเข้า')
    await t.waitText('รับ 2 ลัง (144 ม้วน) · โดย ฝ่ายผลิต 1 จำลอง')
    await fill('ราคาต่อลัง', '500')
    await t.waitText('รวม 1,000 บาท')
    await t.clickButton('บันทึกราคา', { exact: true, inside: '[role="dialog"]' })
    await t.waitText('ร้านที่ซื้อ')
    await t.waitText('ใส่ชื่อร้านที่ซื้อ')
    await fill('ร้านที่ซื้อ', 'ร้านเทปจำลอง')
    await t.clickButton('บันทึกราคา', { exact: true, inside: '[role="dialog"]' })
    await t.waitText('ใส่ราคา เทปใส · 2 นิ้ว แล้ว')
    await t.waitGone('รับของแล้ว รอใส่ราคา')
    const c = (await sql(`select c.unit_price::float8 p, v.name from public.stock_costs c join public.stock_moves m on m.id = c.move_id
      join public.vendors v on v.id = c.supplier_id where m.item_id = $1`, [tape]))[0]
    assert.deepEqual(c, { p: 500, name: 'ร้านเทปจำลอง' })
    await tabButton('ประวัติ')
    await t.waitText('ร้าน ร้านเทปจำลอง · 500 บาท/ลัง · รวม 1,000 บาท')
  })

  await step('admin-fixes-wrong-price', async () => {
    await t.clickButton('แก้ราคา', { exact: true })
    await t.waitText('ราคาเดิม 500 บาท/ลัง')
    await fill('ราคาใหม่ต่อลัง', '500')
    await fill('เหตุผลที่แก้', 'พิมพ์ผิด')
    await t.clickButton('บันทึกราคาใหม่', { exact: true, inside: '[role="dialog"]' })
    await t.waitText('ราคานี้เท่าเดิมอยู่แล้ว')
    await fill('ราคาใหม่ต่อลัง', '450')
    await t.waitText('รวม 900 บาท')
    await t.screenshot('qa-stock-kinds-fix-price')
    await t.clickButton('บันทึกราคาใหม่', { exact: true, inside: '[role="dialog"]' })
    await t.waitText('450 บาท/ลัง · รวม 900 บาท')
    await t.waitText('แก้ราคาจาก 500 บาท/ลัง')
    const f = (await sql('select old_price::float8 o, new_price::float8 n, reason from public.stock_cost_fixes'))[0]
    assert.deepEqual({ ...f }, { o: 500, n: 450, reason: 'พิมพ์ผิด' })
  })

  await step('admin-prices-opening-count-after-use', async () => {
    const item = await rpc('admin1', 'save_stock_item', { p_id: null, p_kind: 'fabric', p_name: 'ผ้ายอดตั้งต้น', p_variant: 'เทา', p_roll_m: null, p_reorder_at: 0, p_active: true })
    await rpc('admin1', 'count_stock', { p_item: item, p_qty: 100 })
    const job = await rpc('admin1', 'receive_job', {
      p_confirmation_no: 'SC-OPENING', p_customer_name: 'ร้านทดสอบ', p_job_name: 'เสื้อทีม', p_product_type_code: 'tshirt', p_qty: 10, p_unit: 'ตัว', p_due_date: plusDays(30),
      p_route_code: 'plain', p_confirmation_pdf_path: null, p_spare_qty: 0, p_confirmation_rev: 0, p_spec: {}, p_needs_sample: false })
    await t.goto('admin1', '#/stock', 375)
    await t.waitText('สต็อกวัตถุดิบ')
    assert.ok(!(await bodyText()).includes('รอใส่ราคา'), 'ยังไม่ได้ใช้ ไม่ต้องถามราคา')
    await rpc('prod1', 'issue_stock', { p_item: item, p_qty: 30, p_job: job, p_reason: null, p_note: null })
    await t.goto('admin1', '#/stock', 375)
    await t.waitText('ยอดตั้งต้น 100 หลา')
    await t.clickButton(/ผ้ายอดตั้งต้น.*ใส่ราคา/, { inside: 'section[aria-label="รับของแล้ว รอใส่ราคา"]' })
    await t.waitText('ใส่ราคายอดตั้งต้น')
    assert.ok(!(await t.ev(() => document.querySelector('[role="dialog"]').innerText)).includes('ร้านที่ซื้อ'))
    await fill('ราคาต่อหลา', '40')
    await t.screenshot('qa-stock-kinds-opening-price-375')
    assert.ok(await overflow() <= 0)
    await t.clickButton('บันทึกราคา', { exact: true, inside: '[role="dialog"]' })
    await t.waitGone('รับของแล้ว รอใส่ราคา')
    const [cost] = await rpc('manager', 'job_costs', { p_job: job })
    assert.equal(Number(cost.lines[0].amount), 1200)
  })

  await step('admin-marks-ordered-everyone-sees-waiting', async () => {
    await rpc('prod1', 'count_stock', { p_item: ink, p_qty: 1, p_note: null })
    await t.goto('admin1', '#/stock', 1440)
    await tabButton('หมึกจำลอง')
    await clickCard('หมึกดำจำลอง', 'บันทึกว่าสั่งซื้อแล้ว')
    await t.waitText('บันทึกว่าสั่งซื้อแล้ว')
    await t.clickButton('บันทึก', { exact: true, inside: '[role="dialog"]' })
    await t.waitText('ใส่วันที่คาดว่าของจะถึง')
    await t.fillInput('[role="dialog"] input[type="date"]', plusDays(3))
    await fill('หมายเหตุ (ไม่บังคับ)', 'สั่งร้านหมึก 6 ขวด')
    await t.clickButton('บันทึก', { exact: true, inside: '[role="dialog"]' })
    await t.waitText('บันทึกว่าสั่ง หมึกดำจำลอง แล้ว · รอของ')
    await t.waitText('สั่งแล้วรอของ 1')
    await t.goto('prod1', '#/stock', 1440)
    await t.waitText(/ต้องสั่งซื้อ \d+ รายการ · สั่งแล้วรอของ 1/)
    await tabButton('หมึกจำลอง')
    await waitFor(async () => /สั่งแล้ว รอของ · คาดว่าถึง .* · สั่งร้านหมึก 6 ขวด/.test(await cardText('หมึกดำจำลอง')), 'การ์ดบอกสั่งแล้วรอของ')
    await t.screenshot('qa-stock-kinds-ordered')
    await rpc('qc', 'receive_stock', { p_item: ink, p_qty: 6, p_rolls: null, p_supplier: null, p_unit_price: null, p_note: null })
    await t.ev(() => document.dispatchEvent(new Event('visibilitychange')))
    await waitFor(async () => !(await cardText('หมึกดำจำลอง')).includes('สั่งแล้ว'), 'รับของแล้วสถานะสั่งแล้วหาย', 10000)
  })

  await step('count-variance-report', async () => {
    await rpc('prod1', 'issue_stock', { p_item: tape, p_qty: 44, p_job: null, p_reason: 'แพ็คงาน', p_note: null })
    await rpc('prod1', 'count_stock', { p_item: tape, p_qty: 140, p_note: null })
    await t.goto('admin1', '#/stock', 1440)
    await tabButton('รายงาน')
    await t.clickButton('ส่วนต่างตอนนับ', { exact: true })
    await waitFor(async () => /หาย 10 ม้วน/.test(await bodyText()), 'รายงานบอกเทปหาย 10 ม้วน', 10000)
    const text = await bodyText()
    assert.ok(/หาย 62\.50 บาท/.test(text), 'มูลค่าของหาย = 10 ม้วน × (450 ÷ 72)')
    await t.screenshot('qa-stock-kinds-diff')
  })

  await step('production-cannot-manage-kinds-or-price', async () => {
    await t.goto('prod1', '#/stock', 1440)
    await t.waitText('สต็อกวัตถุดิบ')
    const text = await bodyText()
    assert.ok(!text.includes('รอใส่ราคา') && !(await t.ev(() => [...document.querySelectorAll('button')].some(b => b.getAttribute('aria-label') === 'ชนิดของ'))))
    const r = await client.rpc('prod1', 'save_stock_kind', { p_code: null, p_name: 'แอบเพิ่ม', p_unit: 'ชิ้น' })
    assert.ok(!r.ok)
  })

  await step('no-overflow-375-768', async () => {
    const out = []
    for (const [width, who] of [[375, 'admin1'], [768, 'admin1'], [375, 'prod1']]) {
      await t.goto(who, '#/stock', width)
      await tabButton('เทปกาวจำลอง')
      await waitFor(async () => (await cardText('เทปใส')).length > 0, 'การ์ดเทป')
      await new Promise(r => setTimeout(r, 500))
      out.push([`${who}-${width}`, await overflow()])
      if (width === 375 && who === 'admin1') await t.screenshot('qa-stock-kinds-375')
      const covered = await t.ev(() => {
        const range = document.createRange()
        range.selectNodeContents(document.querySelector('main h1, h1'))
        const right = range.getBoundingClientRect().right
        return [...document.querySelectorAll('button[aria-label="ชนิดของ"], button[aria-label="เพิ่มรายการ"]')].some(b => b.getBoundingClientRect().left < right)
      })
      assert.equal(covered, false, `ปุ่มทับหัวข้อที่ ${width}`)
      const small = await t.ev(() => [...document.querySelectorAll('[role="group"][aria-label="หมวด"] button')].map(b => b.getBoundingClientRect().height).filter(h => h < 47.5))
      assert.deepEqual(small, [])
    }
    await t.goto('admin1', '#/stock', 375)
    await clickLabel('ชนิดของ')
    await t.waitText('ชนิดของในสต็อก')
    await new Promise(r => setTimeout(r, 500))
    out.push(['kinds-dialog-375', await overflow()])
    assert.deepEqual(out.filter(([, o]) => o > 0), [], JSON.stringify(out))
  })

  await step('no-console-errors', async () => {
    const errs = tab.logs.filter(l => l.source === 'exception' || l.source === 'console').map(l => l.text).filter(e => !/favicon|fonts\.g/i.test(e))
    assert.deepEqual(errs, [])
  })
} finally {
  await chrome.close()
  await stack.close?.()
}
const fail = results.filter(r => !r).length
console.log(`ผ่าน ${results.length - fail} · ไม่ผ่าน ${fail}`)
process.exit(fail ? 1 : 0)
