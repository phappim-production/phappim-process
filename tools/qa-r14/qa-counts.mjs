// จำนวนไม่คลาดเคลื่อน: QC กดซ้ำตอนเน็ตสะดุด · จำนวนที่บริษัทภายนอก · ม็อคอัพของงานที่แบ่ง · พิมพ์บลูทูธทีละใบ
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

  await step('qc-lost-reply', async () => {
    const seen = []
    for (const [no, reached] of [['SC-Q1', true], ['SC-Q2', false]]) {
      const job = await receive(no, 'ร้านทดสอบ', 'เสื้อจำลอง', 100)
      await sql(`update public.jobs set phase = 'production', station_seq = (select max(seq) from public.route_stations where route_code = 'normal'), station_status = 'doing' where id = $1`, [job])
      const total = async () => (await sql('select coalesce(sum(passed), 0)::int n from public.qc_results where job_id = $1', [job]))[0].n
      await h.goto('qc', `#/board?job=${job}`, 375)
      const input = 'input[aria-label="จำนวนที่ผ่าน"]'
      await wait('ช่องจำนวนที่ผ่าน', s => !!document.querySelector(s), input)
      const type = n => h.ev(([s, v]) => { const i = document.querySelector(s); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, v); i.dispatchEvent(new Event('input', { bubbles: true })) }, [input, String(n)])
      await h.ev(sent => { const real = window.fetch.bind(window); window.__left = 1; window.fetch = async (u, o) => { if (!/record_qc/.test(String(u?.url ?? u)) || !window.__left) return real(u, o); window.__left--; if (sent) await real(u, o); throw new TypeError('Failed to fetch') } }, reached)
      await type(50)
      await click('บันทึกผ่าน')
      await h.waitText('ยังไม่รู้ว่า 50')
      assert.equal(await h.ev(s => document.querySelector(s).disabled, input), true)
      assert.ok(await fits())
      if (reached) await h.screenshot('counts-qc-unsure-375')
      await click('ตรวจผลอีกครั้ง')
      await wait('ช่องว่างพร้อมกรอกใหม่', s => { const i = document.querySelector(s); return i && !i.disabled && i.value === '' }, input)
      assert.equal(await total(), 50)
      await type(50)
      await click('บันทึกผ่าน')
      await wait('ครบ 100', () => document.body.innerText.includes('ผ่านแล้ว 100 จาก 100'))
      assert.equal(await total(), 100)
      seen.push(no)
    }
    chrome.main.logs.length = 0
    return seen.join(' · ')
  })

  await step('outside-quantity-follows-revision', async () => {
    const job = await receive('SC-O1', 'ร้านทดสอบ', 'เสื้อจำลอง', 100)
    await sql(`update public.jobs set phase = 'production', station_seq = 1, station_status = 'queued' where id = $1`, [job])
    const vendor = await as(admin, `public.add_vendor('บ.จำลองจำนวน', array['print','press'])`)
    await as(admin, `public.send_out('${job}', ${vendor}, 'print', now() + interval '1 hour', 3, now() + interval '4 days')`)
    await h.goto('admin1', `#/board?job=${job}`, 768)
    await h.waitText('บ.จำลองจำนวน')
    await sql(`update public.jobs set qty = 80 where id = $1`, [job])
    await h.goto('admin1', `#/board?job=${job}`, 768)
    await h.waitText('จำนวนที่ บ.จำลองจำนวน เปลี่ยน 100 → 80')
    assert.equal((await sql('select qty from public.outsource_runs where job_id = $1', [job]))[0].qty, 80)
  })

  await step('split-part-uses-mockup-sheet', async () => {
    const job = await receive('SC-M1', 'ร้านทดสอบ', 'เสื้อจำลอง', 100)
    await sql(`update public.jobs set phase = 'production', station_seq = 1, station_status = 'queued' where id = $1`, [job])
    await sql(`insert into public.mockup_sheets (job_id, rev, status, created_by) values ($1, 1, 'approved', $2)`, [job, admin])
    const child = await as(admin, `public.split_job('${job}', 40)::text`)
    for (const width of [375, 768, 1440]) {
      await h.goto('admin1', `#/mockup?id=${child}`, width)
      await h.waitText('ใช้ม็อคอัพของงาน SC-M1')
      await h.waitText('ใช้ผลิต: ฉบับ 1')
      assert.ok(await fits(), `ล้นที่ ${width}`)
      assert.equal(await h.ev(() => document.body.innerText.includes('สร้างฉบับแก้ไข')), false)
      await h.screenshot(`counts-split-mockup-${width}`)
    }
    await h.goto('qc', `#/mockup?id=${child}`, 375)
    await h.waitText('ใช้ม็อคอัพของงาน SC-M1')
    assert.equal(await h.ev(() => document.body.innerText.includes('ใช้กับทุกส่วน')), false)
    await as(id('manager'), `public.cancel_job('${job}', 'ลูกค้าลดจำนวน')`)
    await h.goto('admin1', `#/mockup?id=${child}`, 768)
    await h.waitText('สร้างฉบับ 2 จากฉบับ 1')
  })

  const fakeBluetooth = kind => h.ev(which => {
    const crc = d => { let c = 0; for (const b of d) { c ^= b; for (let i = 0; i < 8; i++) c = c & 128 ? ((c << 1) ^ 7) & 255 : (c << 1) & 255 } return c }
    const make = (head, cmd, p) => Uint8Array.from([...head, cmd, 0, p.length, 0, ...p, crc(p), 255])
    const log = window.__printer = { image: [], asked: [], state: 0 }
    class Char extends EventTarget {
      constructor(on) { super(); this.on = on }
      async writeValueWithoutResponse(d) { this.on?.(new Uint8Array(d)) }
      async startNotifications() { return this }
      push(b) { this.value = new DataView(b.buffer); this.dispatchEvent(new Event('characteristicvaluechanged')) }
    }
    const notify = new Char(), mxw = [0x22, 0x21], cat = [0x51, 0x78]
    const control = new Char(d => {
      if (which === 'mxw') {
        if (d[0] !== 0x22) return
        const answer = { 0xa1: [0xa1, [0, 0, 0, 90, 20, 0, log.state ? 1 : 0, log.state]], 0xa9: [0xa9, [0]], 0xad: [0xaa, [0]] }[d[2]]
        if (answer) notify.push(make(mxw, ...answer))
        return
      }
      for (let i = 0; i < d.length && d[i] === 0x51; i += 8 + d[i + 4]) {
        if (d[i + 2] === 0xa2) log.image.push(...d.slice(i + 6, i + 6 + d[i + 4]))
        if (d[i + 2] === 0xa3) notify.push(make(cat, 0xa3, [log.state]))
      }
    })
    const chars = { 0xae01: control, 0xae02: notify, ...(which === 'mxw' ? { 0xae03: new Char(d => log.image.push(...d)) } : {}) }
    const none = async () => { throw new DOMException('none', 'NotFoundError') }
    const gatt = { connected: false, async connect() { await log.holdConnect; this.connected = true; return this }, disconnect() { this.connected = false },
      getPrimaryService: async id => id === 0xae30 && which !== 'other' ? { getCharacteristic: async c => chars[c] ?? none() } : none() }
    log.gatt = gatt
    Object.defineProperty(navigator, 'bluetooth', { configurable: true, value: { requestDevice: async o => { log.asked.push(o); await log.hold; if (log.cancel) throw new DOMException('User cancelled the requestDevice() chooser.', 'NotFoundError'); return { name: { mxw: 'MXW01', cat: 'X6h', other: 'หูฟังจำลอง' }[which], gatt } } } })
  }, kind)

  await step('one-sticker-at-a-time', async () => {
    const job = await receive('SC-P1', 'ร้านทดสอบ', 'เสื้อจำลอง', 40)
    const ready = () => wait('สติกเกอร์', () => !!document.querySelector('.job-label-print img.job-sticker')?.naturalWidth)
    await h.goto('admin1', '#/inbox', 375)
    await h.ev(() => { localStorage.removeItem('pp142.printer.name') })
    await fakeBluetooth('cat')
    await h.ev(() => { const g = window.__printer.gatt; window.__calls = 0; const c = g.connect.bind(g); g.connect = async () => { window.__calls++; return c() } })
    await h.ev(x => { location.hash = `#/label?id=${x}` }, job)
    await h.waitText('50 × 70 มม.'); await click('50 × 70 มม.'); await ready()
    await h.ev(() => document.querySelector('button[aria-label^="เพิ่มจำนวน"]').click())
    await pause(600); await ready()
    await click('เชื่อมต่อเครื่องพิมพ์'); await h.waitText('พร้อมพิมพ์')
    await h.ev(() => { window.__calls = 0 })
    await click('พิมพ์สติกเกอร์'); await h.waitText('กำลังพิมพ์')
    const box2 = () => h.ev(() => [...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'กล่อง 2').disabled)
    assert.equal(await box2(), true)
    await click('A5'); await pause(200); await click('50 × 70 มม.')
    await h.waitText('เครื่องพิมพ์กำลังทำงานอยู่')
    assert.ok(await fits())
    await h.screenshot('counts-printer-working-375')
    assert.equal(await h.ev(() => [...document.querySelectorAll('button')].filter(b => /พิมพ์สติกเกอร์|กำลังสร้างสติกเกอร์/.test(b.textContent)).every(b => b.disabled)), true)
    await wait('พิมพ์ใบแรกจบ', () => !document.body.innerText.includes('เครื่องพิมพ์กำลังทำงานอยู่'))
    assert.equal(await h.ev(() => window.__calls), 1)
    assert.equal(await box2(), false)
    await h.ev(() => [...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'กล่อง 2').click())
    await pause(500); await ready()
    await click('พิมพ์สติกเกอร์'); await h.waitText('พิมพ์เสร็จแล้ว', 30_000)
    assert.equal(await h.ev(() => window.__calls), 2)
  })
} finally { await chrome.close(); await stack.close?.() }
console.log(`${results.filter(Boolean).length}/${results.length}`)
process.exit(results.every(Boolean) ? 0 : 1)
