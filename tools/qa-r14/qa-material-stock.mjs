// เช็คลิสต์รอผลิตเลือกของจากสต็อก + จำนวน → กดปล่อยเข้าไลน์แล้วตัดสต็อกให้งาน · ระบบจำลองในเครื่องเท่านั้น
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { startLocalStack } from './server.mjs'
import { openChrome, waitFor } from './chrome.mjs'
import { createClient } from '../qa-suite/lib/client.mjs'

const PHOTO = fileURLToPath(new URL('./demo-img/mockup-back.jpg', import.meta.url))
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

// ช่องในฟอร์มที่มีข้อความ marker (ฟอร์มเพิ่มรายการ / กล่องแก้ของในแถว)
const fieldId = (marker, label) => waitFor(() => t.ev((m, l) => {
  const form = [...document.querySelectorAll('[role="dialog"] form')].find(f => f.textContent.includes(m))
  const el = form && [...form.querySelectorAll('label')].find(x => x.textContent.replace(/\s+/g, ' ').trim().startsWith(l))
  return el?.htmlFor || false
}, marker, label), `ช่อง "${label}" ในฟอร์ม "${marker}"`)
const formText = marker => t.ev(m => [...document.querySelectorAll('[role="dialog"] form')].find(f => f.textContent.includes(m))?.innerText ?? '', marker)
const rowText = name => t.ev(n => [...document.querySelectorAll('[role="dialog"] li')].find(li => li.textContent.includes(n) && li.querySelector('[role="checkbox"]'))?.innerText ?? '', name)
const releaseState = () => t.ev(() => {
  const b = [...document.querySelectorAll('[role="dialog"] button')].find(x => x.textContent.trim() === 'ปล่อยเข้าไลน์การผลิต')
  return b ? { disabled: b.disabled, reason: b.nextElementSibling?.textContent ?? '' } : null
})
const receive = no => rpc('admin1', 'receive_job', {
  p_confirmation_no: no, p_customer_name: 'ลูกค้าตัดสต็อกจำลอง', p_job_name: 'เสื้อทีม', p_product_type_code: 'tshirt',
  p_qty: 50, p_unit: 'ตัว', p_due_date: '2099-01-20', p_route_code: 'normal', p_confirmation_pdf_path: null,
  p_spare_qty: 0, p_confirmation_rev: 0, p_spec: {}, p_needs_sample: false,
})

let fabric = 0
let bag = 0
let jobId = ''
let otherId = ''
try {
  await sql('update public.production_settings set materials_check = true')
  fabric = await rpc('admin1', 'save_stock_item', { p_id: null, p_kind: 'fabric', p_name: 'ผ้าไมโครตัดสต็อก', p_variant: 'ขาว', p_roll_m: null, p_reorder_at: 0, p_active: true })
  bag = await rpc('admin1', 'save_stock_item', { p_id: null, p_kind: 'bag', p_name: 'ถุงแพ็คตัดสต็อก', p_variant: '20×30 ซม.', p_roll_m: 100, p_reorder_at: 100, p_active: true })
  await rpc('prod1', 'count_stock', { p_item: fabric, p_qty: 100, p_note: null })
  await rpc('prod1', 'count_stock', { p_item: bag, p_qty: 250, p_note: null })
  jobId = await receive('SC-QMS-1')

  await step('add-from-stock-default', async () => {
    await t.goto('admin1', `#/board?job=${jobId}`, 1440)
    await t.waitText('เพิ่มรายการวัตถุดิบ')
    const picked = await t.ev(() => document.querySelector('[role="group"] button[aria-pressed="true"]')?.textContent)
    assert.equal(picked, 'เลือกจากสต็อก')
    await t.selectOption(`[id="${await fieldId('เพิ่มรายการวัตถุดิบ', 'ของในสต็อก')}"]`, String(fabric))
    await t.fillInput(`[id="${await fieldId('เพิ่มรายการวัตถุดิบ', 'จำนวนที่งานนี้ใช้')}"]`, '40')
    await t.waitText('ในสต็อกเหลือ 100 หลา · ระบบตัดสต็อกตอนกดปล่อยเข้าไลน์')
    await t.clickButton('เพิ่ม', { exact: true, inside: '[role="dialog"] form' })
    await t.waitText('เพิ่ม "ผ้าไมโครตัดสต็อก · ขาว" 40 หลา แล้ว · ตัดสต็อกตอนปล่อยเข้าไลน์')
    await waitFor(async () => (await rowText('ผ้าไมโครตัดสต็อก')).includes('ตัดสต็อกตอนปล่อย: 40 หลา · เหลือ 100 หลา'), 'แถวผ้าบอกจำนวนที่ตัด', 10000)
    const row = (await sql('select stock_item_id, stock_qty::float8 q, checked_at is not null got from public.job_materials where job_id = $1', [jobId]))[0]
    assert.deepEqual([Number(row.stock_item_id), row.q, row.got], [Number(fabric), 40, true])
    assert.equal(await onHand(fabric), 100)
  })

  await step('short-stock-warns-and-blocks-release', async () => {
    await t.selectOption(`[id="${await fieldId('เพิ่มรายการวัตถุดิบ', 'ของในสต็อก')}"]`, String(bag))
    await t.fillInput(`[id="${await fieldId('เพิ่มรายการวัตถุดิบ', 'จำนวนที่งานนี้ใช้')}"]`, '300')
    await t.waitText('= 3 แพ็ค · ในสต็อกเหลือ 2 แพ็ค + 50 ใบ · ไม่พอ: ปล่อยเข้าไลน์ไม่ได้จนกว่าจะรับเข้าหรือนับสต็อกใหม่')
    await t.clickButton('เพิ่ม', { exact: true, inside: '[role="dialog"] form' })
    await waitFor(async () => (await rowText('ถุงแพ็คตัดสต็อก')).includes('ไม่พอ'), 'แถวถุงขึ้นไม่พอ', 10000)
    await t.uploadFiles('[role="dialog"] input[type=file][multiple][accept^="image/jpeg"]', [PHOTO])
    await t.waitText('เพิ่มรูปวัตถุดิบ 1 รูปแล้ว', 20000)
    const st = await waitFor(async () => { const s = await releaseState(); return s?.disabled && s.reason.startsWith('สต็อก') ? s : false }, 'ปุ่มปล่อยถูกกันเพราะสต็อก')
    assert.equal(st.reason, 'สต็อก "ถุงแพ็คตัดสต็อก · 20×30 ซม." เหลือ 250 ใบ ไม่พอ (งานนี้ใช้ 300) · รับเข้า หรือนับสต็อกใหม่ หรือแก้จำนวนก่อนปล่อยเข้าไลน์')
    const db = await client.rpc('admin1', 'release_job', { p_job: jobId })
    assert.ok(!db.ok && JSON.stringify(db.body).includes('ไม่พอ'), JSON.stringify(db.body))
  })

  await step('typed-item-still-works', async () => {
    await t.clickButton('พิมพ์ชื่อเอง', { exact: true, inside: '[role="dialog"]' })
    await t.fillInput(`[id="${await fieldId('เพิ่มรายการวัตถุดิบ', 'ชื่อวัตถุดิบ')}"]`, 'ผ้าที่ลูกค้าส่งมา 20 หลา')
    const have = await t.ev(() => [...document.querySelectorAll('[role="dialog"] form input[type=checkbox]')].map(x => x.checked))
    assert.deepEqual(have, [false])
    await t.ev(() => { document.querySelector('[role="dialog"] form input[type=checkbox]').click() })
    await t.clickButton('เพิ่ม', { exact: true, inside: '[role="dialog"] form' })
    await t.waitText('เพิ่ม "ผ้าที่ลูกค้าส่งมา 20 หลา" (มีของแล้ว) แล้ว')
    const r = (await sql(`select stock_item_id from public.job_materials where job_id = $1 and name like 'ผ้าที่ลูกค้า%'`, [jobId]))[0]
    assert.equal(r.stock_item_id, null)
  })

  await step('edit-qty-unblocks-release', async () => {
    await waitFor(() => t.ev(() => {
      const li = [...document.querySelectorAll('[role="dialog"] li')].find(x => x.textContent.includes('ถุงแพ็คตัดสต็อก') && x.querySelector('[role="checkbox"]'))
      const b = li && [...li.querySelectorAll('button')].find(x => x.textContent.includes('แก้ของ / จำนวนที่ตัดสต็อก'))
      if (!b) return false
      b.click()
      return true
    }), 'ปุ่มแก้จำนวนของแถวถุง')
    await t.fillInput(`[id="${await fieldId('ตัดสต็อกให้ "', 'จำนวนที่งานนี้ใช้')}"]`, '200')
    await t.clickButton('บันทึก', { exact: true, inside: '[role="dialog"] form.bg-paper' })
    await t.waitText('ตัดสต็อก ถุงแพ็คตัดสต็อก · 20×30 ซม. 2 แพ็ค ตอนปล่อยเข้าไลน์')
    await waitFor(async () => { const s = await releaseState(); return s && !s.disabled }, 'ปุ่มปล่อยกดได้')
  })

  await step('release-cuts-stock', async () => {
    await t.clickButton('ปล่อยเข้าไลน์การผลิต', { exact: true, inside: '[role="dialog"]' })
    await t.waitText('ตัดสต็อกให้งานนี้ทันที:')
    await t.waitText('ผ้าไมโครตัดสต็อก · ขาว 40 หลา')
    await t.waitText('ถุงแพ็คตัดสต็อก · 20×30 ซม. 2 แพ็ค')
    await t.screenshot('qa-material-stock-confirm')
    await t.clickButton('ยืนยันปล่อยเข้าไลน์', { exact: true, inside: '[role="dialog"]' })
    await t.waitText('ตัดสต็อก 2 รายการ', 15000)
    assert.equal(await onHand(fabric), 60)
    assert.equal(await onHand(bag), 50)
    const ev = await sql(`select count(*)::int n from public.events where job_id = $1 and type = 'stock_issued' and payload->>'auto' = 'true'`, [jobId])
    assert.equal(ev[0].n, 2)
    assert.ok((await sql(`select 1 from public.inbox_messages where kind = 'stock_low'`)).length >= 1)
  })

  await step('drawer-shows-used-materials-after-release', async () => {
    await t.goto('prod1', `#/board?job=${jobId}`, 1440)
    await t.waitText('วัตถุดิบที่ใช้กับงานนี้', 10000)
    await t.waitText('ผ้าไมโครตัดสต็อก · ขาว')
    await t.waitText('40 หลา')
  })

  await step('production-reads-only', async () => {
    otherId = await receive('SC-QMS-2')
    await rpc('admin1', 'add_stock_material', { p_job: otherId, p_item: fabric, p_qty: 12.5, p_eta: null, p_have: true })
    await t.goto('prod1', `#/board?job=${otherId}`, 1440)
    await t.waitText('ตัดสต็อกตอนปล่อย: 12.5 หลา · เหลือ 60 หลา')
    const b = await t.ev(() => [...document.querySelectorAll('[role="dialog"] button')].map(x => x.textContent.trim()))
    assert.ok(!b.some(x => x.includes('แก้ของ') || x === 'เพิ่ม' || x === 'ปล่อยเข้าไลน์การผลิต'), JSON.stringify(b))
  })

  let thirdId = ''
  await step('stock-changed-elsewhere-refreshes-drawer', async () => {
    await sql('update public.production_settings set materials_check = true')
    thirdId = await receive('SC-QMS-3')
    await rpc('admin1', 'add_stock_material', { p_job: thirdId, p_item: bag, p_qty: 400, p_eta: null, p_have: true })
    await t.goto('admin1', `#/board?job=${thirdId}`, 1440)
    await t.waitText('เพิ่มรายการวัตถุดิบ', 15000)
    await t.uploadFiles('[role="dialog"] input[type=file][multiple][accept^="image/jpeg"]', [PHOTO])
    await t.waitText('เพิ่มรูปวัตถุดิบ 1 รูปแล้ว', 20000)
    await waitFor(async () => (await releaseState())?.reason.includes('เหลือ 50 ใบ ไม่พอ (งานนี้ใช้ 400)'), 'ปุ่มปล่อยถูกกันเพราะสต็อก')
    await rpc('admin2', 'receive_stock', { p_item: bag, p_qty: null, p_rolls: 4, p_supplier: 'ร้านถุงอีกเครื่อง', p_unit_price: 50, p_note: null })
    // ระบบจำลองไม่มี Realtime push (README) · ใช้ทางโหลดซ้ำตอนกลับมาที่แท็บ ทางเดียวกับที่ Realtime สั่ง (useStockPulse ทดสอบใน useStock.test.ts)
    await t.ev(() => document.dispatchEvent(new Event('visibilitychange')))
    await waitFor(async () => { const s = await releaseState(); return s && !s.disabled }, 'อีกเครื่องรับของเข้าแล้ว ปุ่มปล่อยกดได้โดยไม่ต้องโหลดหน้า', 10000)
  })

  await step('issued-before-release-shows-remaining-cut', async () => {
    await rpc('prod1', 'issue_stock', { p_item: bag, p_qty: 100, p_job: thirdId, p_reason: null, p_note: null })
    await t.ev(() => document.dispatchEvent(new Event('visibilitychange')))
    await waitFor(async () => (await rowText('ถุงแพ็คตัดสต็อก')).includes('ตัดสต็อกตอนปล่อย: 3 แพ็ค (300 ใบ) (งานนี้ใช้ 4 แพ็ค · เบิกไปแล้ว 1 แพ็ค)'), 'แถวบอกส่วนที่ยังต้องตัด', 10000)
    await t.clickButton('ปล่อยเข้าไลน์การผลิต', { exact: true, inside: '[role="dialog"]' })
    await t.waitText('ถุงแพ็คตัดสต็อก · 20×30 ซม. 3 แพ็ค (งานนี้ใช้ 4 แพ็ค · เบิกไปแล้ว 1 แพ็ค)')
    const before = await onHand(bag)
    await t.clickButton('ยืนยันปล่อยเข้าไลน์', { exact: true, inside: '[role="dialog"]' })
    await t.waitText('ตัดสต็อก 1 รายการ', 15000)
    assert.equal(await onHand(bag), before - 300)
  })

  await step('comma-decimal-rejected', async () => {
    const fourth = await receive('SC-QMS-4')
    await t.goto('admin1', `#/board?job=${fourth}`, 1440)
    await t.waitText('เพิ่มรายการวัตถุดิบ', 15000)
    await t.selectOption(`[id="${await fieldId('เพิ่มรายการวัตถุดิบ', 'ของในสต็อก')}"]`, String(fabric))
    await t.fillInput(`[id="${await fieldId('เพิ่มรายการวัตถุดิบ', 'จำนวนที่งานนี้ใช้')}"]`, '1,5')
    await t.clickButton('เพิ่ม', { exact: true, inside: '[role="dialog"] form' })
    await t.waitText('จำนวนหลาที่งานนี้ใช้ต้องเป็นตัวเลข เช่น 12.5 (ทศนิยมใช้จุด)')
    assert.equal((await sql('select count(*)::int n from public.job_materials where job_id = $1', [fourth]))[0].n, 0)
  })

  await step('materials-check-off-releases-without-ticks', async () => {
    const fifth = await receive('SC-QMS-5')
    await sql('update public.production_settings set materials_check = false')
    await t.goto('admin1', `#/board?job=${fifth}`, 1440)
    await t.waitText('เพิ่มรายการวัตถุดิบ', 15000)
    await waitFor(async () => { const s = await releaseState(); return s && !s.disabled }, 'ปิดขั้นเช็ควัตถุดิบแล้วปุ่มปล่อยกดได้')
    await sql('update public.production_settings set materials_check = true')
  })

  await step('no-overflow-375-768', async () => {
    const out = []
    for (const width of [375, 768]) {
      await t.goto('admin1', `#/board?job=${otherId}`, width)
      await t.waitText('เพิ่มรายการวัตถุดิบ')
      await t.selectOption(`[id="${await fieldId('เพิ่มรายการวัตถุดิบ', 'ของในสต็อก')}"]`, String(bag))
      await t.fillInput(`[id="${await fieldId('เพิ่มรายการวัตถุดิบ', 'จำนวนที่งานนี้ใช้')}"]`, '120')
      await t.waitText('= 1 แพ็ค + 20 ใบ')
      await new Promise(r => setTimeout(r, 700))
      out.push([width, await overflow()])
      if (width === 375) await t.screenshot('qa-material-stock-375')
    }
    assert.deepEqual(out.filter(([, o]) => o > 0), [], JSON.stringify(out))
    const tall = await t.ev(() => [...document.querySelectorAll('[role="dialog"] form button, [role="dialog"] form select, [role="dialog"] form input:not([type=checkbox])')]
      .filter(e => e.getClientRects().length).map(e => e.getBoundingClientRect().height).filter(h => h < 47.5))
    assert.deepEqual(tall, [])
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
