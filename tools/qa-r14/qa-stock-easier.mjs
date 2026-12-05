// เช็คลิสต์รอผลิตเสนอผ้าในสต็อกตามใบยืนยัน + ปุ่มเปิดม้วน/แพ็คใหม่ · ระบบจำลองในเครื่องเท่านั้น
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
const item = (kind, name, variant, roll) => rpc('admin1', 'save_stock_item', { p_id: null, p_kind: kind, p_name: name, p_variant: variant, p_roll_m: roll, p_reorder_at: 0, p_active: true })
const cardText = name => t.ev(n => [...document.querySelectorAll('li')].find(li => li.querySelector('p')?.textContent === n)?.innerText ?? '', name)
const cardButton = (name, label) => t.ev((n, l) => {
  const li = [...document.querySelectorAll('li')].find(x => x.querySelector('p')?.textContent === n)
  const b = li && [...li.querySelectorAll('button')].find(x => x.textContent.trim().startsWith(l))
  return b ? { disabled: b.disabled, height: b.getBoundingClientRect().height } : null
}, name, label)
const showSuggestion = () => t.ev(() => [...document.querySelectorAll('[role="dialog"] p')].find(p => p.textContent.includes('มีในสต็อก'))?.scrollIntoView({ block: 'center' }))
const paperTab = () => t.clickButton('กระดาษ', { exact: true, inside: '[role="group"][aria-label="หมวด"]' })

let silkWhite = 0
let silkBlack = 0
let paper = 0
let shortPaper = 0
let jobId = ''
try {
  await sql('update public.production_settings set materials_check = true')
  silkWhite = await item('fabric', 'ไหมอิตาลี', 'ขาว', null)
  silkBlack = await item('fabric', 'ไหมอิตาลี', 'ดำ', null)
  await item('fabric', 'ไมโครเรียบ', 'ขาว', null)
  paper = await item('paper', 'กระดาษเปิดม้วน', '64 นิ้ว', 100)
  shortPaper = await item('paper', 'กระดาษเหลือเศษ', '44 นิ้ว', 100)
  await rpc('prod1', 'count_stock', { p_item: silkWhite, p_qty: 120, p_note: null })
  await rpc('prod1', 'count_stock', { p_item: silkBlack, p_qty: 80, p_note: null })
  await rpc('prod1', 'count_stock', { p_item: paper, p_qty: 250, p_note: null })
  await rpc('prod1', 'count_stock', { p_item: shortPaper, p_qty: 40, p_note: null })
  jobId = await rpc('admin1', 'receive_job', {
    p_confirmation_no: 'SC-QSE-1', p_customer_name: 'ลูกค้าเสนอผ้าจำลอง', p_job_name: 'เสื้อทีม', p_product_type_code: 'tshirt',
    p_qty: 50, p_unit: 'ตัว', p_due_date: '2099-01-20', p_route_code: 'normal', p_confirmation_pdf_path: null,
    p_spare_qty: 0, p_confirmation_rev: 0, p_spec: { product: 'tshirt', p: { tshirt: { fabric: 'ผ้าไหมอิตาลี', fabric_color: 'ขาว' } } }, p_needs_sample: false,
  })

  await step('checklist-suggests-fabric-from-confirmation', async () => {
    await t.goto('admin1', `#/board?job=${jobId}`, 1440)
    await t.waitText('ใบยืนยันใช้ ผ้าไหมอิตาลี · ขาว · มีในสต็อก', 15000)
    const btns = await t.ev(() => [...document.querySelectorAll('[role="dialog"] button')].map(b => b.textContent.replace(/\s+/g, ' ').trim()).filter(x => x.startsWith('ตัดจากสต็อก')))
    assert.deepEqual(btns, ['ตัดจากสต็อก: ไหมอิตาลี · ขาว (เหลือ 120 หลา)', 'ตัดจากสต็อก: ไหมอิตาลี · ดำ (เหลือ 80 หลา)'])
    await showSuggestion()
    await t.screenshot('qa-stock-easier-suggest-1440')
  })

  await step('tap-suggestion-fills-item-and-focuses-qty', async () => {
    await t.clickButton('ตัดจากสต็อก: ไหมอิตาลี · ขาว', { inside: '[role="dialog"]' })
    const state = await waitFor(() => t.ev(() => {
      const sel = document.querySelector('[role="dialog"] form select')
      const active = document.activeElement
      return sel && active?.tagName === 'INPUT' ? { item: sel.value, focusedQty: active.getAttribute('inputmode') === 'decimal' } : false
    }), 'เลือกผ้าแล้วเคอร์เซอร์ไปช่องจำนวน')
    assert.deepEqual(state, { item: String(silkWhite), focusedQty: true })
    await t.ev(() => {
      const input = document.activeElement
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, '30')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await t.clickButton('เพิ่ม', { exact: true, inside: '[role="dialog"] form' })
    await t.waitText('เพิ่ม "ไหมอิตาลี · ขาว" 30 หลา แล้ว · ตัดสต็อกตอนปล่อยเข้าไลน์')
    const row = (await sql('select stock_item_id, stock_qty::float8 q from public.job_materials where job_id = $1', [jobId]))[0]
    assert.deepEqual([Number(row.stock_item_id), row.q], [Number(silkWhite), 30])
    await waitFor(async () => !(await t.ev(() => document.body.innerText.includes('ตัดจากสต็อก: ไหมอิตาลี · ขาว'))), 'ผ้าที่เพิ่มแล้วไม่ถูกเสนอซ้ำ')
    assert.ok(await t.ev(() => document.body.innerText.includes('ตัดจากสต็อก: ไหมอิตาลี · ดำ')))
  })

  await step('no-suggestion-for-fabric-not-in-stock', async () => {
    const other = await rpc('admin1', 'receive_job', {
      p_confirmation_no: 'SC-QSE-2', p_customer_name: 'ลูกค้าผ้าซื้อต่องาน', p_job_name: 'เสื้อทีม', p_product_type_code: 'tshirt',
      p_qty: 20, p_unit: 'ตัว', p_due_date: '2099-01-20', p_route_code: 'normal', p_confirmation_pdf_path: null,
      p_spare_qty: 0, p_confirmation_rev: 0, p_spec: { product: 'tshirt', p: { tshirt: { fabric: 'ผ้าคอตตอน', fabric_color: 'ขาว' } } }, p_needs_sample: false,
    })
    await t.goto('admin1', `#/board?job=${other}`, 1440)
    await t.waitText('เพิ่มรายการวัตถุดิบ', 15000)
    assert.equal(await t.ev(() => document.body.innerText.includes('มีในสต็อก')), false)
  })

  await step('open-new-roll-issues-one-roll', async () => {
    await t.goto('prod1', '#/stock', 1440)
    await paperTab()
    await waitFor(async () => (await cardButton('กระดาษเปิดม้วน', 'เปิดม้วนใหม่'))?.disabled === false, 'ปุ่มเปิดม้วนใหม่บนการ์ด')
    await t.clickButton('เปิดม้วนใหม่ (100 เมตร)', { exact: true })
    await t.waitText('เบิก 1 ม้วน = 100 เมตร')
    await t.waitText('เหลือหลังเบิก 1 ม้วน + 50 เมตร')
    await t.screenshot('qa-stock-easier-open-roll')
    await t.clickButton('บันทึกเปิดม้วนใหม่', { exact: true, inside: '[role="dialog"]' })
    await t.waitText('เปิดม้วนใหม่: กระดาษเปิดม้วน · 64 นิ้ว 100 เมตร แล้ว')
    assert.equal(await onHand(paper), 150)
    const m = (await sql(`select reason, job_id, qty::float8 q from public.stock_moves where item_id = $1 and type = 'issue'`, [paper]))[0]
    assert.deepEqual([m.reason, m.job_id, m.q], ['เปิดม้วนใหม่', null, -100])
  })

  await step('less-than-a-roll-explains-why-disabled', async () => {
    const b = await cardButton('กระดาษเหลือเศษ', 'เปิดม้วนใหม่')
    assert.equal(b?.disabled, true)
    assert.ok((await cardText('กระดาษเหลือเศษ')).includes('เหลือไม่ถึง 1 ม้วน · ถ้ามีของจริง กด "นับ" ก่อน'))
  })

  await step('fabric-card-has-no-open-button', async () => {
    await t.clickButton('ผ้า', { exact: true, inside: '[role="group"][aria-label="หมวด"]' })
    await waitFor(async () => (await cardText('ไหมอิตาลี')).length > 0, 'การ์ดผ้า')
    assert.equal(await cardButton('ไหมอิตาลี', 'เปิด'), null)
  })

  await step('admin-sees-no-open-button', async () => {
    await t.goto('admin1', '#/stock', 1440)
    await paperTab()
    await waitFor(async () => (await cardText('กระดาษเปิดม้วน')).length > 0, 'การ์ดกระดาษ')
    assert.equal(await cardButton('กระดาษเปิดม้วน', 'เปิดม้วนใหม่'), null)
  })

  await step('no-overflow-375-768', async () => {
    const out = []
    for (const width of [375, 768]) {
      await t.goto('prod1', '#/stock', width)
      await paperTab()
      await waitFor(async () => (await cardButton('กระดาษเปิดม้วน', 'เปิดม้วนใหม่')) !== null, 'ปุ่มเปิดม้วนใหม่')
      assert.ok((await cardButton('กระดาษเปิดม้วน', 'เปิดม้วนใหม่')).height >= 47.5)
      await new Promise(r => setTimeout(r, 500))
      out.push([width, await overflow()])
      if (width === 375) await t.screenshot('qa-stock-easier-card-375')
      await t.goto('admin1', `#/board?job=${jobId}`, width)
      await t.waitText('ตัดจากสต็อก: ไหมอิตาลี · ดำ', 15000)
      await new Promise(r => setTimeout(r, 500))
      out.push([`${width}-checklist`, await overflow()])
      if (width === 375) { await showSuggestion(); await t.screenshot('qa-stock-easier-suggest-375') }
    }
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
