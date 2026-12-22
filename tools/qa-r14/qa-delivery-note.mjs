// ใบจัดส่ง: ต้นฉบับ + สำเนาข้อความตรงกัน ใบละ 1 หน้า A4 · รูปม็อคอัพ · ข้อมูลผู้รับหาย · ลูกค้ารับเอง · งานยังไม่เสร็จ · QC พิมพ์จากคิวสถานี (ไทย / พม่า) · บทบาทที่ไม่เกี่ยว · 375/768/1440 · ระบบจำลองในเครื่องเท่านั้น
import { readFile } from 'node:fs/promises'
import { startLocalStack } from './server.mjs'
import { openChrome } from './chrome.mjs'
import { createClient } from '../qa-suite/lib/client.mjs'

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
const need = (text, words) => { for (const w of words) if (!text.includes(w)) throw new Error(`ไม่มี "${w}" ใน ${text.slice(0, 900)}`) }
const without = (text, words) => { for (const w of words) if (text.includes(w)) throw new Error(`ไม่ควรมี "${w}"`) }
const copies = () => h.ev(() => [...document.querySelectorAll('.po-print .dn-sheet')].map(s => s.textContent))
const pages = async name => ((await readFile((await h.printPdf(name)).path)).toString('latin1').match(/\/Type\s*\/Page\b/g) ?? []).length

try {
  await fetch(stack.origin + '/__qa/reset', { method: 'POST' })
  const accounts = await (await fetch(stack.origin + '/__qa/accounts')).json()
  const admin = accounts.find(a => a.key === 'admin1').id
  const receive = async (no, spec, done = true, qty = 35) => {
    const [{ id }] = await sql(`with c as materialized (select set_config('request.jwt.claim.sub', $1, false) x)
      select public.receive_job(p_confirmation_no => $2, p_customer_name => 'บริษัท ลูกค้าจำลอง จำกัด', p_job_name => 'เสื้อทีมจำลอง', p_product_type_code => 'tshirt',
        p_qty => $4, p_unit => 'ตัว', p_due_date => (current_date + 20), p_route_code => 'normal', p_confirmation_pdf_path => null,
        p_spare_qty => 0, p_confirmation_rev => 0, p_spec => $3::jsonb, p_needs_sample => false) as id from c`, [admin, no, JSON.stringify(spec), qty])
    if (done) await sql(`update public.jobs set phase = 'done', station_seq = null, station_status = null, finished_at = now() where id = $1`, [id])
    return id
  }
  const head = { contact: 'คุณทดสอบ', phone: '080-000-0000', delivery: 'รถบริษัทไปส่ง', address: '99/9 ถนนจำลอง แขวงทดสอบ\nเขตทดสอบ กรุงเทพฯ 10000', due_time: '14:30', admin: 'แอดมินจำลอง', admin_phone: '081-111-1111' }
  const pic = name => readFile(new URL(`./demo-img/${name}`, import.meta.url))
  const stored = async (name, type) => { const path = `SC889201/${name.replace('-', '')}`; stack.r2Store.set('mockups/' + path, { bytes: new Uint8Array(await pic(name)), type }); return { name, path } }
  const front = await stored('mockup-front.png', 'image/png'), back = await stored('mockup-back.jpg', 'image/jpeg')
  const spec = { product: 'tshirt', h: head, mockups: [front], p: { tshirt: { box_note: 'แยกกล่องตามสี', sizes: [{ label: 'ดำ', q: { S: 10, M: 20 } }, { label: 'ขาว', q: { L: 5 } }] } } }
  const full = await receive('SC889201', spec)
  const lost = await receive('SC889202', {})
  const dash = await receive('SC889208', { ...spec, h: { ...head, contact: '-', phone: '-' } })
  const pickup = await receive('SC889203', { ...spec, h: { ...head, delivery: 'ลูกค้ารับเองที่โรงงาน', address: '' } })
  const making = await receive('SC889204', spec, false)
  const styles = (n, q) => ({ tshirt: { sizes: Array.from({ length: n }, (_, i) => ({ label: `แบบที่ ${i + 1}`, q })) } })
  const many = await receive('SC889205', { ...spec, mockups: [front, back, front, back, front, back], p: styles(35, { M: 1 }) })
  const wide = await receive('SC889206', { ...spec, p: styles(20, { S: 1, M: 1, L: 1, XL: 1 }) }, true, 80)
  const huge = await receive('SC889207', { ...spec, p: styles(300, { M: 1 }) }, true, 300)

  const body = () => h.ev(() => [...document.querySelectorAll('.po-print .dn-sheet')].map(s => [...s.children].slice(1).map(c => c.innerHTML).join('|')))
  const onePageEach = async name => { const n = await pages(name); if (n !== 2) throw new Error(`${name} PDF ${n} หน้า ต้อง 2`) }

  await step('drawer-to-note', async () => {
    await h.goto('admin1', `#/board?job=${full}`, 1440)
    await h.waitText('พิมพ์ใบจัดส่ง')
    await h.ev(() => [...document.querySelectorAll('a')].find(a => a.textContent.trim() === 'พิมพ์ใบจัดส่ง').click())
    await h.waitText('ใบจัดส่ง · SC889201')
    const [original, copy] = await copies()
    need(original, ['ต้นฉบับ (ตัวจริง)', 'บริษัท ลูกค้าจำลอง จำกัด', 'คุณทดสอบ', '080-000-0000', '99/9 ถนนจำลอง', 'S 10 · M 20', '35 ตัว', 'แอดมินจำลอง 081-111-1111', 'หมายเหตุ:', 'ผู้รับสินค้า'])
    need(copy, ['สำเนา'])
    without(copy, ['ต้นฉบับ (ตัวจริง)']); without(original + copy, ['วันที่ออกใบ', 'สำหรับลูกค้า', 'สำหรับโรงงาน', 'คนขับนำกลับ', 'แยกกล่องตามสี'])
    return 'ป้ายต้นฉบับ / สำเนา · ไม่มีวันที่ออกใบ'
  })

  await step('note-mockup-and-identical-copies', async () => {
    await h.fillInput('input[inputmode="numeric"]', '3')
    await h.fillInput('textarea[placeholder^="เช่น โทรก่อนถึง"]', 'เข้าประตูหลัง\nโทรก่อนถึง')
    const [a, b] = await body()
    if (a !== b) throw new Error('ข้อความต้นฉบับกับสำเนาไม่ตรงกัน')
    need(a, ['เข้าประตูหลัง', 'โทรก่อนถึง', '</b> 3'])
    const pics = await h.ev(async () => Promise.all([...document.querySelectorAll('.po-print .dn-to img')].map(async i => { await i.decode(); return i.naturalWidth })))
    if (pics.length !== 2 || pics.some(w => !w)) throw new Error('รูปม็อคอัพ ' + JSON.stringify(pics))
    await onePageEach('delivery-note')
    return 'รูปขึ้นในกรอบผู้รับ · 2 ฉบับตรงกัน · ฉบับละ 1 หน้า'
  })

  await step('missing-customer-data', async () => {
    await h.goto('admin1', `#/delivery-note?id=${lost}`, 1440)
    await h.waitText('ใบยืนยันไม่มี ผู้ติดต่อ · เบอร์โทร · ที่อยู่จัดส่ง')
    const blanks = await h.ev(() => document.querySelectorAll('.po-print .dn-sheet .dn-address .dn-blank').length)
    if (blanks !== 4) throw new Error(`เส้นที่อยู่ ${blanks}`)
    await h.printPdf('delivery-note-blank')
    await h.fillInput('input[type="tel"]', '089-999-9999')
    await h.waitText('ใบยืนยันไม่มี ผู้ติดต่อ · ที่อยู่จัดส่ง')
    need((await copies())[1], ['089-999-9999'])
    const [{ spec: saved }] = await sql('select spec from public.jobs where id = $1', [lost])
    if (JSON.stringify(saved).includes('089')) throw new Error('แก้ในใบจัดส่งแล้วใบยืนยันเปลี่ยน')
    return 'เตือนช่องที่ขาด · มีเส้นให้เขียน · ใส่เองได้โดยไม่แตะใบยืนยัน'
  })

  await step('dash-counts-as-missing', async () => {
    await h.goto('admin1', `#/delivery-note?id=${dash}`, 1440)
    await h.waitText('ใบยืนยันไม่มี ผู้ติดต่อ · เบอร์โทร ·')
    need((await copies())[0], ['ผู้ติดต่อ:', '99/9 ถนนจำลอง']); without((await copies())[0], ['โทร: -', 'ผู้ติดต่อ: -'])
  })

  await step('pickup-no-address', async () => {
    await h.goto('admin1', `#/delivery-note?id=${pickup}`, 1440)
    await h.waitText('ใบจัดส่ง · SC889203')
    without((await copies())[1], ['ที่อยู่:'])
    without(await h.ev(() => document.body.innerText), ['ใบยืนยันไม่มี'])
  })

  await step('not-done-and-roles', async () => {
    await h.goto('admin1', `#/delivery-note?id=${making}`, 768)
    await h.waitText('ยังไม่เสร็จ')
    if ((await copies()).length) throw new Error('งานยังไม่เสร็จแต่มีใบพิมพ์')
    await h.goto('prod1', `#/delivery-note?id=${full}`, 768)
    await h.waitText('ใบจัดส่ง · SC889201')
    for (const who of ['staff_multi', 'staff_single', 'buyer']) {
      if (!accounts.some(a => a.key === who)) throw new Error('ไม่มีบัญชี ' + who + ' ใน ' + accounts.map(a => a.key))
      await h.goto(who, `#/delivery-note?id=${full}`, 768)
      await h.ev(() => new Promise(r => setTimeout(r, 400)))
      if (await h.ev(() => document.body.textContent.includes('080-000-0000'))) throw new Error(who + ' เห็นเบอร์ลูกค้า')
    }
    return 'งานยังไม่เสร็จพิมพ์ไม่ได้ · พนักงานสถานีอื่นและจัดซื้อเปิดไม่ได้'
  })

  for (const [who, lang, width] of [['qc', 'th', 768], ['qc', 'my', 375], ['staff_qc', 'th', 375]]) {
    await step(`qc-prints-${who}-${lang}-${width}`, async () => {
      await h.goto(who, '#/board', width)
      await h.ev(l => localStorage.setItem('pp142-lang', l), lang)
      await h.goto(who, '#/board', width)
      await h.waitText('SC889201').catch(async () => {
        await h.ev(() => [...document.querySelectorAll('button')].find(b => /^7/.test(b.textContent.trim()))?.click())
        await h.waitText('SC889201')
      })
      const ship = () => h.ev(() => document.querySelector('[aria-labelledby="q-ship"]')?.textContent ?? '')
      if (!await ship()) await h.ev(() => [...document.querySelectorAll('button')].find(b => /^7/.test(b.textContent.trim()))?.click())
      await h.waitText('พร้อมส่ง')
      need(await ship(), ['SC889201', 'SC889203']); without(await ship(), ['SC889204'])
      const m = await h.measureFloorUx(width)
      if (m.mainOverflow > 1 || m.overflows.length) throw new Error('หน้าคิวล้น ' + JSON.stringify(m.overflows))
      await h.ev(() => document.querySelector('[aria-labelledby="q-ship"]').scrollIntoView())
      await h.screenshot(`qc-ready-${who}-${lang}`)
      await h.ev(id => document.querySelector(`[aria-labelledby="q-ship"] a[href="#/delivery-note?id=${id}"]`).click(), full)
      await h.waitText('SC889201')
      await h.waitText(lang === 'my' ? 'မူရင်း + မိတ္တူ' : 'พิมพ์ต้นฉบับ + สำเนา')
      const text = (await copies()).join('')
      need(text, ['ต้นฉบับ (ตัวจริง)', '080-000-0000', '99/9 ถนนจำลอง'])
      if (/[\u1000-\u109f]/.test(text)) throw new Error('ใบที่พิมพ์มีภาษาพม่า')
      await onePageEach(`delivery-note-${who}-${lang}`)
      const p = await h.measureFloorUx(width)
      if (p.mainOverflow > 1 || p.overflows.length) throw new Error('หน้าใบจัดส่งล้น ' + JSON.stringify(p.overflows))
      await h.screenshot(`qc-note-${who}-${lang}`, { fullPage: true })
      await h.goto(who, `#/board?job=${full}`, width)
      await h.ev(() => new Promise(r => setTimeout(r, 1200)))
      if (!await h.ev(id => !!document.querySelector(`[role="dialog"] a[href="#/delivery-note?id=${id}"]`), full)) throw new Error('รายละเอียดงานไม่มีปุ่มพิมพ์')
      await h.ev(() => localStorage.setItem('pp142-lang', 'th'))
      return 'กล่องพร้อมส่ง → ใบจัดส่ง → 2 หน้า'
    })
  }

  await step('always-one-page', async () => {
    for (const [id, last, name] of [[many, 'แบบที่ 35', 'delivery-note-many'], [wide, 'แบบที่ 20', 'delivery-note-wide'], [huge, 'รายการเยอะเกิน 1 หน้า', 'delivery-note-huge']]) {
      await h.goto('admin1', `#/delivery-note?id=${id}`, 1440)
      await h.waitText(last)
      await h.fillInput('textarea[placeholder^="เช่น โทรก่อนถึง"]', 'หมายเหตุยาว '.repeat(20).trim())
      await onePageEach(name)
      const cut = await h.ev(() => [...document.querySelectorAll('.dn-measure .dn-sheet')].some(s => s.scrollWidth > s.clientWidth + 1))
      if (cut) throw new Error(name + ' ล้นด้านข้าง')
    }
    need((await copies())[0], ['แยกตามใบยืนยันการผลิตเลขที่ SC889207', '300 ตัว'])
    await h.goto('admin1', `#/delivery-note?id=${many}`, 1440)
    await h.waitText('งานนี้มี 6 รูป')
    if (await h.ev(() => document.querySelectorAll('.po-print .dn-to img').length) !== 8) throw new Error('ใบต้องแสดง 4 รูปต่อฉบับ')
    return '35 / 20 (4 ไซซ์) / 300 แบบ ฉบับละ 1 หน้า · เกินแล้วอ้างใบยืนยัน'
  })

  const as = async (who, text, params) => (await sql(`with c as materialized (select set_config('request.jwt.claim.sub', $1, false) x) select ${text} as v from c`, [accounts.find(a => a.key === who).id, ...params]))[0].v
  const finish = id => sql(`update public.jobs set phase = 'done', station_seq = null, station_status = null, is_rework = false, rework_qty = null, finished_at = now() where id = $1`, [id])
  await createClient(stack).seedMockJpg('mockups', 'claim-photos/note.jpg')
  const claimOf = async (no, decision = 'fix') => {
    const job = await receive(no, spec)
    await as('admin1', 'public.mark_delivered($2, null)', [job])
    const claim = await as('admin1', `public.open_claim($2, current_date, 5, 'M 5', array['seam'], null, 'here', array['claim-photos/note.jpg'])`, [job])
    await as('qc', `public.inspect_claim($2, 5, 3, 'cut', 'ตะเข็บหลุด', 'fix', '{}')`, [claim])
    await as('manager', `public.decide_claim($2, $3, $4, current_date + 3, null)`, [claim, decision, decision === 'fix' ? 'cut' : null])
    return (await sql('select id from public.jobs where claim_id = $1', [claim]))[0].id
  }

  await step('claim-counts-every-returned-piece', async () => {
    const id = await claimOf('SC889211')
    await finish(id)
    for (const [who, lang, width] of [['admin1', 'th', 1440], ['qc', 'my', 375], ['staff_qc', 'th', 768]]) {
      await h.goto(who, '#/board', width)
      await h.ev(l => localStorage.setItem('pp142-lang', l), lang)
      await h.goto(who, `#/delivery-note?id=${id}`, width)
      await h.waitText(lang === 'my' ? 'ပြဿနာမတွေ့ 2' : 'ไม่พบปัญหา 2 ตัว · คืนลูกค้าพร้อมกัน')
      for (const text of await copies()) { need(text, ['SC889211-C1', 'รวมทั้งหมด5 ตัว']); without(text, ['3 ตัว', 'ไม่พบปัญหา']) }
      const m = await h.measureFloorUx(width)
      if (m.mainOverflow > 1 || m.overflows.length) throw new Error(`${width}px ล้น ` + JSON.stringify(m.overflows))
      await h.screenshot(`delivery-note-claim-${width}`, { fullPage: true })
      await h.ev(() => localStorage.setItem('pp142-lang', 'th'))
    }
    await onePageEach('delivery-note-claim')
    return 'รับมา 5 แก้ 3 ไม่พบปัญหา 2 → ใบ 5 ตัว'
  })

  await step('split-claim-one-note', async () => {
    const id = await claimOf('SC889212', 'remake')
    const second = await as('admin1', 'public.split_job($2, 1)', [id])
    const other = (await sql(`select id from public.jobs where confirmation_no = 'SC889212-C1-2'`))[0]?.id
    if (!other) throw new Error('แบ่งงานเคลมไม่ได้ ' + JSON.stringify(second))
    await finish(id)
    await h.goto('admin1', `#/delivery-note?id=${id}`, 768)
    await h.waitText('ยังทำไม่ครบ รอ SC889212-C1-2')
    if ((await copies()).length) throw new Error('ยังทำไม่ครบแต่มีใบพิมพ์')
    await finish(other)
    for (const part of [id, other]) {
      await h.goto('admin1', `#/delivery-note?id=${part}`, 768)
      await h.waitText('ใบนี้รวม SC889212-C1 · SC889212-C1-2 แล้ว')
      for (const text of await copies()) { need(text, ['รวมทั้งหมด5 ตัว']); without(text, ['SC889212-C1-2']) }
    }
    return 'เปิดจากใบไหนก็ได้ใบเดียวกัน 5 ตัว · ยังไม่ครบพิมพ์ไม่ได้'
  })

  await step('responsive', async () => {
    for (const w of [375, 768, 1440]) {
      await h.goto('admin1', `#/delivery-note?id=${full}`, w)
      await h.waitText('ใบจัดส่ง · SC889201')
      const m = await h.measureFloorUx(w)
      const over = await h.ev(() => document.documentElement.scrollWidth - window.innerWidth)
      const small = Array.isArray(m.smallButtons) ? m.smallButtons.length : m.smallButtons
      if (over > 1 || m.mainOverflow > 1 || m.overflows.length || small) throw new Error(`${w}px ${JSON.stringify({ over, main: m.mainOverflow, overflows: m.overflows, small: m.smallButtons })}`)
      await h.screenshot(`delivery-note-${w}`, { fullPage: true })
    }
  })
} finally {
  await chrome.close()
  await stack.close?.()
}
console.log(`${results.filter(Boolean).length}/${results.length}`)
process.exit(results.every(Boolean) ? 0 : 1)
