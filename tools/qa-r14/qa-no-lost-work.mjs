// กันข้อมูลหาย: เปิดใบทับใบค้าง · เลขใบซ้ำต่างลูกค้า · อัปโหลดม็อคอัพไม่ผ่าน · เน็ตหลุดตอนกลับมาที่หน้า · ของที่สั่งของงานที่แบ่ง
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
const wait = async (what, fn, arg) => { for (let i = 0; i < 75; i++) { const v = await h.ev(fn, arg); if (v) return v; await new Promise(r => setTimeout(r, 200)) } throw new Error('รอไม่ทัน: ' + what) }
async function step(id, fn) {
  const before = chrome.main.logs.length
  try {
    const note = await fn()
    const errs = chrome.main.logs.slice(before)
    if (errs.length) throw new Error('console: ' + JSON.stringify(errs).slice(0, 400))
    results.push(true)
    console.log(`PASS ${id} ${note ?? ''}`)
  } catch (e) {
    results.push(false)
    console.log(`FAIL ${id} · ${e?.message ?? e}`)
  }
}
try {
  await fetch(stack.origin + '/__qa/reset', { method: 'POST' })
  const accounts = await (await fetch(stack.origin + '/__qa/accounts')).json()
  const admin = accounts.find(a => a.key === 'admin1').id
  const receive = async (no, customer, job, qty) => (await sql(`with c as materialized (select set_config('request.jwt.claim.sub', $1, false) x)
    select public.receive_job(p_confirmation_no => $2, p_customer_name => $3, p_job_name => $4, p_product_type_code => 'tshirt',
      p_qty => $5, p_unit => 'ตัว', p_due_date => (current_date + 20), p_route_code => 'normal', p_confirmation_pdf_path => null,
      p_spare_qty => 0, p_confirmation_rev => 0, p_spec => '{}'::jsonb, p_needs_sample => false) as id from c`, [admin, no, customer, job, qty]))[0].id

  const open = async (answer = true) => {
    await h.goto('admin1', '', 1440, '/confirmation')
    await h.ev(yes => { localStorage.removeItem(PREV); window.__asked = []; window.confirm = m => { window.__asked.push(m); return yes }; window.alert = m => { window.__alert = m }; window.open = () => ({}) }, answer)
  }
  const draft = (no, customer, extra = {}) => sql(`with c as materialized (select set_config('request.jwt.claim.sub', $1, false) x) select public.save_confirmation_draft($2::jsonb) as id from c`,
    [admin, JSON.stringify({ product: 'tshirt', h: { doc_no: no, customer }, p: {}, ...extra })])

  await step('dirty-form-same-number', async () => {
    const run = () => h.ev(() => {
      state = fresh(); state.product = 'tshirt'; state.h.doc_no = 'SC-R1'; state.h.customer = 'ลูกค้าจำลอง'; state.h.job_name = 'ชื่อเดิม'; rerender(); save()
      const saved = JSON.parse(JSON.stringify(persistable(state)))
      state.sent_sig = formSig(state); state.h.job_name = 'แก้แล้วยังไม่บันทึก'; save()
      localStorage.setItem(INBOX, JSON.stringify(saved)); takeInbox()
      return { asked: window.__asked.length, now: state.h.job_name, kept: keptForms()[0]?.form.h.job_name ?? null, button: !!document.querySelector('[data-act=restoreprev]') }
    })
    await open(false)
    assert.deepEqual(await run(), { asked: 1, now: 'แก้แล้วยังไม่บันทึก', kept: null, button: false })
    await open(true)
    assert.deepEqual(await run(), { asked: 1, now: 'ชื่อเดิม', kept: 'แก้แล้วยังไม่บันทึก', button: true })
    await h.ev(() => document.querySelector('[data-act=restoreprev]').click())
    assert.equal(await h.ev(() => state.h.job_name), 'แก้แล้วยังไม่บันทึก')
  })
  await step('dirty-form-without-number', async () => {
    await open()
    const got = await h.ev(() => {
      state = fresh(); state.product = 'tshirt'; state.h.job_name = 'ยังไม่มีเลขใบ'; rerender(); save()
      localStorage.setItem(INBOX, JSON.stringify({ product: 'tshirt', h: { doc_no: 'SC-R2', customer: 'ข' }, p: {} })); takeInbox()
      return { asked: window.__asked.length, no: state.h.doc_no, kept: keptForms()[0]?.form.h.job_name }
    })
    assert.deepEqual(got, { asked: 1, no: 'SC-R2', kept: 'ยังไม่มีเลขใบ' })
  })
  await step('clean-form-opens-without-asking', async () => {
    await open()
    const got = await h.ev(() => {
      const send = no => { localStorage.setItem(INBOX, JSON.stringify({ product: 'tshirt', h: { doc_no: no, customer: 'ข' }, p: {} })); takeInbox() }
      state = fresh(); rerender(); save(); send('SC-R3'); send('SC-R3'); send('SC-R4')
      return { asked: window.__asked.length, no: state.h.doc_no, kept: keptForms()[0]?.form ?? null }
    })
    assert.deepEqual(got, { asked: 0, no: 'SC-R4', kept: null })
  })
  await step('unconfirmed-save-is-kept', async () => {
    await open()
    const got = await h.ev(() => {
      state = fresh(); state.product = 'tshirt'; state.h.doc_no = 'SC-R5'; state.h.customer = 'ง'; rerender()
      state.sent_sig = formSig(state); state.sent_no = 'SC-R5'; localStorage.setItem(SENT, 'x.1'); localStorage.removeItem(SAVED_KEY); save()
      localStorage.setItem(INBOX, JSON.stringify({ product: 'tshirt', h: { doc_no: 'SC-R6', customer: 'จ' }, p: {} })); takeInbox()
      return { asked: window.__asked.length, no: state.h.doc_no, kept: keptForms()[0]?.form.h.doc_no }
    })
    assert.deepEqual(got, { asked: 1, no: 'SC-R6', kept: 'SC-R5' })
  })
  await step('draft-owner-marker', async () => {
    const sendAs = customer => h.ev(name => {
      state.h.customer = name; scope('p').sizes = [{ label: 'แดง', q: { M: 5 } }]; rerender(); save(); localStorage.removeItem(OUTBOX); window.__alert = ''
      document.querySelector('[data-act=savedb]').click()
      return { marker: JSON.parse(localStorage.getItem(OUTBOX) ?? '{}').draft_no ?? null, sent: !!localStorage.getItem(OUTBOX), alert: window.__alert }
    }, customer)
    await open()
    await h.ev(() => { state = fresh(); state.product = 'tshirt'; state.h.doc_no = 'SC-OWN1'; rerender() })
    assert.deepEqual(await sendAs('ร้าน ก'), { marker: null, sent: true, alert: '' })
    assert.deepEqual(await sendAs('ร้าน ข'), { marker: null, sent: true, alert: '' }, 'ระบบยังไม่ยืนยัน = ยังไม่ใช่ใบของเรา')
    await h.ev(() => localStorage.setItem(SAVED_KEY, JSON.stringify({ no: 'SC-OWN1', sig: localStorage.getItem(SENT), at: Date.now() })))
    assert.equal((await sendAs('ร้าน ค')).marker, 'SC-OWN1')
    await h.ev(() => { state = fresh(); localStorage.setItem(INBOX, JSON.stringify({ product: 'tshirt', h: { doc_no: 'SC-OWN2', customer: 'ร้าน ง' }, p: {} })); takeInbox() })
    assert.equal((await sendAs('ร้าน จ')).marker, 'SC-OWN2')
    await h.ev(() => { state.h.doc_no = 'SC-OWN3' })
    assert.equal((await sendAs('ร้าน จ')).marker, null)
  })
  const outbox = (body, failUpload) => h.ev((b, fail) => {
    const real = window.fetch.bind(window)
    if (fail) window.fetch = (u, o) => /\/upload\//.test(String(u?.url ?? u)) ? Promise.resolve(new Response(JSON.stringify({ error: 'จำลองอัปโหลดไม่ผ่าน' }), { status: 400 })) : real(u, o)
    localStorage.removeItem('pp142.confirmation.saved')
    localStorage.setItem('pp142.confirmation.outbox', JSON.stringify(b))
    location.hash = '#/board?confirmation=save'
  }, body, failUpload)
  const confirmed = () => h.ev(() => localStorage.getItem('pp142.confirmation.saved') !== null)
  await step('number-of-another-customer', async () => {
    await draft('SC-DUP1', 'ร้าน ก')
    await h.goto('admin1', '#/board', 1200)
    await outbox({ product: 'tshirt', h: { doc_no: 'SC-DUP1', customer: 'ร้าน ข' }, p: {} }, false)
    await wait('ข้อความเลขซ้ำ', () => document.body.innerText.includes('บันทึกไว้แล้วเป็นใบของลูกค้า "ร้าน ก"'))
    assert.equal((await sql(`select customer_name as c from public.confirmation_drafts where confirmation_no = 'SC-DUP1'`))[0].c, 'ร้าน ก')
    assert.equal(await confirmed(), false)
    chrome.main.logs.length = 0
  })
  await step('upload-fails', async () => {
    const pic = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA='
    const kept = [{ name: 'หน้า', path: 'SC-UP1/a.jpg' }, { name: 'หลัง', path: 'SC-UP1/b.jpg' }]
    await draft('SC-UP1', 'ร้าน ค', { mockup_path: 'SC-UP1/a.jpg', mockups: kept })
    await h.goto('admin1', '#/board', 1200)
    await outbox({ product: 'tshirt', h: { doc_no: 'SC-UP1', customer: 'ร้าน ค', job_name: 'ข้อความใหม่' }, p: {}, mockup_path: 'SC-UP1/a.jpg', mockups: [...kept, { name: 'ใหม่', data: pic }] }, true)
    await wait('คำเตือนรูป', () => document.body.innerText.includes('รูปม็อคอัพยังไม่เข้าระบบ'))
    const row = (await sql(`select data->'mockups' as mockups, data->>'mockup_path' as path, data->'h'->>'job_name' as job from public.confirmation_drafts where confirmation_no = 'SC-UP1'`))[0]
    assert.deepEqual(row, { mockups: kept, path: 'SC-UP1/a.jpg', job: 'ข้อความใหม่' })
    assert.equal(await confirmed(), false, 'ฟอร์มต้องยังไม่ได้รับคำยืนยัน')
    chrome.main.logs.length = 0
  })
  await step('offline-recheck-keeps-page', async () => {
    const id = await receive('SC-OF1', 'ร้านทดสอบ', 'เสื้อจำลอง', 20)
    await h.goto('admin1', `#/expenses?id=${id}`, 1200)
    await h.waitText('บันทึกค่าใช้จ่าย')
    await h.ev(() => [...document.querySelectorAll('button')].find(b => b.textContent.includes('บันทึกค่าใช้จ่าย')).click())
    await wait('ฟอร์มค่าใช้จ่าย', () => !!document.querySelector('[data-expense-form] [data-payee]'))
    await h.ev(() => {
      const i = document.querySelector('[data-expense-form] [data-payee]')
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, 'พิมพ์ค้างไว้'); i.dispatchEvent(new Event('input', { bubbles: true }))
      const real = window.fetch.bind(window); window.__real = real; window.__tries = 0
      window.fetch = (u, o) => /profiles/.test(String(u?.url ?? u)) ? (window.__tries++, Promise.reject(new TypeError('Failed to fetch'))) : real(u, o)
      window.dispatchEvent(new Event('focus'))
    })
    await new Promise(r => setTimeout(r, 11_000))
    assert.ok(await h.ev(() => window.__tries) >= 4, 'ต้องลองครบทุกครั้งแล้ว')
    assert.equal(await h.ev(() => document.querySelector('[data-expense-form] [data-payee]')?.value ?? null), 'พิมพ์ค้างไว้')
    await h.ev(() => { window.fetch = window.__real })
    const uid = accounts.find(a => a.key === 'admin1').id
    await sql('update public.profiles set active = false where user_id = $1', [uid])
    await h.ev(() => window.dispatchEvent(new Event('focus')))
    await wait('บัญชีถูกปิดต้องเด้งออก', () => document.body.innerText.includes('บัญชีนี้ถูกปิดใช้งาน'))
    await sql('update public.profiles set active = true where user_id = $1', [uid])
    chrome.main.logs.length = 0
  })
  await step('split-part-sees-shared-goods', async () => {
    const id = await receive('SC-SG1', 'ร้านแบ่งงาน', 'เสื้อจำลอง', 100)
    await sql(`insert into public.job_materials (job_id, name, dept, eta) values ($1, 'ผ้าคอตตอนกรม', 'admin', now() + interval '3 days')`, [id])
    await sql(`update public.jobs set phase = 'production', station_seq = 1, station_status = 'queued' where id = $1`, [id])
    const child = (await sql(`with c as materialized (select set_config('request.jwt.claim.sub', $1, false) x) select public.split_job($2, 40) as id from c`, [admin, id]))[0].id
    for (const width of [375, 768, 1440]) {
      await h.goto('admin1', `#/board?job=${child}`, width)
      await wait('รายการของงานแม่', () => /รายการนี้อยู่ในงาน SC-SG1 ที่แบ่งมาจากใบเดียวกัน/.test(document.body.innerText) && document.body.innerText.includes('ผ้าคอตตอนกรม'))
      await new Promise(r => setTimeout(r, 400))
      const over = await h.ev(() => document.documentElement.scrollWidth - window.innerWidth)
      assert.ok(over <= 0, `ล้นจอ ${over} px ที่ ${width}`)
      if (process.env.QA_IMG_DIR) { await h.ev(() => [...document.querySelectorAll('p')].find(p => p.textContent.includes('รายการนี้อยู่ในงาน'))?.scrollIntoView({ block: 'center' })); await h.screenshot(`split-goods-${width}`) }
    }
  })
} finally { await chrome.close(); await stack.close?.() }
console.log(`${results.filter(Boolean).length}/${results.length}`)
process.exit(results.every(Boolean) ? 0 : 1)
