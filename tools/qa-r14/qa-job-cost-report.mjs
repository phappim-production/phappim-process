// รายงานค่าใช้จ่ายต่องาน: ยอดรวม · ต่อชิ้น · ขาดราคา · นับซ้ำ · CSV · กลับมาที่เดิม · บทบาทที่ไม่เกี่ยวไม่เห็น · 375 / 768 / 1440 · ระบบจำลองในเครื่องเท่านั้น
import assert from 'node:assert/strict'
import { startLocalStack } from './server.mjs'
import { openChrome, waitFor } from './chrome.mjs'
import { createClient } from '../qa-suite/lib/client.mjs'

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
    await t.screenshot(`cost-report-fail-${id}`, { fullPage: true }).catch(() => {})
  }
}
const day = n => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() + n * 86_400_000))
const at = n => new Date(Date.now() + n * 86_400_000).toISOString()
const receive = (no, customer, name, route = 'normal', qty = 120) => call('admin1', 'receive_job', {
  p_confirmation_no: no, p_customer_name: customer, p_job_name: name, p_product_type_code: 'tshirt', p_qty: qty, p_unit: 'ตัว', p_due_date: day(20),
  p_route_code: route, p_confirmation_pdf_path: null, p_spare_qty: 0, p_confirmation_rev: 0, p_spec: {}, p_needs_sample: false,
})
const spend = (job, category, amount, note = null) => call('buyer', 'add_job_expense', {
  p_job: job, p_category: category, p_amount: amount, p_spent_on: day(0), p_payee: 'บริษัทตัวอย่าง', p_note: note, p_run: null, p_material: null, p_request: crypto.randomUUID(),
})
const finish = (job, daysAgo = 0) => sql(`update public.jobs set phase = 'done', finished_at = now() - make_interval(days => $2) where id = $1`, [job, daysAgo])
const layout = () => t.ev(() => ({
  over: document.documentElement.scrollWidth - innerWidth,
  small: [...document.querySelectorAll('main button, main input, main select, main a')].filter(b => b.getClientRects().length && b.getBoundingClientRect().height < 47.5).map(b => b.textContent || b.placeholder || b.tagName),
  tiny: [...document.querySelectorAll('main [data-cost-job] p, main [data-cost-job] li')].filter(b => b.getClientRects().length && parseFloat(getComputedStyle(b).fontSize) < 16).map(b => b.textContent.slice(0, 40)),
}))
const okLayout = async () => {
  const m = await layout()
  assert.ok(m.over <= 1, `หน้าล้นด้านข้าง ${m.over}px`); assert.deepEqual(m.small, [], 'ปุ่มหรือช่องเตี้ยกว่า 48 px'); assert.deepEqual(m.tiny, [], 'ตัวอักษรเล็กกว่า 16 px')
}
async function open(role, hash, [width, height]) {
  await t.goto(role, hash, width)
  await tab.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width <= 480 })
}
const shown = () => t.ev(() => [...document.querySelectorAll('[data-cost-job]')].map(r => r.querySelector('button .font-bold').textContent))
const rowText = job => t.ev(id => document.querySelector(`[data-cost-job="${id}"]`)?.innerText ?? '', job)
const toggle = job => t.ev(id => { const b = document.querySelector(`[data-cost-job="${id}"] > button`); b.scrollIntoView({ block: 'center' }); b.click() }, job)
const tiles = () => t.ev(() => document.querySelector('[aria-label="สรุปค่าใช้จ่าย"]').innerText.replace(/\s+/g, ' '))
async function tallShot(name, width) {
  await tab.send('Emulation.setDeviceMetricsOverride', { width, height: 1700, deviceScaleFactor: 1, mobile: width <= 480 })
  await t.screenshot(name)
}
const SIZES = [[375, 812], [768, 1024], [1440, 900]]
const COSTS = '#/reports?tab=costs'

try {
  await fetch(stack.origin + '/__qa/reset', { method: 'POST' })
  await sql(`update public.jobs set phase = 'cancelled' where phase <> 'cancelled'`)
  await sql('update public.production_settings set materials_check = true')
  const full = await receive('SC780001', 'ร้านตัวอย่างต้นทุน', 'เสื้อวิ่งการกุศลประจำปี')
  const item = await call('admin1', 'save_stock_item', { p_id: null, p_kind: 'fabric', p_name: 'ผ้าจูติ', p_variant: 'ขาว', p_roll_m: null, p_reorder_at: 0, p_active: true })
  await call('admin1', 'receive_stock', { p_item: item, p_qty: 100, p_rolls: null, p_supplier: 'ร้านผ้า ข', p_unit_price: 50, p_note: null })
  await call('prod1', 'issue_stock', { p_item: item, p_qty: 12, p_job: full, p_reason: null, p_note: null })
  const cloth = Number(await call('admin1', 'add_job_material', { p_job: full, p_name: 'ผ้าจูติ สีขาว', p_eta: at(1) }))
  const po = await call('prod1', 'issue_purchase_order', { p_job: full, p_lines: [{ material_id: cloth, qty: 18, unit: 'หลา' }] })
  await call('buyer', 'mark_po_ordered', { p_po: po.id, p_eta: at(2), p_supplier: 'ร้านผ้า ก' })
  const [poLine] = await sql('select id from public.purchase_order_lines where po_id = $1', [po.id])
  await call('buyer', 'set_po_price', { p_line: poLine.id, p_price: 900 })
  await spend(full, 'shipping', 300.5)
  await finish(full)
  const film = await receive('SC780002', 'บริษัทตัวอย่างชื่อยาวมากสำหรับทดสอบการตัดบรรทัดบนมือถือ จำกัด (มหาชน)', 'เสื้อพนักงานแขนยาวปักโลโก้อกซ้ายและสกรีนหลัง', 'dtf', 10)
  await spend(film, 'labor', 5000)
  await sql(`update public.jobs set dtf_film_ordered_at = now() - interval '2 day', dtf_film_received_at = now() - interval '1 day' where id = $1`, [film])
  await finish(film)
  const empty = await receive('SC780003', 'ลูกค้าไม่มีรายการ', 'เสื้อโปโล')
  await finish(empty)
  const old = await receive('SC780004', '=ลูกค้าเก่า', 'เสื้อรุ่น, ปี 69')
  await spend(old, 'other', 1200, 'ค่าบล็อก')
  await finish(old, 40)
  const active = await receive('SC780005', 'ลูกค้ากำลังผลิต', 'เสื้อทีม')
  await spend(active, 'film', 777)
  const cancelled = await receive('SC780006', 'ลูกค้ายกเลิก', 'เสื้อกีฬา')
  await spend(cancelled, 'shipping', 55)
  await call('manager', 'cancel_job', { p_job: cancelled, p_reason: 'ลูกค้ายกเลิก' })

  for (const size of SIZES) {
    await step(`list-${size[0]}`, async () => {
      await open('manager', COSTS, size)
      await t.waitText('SC780001')
      assert.deepEqual(await shown(), ['SC780002', 'SC780001', 'SC780003'])
      const text = await tiles()
      assert.match(text, /6,800\.50/); assert.match(text, /อย่างน้อยเท่านี้ · 2 งานยังไม่มีราคาครบ/); assert.match(text, /15 จาก 1 งานที่ราคาครบ/); assert.match(text, /2 จาก 3/)
      assert.match(await rowText(film), /อย่างน้อย 5,000 บาท[\s\S]*500 บาท \/ ตัว[\s\S]*ยังขาดราคา 1 รายการ/)
      assert.match(await rowText(empty), /ยังไม่มีข้อมูล/)
      await okLayout()
      await tallShot(`cost-report-list-${size[0]}`, size[0])
    })
  }

  for (const size of SIZES) {
    await step(`detail-${size[0]}`, async () => {
      await open('manager', COSTS, size)
      await t.waitText('SC780001')
      await toggle(full)
      await waitFor(() => t.ev(id => !!document.querySelector(`[data-cost-detail="${id}"]`), full), 'รายละเอียด')
      const text = await rowText(full)
      assert.match(text, /1,800\.50 บาท/); assert.match(text, /12 หลา × 50 บาท/); assert.match(text, /ร้านผ้า ก/); assert.match(text, /บางรายการอาจนับเงินซ้ำ/)
      assert.deepEqual(await t.ev(() => [...document.querySelectorAll('[data-cost-group] h3')].map(h => h.innerText.replace(/\s+/g, ' '))), ['สต็อก 600', 'ใบจัดซื้อ 900', 'ขนส่ง 300.50'])
      await okLayout()
      await tallShot(`cost-report-detail-${size[0]}`, size[0])
    })
  }

  await step('same-total-everywhere', async () => {
    const [cost] = await call('manager', 'job_costs', { p_job: full })
    const total = cost.lines.reduce((n, l) => n + Math.round(l.amount * 100), 0) / 100
    assert.equal(total, 1800.5)
    await open('manager', `#/expenses?id=${full}`, SIZES[0])
    await waitFor(() => t.ev(() => /ต้นทุนรวมของงาน[\s\S]*1,800\.50 บาท/.test(document.querySelector('[data-cost-total]')?.innerText ?? '')), 'ยอดรวมในหน้าค่าใช้จ่าย')
    await okLayout()
    await t.screenshot('cost-report-expenses-375', { fullPage: true })
  })

  await step('manager-gap-links-to-price', async () => {
    await open('manager', COSTS, SIZES[0])
    await t.waitText('SC780002')
    await toggle(film)
    await waitFor(() => t.ev(() => !!document.querySelector('[data-cost-gap="film"] a[href^="#/expenses"]')), 'ปุ่มไปใส่ราคาของผู้บริหาร')
    await tallShot('cost-report-gap-375', 375)
  })

  await step('owner-prices-then-back', async () => {
    await open('owner', COSTS, SIZES[0])
    await t.clickButton('90 วัน')
    await t.waitText('SC780004')
    await toggle(film)
    await waitFor(() => t.ev(() => !!document.querySelector('[data-cost-gap="film"] a')), 'ปุ่มไปใส่ราคา')
    await okLayout()
    await t.ev(() => document.querySelector('[data-cost-gap="film"] a').click())
    await t.waitText('ยังขาดราคา 1 รายการ')
    await t.waitText('ต้นทุนรวมของงาน')
    await spend(film, 'film', 250)
    await t.ev(() => history.back())
    await waitFor(() => t.ev(id => !!document.querySelector(`[data-cost-detail="${id}"]`), film), 'กลับมาที่งานเดิม')
    assert.equal(await t.ev(() => document.querySelector('[aria-label="ช่วงวัน"] [aria-pressed="true"]').textContent), '90 วัน')
    const text = await rowText(film)
    assert.match(text, /5,250 บาท/); assert.doesNotMatch(text, /ยังขาดราคา|อย่างน้อย/)
    assert.ok(await t.ev(id => { const b = document.querySelector(`[data-cost-job="${id}"]`).getBoundingClientRect(); return b.top >= 0 && b.top < innerHeight }, film), 'งานที่เปิดไว้ไม่อยู่ในจอ')
    return 'ใส่ราคาแล้วกดย้อนกลับ อยู่งานเดิม ช่วงเดิม ยอดใหม่'
  })

  await step('scopes', async () => {
    await open('manager', COSTS, SIZES[0])
    await t.waitText('SC780001')
    assert.ok(!(await shown()).includes('SC780004'), 'งานเสร็จ 40 วันก่อนต้องไม่อยู่ใน 30 วัน')
    await t.clickButton('กำลังผลิต')
    await t.waitText('SC780005')
    assert.deepEqual(await shown(), ['SC780005'])
    assert.equal(await t.ev(() => !!document.querySelector('[aria-label="ช่วงวัน"]')), false)
    await okLayout()
    await t.clickButton('ยกเลิก')
    await t.waitText('SC780006')
    assert.deepEqual(await shown(), ['SC780006'])
    await t.clickButton('การผลิต')
    await t.waitText('รายงานการผลิต')
    assert.equal(await t.ev(() => location.hash), '#/reports')
  })

  await step('sort-search', async () => {
    await open('manager', `${COSTS}&days=90`, SIZES[0])
    await t.waitText('SC780004')
    const sort = value => t.ev(v => {
      const s = document.querySelector('main select')
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, v)
      s.dispatchEvent(new Event('change', { bubbles: true }))
    }, value)
    await sort('gaps')
    await waitFor(async () => (await shown())[0] === 'SC780003', 'งานที่ยังไม่มีข้อมูลขึ้นก่อน')
    await sort('piece')
    await waitFor(async () => (await shown())[0] === 'SC780002', 'ต่อชิ้นสูงสุดขึ้นก่อน')
    await t.fillInput('main input', 'รุ่น')
    await waitFor(async () => (await shown()).join() === 'SC780004', 'ผลค้นหา')
    await t.fillInput('main input', 'ไม่มีงานนี้')
    await t.waitText('ไม่พบงานที่ตรงกับ')
    await okLayout()
  })

  await step('typing-does-not-jump', async () => {
    const top = () => t.ev(() => Math.max(document.scrollingElement.scrollTop, ...[...document.querySelectorAll('main')].map(m => m.scrollTop)))
    const type = async text => { await t.fillInput('main input', text); await new Promise(r => setTimeout(r, 250)) }
    await open('manager', `${COSTS}&job=${empty}`, SIZES[0])
    await waitFor(() => t.ev(id => !!document.querySelector(`[data-cost-detail="${id}"]`), empty), 'งานจากลิงก์')
    await type('780001')
    const before = await top()
    await type('78')
    assert.ok(Math.abs(await top() - before) < 50, `จอกระโดดจาก ${before} ไป ${await top()}`)
  })

  await step('csv', async () => {
    await open('manager', `${COSTS}&days=90`, SIZES[0])
    await t.waitText('SC780004')
    await t.ev(() => {
      window.__csv = []
      const make = URL.createObjectURL.bind(URL)
      let blob
      URL.createObjectURL = b => { blob = b; return make(b) }
      HTMLAnchorElement.prototype.click = function () { window.__csv.push({ name: this.download, blob }) }
    })
    await t.clickButton('สรุป 1 งานต่อแถว')
    await t.clickButton('ทุกรายการแยกแถว')
    const files = await t.ev(async () => Promise.all(window.__csv.map(async f => ({ name: f.name, text: await f.blob.text(), bom: [...new Uint8Array(await f.blob.slice(0, 3).arrayBuffer())] }))))
    assert.deepEqual(files.map(f => f.name), [`ค่าใช้จ่ายต่องาน_done_${day(-89)}_${day(0)}.csv`, `รายการค่าใช้จ่าย_done_${day(-89)}_${day(0)}.csv`])
    assert.deepEqual(files[0].bom, [0xef, 0xbb, 0xbf])
    assert.equal(files[0].text.trim().split('\r\n').length, 5)
    assert.match(files[0].text, /SC780004,'=ลูกค้าเก่า,"เสื้อรุ่น, ปี 69"/)
    assert.equal(files[1].text.trim().split('\r\n').length, 1 + 3 + 2 + 1)
    assert.match(files[1].text, /ตรวจว่าซ้ำไหม/)
  })

  await step('repeat-fixed-by-zero-price', async () => {
    await call('buyer', 'set_po_price', { p_line: poLine.id, p_price: 0 })
    await open('manager', `${COSTS}&job=${full}`, SIZES[0])
    await waitFor(() => t.ev(id => !!document.querySelector(`[data-cost-detail="${id}"]`), full), 'รายละเอียดจากลิงก์')
    const text = await rowText(full)
    assert.match(text, /900\.50 บาท/); assert.doesNotMatch(text, /ซ้ำ|อย่างน้อย|ยังขาดราคา/)
    await call('buyer', 'set_po_price', { p_line: poLine.id, p_price: 900 })
    return 'งานเสร็จแล้วก็แก้ราคาในใบเป็น 0 ได้'
  })

  await step('error-retry', async () => {
    await open('manager', COSTS, SIZES[0])
    await t.waitText('SC780001')
    await t.setOffline(true)
    await t.clickButton('7 วัน')
    await t.waitText('โหลดค่าใช้จ่ายไม่สำเร็จ')
    await okLayout()
    await t.screenshot('cost-report-error-375')
    await t.setOffline(false)
    await t.clickButton('ลองอีกครั้ง')
    await t.waitText('SC780001')
    tab.logs.length = 0
  })

  await step('refresh-on-return', async () => {
    await open('manager', COSTS, SIZES[0])
    await t.waitText('SC780001')
    const back = () => t.ev(() => document.dispatchEvent(new Event('visibilitychange')))
    await spend(empty, 'shipping', 42)
    await back()
    await waitFor(async () => /42 บาท/.test(await rowText(empty)), 'ยอดใหม่หลังกลับมาที่จอ')
    await t.setOffline(true)
    await back()
    await t.waitText('อัปเดตข้อมูลล่าสุดไม่สำเร็จ')
    assert.equal((await shown()).length, 3, 'รายการเดิมหายเมื่อเน็ตหลุด')
    await okLayout()
    await t.setOffline(false)
    await t.clickButton('ลองอีกครั้ง')
    await waitFor(() => t.ev(() => !document.body.innerText.includes('อัปเดตข้อมูลล่าสุดไม่สำเร็จ')), 'โหลดใหม่สำเร็จ')
    tab.logs.length = 0
  })

  await step('expenses-page-without-total', async () => {
    await tab.send('Network.enable')
    await tab.send('Network.setBlockedURLs', { urls: ['*rpc/job_costs*'] })
    try {
      await open('owner', `#/expenses?id=${full}`, SIZES[0])
      await t.waitText('โหลดต้นทุนรวมของงานไม่สำเร็จ')
      await t.waitText('300.50 บาท')
      await okLayout()
    } finally { await tab.send('Network.setBlockedURLs', { urls: [] }) }
    tab.logs.length = 0
    return 'ยังบันทึกค่าใช้จ่ายได้'
  })

  await step('empty', async () => {
    await sql(`update public.jobs set phase = 'cancelled' where phase not in ('done', 'cancelled')`)
    await open('manager', `${COSTS}&scope=active`, SIZES[0])
    await t.waitText('ไม่มีงานที่กำลังผลิต')
    await okLayout()
  })

  await step('other-roles', async () => {
    for (const role of ['admin1', 'prod1', 'sup1', 'buyer', 'qc', 'staff_single']) {
      await open(role, COSTS, SIZES[0])
      await waitFor(() => t.ev(() => !!document.querySelector('main') && !document.body.innerText.includes('กำลังโหลด')), role)
      if (['admin1', 'prod1', 'sup1'].includes(role)) await t.waitText('รายงานการผลิต')
      const text = await t.ev(() => document.body.innerText)
      assert.ok(!/ค่าใช้จ่ายต่องาน|1,800\.50/.test(text), `${role} เห็นรายงานค่าใช้จ่าย`)
      const r = await client.rpc(role, 'job_costs', { p_job: full })
      assert.equal(r.ok, false, `${role} เรียกยอดจากฐานข้อมูลได้`)
    }
    for (const role of ['admin1', 'buyer']) {
      await open(role, `#/expenses?id=${full}`, SIZES[0])
      await t.waitText('300.50 บาท')
      assert.equal(await t.ev(() => !!document.querySelector('[data-cost-total]')), false, `${role} เห็นต้นทุนรวม`)
    }
  })
} finally {
  await chrome.close()
  await stack.close?.()
}
const failed = results.filter(r => !r).length
console.log(failed ? `ไม่ผ่าน ${failed}` : `ผ่านทั้งหมด ${results.length}`)
process.exit(failed ? 1 : 0)
