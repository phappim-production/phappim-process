// สต็อกเฟส 3 ผ่านหน้าจอจริง: ถุงแพ็ค (ใบ · รับเป็นแพ็ค) · คืนของจากรายการเบิก · รายงานใช้ต่องาน + ต้นทุนเฉลี่ย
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

async function fill(label, value) {
  const id = await waitFor(() => t.ev(text => {
    const el = [...document.querySelectorAll('[role="dialog"] label')].find(l => l.textContent.replace(/\s+/g, ' ').trim().startsWith(text))
    return el?.htmlFor || false
  }, label), `ช่อง "${label}"`)
  await t.fillInput(`[id="${id}"]`, value)
}
const cardButton = (cardText, label) => waitFor(() => t.ev((card, lbl) => {
  const li = [...document.querySelectorAll('li')].find(el => el.textContent.includes(card) && el.querySelector('button'))
  const btn = li && [...li.querySelectorAll('button')].find(b => (b.textContent.trim().startsWith(lbl) || b.getAttribute('aria-label') === lbl) && !b.disabled)
  if (!btn) return false
  btn.scrollIntoView({ block: 'center' })
  btn.click()
  return true
}, cardText, label), `ปุ่ม "${label}" ของ ${cardText}`)
const dialogAlert = () => waitFor(() => t.ev(() => document.querySelector('[role="dialog"] [role="alert"]')?.textContent || false), 'ข้อความเตือนในกล่อง')
const save = label => t.clickButton(label, { exact: true, inside: '[role="dialog"]' })
const clickAria = label => waitFor(() => t.ev(l => {
  const b = document.querySelector(`button[aria-label="${l}"]`)
  if (!b || b.disabled) return false
  b.click()
  return true
}, label), `ปุ่ม "${label}"`)
const overflow = () => t.ev(() => document.documentElement.scrollWidth - window.innerWidth)
const onHand = async id => (await sql('select on_hand::float8 v from public.stock_items where id = $1', [id]))[0].v
const BAG = 'ถุงแพ็ค 1:1 · 17×25 ซม.'
const FABRIC = 'ไมโครคิวเอสสาม · ขาว'

let bag = 0
let fabric = 0
let jobId = ''
try {
  await sql('update public.production_settings set materials_check = false')
  jobId = await rpc('admin1', 'receive_job', {
    p_confirmation_no: 'SC-QS3-1', p_customer_name: 'ลูกค้าสต็อกสามจำลอง', p_job_name: 'เสื้อทีม', p_product_type_code: 'tshirt',
    p_qty: 50, p_unit: 'ตัว', p_due_date: '2099-01-20', p_route_code: 'normal', p_confirmation_pdf_path: null,
    p_spare_qty: 0, p_confirmation_rev: 0, p_spec: {}, p_needs_sample: false,
  })
  fabric = await rpc('admin1', 'save_stock_item', { p_id: null, p_kind: 'fabric', p_name: 'ไมโครคิวเอสสาม', p_variant: 'ขาว', p_roll_m: null, p_reorder_at: 0, p_active: true })
  await rpc('admin1', 'receive_stock', { p_item: fabric, p_qty: 100, p_rolls: null, p_supplier: 'ร้านผ้าสามจำลอง', p_unit_price: 80, p_note: null })
  await rpc('admin1', 'receive_stock', { p_item: fabric, p_qty: 100, p_rolls: null, p_supplier: 'ร้านผ้าสามจำลอง', p_unit_price: 100, p_note: null })

  await step('admin-adds-bag-item', async () => {
    await t.goto('admin1', '#/stock', 1440)
    await t.clickButton('ถุงแพ็ค', { exact: true })
    await t.waitText('ยังไม่มีถุงแพ็คในสต็อก')
    await clickAria('เพิ่มรายการ')
    await t.waitText('จำนวนใบต่อแพ็ค')
    await fill('ชื่อถุง', 'ถุงแพ็ค 1:1')
    await fill('ขนาด', '17×25 ซม.')
    await fill('จำนวนใบต่อแพ็ค', '100.5')
    await save('เพิ่มรายการ')
    assert.match(await dialogAlert(), /จำนวนเต็ม/)
    await fill('จำนวนใบต่อแพ็ค', '100')
    await fill('จุดสั่งซื้อ', '100')
    await save('เพิ่มรายการ')
    await t.waitText(`เพิ่ม "${BAG}" แล้ว`)
    const [row] = await sql("select id, kind, roll_m::float8 roll_m, reorder_at::float8 reorder_at from public.stock_items where variant = '17×25 ซม.'")
    bag = row.id
    assert.deepEqual([row.kind, row.roll_m, row.reorder_at], ['bag', 100, 100])
    await t.waitText('แพ็คละ 100 ใบ')
  })

  await step('admin-receives-bags-in-packs', async () => {
    await cardButton(BAG, 'รับเข้า')
    await fill('จำนวนที่รับ (แพ็ค)', '3')
    await t.waitText('แพ็คละ 100 ใบ · รวม 300 ใบ')
    await fill('ร้านที่ซื้อ', 'ร้านถุงจำลอง')
    await fill('ราคาต่อแพ็ค', '150')
    await save('บันทึกรับเข้า')
    await t.waitText(`รับ ${BAG} 3 แพ็ค (300 ใบ) เข้าสต็อกแล้ว`)
    assert.equal(await onHand(bag), 300)
    await t.waitText('300 ใบ')
  })

  await step('production-counts-bags-whole-only', async () => {
    await t.goto('prod1', '#/stock', 1440)
    await t.clickButton('ถุงแพ็ค', { exact: true })
    await cardButton(BAG, 'นับ')
    await fill('แพ็คเต็ม', '2')
    await fill('ใบที่เหลือ', '95.5')
    await save('บันทึกการนับ')
    assert.match(await dialogAlert(), /จำนวนเต็ม/)
    await fill('ใบที่เหลือ', '95')
    await t.waitText('รวม 295 ใบ')
    await save('บันทึกการนับ')
    await t.waitText(`บันทึกการนับ ${BAG} = 295 ใบ แล้ว`)
    assert.equal(await onHand(bag), 295)
  })

  await step('production-issues-bags-to-job', async () => {
    await cardButton(BAG, 'เบิก')
    await fill('จำนวนที่เบิก', '1.5')
    await fill('เลขงาน', 'QS3-1')
    await t.clickButton('SC-QS3-1', { inside: '[role="dialog"]' })
    await save('บันทึกเบิก')
    assert.match(await dialogAlert(), /จำนวนเต็ม/)
    await fill('จำนวนที่เบิก', '100')
    await save('บันทึกเบิก')
    await t.waitText('ให้งาน SC-QS3-1 แล้ว')
    assert.equal(await onHand(bag), 195)
  })

  await step('production-returns-leftover-fabric', async () => {
    await t.clickButton('ผ้า', { exact: true })
    await cardButton(FABRIC, 'เบิก')
    await fill('จำนวนที่เบิก', '30')
    await fill('เลขงาน', 'QS3-1')
    await t.clickButton('SC-QS3-1', { inside: '[role="dialog"]' })
    await save('บันทึกเบิก')
    await t.waitText('ให้งาน SC-QS3-1 แล้ว')
    await cardButton(FABRIC, 'ประวัติ')
    await cardButton(FABRIC, 'คืนของ')
    await t.waitText('คืนได้อีก 30 หลา')
    await fill('จำนวนที่คืน', '31')
    await save('บันทึกคืนของ')
    assert.match(await dialogAlert(), /คืนได้ไม่เกิน 30 หลา/)
    await fill('จำนวนที่คืน', '10')
    await save('บันทึกคืนของ')
    await t.waitText(`คืน ${FABRIC} 10 หลา จากงาน SC-QS3-1 เข้าสต็อกแล้ว`)
    assert.equal(await onHand(fabric), 180)
    const [ret] = await sql("select return_of, job_id::text job from public.stock_moves where type = 'return' and item_id = $1", [fabric])
    assert.equal(ret.job, jobId)
    await t.waitText('คืนจากการเบิก 30 หลา')
    await t.waitText('ยกเลิกไม่ได้: มีการคืนของแล้ว · ยกเลิกรายการคืนก่อน')
  })

  await step('void-return-then-return-again', async () => {
    await cardButton('คืนจากการเบิก', 'ยกเลิกรายการ')
    await t.waitText('ยกเลิกคืนของ')
    await fill('เหตุผลที่ยกเลิก', 'ใส่ผิด')
    await save('ยืนยันยกเลิก')
    await t.waitText('ยกเลิกรายการแล้ว')
    assert.equal(await onHand(fabric), 170)
    await cardButton(`เบิก · ${FABRIC}`, 'คืนของ')
    await t.waitText('คืนได้อีก 30 หลา')
    await fill('จำนวนที่คืน', '10')
    await save('บันทึกคืนของ')
    await t.waitText('เข้าสต็อกแล้ว')
    assert.equal(await onHand(fabric), 180)
    const events = await sql("select type from public.events where job_id = $1 and type like 'stock%' order by id", [jobId])
    assert.deepEqual(events.map(e => e.type), ['stock_issued', 'stock_issued', 'stock_returned', 'stock_return_voided', 'stock_returned'])
  })

  await step('job-box-qty-for-production-cost-for-admin', async () => {
    await t.goto('prod1', `#/board?job=${jobId}`, 1440)
    await t.waitText('วัตถุดิบที่ใช้กับงานนี้', 10000)
    await t.waitText('20 หลา')
    await t.waitText('100 ใบ')
    assert.equal(await t.ev(() => document.body.innerText.includes('ต้นทุนวัตถุดิบรวม')), false)
    await t.goto('admin1', `#/board?job=${jobId}`, 1440)
    await t.waitText('1,800.00 บาท', 10000)
    await t.waitText('150.00 บาท')
    await t.waitText('ต้นทุนวัตถุดิบรวม 1,950.00 บาท')
  })

  await step('report-tab-for-manager-not-production', async () => {
    await t.goto('prod1', '#/stock', 1440)
    await t.waitText('สต็อกวัตถุดิบ')
    assert.equal(await t.ev(() => [...document.querySelectorAll('button')].some(b => b.textContent.trim() === 'รายงาน')), false)
    await t.goto('manager', '#/stock', 1440)
    await t.clickButton('รายงาน', { exact: true, inside: '[aria-label="หมวด"]' })
    await t.clickButton('ใช้ต่องาน', { exact: true })
    await t.waitText('SC-QS3-1', 10000)
    await t.waitText('1 งาน · ต้นทุนวัตถุดิบรวม')
    await t.waitText('1,950.00 บาท')
    await t.waitText('เฉลี่ย 90 บาท/หลา')
    await t.waitText('เฉลี่ย 1.5 บาท/ใบ')
  })

  await step('report-date-range', async () => {
    await t.fillInput('input[type=date]', '2026-01-01')
    await t.fillInput('input[type=date]', '2026-01-02', { index: 1 })
    await t.waitText('ช่วงวันที่นี้ไม่มีการเบิกของให้งาน', 10000)
    await t.fillInput('input[type=date]', '2025-12-31', { index: 1 })
    await t.waitText('วันสิ้นสุดต้องไม่ก่อนวันเริ่ม')
  })

  await step('no-overflow-375-768', async () => {
    const out = []
    for (const width of [375, 768]) {
      await t.goto('prod1', '#/stock', width)
      await t.clickButton('ถุงแพ็ค', { exact: true })
      await t.waitText(BAG)
      out.push([width, 'bags', await overflow()])
      await cardButton(BAG, 'นับ')
      await t.waitText('แพ็คเต็ม')
      out.push([width, 'count', await overflow()])
      await t.clickButton('ยกเลิก', { exact: true, inside: '[role="dialog"]' })
      await t.clickButton('ผ้า', { exact: true })
      await cardButton(FABRIC, 'ประวัติ')
      await cardButton(`เบิก · ${FABRIC}`, 'คืนของ')
      await t.waitText('คืนได้อีก')
      out.push([width, 'return', await overflow()])
      if (width === 375) await t.screenshot('qa-stock3-return-375')
      await t.clickButton('ยกเลิก', { exact: true, inside: '[role="dialog"]' })
      await t.goto('manager', '#/stock', width)
      await t.clickButton('รายงาน', { exact: true, inside: '[aria-label="หมวด"]' })
      await t.clickButton('ใช้ต่องาน', { exact: true })
      await t.waitText('SC-QS3-1', 10000)
      out.push([width, 'report', await overflow()])
      if (width === 375) await t.screenshot('qa-stock3-report-375')
    }
    assert.deepEqual(out.filter(([, , o]) => o > 0), [], JSON.stringify(out))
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
