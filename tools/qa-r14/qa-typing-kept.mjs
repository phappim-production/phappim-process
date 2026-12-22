// งานที่พิมพ์ค้างต้องไม่หาย: โหลดรุ่นใหม่เอง · แก้ต่อระหว่างบันทึก · ปิดกล่องระหว่างบันทึก · ส่งซ้ำตอนเน็ตหลุด · รับทราบเกิน 1,000 แถว
import assert from 'node:assert/strict'
import { startLocalStack } from './server.mjs'
import { openChrome } from './chrome.mjs'

const stack = await startLocalStack()
if (!/^http:\/\/127\.0\.0\.1:/.test(stack.origin)) throw new Error('ต้องเป็นระบบในเครื่องเท่านั้น')
const chrome = await openChrome({ origin: stack.origin, filesOrigin: stack.filesOrigin })
const h = chrome.wrap(chrome.main)
const results = []
const sql = async (q, params = []) => {
  const r = await (await fetch(stack.origin + '/__qa/sql', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sql: q, params }) })).json()
  if (r.message) throw new Error(r.message)
  return r.rows
}
const wait = async (what, fn, arg) => { for (let i = 0; i < 60; i++) { const v = await h.ev(fn, arg); if (v) return v; await new Promise(r => setTimeout(r, 150)) } throw new Error('รอไม่ทัน: ' + what) }
const only = process.env.QA_ONLY ? new RegExp(process.env.QA_ONLY) : null
async function step(id, fn) {
  if (only && !only.test(id)) return
  const logs = () => chrome.main.logs.filter(e => !String(e.text ?? '').startsWith("Blocked attempt to show a 'beforeunload'"))
  const before = logs().length
  try {
    const note = await fn()
    const errs = logs().slice(before)
    if (errs.length) throw new Error('console: ' + JSON.stringify(errs).slice(0, 400))
    results.push(true)
    console.log(`PASS ${id} ${note ?? ''}`)
  } catch (e) {
    results.push(false)
    console.log(`FAIL ${id} · ${String(e?.message ?? e).replace(/\s+/g, ' ').slice(0, 300)}`)
  }
}
// เงื่อนไขเดียวกับ AppUpdate: ออกจากช่องแล้ว ไม่มีกล่อง ไม่มีป้ายงานค้าง = โหลดรุ่นใหม่เองได้
const wouldReload = () => h.ev(() => { document.activeElement?.blur?.(); return !document.querySelector('[role=dialog], dialog[open], [data-unsaved]') })
// slow = ตอบช้า · lost = ฐานข้อมูลบันทึกแล้วแต่คำตอบหาย · refuse = ฐานข้อมูลปฏิเสธ
const network = (fn, mode, ms = 1200) => h.ev((name, how, delay) => {
  const real = window.fetch.bind(window)
  let used = false
  window.fetch = async (u, o) => {
    if (used || !String(u?.url ?? u).includes(`/rpc/${name}`)) return real(u, o)
    used = true
    if (how === 'refuse') { await new Promise(r => setTimeout(r, delay)); return new Response(JSON.stringify({ code: 'P0001', message: 'จำลองบันทึกไม่ผ่าน' }), { status: 400, headers: { 'content-type': 'application/json' } }) }
    const res = await real(u, o)
    if (how === 'lost') throw new TypeError('Failed to fetch')
    await new Promise(r => setTimeout(r, delay))
    return res
  }
}, fn, mode, ms)
const NOTE = 'input[placeholder="เช่น ตัดผ้าสีดำก่อน"]'

try {
  await fetch(stack.origin + '/__qa/reset', { method: 'POST' })
  await sql('update public.production_settings set materials_check = false')
  const accounts = await (await fetch(stack.origin + '/__qa/accounts')).json()
  const id = key => accounts.find(a => a.key === key).id
  const as = async (key, call, args = []) => (await sql(`with c as materialized (select set_config('request.jwt.claim.sub', $1, false) x) select ${call} as r from c`, [id(key), ...args]))[0].r
  const receive = (no, route = 'cut_only') => as('admin1', `public.receive_job(p_confirmation_no => $2, p_customer_name => 'ร้านทดสอบ', p_job_name => 'เสื้อทีม', p_product_type_code => 'tshirt',
    p_qty => 60, p_unit => 'ตัว', p_due_date => (current_date + 20), p_route_code => $3, p_confirmation_pdf_path => null, p_spare_qty => 0, p_confirmation_rev => 0, p_spec => '{}'::jsonb, p_needs_sample => false)`, [no, route])
  const at = (job, station, status) => sql(`update public.jobs set phase = 'production', station_status = $3, station_seq = (select seq from public.route_stations r where r.route_code = jobs.route_code and r.station_code = $2 limit 1),
    station_started_at = case when $3 = 'queued' then null else now() end, stage_entered_at = now(), first_piece_ok = true, cut_counted_at = now() where id = $1`, [job, station, status])
  const cut = await receive('SC-T1'), other = await receive('SC-T2'), gone = await receive('SC-T3')
  const sew = await receive('SC-T4', 'normal'), sew2 = await receive('SC-T5', 'normal')
  for (const j of [cut, other, gone]) await at(j, 'cut', 'queued')
  for (const j of [sew, sew2]) { await at(j, 'sew', 'queued'); await as('prod1', 'public.start_sewing($2::uuid)', [j]) }
  const pieces = [{ key: 'front', th: 'หน้า', per: 1, fabric: 'main' }]
  const size = s => ({ id: s, w: 150, h: 78, shapes: [{ piece: 'front', d: 'M0 0L10 0L10 10Z', box: [0, 0, 10, 10] }] })
  await as('prod1', `public.save_pattern(null, 0, 'เสื้อทดสอบ', 'tshirt', null, $2::jsonb)`, [JSON.stringify({ pieces, sizes: ['S', 'M', 'L'].map(size) })])

  const openIssue = async job => { await h.goto('prod1', `#/cut-order?id=${job}`, 1440); await h.waitText('ออกใบสั่งตัด ฉบับที่ 1') }
  await step('reload-cut-order', async () => {
    await openIssue(cut)
    assert.equal(await wouldReload(), true, 'ยังไม่พิมพ์อะไรต้องโหลดรุ่นใหม่ได้')
    await h.fillInput('input[aria-label="จำนวนไซซ์ M"]', '40')
    assert.equal(await wouldReload(), false, 'กรอกจำนวนแล้ว แต่ยังโหลดรุ่นใหม่ทับได้')
  })
  await step('reload-pattern', async () => {
    await h.goto('prod1', '#/patterns', 1440)
    await h.clickButton('แก้ชื่อ / ชิ้น')
    await h.waitText('แก้แพทเทิร์น')
    await h.fillInput('main input[maxlength], input[maxlength]', 'ชื่อที่แก้ค้าง')
    assert.equal(await wouldReload(), false, 'แก้แพทเทิร์นค้าง แต่ยังโหลดรุ่นใหม่ทับได้')
  })
  const openStandard = async () => { await h.goto('admin1', '#/placement', 1440); await h.waitText('ตารางไซซ์เสื้อ') }
  await step('reload-standard', async () => {
    await openStandard()
    assert.equal(await wouldReload(), true)
    await h.fillInput('input[aria-label="chest M"]', '55')
    assert.equal(await wouldReload(), false, 'แก้มาตรฐานค้าง แต่ยังโหลดรุ่นใหม่ทับได้')
  })
  const openPlacement = async () => { await h.goto('admin1', `#/placement?id=${cut}`, 1440); await h.waitText('บันทึกผัง') }
  const addSpot = label => h.ev(text => { const b = [...document.querySelectorAll('button')].find(x => x.textContent.replace('+', '').trim() === text && !x.disabled); b?.click(); return !!b }, label)
  await step('reload-placement', async () => {
    await openPlacement()
    assert.equal(await addSpot('อกซ้าย'), true, 'หาปุ่มเพิ่มตำแหน่งไม่พบ')
    assert.equal(await wouldReload(), false, 'วางโลโก้ค้าง แต่ยังโหลดรุ่นใหม่ทับได้')
  })
  await step('reload-station-note', async () => {
    await at(gone, 'cut', 'doing')
    await h.goto('staff_single', '#/board', 375)
    await h.waitText('SC-T3')
    await h.ev(() => [...document.querySelectorAll('button')].find(b => /ไม่พักงาน/.test(b.textContent)).click())
    await h.fillInput('textarea', 'ผ้ามีรอย')
    assert.equal(await wouldReload(), false, 'พิมพ์คอมเมนต์ค้าง แต่ยังโหลดรุ่นใหม่ทับได้')
    await at(gone, 'cut', 'queued')
  })
  await step('edit-placement-while-saving', async () => {
    await openPlacement()
    await addSpot('อกซ้าย')
    await network('save_job_placement', 'slow')
    await h.clickButton(/^บันทึกผัง/)
    await new Promise(r => setTimeout(r, 300))
    const added = await addSpot('อกขวา')
    await h.waitText('บันทึกผังแล้ว')
    const [{ n }] = await sql(`select jsonb_array_length(data->'placements') as n from public.job_placements where job_id = $1`, [cut]).catch(async () => [{ n: null, cols: await sql(`select column_name from information_schema.columns where table_name = 'job_placements'`) }])
    const saveable = await h.ev(() => [...document.querySelectorAll('button')].some(b => /^บันทึกผัง/.test(b.textContent.trim()) && !b.disabled))
    assert.ok(!added || saveable, `เพิ่มจุดที่ 2 ระหว่างบันทึก (ในฐานข้อมูลมี ${n} จุด) แต่หน้าจอบอกว่าบันทึกครบแล้ว`)
  })
  await step('edit-standard-while-saving', async () => {
    await openStandard()
    await h.fillInput('input[aria-label="chest M"]', '55')
    await network('save_placement_standard', 'slow')
    await h.clickButton('บันทึกเป็นมาตรฐานโรงงาน')
    await new Promise(r => setTimeout(r, 300))
    const typed = await h.ev(() => {
      const el = document.querySelector('input[aria-label="chest L"]')
      if (el.matches(':disabled')) return false
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, '66'); el.dispatchEvent(new Event('input', { bubbles: true })); return true
    })
    await new Promise(r => setTimeout(r, 2600))
    const now = await h.ev(() => document.querySelector('input[aria-label="chest L"]').value)
    assert.ok(!typed || now === '66', `พิมพ์ 66 ระหว่างบันทึก แล้วกลับเป็น ${now}`)
    await h.waitText('บันทึกมาตรฐานโรงงานแล้ว')
  })
  await step('save-standard-keeps-placement', async () => {
    await openPlacement()
    await addSpot('อกซ้าย')
    if (await h.ev(() => [...document.querySelectorAll('button')].some(b => /^บันทึกผัง/.test(b.textContent.trim()) && !b.disabled))) { await h.clickButton(/^บันทึกผัง/); await h.waitText('บันทึกผังแล้ว') }
    await addSpot('เต็มแผ่นหลัง')
    const spots = () => h.ev(() => document.querySelectorAll('button[aria-pressed]').length)
    const before = await spots()
    await h.ev(() => [...document.querySelectorAll('[role=tab]')].find(b => b.textContent === 'มาตรฐาน').click())
    await h.fillInput('input[aria-label="chest S"]', '51')
    await h.clickButton('บันทึกเป็นมาตรฐานโรงงาน')
    await new Promise(r => setTimeout(r, 1500))
    await h.ev(() => [...document.querySelectorAll('[role=tab]')].find(b => b.textContent === 'ผังวาง').click())
    await new Promise(r => setTimeout(r, 300))
    assert.equal(await spots(), before, 'จุดที่วางค้างไว้หายหลังบันทึกมาตรฐาน')
  })
  const openSewing = async () => { await h.goto('prod1', '#/sewing', 1440); await h.waitText('SC-T4') }
  const sewButton = (no, label) => h.ev((n, l) => { const li = [...document.querySelectorAll('li')].find(x => x.querySelector('b')?.textContent === n && x.textContent.includes(l)); [...li.querySelectorAll('button')].find(b => b.textContent.trim() === l).click() }, no, label)
  await step('close-sewing-while-saving', async () => {
    await openSewing()
    await sewButton('SC-T4', 'รายงานปัญหา')
    await h.fillInput('[role=dialog] textarea', 'ด้ายขาด')
    await network('report_sewing_issue', 'refuse')
    await h.clickButton('บันทึกรายงาน')
    await new Promise(r => setTimeout(r, 200))
    await h.ev(() => document.querySelector('[role=dialog]').parentElement.click())
    await new Promise(r => setTimeout(r, 1600))
    assert.ok((await h.ev(() => document.body.innerText)).includes('จำลองบันทึกไม่ผ่าน'), 'บันทึกไม่ผ่านแต่ไม่มีข้อความบอก')
  })
  await step('late-save-keeps-other-dialog', async () => {
    await openSewing()
    await sewButton('SC-T4', 'รายงานปัญหา')
    await h.fillInput('[role=dialog] textarea', 'ด้ายขาด')
    await network('report_sewing_issue', 'slow')
    await h.clickButton('บันทึกรายงาน')
    await new Promise(r => setTimeout(r, 200))
    await h.ev(() => document.querySelector('[role=dialog]').parentElement.click())
    await new Promise(r => setTimeout(r, 200))
    const free = await h.ev(() => !document.querySelector('[role=dialog]'))
    if (!free) return 'กล่องปิดไม่ได้ระหว่างบันทึก'
    await sewButton('SC-T5', 'รายงานปัญหา')
    await h.fillInput('[role=dialog] textarea', 'กำลังพิมพ์งานอื่น')
    await new Promise(r => setTimeout(r, 2500))
    assert.equal(await h.ev(() => document.querySelector('[role=dialog] textarea')?.value ?? null), 'กำลังพิมพ์งานอื่น', 'กล่องของงานอื่นถูกปิดเอง')
  })
  await step('cut-order-lost-reply', async () => {
    await openIssue(other)
    await h.fillInput('input[aria-label="จำนวนไซซ์ M"]', '40')
    await network('issue_cut_order', 'lost')
    await h.clickButton(/^ออกใบสั่งตัด ·/)
    await wait('ข้อความเน็ตหลุด', () => !!document.querySelector('p[role=alert].text-danger'))
    await h.clickButton(/^ออกใบสั่งตัด ·/)
    await h.waitText('พิมพ์ใบสั่งตัด')
    const [{ n }] = await sql('select count(*)::int as n from public.job_cut_orders where job_id = $1', [other])
    assert.equal(n, 1, `กดซ้ำหลังเน็ตหลุดได้ใบสั่งตัด ${n} ใบ`)
  })
  await step('acks-over-1000', async () => {
    await sql(`insert into public.manager_acks (kind, ref_id, job_id, at) select 'queue_event', 900000 + g, $1, now() - interval '60 days' from generate_series(1, 1000) g`, [cut])
    await as('prod1', 'public.start_in_queue($2::uuid, $3)', [other, 'ลูกค้าเร่ง'])
    const [{ id: event }] = await sql(`select id from public.events where type = 'queue_skip' order by id desc limit 1`)
    await as('manager', `public.ack_review('queue_event', $2::bigint)`, [event])
    await h.goto('manager', '#/board', 1440)
    await h.ev(() => {
      const real = window.fetch.bind(window)
      window.fetch = async (u, o) => {
        const res = await real(u, o)
        if (!String(u?.url ?? u).includes('/rest/v1/manager_acks')) return res
        return new Response(JSON.stringify((await res.json()).slice(0, 1000)), { status: 200, headers: { 'content-type': 'application/json' } })
      }
      location.hash = '#/reviews'
    })
    await h.waitText('รายงานเกินเวลาผลิต')
    const open = await h.ev(() => [...document.querySelectorAll('button')].filter(b => b.textContent.trim() === 'รับทราบ').length)
    assert.equal(open, 0, 'รายการที่รับทราบแล้วกลับมาให้กดอีก')
  })
  const draftNo = 'SC-DRAFT1'
  await step('receive-back-to-blank', async () => {
    await as('admin1', 'public.save_confirmation_draft($2::jsonb)', [JSON.stringify({ app: 'phappim-confirm', v: 1, product: 'tshirt', h: { doc_no: draftNo, customer: 'ร้านใบร่าง' }, p: { tshirt: { sizes: [{ label: 'ดำ', q: { M: 10 } }] } }, summary: { qty: 10 } })])
    await h.goto('admin1', '#/', 1440)
    await h.clickButton('รับงานใหม่')
    await h.waitText('เลือกใบยืนยัน (')
    const pick = blank => h.ev(b => {
      const s = document.querySelector('[role=dialog] select')
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, b ? '' : [...s.options].at(-1).value)
      s.dispatchEvent(new Event('change', { bubbles: true }))
    }, blank)
    const no = () => h.ev(() => { const i = document.querySelector('[data-receive-field=no] input'); return { value: i.value, locked: i.disabled } })
    await pick(false)
    assert.deepEqual(await no(), { value: draftNo, locked: true })
    await pick(true)
    assert.deepEqual(await no(), { value: '', locked: false }, 'กลับไปไม่เลือกใบแล้ว ข้อมูลใบเดิมยังค้างและแก้เลขใบได้')
  })
  await step('report-when-job-leaves', async () => {
    await h.goto('staff_single', '#/report', 1440)
    await h.waitText('SC-T3')
    await h.ev(() => [...document.querySelectorAll('li')].find(x => x.querySelector('b')?.textContent === 'SC-T3').querySelector('button:not([aria-label])').click())
    await h.fillInput('main input, input[placeholder]', 'ผ้าไม่พอ')
    const reload = await wouldReload()
    await as('manager', `public.cancel_job($2::uuid, 'ลูกค้ายกเลิก')`, [gone])
    await h.ev(() => { window.dispatchEvent(new Event('online')) })
    await wait('งานหายจากรายการ', () => { return ![...document.querySelectorAll('li b')].some(b => b.textContent === 'SC-T3') })
    const stuck = await h.ev(() => [...document.querySelectorAll('li button:not([aria-label])')].filter(b => b.disabled).length)
    assert.equal(stuck, 0, `ปุ่มรายงานปัญหาของงานอื่นกดไม่ได้ ${stuck} ปุ่ม`)
    assert.equal(reload, false, 'พิมพ์ปัญหาค้าง แต่ยังโหลดรุ่นใหม่ทับได้')
  })
} finally {
  await chrome.close()
  await stack.close?.()
}
console.log(`${results.filter(Boolean).length}/${results.length} ข้อผ่าน`)
process.exit(results.every(Boolean) && results.length ? 0 : 1)
