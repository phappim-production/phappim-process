// สติกเกอร์ใบปะงาน 50 × 70 และ 95 × 145 มม.: ขนาดกระดาษ 1 หน้า · QR สแกนได้ที่ 203 dpi ขาวดำ · ส่งรูป/ดาวน์โหลด · A5 เดิมยังใช้ได้
import { createRequire } from 'node:module'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { startLocalStack } from './server.mjs'
import { openChrome } from './chrome.mjs'

const jsQR = createRequire(new URL('../../app/package.json', import.meta.url))('jsqr')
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
const click = text => h.ev(want => { const b = [...document.querySelectorAll('button')].find(x => x.textContent.includes(want)); if (!b || b.disabled) throw new Error('กดไม่ได้: ' + want); b.click() }, text)
const ready = async () => { for (let i = 0; i < 60; i++) { if (await h.ev(() => !!document.querySelector('.job-label-print img.job-sticker')?.naturalWidth)) return; await new Promise(r => setTimeout(r, 100)) } throw new Error('สติกเกอร์ไม่ขึ้น') }
const box = async name => {
  const pdf = (await readFile((await h.printPdf(name)).path)).toString('latin1')
  const media = pdf.match(/\/MediaBox\s*\[([^\]]+)\]/)[1].trim().split(/\s+/).map(Number)
  return { pages: (pdf.match(/\/Type\s*\/Page\b/g) ?? []).length, mm: [media[2], media[3]].map(pt => Math.round(pt / 72 * 254) / 10) }
}

try {
  await fetch(stack.origin + '/__qa/reset', { method: 'POST' })
  const accounts = await (await fetch(stack.origin + '/__qa/accounts')).json()
  const admin = accounts.find(a => a.key === 'admin1').id
  const receive = async (no, customer, job, qty) => (await sql(`with c as materialized (select set_config('request.jwt.claim.sub', $1, false) x)
    select public.receive_job(p_confirmation_no => $2, p_customer_name => $3, p_job_name => $4, p_product_type_code => 'tshirt',
      p_qty => $5, p_unit => 'ตัว', p_due_date => (current_date + 20), p_route_code => 'normal', p_confirmation_pdf_path => null,
      p_spare_qty => 0, p_confirmation_rev => 0, p_spec => '{}'::jsonb, p_needs_sample => false) as id from c`, [admin, no, customer, job, qty]))[0].id
  const short = await receive('SC889301', 'ร้านทดสอบ', 'เสื้อทีมจำลอง', 35)
  const long = await receive('SC889302-0002-0004', 'บริษัท ลูกค้าจำลองชื่อยาวมาก อินเตอร์เนชั่นแนล (ประเทศไทย) จำกัด (มหาชน) สำนักงานใหญ่', 'เสื้อโปโลพนักงานรุ่นครบรอบสิบปีสำนักงานใหญ่', 16080)
  const claimed = await receive('SC889303', 'ร้านทดสอบ', 'เสื้อทีมจำลอง', 3)
  await sql(`with c as (insert into public.job_claims (claim_no, job_id, status, reported_on, delivered_on, qty, unit, symptoms, goods, decision, start_station)
    values ('SC889301-C1', $1, 'decided', current_date, current_date, 3, 'ตัว', '{seam}', 'here', 'fix', 'sew') returning id)
    update public.jobs set claim_id = (select id from c) where id = $2`, [short, claimed])

  for (const [name, id] of [['short', short], ['claim', claimed], ['long', long]]) await step(`print-${name}`, async () => {
    await h.goto('admin1', `#/label?id=${id}`, 768)
    await h.waitText('50 × 70 มม.')
    await click('50 × 70 มม.')
    await ready()
    const pdf = await box(`job-sticker-${name}`)
    if (pdf.pages !== 1 || Math.abs(pdf.mm[0] - 50) > 0.3 || Math.abs(pdf.mm[1] - 70) > 0.3) throw new Error(JSON.stringify(pdf))
    const shot = await h.ev(async () => {
      const src = document.querySelector('.job-label-print img').src
      const bmp = await createImageBitmap(await (await fetch(src)).blob())
      const c = document.createElement('canvas'); c.width = 400; c.height = 560
      const x = c.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(bmp, 0, 0, 400, 560)
      const d = x.getImageData(0, 0, 400, 560)
      for (let i = 0; i < d.data.length; i += 4) d.data.fill(d.data[i] < 128 ? 0 : 255, i, i + 3)
      x.putImageData(d, 0, 0)
      return { size: [bmp.width, bmp.height], gray: Array.from(d.data.filter((_, i) => i % 4 === 0)), png: c.toDataURL() }
    })
    const rgba = new Uint8ClampedArray(shot.gray.flatMap(v => [v, v, v, 255]))
    if (process.env.QA_IMG_DIR) await writeFile(join(process.env.QA_IMG_DIR, `sticker-203dpi-${name}.png`), Buffer.from(shot.png.split(',')[1], 'base64'))
    const read = jsQR(rgba, 400, 560)?.data
    if (read !== `https://pp142.pages.dev/#/board?job=${id}`) throw new Error('QR อ่านได้ ' + read)
    return `${pdf.mm.join(' × ')} มม. 1 หน้า · QR อ่านได้ที่ 203 dpi`
  })

  const largeQr = async () => {
    const gray = await h.ev(async () => {
      const bmp = await createImageBitmap(await (await fetch(document.querySelector('.job-label-print img.job-sticker').src)).blob())
      const c = document.createElement('canvas'); c.width = 760; c.height = 1160
      const x = c.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(bmp, 0, 0, 760, 1160)
      return [bmp.width, Array.from(x.getImageData(0, 0, 760, 1160).data.filter((_, i) => i % 4 === 0), v => v < 128 ? 0 : 255)]
    })
    if (gray[0] !== 2280) throw new Error('รูปยังไม่ใช่ขนาดใหญ่ ' + gray[0])
    return jsQR(new Uint8ClampedArray(gray[1].flatMap(v => [v, v, v, 255])), 760, 1160)?.data
  }
  stack.r2Store.set('mockups/SC889301/front.png', { bytes: new Uint8Array(await readFile(new URL('./demo-img/mockup-front.png', import.meta.url))), type: 'image/png' })
  await sql(`update public.jobs set mockup_path = 'SC889301/front.png' where id = any($1::uuid[])`, [[short, long]])
  for (const [name, id, mockup] of [['mockup', short, true], ['claim', claimed, false], ['long', long, true]]) await step(`large-${name}`, async () => {
    await h.goto('admin1', `#/label?id=${id}`, 1440)
    await h.waitText('95 × 145 มม.')
    await click('95 × 145 มม.')
    await h.waitText('Xprinter XP-420B')
    await ready()
    const parts = await h.ev(async () => {
      for (let i = 0; i < 40 && document.querySelector('.job-label-print img.job-sticker')?.naturalWidth !== 2280; i++) await new Promise(r => setTimeout(r, 100))
      const imgs = [...document.querySelectorAll('.job-label-print img')]
      await Promise.all(imgs.map(i => i.decode()))
      const bmp = await createImageBitmap(await (await fetch(imgs[0].src)).blob())
      const c = document.createElement('canvas'); c.width = 1048; c.height = 700
      const x = c.getContext('2d'); x.drawImage(bmp, -1160, -1395)
      const px = x.getImageData(0, 0, 1048, 700).data
      let ink = 0; for (let i = 0; i < px.length; i += 4) if (px[i] < 128) ink++
      return { imgs: imgs.length, ink: ink / (1048 * 700), bluetooth: !!document.querySelector('section[aria-label="พิมพ์ตรงทางบลูทูธ"]') }
    })
    if (parts.imgs !== 1 || parts.bluetooth) throw new Error(JSON.stringify(parts))
    if (mockup && (parts.ink < 0.05 || parts.ink > 0.4)) throw new Error('รูปม็อคอัพไม่ขึ้นหรือดำทึบ ' + parts.ink)
    const pdf = await box(`job-large-${name}`)
    if (pdf.pages !== 1 || Math.abs(pdf.mm[0] - 95) > 0.3 || Math.abs(pdf.mm[1] - 145) > 0.3) throw new Error(JSON.stringify(pdf))
    const read = await largeQr()
    if (read !== `https://pp142.pages.dev/#/board?job=${id}`) throw new Error('QR อ่านได้ ' + read)
    return `${pdf.mm.join(' × ')} มม. 1 หน้า · QR อ่านได้ที่ 203 dpi · ${mockup ? 'มีรูปม็อคอัพ' : 'ไม่มีรูป'}`
  })

  const typeIn = (label, value) => h.ev((want, v) => {
    const el = [...document.querySelectorAll('input')].find(x => x.getAttribute('aria-label') === want || document.getElementById(x.getAttribute('aria-labelledby') ?? '-')?.textContent === want)
    if (!el) throw new Error('ไม่พบช่อง ' + want)
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, v)
    el.dispatchEvent(new Event('input', { bubbles: true }))
  }, label, value)
  const printAll = async want => {
    await h.ev(() => { window.__prints = 0; window.print = () => { window.__prints++ } })
    for (let i = 0; i < 50; i++) { if (await h.ev(() => !!document.querySelector('.job-label-print img.job-sticker')?.naturalWidth)) break; await new Promise(r => setTimeout(r, 100)) }
    const start = Date.now()
    await click('พิมพ์จากคอม ทุกกล่อง')
    for (let i = 0; i < 600; i++) { if (await h.ev(() => window.__prints === 1)) break; await new Promise(r => setTimeout(r, 100)) }
    const n = await h.ev(() => window.__prints === 1 ? document.querySelectorAll('.job-label-print img').length : -1)
    if (n !== want) throw new Error(`พิมพ์ ${n} ใบ ต้องเป็น ${want}`)
    return ((Date.now() - start) / 1000).toFixed(1)
  }
  for (const [size, mm] of [['50 × 70 มม.', [50, 70]], ['95 × 145 มม.', [95, 145]]]) await step(`boxes-${mm[0]}`, async () => {
    await h.goto('admin1', '#/inbox', 768)
    await h.goto('admin1', `#/label?id=${short}`, 768)
    await h.waitText('50 × 70 มม.')
    await click(size)
    await h.waitText('แพ็คหลายกล่อง')
    await typeIn('จำนวนกล่อง', '3')
    await h.waitText('รวม 35 ตัว · ครบตามจำนวนงาน')
    await typeIn('จำนวนในกล่อง 1', '20')
    await h.waitText('เกิน 8 จากจำนวนงาน 35')
    await typeIn('จำนวนในกล่อง 2', '')
    await h.waitText('ใส่จำนวนในกล่อง 2 ก่อนพิมพ์')
    if (await h.ev(() => ![...document.querySelectorAll('button')].find(b => b.textContent.includes('ทุกกล่อง')).disabled)) throw new Error('กล่องไม่มีจำนวนต้องพิมพ์ไม่ได้')
    await typeIn('จำนวนในกล่อง 2', '10')
    await typeIn('จำนวนในกล่อง 3', '5')
    await h.waitText('ครบตามจำนวนงาน')
    await click('กล่อง 2')
    for (let i = 0; i < 50; i++) { if (await h.ev(() => document.querySelector('.job-label-print img')?.alt.includes('กล่อง 2/3 · 10 ตัว'))) break; await new Promise(r => setTimeout(r, 100)) }
    if (!await h.ev(() => document.querySelector('.job-label-print img')?.alt.includes('กล่อง 2/3 · 10 ตัว'))) throw new Error('กล่องที่เลือกไม่ตรง')
    await printAll(3)
    const pdf = await box(`job-boxes-${mm[0]}`)
    if (pdf.pages !== 3 || Math.abs(pdf.mm[0] - mm[0]) > 0.3 || Math.abs(pdf.mm[1] - mm[1]) > 0.3) throw new Error(JSON.stringify(pdf))
    await typeIn('จำนวนในกล่อง 1', '21')
    if (await h.ev(() => document.querySelectorAll('.job-label-print img').length) > 1) throw new Error('แก้จำนวนแล้วใบเก่าต้องหาย')
    await typeIn('จำนวนกล่อง', '1')
    await h.waitText('พิมพ์จากคอม')
    if (await h.ev(() => document.body.innerText.includes('ทุกกล่อง'))) throw new Error('กล่องเดียวต้องเป็นใบเดิม')
    const qty = (await sql('select qty from public.jobs where id = $1', [short]))[0].qty
    if (Number(qty) !== 35) throw new Error('จำนวนในระบบเปลี่ยน ' + qty)
    return `${pdf.pages} กล่อง 3 หน้า · แก้จำนวนไม่กระทบระบบ`
  })

  await step('pack-kind', async () => {
    const alt = async want => { for (let i = 0; i < 50; i++) { if (await h.ev(w => document.querySelector('.job-label-print img')?.alt.includes(w), want)) return; await new Promise(r => setTimeout(r, 100)) } throw new Error('ใบไม่ตรง ' + want) }
    const open = async () => {
      await h.goto('admin1', '#/inbox', 375)
      await h.goto('admin1', `#/label?id=${short}`, 375)
      await h.waitText('แพ็คใส่อะไร')
    }
    await open()
    await click('กระสอบ')
    await typeIn('จำนวนกระสอบ', '2')
    await alt('กระสอบ 1/2 · 18 ตัว')
    await click('ระบุเอง')
    await h.waitText('พิมพ์ชื่อสิ่งที่ใช้แพ็คก่อน')
    if (await h.ev(() => ![...document.querySelectorAll('button')].find(b => b.textContent.includes('ทุกแพ็ค')).disabled)) throw new Error('ไม่มีชื่อต้องพิมพ์ไม่ได้')
    await typeIn('ชื่อสิ่งที่ใช้แพ็ค', 'ตะกร้า')
    await alt('ตะกร้า 1/2 · 18 ตัว')
    await h.waitText('พิมพ์จากคอม ทุกตะกร้า 2 ใบ')
    await h.screenshot('label-pack-custom-375')
    await open()
    if (await h.ev(() => document.querySelector('input[aria-label="ชื่อสิ่งที่ใช้แพ็ค"]')?.value) !== 'ตะกร้า') throw new Error('ไม่จำคำที่ระบุเอง')
    await h.ev(() => localStorage.removeItem('pp142.label.pack'))
    return 'กระสอบ · ตะกร้า (ระบุเอง) · จำไว้ในเครื่อง'
  })

  await step('boxes-max', async () => {
    await h.goto('admin1', '#/inbox', 768)
    await h.goto('admin1', `#/label?id=${long}`, 768)
    await h.waitText('แพ็คหลายกล่อง')
    await typeIn('จำนวนกล่อง', '51')
    await h.waitText('ใส่จำนวนกล่อง 1–50')
    await typeIn('จำนวนกล่อง', '50')
    await h.waitText('ครบตามจำนวนงาน')
    const seconds = await printAll(50)
    const pdf = await box('job-boxes-max')
    if (pdf.pages !== 50) throw new Error('หน้า ' + pdf.pages)
    return `50 กล่อง 50 หน้า · เตรียม ${seconds} วินาที`
  })

  await step('large-mockup-missing', async () => {
    stack.r2Store.set('mockups/SC889303/broken.png', { bytes: new Uint8Array([1, 2, 3]), type: 'image/png' })
    await sql(`update public.jobs set mockup_path = 'SC889303/broken.png' where id = $1`, [claimed])
    await h.goto('admin1', `#/label?id=${claimed}`, 768)
    await ready()
    if (await largeQr() !== `https://pp142.pages.dev/#/board?job=${claimed}`) throw new Error('รูปเสียแล้วพิมพ์ใบไม่ได้')
    if (!await h.ev(() => performance.getEntriesByType('resource').some(e => e.name.includes('broken')))) throw new Error('ไม่ได้ลองโหลดรูปเสีย')
    chrome.main.logs.length = 0
  })

  await step('back-to-small', async () => {
    await h.goto('admin1', `#/label?id=${long}`, 768)
    await h.waitText('50 × 70 มม.')
    await click('50 × 70 มม.')
    await ready()
  })

  await step('share-and-download', async () => {
    const got = await h.ev(async () => {
      const button = [...document.querySelectorAll('button')].find(b => b.textContent.includes('ส่งรูปเข้าแอปเครื่องพิมพ์'))
      const wait = () => new Promise(r => setTimeout(r, 150))
      const out = {}
      navigator.canShare = () => true
      navigator.share = async d => { out.shared = [d.files[0].name, d.files[0].type, d.files[0].size > 1000] }
      button.click(); await wait()
      const a = HTMLAnchorElement.prototype.click
      HTMLAnchorElement.prototype.click = function () { out.saved = this.download }
      navigator.share = async () => { throw new DOMException('ปิด', 'AbortError') }
      button.click(); await wait(); out.cancelled = out.saved ?? null
      navigator.canShare = () => false
      button.click(); await wait()
      HTMLAnchorElement.prototype.click = a
      return out
    })
    const want = { shared: ['SC889302-0002-0004-50x70.png', 'image/png', true], cancelled: null, saved: 'SC889302-0002-0004-50x70.png' }
    for (const k of Object.keys(want)) if (JSON.stringify(got[k]) !== JSON.stringify(want[k])) throw new Error(k + ' ' + JSON.stringify(got))
    return 'มือถือแชร์รูป · ยกเลิกแล้วไม่ดาวน์โหลด · คอมดาวน์โหลด'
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

  for (const kind of ['mxw', 'cat']) await step(`direct-print-${kind}`, async () => {
    await h.goto('admin1', '#/inbox', 375)
    await h.ev(() => { localStorage.removeItem('pp142.printer.name') })
    await fakeBluetooth(kind)
    await h.ev(id => { location.hash = `#/label?id=${id}` }, long)
    await ready()
    await click('เชื่อมต่อเครื่องพิมพ์')
    await h.waitText('พร้อมพิมพ์')
    if (await h.ev(() => window.__printer.image.length || window.__printer.gatt.connected)) throw new Error('ตอนเชื่อมต่อต้องไม่พิมพ์ และต้องปล่อยเครื่อง')
    await click('พิมพ์สติกเกอร์')
    await h.waitText('พิมพ์เสร็จแล้ว', 30_000)
    const got = await h.ev(() => ({ rows: window.__printer.image, asked: window.__printer.asked, connected: window.__printer.gatt.connected }))
    const height = 560
    const rgba = new Uint8ClampedArray(384 * height * 4).fill(255)
    for (let i = 0; i < 384 * height; i++) if (got.rows[i >> 3] & (1 << (i & 7))) rgba.fill(0, i * 4, i * 4 + 3)
    if (jsQR(rgba, 384, height)?.data !== `https://pp142.pages.dev/#/board?job=${long}`) throw new Error('QR ที่ส่งเข้าเครื่องอ่านไม่ได้')
    if (got.connected) throw new Error('พิมพ์เสร็จแล้วต้องปล่อยเครื่องพิมพ์')
    if (!got.asked[0].acceptAllDevices) throw new Error('ครั้งแรกต้องเห็นทุกเครื่อง')
    if (process.env.QA_IMG_DIR) await writeFile(join(process.env.QA_IMG_DIR, `direct-${kind}.pbm`), Buffer.concat([Buffer.from(`P4\n384 ${height}\n`), Buffer.from(got.rows.slice(0, 48 * height).map(b => Number.parseInt(b.toString(2).padStart(8, '0').split('').reverse().join(''), 2)))]))
    await h.ev(() => { window.__printer.state = 1 })
    await click('พิมพ์อีกใบ')
    await h.waitText('กระดาษหมดหรือใส่ไม่ตรง')
    if (await h.ev(() => window.__printer.asked.length) !== 1) throw new Error('พิมพ์ครั้งที่ 2 ไม่ต้องเลือกเครื่องใหม่')
    return 'QR ในข้อมูลที่ส่งอ่านได้ · ปล่อยเครื่อง · ครั้งที่ 2 ไม่ถามเครื่อง · กระดาษหมดแจ้งก่อนพิมพ์'
  })

  await step('direct-print-cancel-paper-unsupported', async () => {
    const open = async kind => {
      await h.goto('admin1', '#/inbox', 375)
      await h.ev(() => { localStorage.removeItem('pp142.printer.name') })
      await fakeBluetooth(kind)
      await h.ev(id => { location.hash = `#/label?id=${id}` }, short)
      await ready()
    }
    await open('cat')
    await h.ev(() => { window.__printer.cancel = true })
    await click('เชื่อมต่อเครื่องพิมพ์')
    await h.waitText('ไม่เห็นชื่อเครื่องพิมพ์ในรายการ')
    if (await h.ev(() => !!document.querySelector('section[aria-label] [role=alert]'))) throw new Error('กดยกเลิกไม่ใช่ข้อผิดพลาด')
    await h.ev(() => { window.__printer.cancel = false; window.__printer.state = 1 })
    await click('เชื่อมต่อเครื่องพิมพ์')
    await h.waitText('กระดาษหมดหรือใส่ไม่ตรง')
    await h.waitText('พิมพ์สติกเกอร์')
    if (await h.ev(() => window.__printer.image.length)) throw new Error('กระดาษหมดต้องไม่ส่งรูป')
    await h.ev(() => { window.__printer.state = 0 })
    await click('พิมพ์สติกเกอร์')
    await h.waitText('พิมพ์เสร็จแล้ว', 30_000)
    if (await h.ev(() => window.__printer.asked.length) !== 2) throw new Error('ใส่กระดาษแล้วพิมพ์ต่อได้เลย ไม่ต้องเลือกเครื่องใหม่')
    await open('other')
    await click('เชื่อมต่อเครื่องพิมพ์')
    await h.waitText('เว็บยังสั่งพิมพ์เครื่อง หูฟังจำลอง ไม่ได้')
    if (await h.ev(() => localStorage.getItem('pp142.printer.name'))) throw new Error('ไม่จำเครื่องที่พิมพ์ไม่ได้')
    return 'ยกเลิกเงียบ · กระดาษหมดแล้วพิมพ์ต่อ · เครื่องที่ไม่รองรับบอกชื่อ'
  })

  await step('direct-print-unsupported-phone', async () => {
    await h.ev(() => { Object.defineProperty(navigator, 'bluetooth', { configurable: true, value: undefined }) })
    await h.ev(id => { location.hash = `#/label?id=${id}` }, long)
    await h.waitText('ใช้ได้กับ Chrome บนมือถือ Android เท่านั้น')
    if (await h.ev(() => [...document.querySelectorAll('button')].some(b => /พิมพ์สติกเกอร์|เชื่อมต่อ/.test(b.textContent)))) throw new Error('ไม่ควรมีปุ่ม')
  })

  for (const [who, lang, w] of [['admin1', 'th', 375], ['admin1', 'th', 768], ['admin1', 'th', 1440], ['qc', 'my', 375]]) await step(`connect-card-${lang}-${w}`, async () => {
    const say = (th, my) => lang === 'my' ? my : th
    const shot = async name => {
      const over = await h.ev(() => {
        const page = document.querySelector('section[aria-label]').parentElement
        return [...page.querySelectorAll('*')].filter(e => e.getBoundingClientRect().right > innerWidth - 8).map(e => e.textContent.slice(0, 40))
      })
      if (over.length) throw new Error(name + ' ล้น ' + JSON.stringify(over))
      await h.screenshot(`connect-${lang}-${w}-${name}`)
    }
    await h.goto(who, '#/inbox', w)
    await h.ev(l => { localStorage.setItem('pp142-lang', l); localStorage.setItem('pp142.label.size', 'sticker'); localStorage.removeItem('pp142.printer.name') }, lang)
    await h.goto(who, '#/inbox', w)
    await fakeBluetooth('mxw')
    await h.ev(id => { location.hash = `#/label?id=${id}` }, long)
    await ready()
    await shot('1-first')
    await h.ev(() => { const p = window.__printer; p.hold = new Promise(r => { p.go = r }); p.holdConnect = new Promise(r => { p.connect = r }) })
    await click(say('เชื่อมต่อเครื่องพิมพ์', 'ပရင်တာ ချိတ်မယ်'))
    await h.waitText(say('แตะชื่อเครื่องพิมพ์ในรายการ', 'စာရင်းထဲက ပရင်တာ နာမည် နှိပ်ပါ'))
    await shot('2-pick')
    await h.ev(() => window.__printer.go())
    await h.waitText(say('กำลังเชื่อมต่อ MXW01', 'MXW01 ချိတ်နေတယ်'))
    await shot('3-connecting')
    await h.ev(() => window.__printer.connect())
    await h.waitText(say('พร้อมพิมพ์', 'ထုတ်လို့ ရပြီ'))
    await shot('4-ready')
    await click(say('พิมพ์สติกเกอร์', 'စတစ်ကာ ထုတ်မယ်'))
    await h.ev(async () => { while (Number(document.querySelector('[role=progressbar]')?.getAttribute('aria-valuenow') ?? 0) < 45) await new Promise(r => setTimeout(r, 50)) })
    await shot('5-printing')
    await h.waitText(say('พิมพ์เสร็จแล้ว', 'ထုတ်ပြီးပြီ'), 30_000)
    await shot('6-done')
    await h.ev(() => { window.__printer.state = 1 })
    await click(say('พิมพ์อีกใบ', 'နောက်တစ်ရွက် ထုတ်မယ်'))
    await h.waitText(say('กระดาษหมดหรือใส่ไม่ตรง', 'စက္ကူ ကုန်နေတယ်'))
    await shot('7-paper')
    await h.goto(who, `#/label?id=${long}`, w)
    await h.waitText(say('เครื่องที่ใช้ครั้งก่อน', 'အရင်တစ်ခါ သုံးတဲ့စက်'))
    await shot('8-reload')
    await h.ev(() => { localStorage.setItem('pp142-lang', 'th') })
  })

  await step('size-remembered-and-a5', async () => {
    await h.goto('admin1', `#/label?id=${short}`, 768)
    await ready()
    await click('A5')
    await h.waitText('ลายเซ็น')
    const a5 = await box('job-label-a5')
    if (a5.pages !== 1 || Math.abs(a5.mm[0] - 148) > 0.5 || Math.abs(a5.mm[1] - 210) > 0.5) throw new Error(JSON.stringify(a5))
    await click('50 × 70 มม.')
    await ready()
    return `จำขนาดที่เลือก · A5 ${a5.mm.join(' × ')} มม.`
  })

  for (const [size, lang, w, boxes] of [['sticker', 'th', 375], ['sticker', 'th', 768], ['sticker', 'th', 1440], ['large', 'th', 375], ['large', 'th', 768], ['large', 'th', 1440], ['large', 'my', 375], ['a5', 'my', 375], ['sticker', 'th', 375, 4], ['large', 'th', 1440, 4], ['large', 'my', 375, 4]]) await step(`responsive-${size}-${lang}-${w}${boxes ? '-boxes' : ''}`, async () => {
    const who = lang === 'my' ? 'qc' : 'admin1'
    await h.goto(who, '#/inbox', w)
    await h.ev((l, v) => { localStorage.setItem('pp142-lang', l); localStorage.setItem('pp142.label.size', v) }, lang, size)
    await h.goto(who, `#/label?id=${long}`, w)
    if (size !== 'a5') await ready()
    else await h.waitText('SC889302-0002-0004')
    if (boxes) { for (let i = 1; i < boxes; i++) { await h.ev(() => document.querySelector('button[aria-label="เพิ่มจำนวนกล่อง"], button[aria-label="ဘူး တိုးမယ်"]').click()); await new Promise(r => setTimeout(r, 50)) } await new Promise(r => setTimeout(r, 1500)) }
    const m = await h.measureFloorUx(w)
    const small = Array.isArray(m.smallButtons) ? m.smallButtons.length : m.smallButtons
    const over = await h.ev(() => [...document.querySelector('[role=group]').parentElement.querySelectorAll('*')].filter(e => e.getBoundingClientRect().right > innerWidth - 8).map(e => e.textContent.slice(0, 40)))
    if (m.mainOverflow > 1 || m.overflows.length || small || over.length) throw new Error(JSON.stringify([m, over]).slice(0, 400))
    await h.screenshot(`label-${size}-${lang}-${w}${boxes ? '-boxes' : ''}`)
  })
} finally {
  await chrome.close()
  await stack.close?.()
}
console.log(`${results.filter(Boolean).length}/${results.length}`)
process.exit(results.every(Boolean) ? 0 : 1)
