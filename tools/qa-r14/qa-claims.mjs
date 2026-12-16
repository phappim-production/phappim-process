// งานเคลม: รับเคลม → QC ตรวจ → ผู้บริหารตัดสิน → สถานีแก้ → ส่งคืน · ไม่รับเคลม / ผลิตใหม่ / ยกเลิก · ไทย + พม่า · 375 / 768 / 1440 · ระบบจำลองในเครื่องเท่านั้น
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { startLocalStack } from './server.mjs'
import { openChrome, waitFor } from './chrome.mjs'
import { createClient } from '../qa-suite/lib/client.mjs'

const pic = name => fileURLToPath(new URL(`./demo-img/${name}`, import.meta.url))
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
    await t.screenshot(`claims-fail-${id}`, { fullPage: true }).catch(() => {})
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
const text = sel => t.ev(s => document.querySelector(s)?.innerText ?? '', sel)
const disabled = label => t.ev(l => { const b = [...document.querySelectorAll('button')].find(x => x.textContent.includes(l)); return b ? b.disabled : null }, label)
const clickLink = label => waitFor(() => t.ev(l => {
  const a = [...document.querySelectorAll('a')].find(x => x.getClientRects().length && x.textContent.includes(l))
  if (!a) return false
  a.scrollIntoView({ block: 'center' }); a.click(); return true
}, label), `ลิงก์ "${label}"`)
const photosShown = n => waitFor(() => t.ev(count => [...document.querySelectorAll('img[src*="claim-photos"]')].filter(i => i.complete && i.naturalWidth > 0).length >= count, n), `รูป ${n} รูปเปิดได้`)
const noThaiOnly = () => t.ev(() => [...document.querySelectorAll('main .tr-my, main [lang="my"]')].filter(e => /[ก-๛]/.test(e.textContent)).map(e => e.textContent.trim().slice(0, 60)))
const receive = async (no, customer, name, qty, daysAgo, route = 'normal') => {
  const id = await call('admin1', 'receive_job', {
    p_confirmation_no: no, p_customer_name: customer, p_job_name: name, p_product_type_code: 'tshirt', p_qty: qty, p_unit: 'ตัว', p_due_date: day(20),
    p_route_code: route, p_confirmation_pdf_path: null, p_spare_qty: 0, p_confirmation_rev: 0, p_spec: {}, p_needs_sample: false,
  })
  if (daysAgo !== null) await sql("update public.jobs set phase = 'done', station_seq = null, station_status = null, finished_at = now() - make_interval(days => $2 + 1), delivered_at = now() - make_interval(days => $2) where id = $1", [id, daysAgo])
  return id
}
const photo = async name => (await sql("select path from public.job_claim_photos order by id limit 1"))[0]?.path ?? name
const openClaim = async (job, over = {}) => Number(await call('admin1', 'open_claim', {
  p_job: job, p_reported_on: day(0), p_qty: 3, p_sizes: 'M 3', p_symptoms: ['peel'], p_detail: null, p_goods: 'here', p_photos: [await photo('claim-photos/x.jpg')], ...over,
}))
const inspect = (id, over = {}) => call('qc', 'inspect_claim', { p_claim: id, p_received: 3, p_defective: 3, p_station: 'cut', p_finding: 'ตัดเบี้ยวที่ชายเสื้อ', p_advice: 'fix', p_photos: [], ...over })
const row = async id => (await sql('select * from public.job_claims where id = $1', [id]))[0]
const madeJob = async id => (await sql('select * from public.jobs where claim_id = $1 order by confirmation_no limit 1', [id]))[0]

try {
  await fetch(stack.origin + '/__qa/reset', { method: 'POST' })
  await sql('update public.production_settings set materials_check = true')
  const a = await receive('SC790101', 'ร้านตัวอย่างเคลม', 'เสื้อวิ่งการกุศลประจำปี ชื่อยาวสำหรับทดสอบการตัดบรรทัด', 20, 3)
  const late = await receive('SC790102', 'ลูกค้าแจ้งช้า', 'เสื้อทีมฟุตบอล', 12, 12)
  await receive('SC790103', 'ลูกค้ายังไม่ได้ของ', 'เสื้อที่ยังไม่ส่ง', 5, null)

  for (const size of SIZES) await step(`empty-${size[0]}`, async () => {
    await open('admin1', '#/claims', size)
    await t.waitText('ไม่มีงานเคลมที่ยังไม่ปิด')
    await okLayout()
  })

  let first
  await step('receive-375', async () => {
    await open('admin1', '#/claims')
    await clickLink('รับเคลมใหม่')
    await t.waitText('ส่งล่าสุด')
    assert.equal(await t.ev(() => document.body.innerText.includes('SC790103')), false, 'งานที่ยังไม่ส่งต้องไม่ขึ้น')
    await t.fillInput('input[type="search"]', 'SC790101')
    await t.waitGone('SC790102')
    await t.clickButton(/SC790101/)
    await t.waitText('จะได้เลข SC790101-C1')
    assert.equal(await disabled('บันทึก ส่งให้ QC ตรวจ'), true)
    await okLayout()
    await t.fillInput('input[aria-label="จำนวนที่เคลม"]', '99')
    assert.equal(await t.ev(() => document.querySelector('input[aria-label="จำนวนที่เคลม"]').value), '20', 'ไม่เกินจำนวนงาน')
    await t.fillInput('input[aria-label="จำนวนที่เคลม"]', '4')
    await t.fillInput('input[placeholder^="เช่น M"]', 'M 2 · L 2')
    await t.clickButton('ตะเข็บหลุด')
    await t.clickButton('ของขาดจำนวน')
    assert.deepEqual(await t.ev(() => [...document.querySelectorAll('button[aria-pressed="true"]')].map(b => b.textContent)).then(l => l.filter(x => /ตะเข็บ|ของขาด/.test(x))), ['ของขาดจำนวน'], 'ของขาดจำนวนอยู่คู่อาการอื่นไม่ได้')
    await t.clickButton('ตะเข็บหลุด')
    await t.clickButton('ถึงโรงงานแล้ว')
    await t.uploadFiles('input[type=file]', [pic('mockup-back.jpg'), pic('mockup-front.png')])
    await waitFor(async () => (await disabled('บันทึก ส่งให้ QC ตรวจ')) === false, 'ปุ่มบันทึกกดได้')
    await okLayout()
    await t.screenshot('claims-receive-375', { fullPage: true })
    await t.clickButton('บันทึก ส่งให้ QC ตรวจ')
    await t.waitText('รายละเอียดงานเคลม', 15000)
    const [r] = await sql('select * from public.job_claims')
    first = Number(r.id)
    assert.deepEqual([r.claim_no, r.status, r.qty, r.sizes, r.symptoms, r.late], ['SC790101-C1', 'received', 4, 'M 2 · L 2', ['seam'], false])
    await photosShown(2)
    await okLayout()
    await t.screenshot('claims-opened-375', { fullPage: true })
  })

  await step('qc-inspect-my-375', async () => {
    await open('qc', '#/inbox', PHONE, 'my')
    await t.waitText('SC790101-C1')
    await t.ev(() => [...document.querySelectorAll('main button, main a')].find(b => b.textContent.includes('SC790101-C1')).click())
    await waitFor(() => t.ev(() => location.hash.startsWith('#/claims?id=')), 'เปิดใบเคลมจากกล่องจดหมาย')
    await t.waitText('ตรวจของที่ลูกค้าส่งคืน')
    await photosShown(2)
    await okLayout()
    assert.deepEqual(await noThaiOnly(), [], 'ข้อความพม่ามีไทยปน')
    await t.screenshot('claims-inspect-my-375', { fullPage: true })
    await open('qc', `#/claims?id=${first}`)
    await t.waitText('นับและตรวจ')
    assert.equal(await disabled('ส่งผลตรวจให้ผู้บริหาร'), true)
    await t.clickButton('ลดเสียจริง 1').catch(() => t.ev(() => document.querySelector('[aria-label="ลดเสียจริง 1"]').click()))
    await t.waitText('ไม่พบปัญหา 1 ตัว')
    await t.clickButton('แก้ของเดิมได้')
    await t.ev(() => [...document.querySelectorAll('[role="group"][aria-label="สถานีต้นเหตุ"] button')].find(b => b.textContent.includes('เย็บ')).click())
    await t.fillInput('input[placeholder^="เช่น ฝีเข็ม"]', 'ฝีเข็มห่าง ด้ายขาดใต้วงแขน')
    await t.uploadFiles('input[type=file]', [pic('mockup-back.jpg')])
    await okLayout()
    await t.screenshot('claims-inspect-375', { fullPage: true })
    await t.clickButton('ส่งผลตรวจให้ผู้บริหาร')
    await t.waitText('ให้ผู้บริหารแล้ว', 15000)
    const r = await row(first)
    assert.deepEqual([r.status, r.received_qty, r.defective_qty, r.source_station, r.advice], ['inspected', 4, 3, 'sew', 'fix'])
    await t.waitText('รอผู้บริหารตัดสิน')
  })

  await step('qc-edit-keeps-photos', async () => {
    const qcPhotos = async () => (await sql("select path from public.job_claim_photos where claim_id = $1 and kind = 'qc' order by id", [first])).map(p => p.path)
    const before = await qcPhotos()
    assert.equal(before.length, 1)
    await open('qc', `#/claims?id=${first}`)
    await t.clickButton('แก้ผลตรวจ')
    await t.waitText('นับและตรวจ')
    await waitFor(() => t.ev(() => (document.querySelector('button[aria-label="ไม่ใช้รูปที่ 1"]')?.parentElement.querySelector('img')?.naturalWidth ?? 0) > 0), 'รูปเดิมอยู่ในฟอร์ม')
    await okLayout()
    await t.screenshot('claims-inspect-edit-375', { fullPage: true })
    await t.clickButton('ส่งผลตรวจให้ผู้บริหาร')
    await t.waitText('ให้ผู้บริหารแล้ว', 15000)
    assert.deepEqual(await qcPhotos(), before, 'แก้ผลตรวจแล้วรูปเดิมต้องอยู่ครบ')
  })

  for (const size of SIZES) await step(`decide-screen-${size[0]}`, async () => {
    await open('manager', '#/reviews', size)
    await t.waitText('งานเคลมรอตัดสิน · 1')
    await okLayout()
    await clickLink('SC790101-C1')
    await t.waitText('จะทำอย่างไรกับ 3 ตัวนี้')
    await photosShown(3)
    await okLayout()
    await t.screenshot(`claims-decide-${size[0]}`, { fullPage: true })
  })

  await step('decide-fix', async () => {
    assert.equal(await disabled('ยืนยัน ส่งเข้าแก้'), true, 'ต้องใส่วันก่อน')
    await t.waitText('ใส่วันที่รับปากส่งคืนลูกค้า')
    await t.fillInput('input[type="date"]', day(4))
    await t.clickButton('ยืนยัน ส่งเข้าแก้')
    await t.waitText('ส่ง SC790101-C1 เข้าคิวสถานีเย็บงานแล้ว')
    const j = await madeJob(first)
    assert.deepEqual([j.confirmation_no, j.qty, j.phase, j.station_status, j.is_rework], ['SC790101-C1', 3, 'production', 'queued', true])
    assert.equal((await row(first)).promised_on.toISOString?.().slice(0, 10) ?? (await row(first)).promised_on, day(4))
  })

  for (const size of SIZES) await step(`board-card-${size[0]}`, async () => {
    const j = await madeJob(first)
    await open('prod1', '#/board', size)
    await t.waitText('SC790101-C1')
    await waitFor(() => t.ev(() => [...document.querySelectorAll('[data-scroll="dashboard"] .bg-ink')].some(x => x.textContent.includes('งานเคลม'))), 'ป้ายงานเคลมบนการ์ด')
    await okLayout()
    await t.screenshot(`claims-board-${size[0]}`)
    await open('prod1', `#/board?job=${j.id}`, size)
    await t.waitText('ใช้ใบยืนยันและม็อคอัพเดิม')
    const dialog = await text('[role="dialog"]')
    assert.match(dialog, /ต้องแก้: ตะเข็บหลุด[\s\S]*ฝีเข็มห่าง/)
    await photosShown(1)
    for (const no of ['สั่งซ้ำ', 'แก้ใบยืนยัน', 'แนบใบยืนยันที่ลูกค้าเซ็น', 'ลูกค้ายืนยันตัวอย่าง']) assert.ok(!dialog.includes(no), `งานเคลมต้องไม่มี "${no}"`)
    assert.match(await t.ev(() => [...document.querySelectorAll('[role="dialog"] a')].map(x => x.getAttribute('href')).join(' ')), new RegExp(`mockup\\?id=${a}`))
    await okLayout()
    await t.screenshot(`claims-drawer-${size[0]}`)
  })

  await step('label-shows-claim', async () => {
    const j = await madeJob(first)
    await open('admin1', `#/label?id=${j.id}`, SIZES[2])
    await t.waitText('SC790101-C1')
    await t.waitText('งานเคลม')
    await t.screenshot('claims-label')
  })

  await step('return-and-undo', async () => {
    const j = await madeJob(first)
    await sql("update public.jobs set phase = 'done', station_seq = null, station_status = null, is_rework = false, rework_qty = null, finished_at = now() where id = $1", [j.id])
    await open('admin1', `#/claims?id=${first}`)
    await t.waitText('ต้องส่งคืนทั้งหมด')
    assert.match(await text('main'), /แก้เสร็จ QC ผ่าน\s*3 ตัว[\s\S]*ไม่พบปัญหา\s*1 ตัว[\s\S]*4 ตัว/)
    await okLayout()
    await t.screenshot('claims-return-375', { fullPage: true })
    await t.fillInput('input[placeholder^="เช่น ลูกค้ามารับ"]', 'ลูกค้ามารับเอง')
    await t.clickButton('ส่งคืนลูกค้าแล้ว ปิดงานเคลม')
    await t.waitText('ปิดงานเคลมแล้ว')
    assert.equal((await row(first)).status, 'closed')
    await t.clickButton('บันทึกผิด · ยกเลิกการส่งคืน')
    await t.waitText('ใส่เหตุผลก่อนกดยืนยัน')
    await t.fillInput('input[placeholder^="เช่น กดผิดใบ"]', 'กดผิดใบ')
    await t.clickButton('ยืนยันยกเลิกการส่งคืน')
    await t.waitText('กลับเป็นรอส่งคืนแล้ว')
    assert.equal((await row(first)).status, 'decided')
    await t.clickButton('ส่งคืนลูกค้าแล้ว ปิดงานเคลม')
    await t.waitText('ปิดงานเคลมแล้ว')
    await open('admin1', '#/claims')
    await t.waitText('ไม่มีงานเคลมที่ยังไม่ปิด')
    await t.clickButton('ดูใบที่ปิดแล้ว 1 ใบ')
    await t.waitText('SC790101-C1')
    return 'ปิด · ย้อนกลับ · ปิดอีกครั้ง'
  })

  await step('original-job-lists-claims', async () => {
    await open('admin1', `#/board?job=${a}`)
    await waitFor(async () => /SC790101-C1/.test(await text('[role="dialog"]')), 'งานเดิมเห็นใบเคลม')
    await clickLink('รับเคลม')
    await t.waitText('จะได้เลข SC790101-C2')
    await t.waitText('เคลมไปแล้ว 3 ตัว')
    return 'เริ่มรับเคลมจากงานเดิมได้'
  })

  let cutFix
  await step('late-claim-needs-reason', async () => {
    cutFix = await openClaim(late)
    await inspect(cutFix)
    await open('manager', `#/claims?id=${cutFix}`)
    await t.waitText('เกิน 7 วัน · แจ้งหลังส่ง 12 วัน')
    await t.fillInput('input[type="date"]', day(1))
    await t.waitText('ลูกค้าแจ้งเกิน 7 วัน ใส่เหตุผลที่รับเคลม')
    await t.fillInput('main textarea', 'ลูกค้าประจำ และเราตัดผิดจริง')
    await t.clickButton('ยืนยัน ส่งเข้าแก้')
    await t.waitText('เข้าคิวสถานีตัดงานแล้ว')
  })

  await step('change-date-and-reduce', async () => {
    const j = await madeJob(cutFix)
    await open('admin1', `#/claims?id=${cutFix}`)
    await t.waitText('ผลตัดสิน')
    assert.equal(await disabled('เปลี่ยนวันรับปากส่งคืน'), null, 'แอดมินไม่เห็นปุ่มของผู้บริหาร')
    await open('manager', `#/claims?id=${cutFix}`)
    await t.clickButton('เปลี่ยนวันรับปากส่งคืน')
    await t.waitText('เลือกวันใหม่')
    await t.fillInput('input[type="date"]', day(3))
    await t.fillInput('input[placeholder^="เช่น ลูกค้าตกลงเลื่อน"]', 'ลูกค้าตกลงเลื่อน')
    await okLayout()
    await t.screenshot('claims-change-date-375', { fullPage: true })
    await t.clickButton('ยืนยันวันใหม่')
    await t.waitText('เปลี่ยนวันรับปากส่งคืน SC790102-C1 แล้ว')
    const [due] = await sql('select due_date::text d from public.jobs where id = $1', [j.id])
    assert.equal(due.d, day(3))
    await t.clickButton('ลดจำนวน SC790102-C1')
    await t.waitText('ทำต่อกี่ตัว')
    assert.equal(await disabled('ยืนยันลดจำนวน'), true)
    await t.fillInput('input[placeholder^="เช่น ผ้าขาด"]', 'ผ้าขาดซ่อมไม่ได้')
    await okLayout()
    await t.screenshot('claims-reduce-375', { fullPage: true })
    await t.clickButton('ยืนยันลดจำนวน')
    await t.waitText('ลดจำนวน SC790102-C1 เหลือ 2 ตัว แล้ว')
    await t.waitText('1 ตัว · รับเคลมใหม่จากงานเดิมได้')
    await t.waitText('ลดจำนวนงานเคลม SC790102-C1')
    assert.equal((await madeJob(cutFix)).qty, 2)
  })

  for (const lang of ['th', 'my']) await step(`cut-station-${lang}-375`, async () => {
    await open('staff_single', '#/board', PHONE, lang)
    await t.waitText('SC790102-C1')
    await waitFor(() => t.ev(() => !!document.querySelector('[data-claim-note]')), 'ข้อความสิ่งที่ต้องแก้')
    await photosShown(1)
    await okLayout()
    if (lang === 'my') assert.deepEqual(await noThaiOnly(), [], 'ข้อความพม่ามีไทยปน')
    await t.screenshot(`claims-station-${lang}-375`)
    await open('staff_single', `#/board?job=${(await madeJob(cutFix)).id}`, PHONE, lang)
    await waitFor(async () => /ตัดเบี้ยวที่ชายเสื้อ/.test(await text('[role="dialog"]')), 'รายละเอียดงานบอกสิ่งที่ QC พบ')
    assert.ok(!(await t.ev(() => [...document.querySelectorAll('[role="dialog"] a')].some(x => x.getAttribute('href').startsWith('#/claims')))), 'พนักงานตัดเปิดหน้าใบเคลมไม่ได้ จึงไม่มีลิงก์')
    await okLayout()
    await t.screenshot(`claims-station-drawer-${lang}-375`)
  })

  await step('cut-station-start-finish', async () => {
    const j = await madeJob(cutFix)
    await open('staff_single', `#/board?job=${j.id}`)
    await t.clickButton('เริ่มตัดงาน', { inside: '[role="dialog"]' })
    await waitFor(async () => { const [x] = await sql('select station_status from public.jobs where id = $1', [j.id]); return x.station_status === 'doing' }, 'เริ่มแก้แล้ว', 12000)
  })

  await step('qc-told-what-to-do-my-375', async () => {
    const j = await madeJob(cutFix)
    await sql("update public.jobs set station_seq = private.last_seq(route_code), station_status = 'doing' where id = $1", [j.id])
    await open('staff_qc', `#/board?job=${j.id}`, PHONE, 'my')
    await waitFor(() => t.ev(() => {
      const b = [...document.querySelectorAll('[role="dialog"] button')].find(x => x.textContent.includes('ส่งกลับแก้'))
      b?.click(); return !!b
    }), 'ปุ่มส่งกลับแก้')
    await t.waitText('แจ้งผู้บริหารให้ลดจำนวนที่ใบเคลม SC790102-C1')
    await okLayout()
    await t.screenshot('claims-qc-hint-my-375')
    await open('staff_qc', '#/board')
  })

  await step('reject-flow', async () => {
    const id = await openClaim(a, { p_qty: 2, p_sizes: null, p_goods: 'coming' })
    await open('qc', `#/claims?id=${id}`)
    await t.waitText('ลูกค้ากำลังส่งของมา')
    await inspect(id, { p_received: 2, p_defective: 0, p_station: null, p_advice: 'not_fault', p_finding: 'ไม่พบรอยหลุด' })
    await open('manager', `#/claims?id=${id}`)
    await t.waitText('QC ไม่พบของเสีย')
    assert.equal(await disabled('แก้ของเดิม'), true)
    await t.fillInput('main textarea', 'ของไม่เสีย')
    await okLayout()
    await t.screenshot('claims-reject-375', { fullPage: true })
    await t.clickButton('ยืนยัน ไม่รับเคลม')
    await t.waitText('บันทึกไม่รับเคลม')
    await open('admin1', `#/claims?id=${id}`)
    await t.waitText('ของลูกค้าที่ไม่รับเคลม')
    await t.clickButton('ส่งคืนลูกค้าแล้ว ปิดงานเคลม')
    await t.waitText('ปิดงานเคลมแล้ว')
    assert.equal(await madeJob(id), undefined)
  })

  await step('remake-from-photos', async () => {
    const id = await openClaim(a, { p_qty: 2, p_symptoms: ['short'], p_goods: 'none' })
    await open('staff_qc', `#/claims?id=${id}`)
    await t.waitText('ลูกค้าไม่ส่งของคืน · ตรวจจากรูป')
    await t.waitText('ไม่มีของให้แก้')
    await t.clickButton('แก้ไม่ได้ ต้องผลิตใหม่')
    await t.ev(() => document.querySelector('[role="group"][aria-label="สถานีต้นเหตุ"] button').click())
    await t.fillInput('input[placeholder^="เช่น ฝีเข็ม"]', 'นับจากรูปขาด 2 ตัว')
    await t.clickButton('ส่งผลตรวจให้ผู้บริหาร')
    await t.waitText('ให้ผู้บริหารแล้ว', 15000)
    await open('manager', `#/claims?id=${id}`)
    await t.waitText('จะทำอย่างไรกับ 2 ตัวนี้')
    assert.equal(await disabled('แก้ของเดิม'), true)
    await t.fillInput('input[type="date"]', day(6))
    await t.clickButton('ยืนยัน ส่งเข้าผลิตใหม่')
    await t.waitText('รอเช็ควัตถุดิบ')
    const j = await madeJob(id)
    assert.deepEqual([j.phase, j.qty, j.needs_sample], ['materials', 2, false])
    await open('admin1', `#/board?job=${j.id}`)
    await waitFor(async () => /งานเดิม SC790101/.test(await text('[role="dialog"]')), 'รายละเอียดงานผลิตใหม่')
    await t.screenshot('claims-remake-drawer-375')
    return 'พนักงานที่จับคู่ QC + Packing ตรวจได้'
  })

  await step('cancel-before-decide', async () => {
    const id = await openClaim(late, { p_qty: 1 })
    await open('admin1', `#/claims?id=${id}`)
    await t.clickButton('ยกเลิกใบเคลม')
    await t.fillInput('input[placeholder^="เช่น ลูกค้าแจ้งว่า"]', 'ลูกค้าไม่เคลมแล้ว')
    await t.clickButton('ยืนยันยกเลิกใบเคลม')
    await t.waitText('ยกเลิกแล้ว · ลูกค้าไม่เคลมแล้ว')
    assert.equal((await row(id)).status, 'cancelled')
  })

  for (const size of SIZES) await step(`list-${size[0]}`, async () => {
    const id = (await sql("select id from public.job_claims where claim_no = 'SC790102-C2'"))[0]
    if (!(await sql("select 1 from public.job_claims where status = 'received'")).length) await openClaim(late, { p_qty: 2, p_symptoms: ['color', 'stain', 'other'], p_detail: 'สีไม่ตรงและมีรอยเปื้อนที่อก' })
    assert.ok(id)
    await open('owner', '#/claims', size)
    await t.waitText('SC790102-C1')
    await okLayout()
    await t.screenshot(`claims-list-${size[0]}`, { fullPage: true })
    await t.fillInput('input[type="search"]', 'ไม่มีคำนี้')
    await t.waitText('ไม่พบงานเคลมตามคำค้นนี้')
  })

  await step('live-update', async () => {
    await open('admin1', '#/claims')
    await t.waitText('SC790102-C1')
    const id = await openClaim(a, { p_qty: 1 })
    const no = (await row(id)).claim_no
    await t.waitText(no, 8000)
    return `${no} ขึ้นเองโดยไม่ต้องโหลดใหม่`
  })

  await step('roles-blocked', async () => {
    for (const role of ['buyer', 'staff_single']) {
      await open(role, '#/claims')
      await waitFor(() => t.ev(() => !document.querySelector('a[href^="#/claims"]') && !document.body.innerText.includes('รับเคลมใหม่')), role)
      assert.ok(!(await text('body')).includes('SC790102-C2'), `${role} ไม่เห็นใบเคลม`)
    }
    for (const role of ['prod1', 'sup1']) {
      await open(role, '#/claims')
      await t.waitText('SC790102-C1')
      assert.equal(await t.ev(() => document.body.innerText.includes('รับเคลมใหม่')), false)
    }
  })
  await step('reports-ignore-claims', async () => {
    await sql("insert into public.issues (job_id, reason, opened_at, closed_at) values ($1, 'ปัญหาของงานเคลมเท่านั้น', now() - interval '1 hour', now()), ($2, 'ปัญหาของงานปกติ', now() - interval '1 hour', now())", [(await madeJob(cutFix)).id, late])
    await open('manager', '#/reports', SIZES[2])
    await t.waitText('ปัญหาของงานปกติ')
    assert.equal((await text('main')).includes('ปัญหาของงานเคลมเท่านั้น'), false, 'ปัญหาของงานเคลมต้องไม่อยู่ในรายงาน')
    const [n] = await sql("select count(*)::int n from public.jobs where claim_id is not null and phase = 'done'")
    assert.ok(n.n >= 1)
    assert.equal(await t.ev(() => document.querySelector('main').innerText.includes('-C1')), false)
  })
} finally {
  await chrome.close()
  await stack.close?.()
}
const failed = results.filter(x => !x).length
console.log(`ผ่าน ${results.length - failed} · ไม่ผ่าน ${failed}`)
process.exit(failed ? 1 : 0)
