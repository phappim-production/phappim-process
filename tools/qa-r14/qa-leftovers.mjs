// งานค้าง: ใบยืนยันที่กรอกค้างหลายใบ · สลับขนาดระหว่างเตรียมพิมพ์ · ลบวัตถุดิบที่ยังไม่ตัดสต็อก · คำขอส่งออกของงานที่ยกเลิก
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

  const id = key => accounts.find(a => a.key === key).id
  const as = (uid, call) => sql(`with c as materialized (select set_config('request.jwt.claim.sub', $1, false) x) select ${call} as r from c`, [uid]).then(r => r[0].r)
  const click = text => h.ev(want => { const b = [...document.querySelectorAll('button')].find(x => x.textContent.includes(want)); if (!b || b.disabled) throw new Error('กดไม่ได้: ' + want); b.click() }, text)
  const pause = ms => new Promise(r => setTimeout(r, ms))
  const fits = () => h.ev(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)

  await step('form-keeps-many-drafts', async () => {
    await h.goto('admin1', '', 375, '/confirmation')
    const reopen = async (q = '') => { await h.goto('admin1', '', 375, '/confirmation' + q); await wait('ฟอร์ม', () => typeof keptForms === 'function' && !!document.querySelector('#kept')) }
    await h.ev(() => { localStorage.removeItem(PREV) })
    for (const no of ['SC-K1', 'SC-K2', 'SC-K3']) {
      await reopen('?new=1')
      await h.ev(n => { state.h.doc_no = n; state.h.customer = 'ลูกค้าจำลองชื่อยาวพอสมควรเพื่อดูการตัดบรรทัด'; rerender(); save() }, no)
    }
    await reopen('?new=1')
    await reopen()
    const list = () => h.ev(() => [...document.querySelectorAll('#kept li b')].map(b => b.textContent.split(' · ')[0]))
    assert.deepEqual(await list(), ['SC-K3', 'SC-K2', 'SC-K1'])
    for (const width of [375, 768, 1440]) {
      await h.goto('admin1', '', width, '/confirmation')
      await wait('รายการใบค้าง', () => document.querySelectorAll('#kept li').length === 3)
      await h.ev(() => document.querySelector('#kept summary').click())
      assert.ok(await h.ev(() => document.querySelector('#kept').scrollWidth <= document.querySelector('#kept').clientWidth), `ล้นที่ ${width}`)
      await h.screenshot(`leftovers-form-${width}`)
    }
    await h.ev(() => { window.__asked = []; window.confirm = m => { window.__asked.push(m); return true }; state.h.doc_no = 'SC-K4'; rerender(); save(); [...document.querySelectorAll('#kept li')].at(-1).querySelector('[data-act=restoreprev]').click() })
    assert.equal(await h.ev(() => state.h.doc_no), 'SC-K1')
    assert.deepEqual(await list(), ['SC-K4', 'SC-K3', 'SC-K2'])
    assert.equal(await h.ev(() => window.__asked.length), 0)
    await h.ev(() => document.querySelector('#kept [data-act=dropprev]').click())
    assert.deepEqual(await list(), ['SC-K3', 'SC-K2'])
    assert.equal(await h.ev(() => window.__asked.length), 1)
    await h.ev(() => { localStorage.removeItem(PREV); localStorage.removeItem(LS); sessionStorage.clear() })
  })

  await step('size-switch-stops-old-print', async () => {
    const job = await receive('SC-S1', 'ร้านทดสอบ', 'เสื้อจำลอง', 60)
    const ready = () => wait('สติกเกอร์', () => !!document.querySelector('.job-label-print img.job-sticker')?.naturalWidth)
    await h.goto('admin1', '#/inbox', 768)
    await h.ev(x => { localStorage.setItem('pp142.label.size', 'large'); location.hash = `#/label?id=${x}` }, job)
    await h.waitText('95 × 145 มม.'); await ready()
    const start = async () => {
      await h.ev(() => {
        window.__prints = []
        window.print = () => { window.__prints.push([...document.querySelectorAll('.job-label-print img')].map(i => i.dataset.size)) }
        const real = HTMLCanvasElement.prototype.toBlob
        if (!window.__slow) { window.__slow = true; HTMLCanvasElement.prototype.toBlob = function (cb, ...rest) { return real.call(this, b => setTimeout(() => cb(b), 150), ...rest) } }
      })
      await click('พิมพ์จากคอม ทุก')
      await h.waitText('กำลังเตรียม')
    }
    await h.ev(() => { for (let i = 0; i < 5; i++) document.querySelector('button[aria-label^="เพิ่มจำนวน"]').click() })
    await pause(700); await ready()
    await start()
    await click('50 × 70 มม.')
    await pause(2500); await ready()
    assert.deepEqual(await h.ev(() => window.__prints), [])
    assert.equal(await h.ev(() => document.querySelectorAll('.job-label-print img').length), 1)
    assert.equal(await h.ev(() => document.body.innerText.includes('กำลังเตรียม')), false)
    await start()
    await wait('พิมพ์ครบ', () => window.__prints.length === 1)
    const printed = await h.ev(() => window.__prints[0])
    assert.ok(printed.length > 1 && printed.every(s => s === 'sticker'), JSON.stringify(printed))
    await h.ev(() => localStorage.removeItem('pp142.label.size'))
    return `${printed.length} ใบ`
  })

  await step('linked-material-removable-after-send-out', async () => {
    const job = await receive('SC-W1', 'ร้านทดสอบ', 'เสื้อจำลอง', 60)
    const stock = async name => (await sql(`insert into public.stock_items (kind, name, on_hand) values ('fabric', $1, 500) returning id`, [name]))[0].id
    const cloth = await stock('ผ้ายังไม่ตัด'), lining = await stock('ผ้าตัดแล้ว')
    await sql(`insert into public.job_materials (job_id, name, dept, checked_at, checked_by, stock_item_id, stock_qty) values ($1, 'ผ้ายังไม่ตัด', 'admin', now(), $2, $3, 60), ($1, 'ผ้าตัดแล้ว', 'admin', now(), $2, $4, 60)`, [job, admin, cloth, lining])
    await sql(`update public.jobs set phase = 'production', station_seq = 1, station_status = 'queued' where id = $1`, [job])
    await as(id('prod1'), `public.issue_stock(p_item => ${lining}, p_qty => 60, p_job => '${job}')`)
    await h.goto('admin1', `#/board?job=${job}`, 375)
    const has = name => h.ev(n => !!document.querySelector(`button[aria-label='ลบ "${n}" ออกจากรายการ']`), name)
    await wait('ปุ่มลบ', () => !!document.querySelector(`button[aria-label='ลบ "ผ้ายังไม่ตัด" ออกจากรายการ']`))
    assert.equal(await has('ผ้าตัดแล้ว'), false)
    await h.ev(() => document.querySelector(`button[aria-label='ลบ "ผ้ายังไม่ตัด" ออกจากรายการ']`).click())
    await wait('ลบแล้ว', () => !document.querySelector(`button[aria-label='ลบ "ผ้ายังไม่ตัด" ออกจากรายการ']`))
    assert.deepEqual((await sql('select name from public.job_materials where job_id = $1 and key is null', [job])).map(r => r.name), ['ผ้าตัดแล้ว'])
    assert.ok(await fits())
  })

  await step('cancelled-job-closes-request', async () => {
    const job = await receive('SC-X1', 'ร้านทดสอบ', 'เสื้อจำลอง', 60)
    await sql(`update public.jobs set phase = 'production', station_seq = 1, station_status = 'queued' where id = $1`, [job])
    await as(id('prod1'), `public.request_send_out('${job}', 'print', now() + interval '1 hour', 3, now() + interval '4 days')`)
    await as(id('manager'), `public.cancel_job('${job}', 'ลูกค้ายกเลิก')`)
    const [r] = await sql('select status, reason from public.outsource_requests where job_id = $1', [job])
    assert.equal(r.status, 'cancelled')
    return r.reason
  })
} finally { await chrome.close(); await stack.close?.() }
console.log(`${results.filter(Boolean).length}/${results.length}`)
process.exit(results.every(Boolean) ? 0 : 1)
