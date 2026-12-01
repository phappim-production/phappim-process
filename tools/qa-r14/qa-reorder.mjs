// สั่งซ้ำ: งานเดิม (มีรูปม็อคอัพ + จุดกำกับ) → "สั่งซ้ำจากใบนี้" → ฟอร์มใบใหม่ → บันทึกเข้าระบบ → รับงานเลือกเส้นทางเดิมไว้ให้ → งานใหม่เริ่มที่รอผลิต · ระบบจำลองในเครื่องเท่านั้น
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { startLocalStack } from './server.mjs'
import { openChrome, waitFor } from './chrome.mjs'
import { createFixtures } from './fixtures.mjs'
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
const catchAlerts = () => tab.ev(() => { window.__alerts = []; window.alert = m => window.__alerts.push(String(m)); window.confirm = () => true; window.open = () => null })

async function fillTshirt(no) {
  await t.goto('admin1', '', 1440, '/confirmation')
  await t.waitText('ใบยืนยันการผลิต')
  await t.ev(() => { if (document.body.classList.contains('preview')) togglePreview(false); state = fresh(); state.pickOpen = false; renderForm() })
  for (const [k, v] of [['doc_no', no], ['issue_date', '2099-01-01'], ['admin', 'แอดมิน 1'], ['due_date', '2099-01-20'], ['customer', 'ร้านสั่งซ้ำจำลอง'], ['contact', 'คุณเอ'], ['phone', '0800000000'], ['job_name', 'เสื้อทีมรุ่นแรก']]) {
    await t.fillInput(`[data-s="h"][data-k="${k}"]`, v)
  }
  await t.ev(() => {
    const radio = (s, k, v) => document.querySelector(`input[type="radio"][data-s="${s}"][data-k="${k}"][value="${v}"]`)?.click()
    const check = (s, k, v) => { const el = document.querySelector(`input[type="checkbox"][data-s="${s}"][data-k="${k}"][value="${v}"]`); if (el && !el.checked) el.click() }
    radio('h', 'sample', 'ขึ้นตัวอย่าง (ลูกค้าจ่ายค่าตัวอย่าง)')
    radio('h', 'delivery', 'ลูกค้ารับเองที่โรงงาน')
    radio('p', 'fabric', 'ไมโครเรียบ'); check('p', 'fit', 'ทรงตรง (ชาย/ยูนิเซ็กส์)'); radio('p', 'neck', 'คอกลม'); radio('p', 'neck_fabric', 'ผ้าเดียวกับตัว')
    radio('p', 'sleeve', 'แขนสั้น'); radio('p', 'sleeve_end', 'ลาแขนปกติ'); check('p', 'size_sets', 'ไซซ์ผู้ใหญ่'); radio('p', 'size_chart', 'ตารางไซซ์มาตรฐานโรงงาน')
    check('p', 'print_method', 'ซับลิเมชั่น เฉพาะจุด'); radio('p', 'color_match', 'ตามไฟล์ (คลาดเคลื่อนได้ตามปกติของงานพิมพ์)'); radio('p', 'side_seam', 'โพ้งปกติ')
    radio('p', 'hem', 'ลา 1 เข็ม'); radio('p', 'thread', 'ตามสีผ้า'); radio('p', 'neck_label', 'ไม่มี'); radio('p', 'size_label', 'ไม่มี')
    radio('p', 'fold', 'พับแยกตัว'); radio('p', 'bag', 'แพ็ค 1/1 (ถุงแยกตัว)'); radio('p', 'outer_pack', 'ไม่มีแพ็คใหญ่')
  })
  await t.fillInput('[data-s="p"][data-k="fabric_color"]', 'ขาว')
  await t.fillInput('input[data-t="sizes"][data-r="0"][data-c="label"]', 'สีขาว')
  await t.fillInput('input[data-t="sizes"][data-r="0"][data-c="q:M"]', '40')
  await t.fillInput('[data-s="h"][data-k="sample_date"]', '2099-01-08')
  const hard = await t.ev(() => validate().filter(m => m.hard).map(m => m.label || m.id))
  assert.deepEqual(hard, [], 'ฟอร์มงานเดิมกรอกไม่ครบ')
  await catchAlerts()
  await t.clickButton('บันทึกเข้าระบบ')
  await t.waitText(`ส่งใบ ${no} แล้ว`)
  const payload = await t.ev(() => { const v = localStorage.getItem('pp142.confirmation.outbox'); localStorage.removeItem('pp142.confirmation.outbox'); return JSON.parse(v) })
  const { imgs: _i, sent_sig: _s, pickOpen: _p, mockups: _m, ...rest } = payload
  return rest
}

let oldId = null
let newId = null
try {
  const fixtures = await createFixtures(tab)
  await sql('update public.production_settings set materials_check = true')
  const png = await readFile(fixtures.paths.frontPng)
  const imgPath = 'SC-RO-1/front0001.png'
  await sql("insert into private.file_objects (kind, path, size, content_type) values ('mockups', $1, $2, 'image/png') on conflict do nothing", [imgPath, png.length])
  stack.r2Store.set(`mockups/${imgPath}`, { bytes: new Uint8Array(png), type: 'image/png' })

  const spec = { ...(await fillTshirt('SC-RO-1')), mockups: [{ name: 'ด้านหน้า', path: imgPath }], callouts: [{ img: 0, x: 0.4, y: 0.4, title: 'โลโก้อก', body: 'กว้าง 8 ซม.' }] }
  const got = await client.rpc('admin1', 'receive_job', {
    p_confirmation_no: 'SC-RO-1', p_customer_name: 'ร้านสั่งซ้ำจำลอง', p_job_name: 'เสื้อทีมรุ่นแรก', p_product_type_code: 'tshirt',
    p_qty: 40, p_unit: 'ตัว', p_due_date: '2099-01-20', p_route_code: 'print_dtf', p_confirmation_pdf_path: null,
    p_spare_qty: 0, p_confirmation_rev: 0, p_spec: spec, p_needs_sample: true,
  })
  assert.ok(got.ok, JSON.stringify(got.body))
  oldId = got.body
  const mk = await client.rpc('admin1', 'set_job_mockup', { p_job: oldId, p_path: imgPath })
  assert.ok(mk.ok, JSON.stringify(mk.body))
  const [before] = await sql('select spec, phase, route_code, mockup_path from public.jobs where id = $1', [oldId])

  await step('floor-has-no-reorder-button', async () => {
    await t.goto('prod1', `#/board?job=${oldId}`, 1440)
    await t.waitText('SC-RO-1')
    assert.equal(await t.ev(() => document.body.innerText.includes('สั่งซ้ำจากใบนี้')), false)
  })

  await step('admin-opens-reorder-in-form', async () => {
    await t.goto('admin1', `#/board?job=${oldId}`, 1440)
    await t.clickButton('สั่งซ้ำ (ลูกค้าสั่งงานเดิมอีกครั้ง)')
    await tab.ev(() => { window.open = () => null })
    await t.clickButton('สั่งซ้ำจากใบนี้', { exact: true })
    await waitFor(() => tab.ev(() => location.pathname.startsWith('/confirmation') && document.body.innerText.includes('ใบสั่งซ้ำจากงาน SC-RO-1')), 'ฟอร์มเปิดใบสั่งซ้ำ', 15000)
    await waitFor(() => tab.ev(() => !restoring && state.imgs.every(m => !!m.src)), 'ดึงรูปจากเครื่องคืน', 15000)
    const s = await t.ev(() => ({ h: state.h, reorder: state.reorder, imgs: state.imgs.map(m => ({ name: m.name, data: /^data:image\//.test(m.src), path: m.path ?? null })), callouts: state.callouts.length, revising: revising(), product: state.product }))
    assert.equal(s.h.doc_no, '')
    assert.equal(s.h.rev, '')
    assert.equal(s.h.due_date, '')
    assert.equal(s.h.sample, 'ไม่ขึ้นตัวอย่าง')
    assert.equal(s.h.customer, 'ร้านสั่งซ้ำจำลอง')
    assert.match(s.h.issue_date, /^\d{4}-\d{2}-\d{2}$/)
    assert.equal(s.revising, false)
    assert.deepEqual(s.reorder, { no: 'SC-RO-1', id: oldId, route: 'print_dtf', develop: false })
    assert.deepEqual(s.imgs, [{ name: 'ด้านหน้า', data: true, path: null }])
    assert.equal(s.callouts, 1)
    assert.equal(s.product, 'tshirt')
  })

  await step('form-refuses-old-number', async () => {
    await catchAlerts()
    await t.fillInput('[data-s="h"][data-k="doc_no"]', 'SC-RO-1')
    await t.fillInput('[data-s="h"][data-k="due_date"]', '2099-02-20')
    await t.clickButton('บันทึกเข้าระบบ')
    const alerts = await t.ev(() => window.__alerts)
    assert.match(alerts.at(-1) ?? '', /ใบสั่งซ้ำต้องใช้เลขที่ใบใหม่/)
    assert.equal(await t.ev(() => localStorage.getItem('pp142.confirmation.outbox')), null)
  })

  await step('form-saves-new-sheet', async () => {
    await t.fillInput('[data-s="h"][data-k="doc_no"]', 'SC-RO-2')
    await t.fillInput('input[data-t="sizes"][data-r="0"][data-c="q:M"]', '60')
    await waitFor(() => t.ev(() => !readingImgs && !restoring && state.imgs.every(m => !!m.src)), 'ย่อรูปในฟอร์ม')
    await t.clickButton('บันทึกเข้าระบบ')
    await t.waitText('ส่งใบ SC-RO-2 แล้ว')
  })

  await step('intake-preselects-old-route', async () => {
    await t.goto('admin1', '#/board?confirmation=save', 1440)
    await t.waitText('บันทึกใบยืนยัน SC-RO-2 เข้าระบบแล้ว', 15000)
    await t.clickButton('ส่งงานเข้าโรงงานเลย')
    await waitFor(() => t.ev(() => [...(document.querySelector('[role="dialog"]')?.querySelectorAll('input') ?? [])].some(i => i.value === 'SC-RO-2')), 'โหลดใบ SC-RO-2 ในรับงาน')
    const form = await t.ev(() => {
      const dlg = document.querySelector('[role="dialog"]')
      const route = [...dlg.querySelectorAll('select')].find(s => [...s.options].some(o => o.value === 'print_dtf'))
      const radios = [...dlg.querySelectorAll('input[name="needs-sample"]')].map(r => r.checked)
      return { route: route.value, disabled: route.disabled, radios, order: dlg.innerText.match(/ลำดับสถานี: [^\n]+/)?.[0] }
    })
    assert.equal(form.route, 'print_dtf')
    assert.equal(form.disabled, false)
    assert.deepEqual(form.radios, [false, false, true])
    await t.clickButton(/^รับงาน$/, { exact: true, inside: '[role="dialog"]' })
    await t.waitText('ส่งงาน SC-RO-2 เข้าโรงงานแล้ว', 15000)
    return form.order
  })

  await step('new-job-starts-fresh-old-job-untouched', async () => {
    const [n] = await sql("select id, phase, route_code, needs_sample, qty, mockup_path, spec from public.jobs where confirmation_no = 'SC-RO-2'")
    newId = n.id
    assert.equal(n.phase, 'materials')
    assert.equal(n.route_code, 'print_dtf')
    assert.equal(n.needs_sample, false)
    assert.equal(n.qty, 60)
    assert.deepEqual(n.spec.reorder, { no: 'SC-RO-1', id: oldId, route: 'print_dtf', develop: false })
    assert.match(n.mockup_path ?? '', /^SC-RO-2\//)
    assert.match(n.spec.mockups?.[0]?.path ?? '', /^SC-RO-2\//)
    assert.equal(n.spec.mockups[0].name, 'ด้านหน้า')
    assert.ok(stack.r2Store.has(`mockups/${n.spec.mockups[0].path}`), 'รูปใหม่อยู่ในที่เก็บไฟล์')
    assert.deepEqual(n.spec.callouts, spec.callouts)
    const sheets = await sql('select count(*)::int n from public.mockup_sheets where job_id = $1', [newId])
    assert.equal(sheets[0].n, 1, 'ร่างม็อคอัพกำกับสเปกจากจุดในใบ')
    assert.equal(await t.ev(() => document.body.innerText.includes('สร้างร่างม็อคอัพจากจุดในใบยืนยันไม่สำเร็จ')), false)
    const ev = await sql('select count(*)::int n from public.events where job_id = $1', [newId])
    assert.ok(ev[0].n >= 1)
    const [after] = await sql('select spec, phase, route_code, mockup_path from public.jobs where id = $1', [oldId])
    assert.deepEqual(after, before)
  })

  await step('links-both-ways', async () => {
    await t.goto('prod1', `#/board?job=${newId}`, 1440)
    await t.waitText('สั่งซ้ำจากงาน')
    const back = await t.ev(() => [...document.querySelectorAll('a')].find(a => a.textContent === 'SC-RO-1')?.getAttribute('href'))
    assert.equal(back, `#/board?job=${oldId}`)
    await t.goto('admin1', `#/board?job=${oldId}`, 1440)
    await t.waitText('ลูกค้าสั่งซ้ำแล้ว')
    const fwd = await t.ev(() => [...document.querySelectorAll('a')].find(a => a.textContent === 'SC-RO-2')?.getAttribute('href'))
    assert.equal(fwd, `#/board?job=${newId}`)
  })

  await step('develop-sample-passed-opens-production-sheet', async () => {
    const devSpec = { ...spec, h: { ...spec.h, doc_no: 'SC-DEV-1', sample: 'ขึ้นตัวอย่าง (งาน Develop · จบที่ตัวอย่าง ไม่ผลิตจริง)' }, mockups: [] }
    const got = await client.rpc('admin1', 'receive_job', {
      p_confirmation_no: 'SC-DEV-1', p_customer_name: 'ร้านสั่งซ้ำจำลอง', p_job_name: 'ตัวอย่างเสื้อทีม', p_product_type_code: 'tshirt',
      p_qty: 2, p_unit: 'ตัว', p_due_date: '2099-01-20', p_route_code: 'cut_only', p_confirmation_pdf_path: null,
      p_spare_qty: 0, p_confirmation_rev: 0, p_spec: devSpec, p_needs_sample: true, p_develop: true,
    })
    assert.ok(got.ok, JSON.stringify(got.body))
    const devId = got.body
    await sql("update public.jobs set phase = 'sample_review', station_seq = null, station_status = null where id = $1", [devId])
    await t.goto('admin1', `#/board?job=${devId}`, 1440)
    await t.waitText('บันทึกผลตัวอย่าง')
    assert.equal(await t.ev(() => document.body.innerText.includes('ตัวอย่างผ่านแล้ว · ลูกค้าจะผลิตจริงต่อ?')), false)
    assert.equal(await t.ev(() => document.body.innerText.includes('สั่งซ้ำ (ลูกค้าสั่งงานเดิมอีกครั้ง)')), false)
    const pass = await client.rpc('admin1', 'record_sample_result', { p_job: devId, p_pass: true, p_note: null })
    assert.ok(pass.ok, JSON.stringify(pass.body))
    const [done] = await sql('select phase, develop from public.jobs where id = $1', [devId])
    assert.deepEqual(done, { phase: 'done', develop: true })

    await t.goto('admin1', `#/board?job=${devId}`, 1440)
    await t.waitText('ตัวอย่างผ่านแล้ว · ลูกค้าจะผลิตจริงต่อ?')
    assert.equal(await t.ev(() => document.body.innerText.includes('สั่งซ้ำ (ลูกค้าสั่งงานเดิมอีกครั้ง)')), false)
    await tab.ev(() => { window.open = () => null })
    const other = chrome.wrap(await chrome.newTab({ isolated: true }))
    await other.goto('admin2', `#/board?job=${devId}`, 1440)
    await other.waitText('เปิดใบยืนยันผลิตจริงจากตัวอย่างนี้')
    assert.equal(await other.ev(() => document.body.innerText.includes('ไม่ต้องเปิดซ้ำ')), false)
    await tab.send('Page.bringToFront')
    await t.clickButton('เปิดใบยืนยันผลิตจริงจากตัวอย่างนี้', { exact: true })
    await waitFor(() => tab.ev(() => location.pathname.startsWith('/confirmation') && document.body.innerText.includes('ใบยืนยันผลิตจริงจากตัวอย่าง SC-DEV-1')), 'ฟอร์มเปิดใบยืนยันผลิตจริงจากตัวอย่าง', 15000)
    const s = await t.ev(() => ({ reorder: state.reorder, sample: state.h.sample }))
    assert.deepEqual(s.reorder, { no: 'SC-DEV-1', id: devId, route: 'cut_only', develop: true, qty: 2 })
    assert.equal(s.sample, 'ไม่ขึ้นตัวอย่าง')
    await catchAlerts()
    await t.fillInput('[data-s="h"][data-k="doc_no"]', 'SC-DEV-P')
    await t.fillInput('[data-s="h"][data-k="due_date"]', '2099-03-20')
    await t.fillInput('input[data-t="sizes"][data-r="0"][data-c="q:M"]', '300')
    await t.clickButton('บันทึกเข้าระบบ')
    await t.waitText('ส่งใบ SC-DEV-P แล้ว')

    await t.goto('admin1', '#/board?confirmation=save', 1440)
    await t.waitText('บันทึกใบยืนยัน SC-DEV-P เข้าระบบแล้ว', 15000)
    await t.clickButton('ส่งงานเข้าโรงงานเลย')
    await waitFor(() => t.ev(() => [...(document.querySelector('[role="dialog"]')?.querySelectorAll('input') ?? [])].some(i => i.value === 'SC-DEV-P')), 'โหลดใบ SC-DEV-P ในรับงาน')
    await other.ev(() => window.dispatchEvent(new Event('focus')))
    await other.waitText('ใบที่ยังไม่ส่งงานเข้า: SC-DEV-P')
    await other.waitText('เปิดใบยืนยันผลิตจริงอีกใบ (ลูกค้าสั่งเพิ่ม)')
    const form = await t.ev(() => {
      const dlg = document.querySelector('[role="dialog"]')
      const route = [...dlg.querySelectorAll('select')].find(x => [...x.options].some(o => o.value === 'cut_only'))
      return { route: route.value, radios: [...dlg.querySelectorAll('input[name="needs-sample"]')].map(r => r.checked) }
    })
    assert.deepEqual(form, { route: 'cut_only', radios: [false, false, true] })
    await t.clickButton(/^รับงาน$/, { exact: true, inside: '[role="dialog"]' })
    await t.waitText('ส่งงาน SC-DEV-P เข้าโรงงานแล้ว', 15000)
    const [p] = await sql("select id, phase, develop, needs_sample, qty from public.jobs where confirmation_no = 'SC-DEV-P'")
    assert.deepEqual({ phase: p.phase, develop: p.develop, needs_sample: p.needs_sample, qty: p.qty }, { phase: 'materials', develop: false, needs_sample: false, qty: 300 })
    const [still] = await sql('select phase, develop, qty from public.jobs where id = $1', [devId])
    assert.deepEqual(still, { phase: 'done', develop: true, qty: 2 })

    const [row] = await sql('select spec from public.jobs where id = $1', [p.id])
    const revSpec = { ...row.spec, h: { ...row.spec.h, rev: 1, address: 'ที่อยู่ใหม่' } }
    const rev = await client.rpc('admin1', 'revise_job_spec', {
      p_job: p.id, p_spec: revSpec, p_rev: 1, p_customer_name: 'ร้านสั่งซ้ำจำลอง', p_job_name: 'เสื้อทีมรุ่นแรก',
      p_qty: 300, p_spare_qty: 0, p_due_date: '2099-03-20', p_needs_sample: false, p_changes: ['ที่อยู่จัดส่ง'],
    })
    assert.ok(rev.ok, JSON.stringify(rev.body))
    const [afterRev] = await sql("select spec->'reorder' r, confirmation_rev from public.jobs where id = $1", [p.id])
    assert.equal(afterRev.confirmation_rev, 1)
    assert.equal(afterRev.r.id, devId)

    await t.goto('prod1', `#/board?job=${p.id}`, 1440)
    await t.waitText('ผลิตจริงจากตัวอย่าง')
    await t.goto('admin1', `#/board?job=${devId}`, 1440)
    await t.waitText('เปิดใบยืนยันผลิตจริงแล้ว')
    await t.waitText('เปิดใบยืนยันผลิตจริงจากตัวอย่างนี้แล้ว · ไม่ต้องเปิดซ้ำ')
    assert.equal(await t.ev(() => document.body.innerText.includes('ใบที่ยังไม่ส่งงานเข้า')), false)
    const fwd = await t.ev(() => [...document.querySelectorAll('a')].find(a => a.textContent === 'SC-DEV-P')?.getAttribute('href'))
    assert.equal(fwd, `#/board?job=${p.id}`)
    await t.goto('admin1', `#/board?job=${devId}`, 375)
    await t.waitText('ตัวอย่างผ่านแล้ว · ลูกค้าจะผลิตจริงต่อ?')
    await new Promise(r => setTimeout(r, 700))
    assert.ok(await t.ev(() => document.documentElement.scrollWidth <= window.innerWidth), '375px กว้างเกินจอ')
    await t.screenshot('develop-to-production-375')
  })

  await step('links-survive-cancel-and-number-reuse', async () => {
    const c = await client.rpc('manager', 'cancel_job', { p_job: oldId, p_reason: 'ทดสอบนำเลขกลับมาใช้' })
    assert.ok(c.ok, JSON.stringify(c.body))
    const reuse = await client.rpc('admin1', 'receive_job', {
      p_confirmation_no: 'SC-RO-1', p_customer_name: 'ลูกค้าอื่น', p_job_name: 'งานอื่น', p_product_type_code: 'tshirt',
      p_qty: 5, p_unit: 'ตัว', p_due_date: '2099-01-20', p_route_code: 'normal', p_confirmation_pdf_path: null,
      p_spare_qty: 0, p_confirmation_rev: 0, p_spec: {}, p_needs_sample: false,
    })
    assert.ok(reuse.ok, JSON.stringify(reuse.body))
    await t.goto('admin1', `#/board?job=${newId}`, 1440)
    await t.waitText('สั่งซ้ำจากงาน')
    const back = await t.ev(() => [...document.querySelectorAll('a')].find(a => a.textContent.startsWith('SC-RO-1'))?.getAttribute('href'))
    assert.equal(back, `#/board?job=${oldId}`)
    await t.goto('admin1', `#/board?job=${reuse.body}`, 1440)
    await t.waitText('ลูกค้าอื่น')
    await new Promise(r => setTimeout(r, 1200))
    assert.equal(await t.ev(() => document.body.innerText.includes('ลูกค้าสั่งซ้ำแล้ว')), false)
  })

  await step('drawer-fits-every-width', async () => {
    const out = []
    for (const w of [375, 768, 1440]) {
      await t.goto('admin1', `#/board?job=${newId}`, w)
      await t.waitText('สั่งซ้ำจากงาน')
      await new Promise(r => setTimeout(r, 700))
      const over = await t.ev(() => document.documentElement.scrollWidth - window.innerWidth)
      assert.ok(over <= 0, `${w}px กว้างเกิน ${over}px`)
      await t.screenshot(`reorder-drawer-${w}`)
      out.push(w)
    }
    return out.join('/')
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
