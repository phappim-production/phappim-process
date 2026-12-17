// รายงานงานเคลม: สรุป สถานี อาการ รายเดือน เงิน และคนที่เปิดไม่ได้ · ข้อมูลจำลองในเครื่องเท่านั้น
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
    await t.screenshot(`claim-report-fail-${id}`, { fullPage: true }).catch(() => {})
  }
}
const day = n => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() + n * 86_400_000))
const SIZES = [[375, 812], [768, 1024], [1440, 900]]
const PHONE = SIZES[0]
async function open(role, hash, [width, height] = PHONE, lang = 'th') {
  await t.goto(role, hash, width)
  if (await t.ev(() => localStorage.getItem('pp142-lang')) !== lang) {
    await t.ev(l => localStorage.setItem('pp142-lang', l), lang)
    await t.goto(role, hash, width)
  }
  await tab.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width <= 480 })
}
const text = sel => t.ev(s => (document.querySelector(s)?.innerText ?? '').replace(/\s+/g, ' '), sel)
const main = () => text('main')
async function okLayout() {
  await t.ev(() => Promise.allSettled(document.getAnimations().map(x => x.finished)))
  const m = await t.ev(() => ({
    over: document.documentElement.scrollWidth - innerWidth,
    wide: [...document.querySelectorAll('main *, [data-scroll="dashboard"] *, [role="dialog"] *')].filter(e => e.getClientRects().length && !e.closest('.overflow-x-auto, .overflow-auto, .sr-only') && e.getBoundingClientRect().right > innerWidth + 2).slice(0, 3).map(e => e.textContent.trim().slice(0, 40) || e.tagName),
    small: [...document.querySelectorAll('main button, main input:not([type=file]), main select, main a, main label[for]')].filter(b => b.getClientRects().length && b.getBoundingClientRect().height < 47.5).map(b => b.textContent || b.placeholder || b.tagName),
  }))
  assert.ok(m.over <= 1, `หน้าล้นด้านข้าง ${m.over}px`)
  assert.deepEqual(m.wide, [], 'มีของล้นจอ')
  assert.deepEqual(m.small, [], 'ปุ่มหรือช่องเตี้ยกว่า 48 px')
}
const receive = async (no, customer, name, qty, daysAgo, route = 'normal') => {
  const id = await call('admin1', 'receive_job', {
    p_confirmation_no: no, p_customer_name: customer, p_job_name: name, p_product_type_code: 'tshirt', p_qty: qty, p_unit: 'ตัว', p_due_date: day(20),
    p_route_code: route, p_confirmation_pdf_path: null, p_spare_qty: 0, p_confirmation_rev: 0, p_spec: {}, p_needs_sample: false,
  })
  if (daysAgo !== null) await sql("update public.jobs set phase = 'done', station_seq = null, station_status = null, finished_at = now() - make_interval(days => $2 + 1), delivered_at = now() - make_interval(days => $2) where id = $1", [id, daysAgo])
  return id
}
const PHOTO = 'claim-photos/reportsample.jpg'
const openClaim = async (job, over = {}) => Number(await call('admin1', 'open_claim', {
  p_job: job, p_reported_on: day(0), p_qty: 3, p_sizes: 'M 3', p_symptoms: ['peel'], p_detail: null, p_goods: 'here', p_photos: [PHOTO], ...over,
}))
const inspect = (id, over = {}) => call('qc', 'inspect_claim', { p_claim: id, p_received: 3, p_defective: 3, p_station: 'cut', p_finding: 'ตัดเบี้ยวที่ชายเสื้อ', p_advice: 'fix', p_photos: [], ...over })
const madeJob = async id => (await sql('select * from public.jobs where claim_id = $1 order by confirmation_no limit 1', [id]))[0]

const CLAIMS = '#/reports?tab=claims'
const decide = (id, decision, over = {}) => call('manager', 'decide_claim', { p_claim: id, p_decision: decision, p_station: decision === 'fix' ? 'sew' : null, p_promised: decision === 'reject' ? null : day(4), p_reason: 'ทดสอบ', ...over })
const spend = (job, category, amount) => call('buyer', 'add_job_expense', {
  p_job: job, p_category: category, p_amount: amount, p_spent_on: day(0), p_payee: 'บริษัทตัวอย่าง', p_note: null, p_run: null, p_material: null, p_request: crypto.randomUUID(),
})
const tiles = () => text('[aria-label="สรุปงานเคลม"]')
const card = title => t.ev(x => {
  const h = [...document.querySelectorAll('main h2, main h3')].find(e => e.textContent === x)
  let e = h
  while (e && !e.querySelector('ul, p.px-4')) e = e.parentElement
  return (e?.innerText ?? '').replace(/\s+/g, ' ')
}, title)

try {
  await fetch(stack.origin + '/__qa/reset', { method: 'POST' })
  await sql("update public.jobs set phase = 'cancelled', delivered_at = null where phase <> 'cancelled'")

  for (const size of SIZES) await step(`empty-${size[0]}`, async () => {
    await open('manager', CLAIMS, size)
    await t.waitText('ไม่มีงานเคลมในช่วงนี้')
    assert.match(await tiles(), /ใบเคลม 0/)
    assert.match(await tiles(), /—.*ไม่มีของที่ส่งในช่วงนี้/)
    await okLayout()
  })

  await client.seedMockJpg('mockups', PHOTO)
  const a = await receive('SC800101', 'ร้านตัวอย่างที่มีชื่อยาวมากสำหรับทดสอบการตัดบรรทัดบนมือถือ', 'เสื้อวิ่งการกุศลประจำปี', 200, 5)
  const b = await receive('SC800102', 'ลูกค้ารายที่สอง', 'เสื้อทีม', 100, 8)
  const old = await receive('SC800103', 'ลูกค้าเก่า', 'เสื้อรุ่น', 50, 75)
  const fixed = await openClaim(a, { p_symptoms: ['seam', 'stain'], p_qty: 4 })
  await inspect(fixed, { p_received: 4, p_station: 'sew' })
  await decide(fixed, 'fix')
  const fixJob = (await madeJob(fixed)).id
  await spend(fixJob, 'shipping', 120.5)
  const remade = await openClaim(b, { p_symptoms: ['peel'], p_qty: 6 })
  await inspect(remade, { p_received: 6, p_defective: 6, p_station: 'cut', p_advice: 'remake' })
  await decide(remade, 'remake')
  const cloth = Number(await call('admin1', 'add_job_material', { p_job: (await madeJob(remade)).id, p_name: 'ผ้าจูติ สีขาว', p_eta: new Date(Date.now() + 86_400_000).toISOString() }))
  await sql('update public.job_materials set checked_at = now() where id = $1', [cloth])
  await spend((await madeJob(remade)).id, 'labor', 900)
  const rejected = await openClaim(a, { p_qty: 1 })
  await inspect(rejected, { p_received: 1, p_defective: 0, p_station: null, p_advice: 'not_fault' })
  await decide(rejected, 'reject')
  await openClaim(a, { p_qty: 2, p_symptoms: ['color'] })
  const past = await openClaim(old, { p_qty: 5, p_reported_on: day(-70), p_symptoms: ['print'] })
  await inspect(past, { p_received: 5, p_defective: 5, p_station: 'cut' })
  await decide(past, 'fix', { p_station: 'cut' })

  for (const size of SIZES) await step(`report-${size[0]}`, async () => {
    await open('manager', `${CLAIMS}&days=30`, size)
    await t.waitText('SC800101-C1')
    const s = await tiles()
    assert.match(s, /ใบเคลม 4 รับ 2 · ไม่รับ 1 · ยังไม่ตัดสิน 1/)
    assert.match(s, /ชิ้นที่รับเคลม 9 แก้ของเดิม 3 · ผลิตใหม่ 6/)
    assert.match(s, /3\.7% 11 จาก 300 ชิ้นที่ส่งในช่วงนี้/)
    assert.match(s, /1,020\.50 อย่างน้อยเท่านี้ · 1 ใบยังขาดราคา/)
    assert.match(await card('สถานีต้นเหตุ'), /ตัดงาน 6 ชิ้น 1 ใบ · อย่างน้อย 900 บาท เย็บงาน 3 ชิ้น 1 ใบ · 120\.50 บาท/)
    assert.match(await card('อาการที่ลูกค้าแจ้ง'), /ลายลอก 6 ชิ้น.*ตะเข็บหลุด 3 ชิ้น.*เปื้อน \/ ขาด 3 ชิ้น/)
    assert.equal((await main()).includes('SC800103-C1'), false, 'ใบเมื่อ 70 วันก่อนต้องไม่อยู่ใน 30 วัน')
    assert.ok(await t.ev(() => { const b = [...document.querySelectorAll('[aria-label="รายงาน"] button')].at(-1).getBoundingClientRect(); return b.left >= 0 && b.right <= innerWidth - 8 }), 'แท็บสุดท้ายต้องเห็นเต็ม')
    await okLayout()
    await t.screenshot(`claim-report-${size[0]}`, { fullPage: true })
    await tab.send('Emulation.setDeviceMetricsOverride', { width: size[0], height: 2600, deviceScaleFactor: 1, mobile: size[0] <= 480 })
    await t.screenshot(`claim-report-tall-${size[0]}`)
  })

  await step('period-and-back', async () => {
    await open('owner', `${CLAIMS}&days=30`)
    await t.waitText('SC800101-C1')
    await t.clickButton('90 วัน')
    await t.waitText('SC800103-C1')
    assert.match(await tiles(), /ใบเคลม 5/)
    assert.match(await card('แต่ละเดือน'), /4 ใบ · 9 ชิ้น · อย่างน้อย 1,020\.50 บาท/)
    await t.ev(() => [...document.querySelectorAll('[data-claim-row="SC800101-C1"] a')].find(x => x.textContent === 'ดูใบเคลม').click())
    await t.waitText('รายละเอียดงานเคลม')
    await t.ev(() => history.back())
    await t.waitText('SC800103-C1')
    assert.equal(await t.ev(() => document.querySelector('[aria-label="ช่วงวัน"] [aria-pressed="true"]').textContent), '90 วัน')
    await t.ev(() => [...document.querySelectorAll('[data-claim-row="SC800101-C1"] a')].find(x => x.textContent.startsWith('ค่าใช้จ่าย')).click())
    await t.waitText('ต้นทุนรวมของงาน')
    await t.ev(() => history.back())
    await t.waitText('รายงานงานเคลม')
  })

  await step('tabs', async () => {
    await open('manager', CLAIMS)
    await t.clickButton('การผลิต')
    await t.waitText('รายงานการผลิต')
    await t.clickButton('เคลม', { inside: '[aria-label="รายงาน"]' })
    await t.waitText('รายงานงานเคลม')
    assert.match(await t.ev(() => location.hash), /tab=claims/)
  })

  await step('production-report-counts-apart', async () => {
    await sql("update public.jobs set phase = 'done', station_seq = null, station_status = null, finished_at = now() where id = $1", [fixJob])
    await open('manager', '#/reports', SIZES[2])
    await t.waitText('ไม่รวมงานเคลม 1 งาน (นับแยก)')
    await open('manager', '#/reports?tab=costs', SIZES[2])
    await t.waitText('เป็นงานเคลม 120.50 บาท')
    return 'รายงานเดิมบอกงานเคลมแยก'
  })

  await step('roles-blocked', async () => {
    for (const role of ['prod1', 'admin1', 'qc', 'buyer']) {
      await open(role, CLAIMS)
      await waitFor(() => t.ev(() => document.querySelector('main')?.innerText.trim().length > 0), role)
      assert.equal((await main()).includes('เงินที่เสียไป'), false, `${role} ไม่เห็นรายงานเงิน`)
      const r = await client.rpc(role, 'claim_report', { p_from: day(-30), p_to: day(0) })
      assert.equal(r.ok, false, `${role} เรียกข้อมูลไม่ได้`)
    }
  })
} finally {
  await chrome.close()
  await stack.close?.()
}
const failed = results.filter(x => !x).length
console.log(`ผ่าน ${results.length - failed} · ไม่ผ่าน ${failed}`)
process.exit(failed ? 1 : 0)
