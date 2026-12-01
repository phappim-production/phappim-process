// สต็อกเฟส 2 ผ่านหน้าจอจริง: รูปบิลตอนรับเข้า + แนบทีหลัง · แอดมินไม่มีปุ่มเบิก · วัตถุดิบที่เบิกในรายละเอียดงาน · รายการพิมพ์เองในเช็คลิสต์รอผลิตผูกตัดสต็อกได้
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { startLocalStack } from './server.mjs'
import { openChrome, waitFor } from './chrome.mjs'
import { createClient } from '../qa-suite/lib/client.mjs'

const BILL = fileURLToPath(new URL('./demo-img/mockup-back.jpg', import.meta.url))
const BILL2 = fileURLToPath(new URL('./demo-img/mockup-front.png', import.meta.url))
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
const clickLabel = label => waitFor(() => t.ev(l => {
  const b = document.querySelector(`button[aria-label="${l}"]`)
  if (!b || b.disabled) return false
  b.click()
  return true
}, label), `ปุ่ม "${label}"`)
const buttons = () => t.ev(() => [...document.querySelectorAll('button')].filter(b => b.getClientRects().length).map(b => b.getAttribute('aria-label') || b.textContent.trim()))
const overflow = () => t.ev(() => document.documentElement.scrollWidth - window.innerWidth)

let item = 0
let jobId = ''
let waitingId = ''
try {
  await sql('update public.production_settings set materials_check = false')
  item = await rpc('admin1', 'save_stock_item', { p_id: null, p_kind: 'fabric', p_name: 'ไมโครสปอร์ต', p_variant: 'ดำ', p_roll_m: null, p_reorder_at: 20, p_active: true })
  await rpc('prod1', 'count_stock', { p_item: item, p_qty: 50, p_note: null })
  jobId = await rpc('admin1', 'receive_job', {
    p_confirmation_no: 'SC-QS2-1', p_customer_name: 'ลูกค้าสต็อกสองจำลอง', p_job_name: 'เสื้อทีม', p_product_type_code: 'tshirt',
    p_qty: 50, p_unit: 'ตัว', p_due_date: '2099-01-20', p_route_code: 'normal', p_confirmation_pdf_path: null,
    p_spare_qty: 0, p_confirmation_rev: 0, p_spec: {}, p_needs_sample: false,
  })

  await step('admin-has-no-issue-button', async () => {
    await t.goto('admin1', '#/stock', 1440)
    await t.waitText('ไมโครสปอร์ต · ดำ')
    const b = await buttons()
    assert.ok(b.some(x => x.startsWith('รับเข้า')), JSON.stringify(b))
    assert.ok(!b.includes('เบิก'), JSON.stringify(b))
  })

  await step('receive-with-bill-photo', async () => {
    await cardButton('ไมโครสปอร์ต · ดำ', 'รับเข้า')
    await fill('จำนวนที่รับ', '40')
    await fill('ร้านที่ซื้อ', 'ร้านผ้าสองจำลอง')
    await fill('ราคาต่อหลา', '90')
    await t.uploadFiles('[role="dialog"] input[type=file]', [BILL])
    await t.waitText('รูปที่ 1 · mockup-back.jpg')
    await t.clickButton('บันทึกรับเข้า', { exact: true, inside: '[role="dialog"]' })
    await t.waitText('แนบรูปบิล 1 รูป', 20000)
    const photos = await sql("select p.path from public.stock_move_photos p join public.stock_moves m on m.id = p.move_id where m.item_id = $1", [item])
    assert.equal(photos.length, 1)
    assert.match(photos[0].path, /^stock-bills\/[A-Za-z0-9]+\.jpg$/)
  })

  await step('admin-sees-bill-and-attaches-more', async () => {
    await t.clickButton('ประวัติ', { exact: true })
    await waitFor(() => t.ev(() => [...document.querySelectorAll('img[alt^="รูปบิลที่"]')].some(i => i.complete && i.naturalWidth > 0)), 'รูปบิลแสดง', 15000)
    await t.uploadFiles('input[type=file]', [BILL2])
    await t.waitText('แนบรูปบิล 1 รูปแล้ว', 20000)
    await waitFor(() => t.ev(() => document.querySelectorAll('img[alt^="รูปบิลที่"]').length === 2), 'รูปบิล 2 รูป', 15000)
  })

  await step('remove-bill-needs-confirm-and-keeps-trace', async () => {
    await clickLabel('ลบรูปบิลที่ 2')
    await t.waitText('ลบรูปบิลที่ 2? (ระบบเก็บว่าใครลบ')
    await t.clickButton('ไม่ลบ', { exact: true })
    await t.waitGone('ลบรูปบิลที่ 2?')
    assert.equal((await sql('select count(*)::int n from public.stock_move_photos where removed_at is null'))[0].n, 2)
    await clickLabel('ลบรูปบิลที่ 2')
    await t.clickButton('ลบรูปนี้', { exact: true })
    await t.waitText('ลบรูปบิลแล้ว')
    await waitFor(() => t.ev(() => document.querySelectorAll('img[alt^="รูปบิลที่"]').length === 1), 'เหลือรูปบิล 1 รูป', 15000)
    const rows = await sql('select removed_at is not null removed, removed_by is not null by from public.stock_move_photos order by id')
    assert.deepEqual(rows, [{ removed: false, by: false }, { removed: true, by: true }])
  })

  await step('production-issues-and-sees-no-bill', async () => {
    await t.goto('prod1', '#/stock', 1440)
    await cardButton('ไมโครสปอร์ต · ดำ', 'เบิก')
    await fill('จำนวนที่เบิก', '12.5')
    await fill('เลขงาน', 'QS2-1')
    await t.clickButton('SC-QS2-1', { inside: '[role="dialog"]' })
    await t.clickButton('บันทึกเบิก', { exact: true, inside: '[role="dialog"]' })
    await t.waitText('ให้งาน SC-QS2-1 แล้ว')
    await t.clickButton('ประวัติ', { exact: true })
    await t.waitText('ร้าน ร้านผ้าสองจำลอง')
    assert.equal(await t.ev(() => document.querySelectorAll('img[alt^="รูปบิลที่"]').length), 0)
    assert.equal(await t.ev(() => document.body.innerText.includes('แนบรูปบิล')), false)
    const urls = await client.rpc('prod1', 'file_read_allowed', { p_kind: 'mockups', p_paths: (await sql('select path from public.stock_move_photos')).map(r => r.path) })
    assert.deepEqual(urls.body, [])
  })

  await step('job-drawer-shows-issued-materials', async () => {
    for (const role of ['prod1', 'admin1']) {
      await t.goto(role, `#/board?job=${jobId}`, 1440)
      await t.waitText('วัตถุดิบที่ใช้กับงานนี้', 10000)
      await t.waitText('ไมโครสปอร์ต · ดำ')
      await t.waitText('12.5 หลา')
    }
  })

  await step('materials-checklist-typed-item-cuts-stock', async () => {
    await sql('update public.production_settings set materials_check = true')
    waitingId = await rpc('admin1', 'receive_job', {
      p_confirmation_no: 'SC-QS2-2', p_customer_name: 'ลูกค้าสต็อกสองจำลอง', p_job_name: 'เสื้อทีม', p_product_type_code: 'tshirt',
      p_qty: 50, p_unit: 'ตัว', p_due_date: '2099-01-20', p_route_code: 'normal', p_confirmation_pdf_path: null,
      p_spare_qty: 0, p_confirmation_rev: 0, p_spec: {}, p_needs_sample: false,
    })
    await sql('update public.production_settings set materials_check = false')
    await rpc('admin1', 'add_job_material', { p_job: waitingId, p_name: 'ผ้าไมโครสปอร์ตดำ 30 หลา', p_eta: null, p_have: true })
    const before = (await sql('select on_hand::float8 v from public.stock_items where id = $1', [item]))[0].v
    await t.goto('admin1', `#/board?job=${waitingId}`, 1440)
    await t.clickButton('ตัดจากสต็อก', { exact: true, inside: '[role="dialog"]' })
    const field = label => waitFor(() => t.ev(l => {
      const form = document.querySelector('[role="dialog"] form.bg-paper')
      return [...(form?.querySelectorAll('label') ?? [])].find(x => x.textContent.startsWith(l))?.htmlFor || false
    }, label), `ช่อง ${label}`)
    await t.selectOption(`[id="${await field('ของในสต็อก')}"]`, String(item))
    await t.fillInput(`[id="${await field('จำนวนที่งานนี้ใช้')}"]`, '30')
    await t.clickButton('บันทึก', { exact: true, inside: '[role="dialog"] form.bg-paper' })
    await t.waitText('ตัดสต็อกตอนปล่อย: ไมโครสปอร์ต · ดำ 30 หลา · เหลือ 77.5 หลา')
    assert.equal((await sql('select name from public.job_materials where job_id = $1', [waitingId]))[0].name, 'ผ้าไมโครสปอร์ตดำ 30 หลา')
    assert.equal((await sql('select on_hand::float8 v from public.stock_items where id = $1', [item]))[0].v, before)
    await t.goto('prod1', `#/board?job=${waitingId}`, 1440)
    await t.waitText('ตัดสต็อกตอนปล่อย: ไมโครสปอร์ต · ดำ 30 หลา · เหลือ 77.5 หลา')
    assert.equal(await t.ev(() => document.body.innerText.includes('ตัดจากสต็อก')), false)
  })

  await step('no-overflow-375-768', async () => {
    const out = []
    for (const width of [375, 768]) {
      await t.goto('admin1', '#/stock', width)
      await cardButton('ไมโครสปอร์ต · ดำ', 'รับเข้า')
      await t.waitText('ถ่าย / เลือกรูปบิล')
      out.push([width, 'receive', await overflow()])
      await t.clickButton('ยกเลิก', { exact: true, inside: '[role="dialog"]' })
      await t.clickButton('ประวัติ', { exact: true })
      await waitFor(() => t.ev(() => document.querySelectorAll('img[alt^="รูปบิลที่"]').length === 1), 'รูปบิล', 15000)
      out.push([width, 'history', await overflow()])
      await t.goto('admin1', `#/board?job=${waitingId}`, width)
      await t.waitText('ตัดสต็อกตอนปล่อย: ไมโครสปอร์ต · ดำ 30 หลา')
      out.push([width, 'materials', await overflow()])
      if (width === 375) await t.screenshot('qa-stock2-375')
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
