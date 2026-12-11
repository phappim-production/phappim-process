// คลังแพทเทิร์น + ใบสั่งตัด: นำเข้าไฟล์ .ai (PDF Compatible) → ตั้งไซซ์/ชิ้น → ฝ่ายผลิตออกใบจากรายละเอียดงาน → พิมพ์ A4 แนวนอน · ระบบจำลองในเครื่องเท่านั้น
// ใช้ไฟล์แพทเทิร์นจำลองที่สร้างในสคริปต์ · ใส่ QA_PATTERN_FILE เพื่อลองไฟล์จริงในเครื่อง (ห้าม commit ไฟล์จริง)
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startLocalStack } from './server.mjs'
import { openChrome, waitFor } from './chrome.mjs'

const CM = 72 / 2.54
const poly = pts => pts.map(([x, y], i) => `${(x * CM).toFixed(1)} ${(y * CM).toFixed(1)} ${i ? 'l' : 'm'}`).join('\n') + '\nh S\n'
const rect = (x, y, w, h) => poly([[x, y], [x + w, y], [x + w, y + h], [x, y + h]])
// เสื้อยืด 1 ไซซ์ต่อหน้า: ตัวหน้าคอลึกกว่าตัวหลัง · แขน 2 ชิ้นเท่ากัน · ขอบคอเป็นแถบยาว · ตัวเลขไซซ์ระบายทึบ (ต้องไม่นับเป็นชิ้น)
function teePage(grow) {
  const w = 46 + grow * 2.5, h = 67 + grow * 2.5, sw = 40 + grow, sh = 22 + grow
  const H = h + 12
  const front = poly([[2, 2], [2 + w / 2 - 9, 2], [2 + w / 2, 2 + 10], [2 + w / 2 + 9, 2], [2 + w, 2], [2 + w, 2 + h], [2, 2 + h]])
  const back = poly([[w + 6, 2], [w + 6 + w / 2 - 9, 2], [w + 6 + w / 2, 2 + 3], [w + 6 + w / 2 + 9, 2], [2 * w + 6, 2], [2 * w + 6, 2 + h], [w + 6, 2 + h]])
  const label = `${(4 * CM).toFixed(1)} ${((H - 9) * CM).toFixed(1)} ${(6 * CM).toFixed(1)} ${(6 * CM).toFixed(1)} re f\n`
  const body = '2 w\n' + front + back + rect(2 * w + 10, 2, sw, sh) + rect(2 * w + 10, sh + 6, sw, sh) + rect(2, h + 5, 57 + grow, 5) + label
  return { width: 150 * CM, height: H * CM, body }
}
// Illustrator แบบ Large Canvas: พิกัดในไฟล์เล็กลง 10 เท่า + UserUnit 10 · เขียนไซซ์เป็นตัวหนังสือในหน้า
function largeCanvasPage(grow, size) {
  const p = teePage(grow)
  const text = `BT /F1 6 Tf 20 20 Td (${size}) Tj ET\n`
  return { width: p.width / 10, height: p.height / 10, body: '0.1 0 0 0.1 0 0 cm\n' + p.body + '1 0 0 1 0 0 cm\n' + text, extra: '/UserUnit 10' }
}
function buildPdf(pages) {
  const objs = []
  const add = s => { objs.push(s); return objs.length }
  const catalog = add('')
  const pagesId = add('')
  const font = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>')
  const kids = pages.map(p => {
    const content = add(`<< /Length ${Buffer.byteLength(p.body)} >>\nstream\n${p.body}endstream`)
    return add(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${p.width.toFixed(2)} ${p.height.toFixed(2)}] /Contents ${content} 0 R /Resources << /Font << /F1 ${font} 0 R >> >> ${p.extra ?? ''} >>`)
  })
  objs[catalog - 1] = `<< /Type /Catalog /Pages ${pagesId} 0 R >>`
  objs[pagesId - 1] = `<< /Type /Pages /Kids [${kids.map(k => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`
  let out = '%PDF-1.4\n'
  const offsets = objs.map((o, i) => { const at = Buffer.byteLength(out); out += `${i + 1} 0 obj\n${o}\nendobj\n`; return at })
  const xref = Buffer.byteLength(out)
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map(o => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`
  out += `trailer\n<< /Size ${objs.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return Buffer.from(out, 'latin1')
}

const stack = await startLocalStack()
if (!/^http:\/\/127\.0\.0\.1:/.test(stack.origin)) throw new Error('ต้องเป็นระบบในเครื่องเท่านั้น')
const chrome = await openChrome({ origin: stack.origin, filesOrigin: stack.filesOrigin })
const h = chrome.wrap(chrome.main)
const logs = () => chrome.main.logs.filter(e => !String(e.text ?? '').startsWith("Blocked attempt to show a 'beforeunload'"))
const results = []
const sql = async (q, params = []) => {
  const r = await (await fetch(stack.origin + '/__qa/sql', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sql: q, params }) })).json()
  if (r.message) throw new Error(r.message)
  return r.rows
}
const as = (user, call, args) => sql(`with c as materialized (select set_config('request.jwt.claim.sub', $1, false) x) select ${call} from c`, [user, ...args])
async function step(id, fn) {
  const before = logs().length
  try {
    const d = await fn()
    const errs = logs().slice(before)
    if (errs.length) throw new Error('console: ' + JSON.stringify(errs).slice(0, 400))
    results.push(true)
    console.log(`PASS ${id} ${d ?? ''}`)
  } catch (e) {
    results.push(false)
    console.log(`FAIL ${id} · ${e?.message ?? e}`)
  }
}
const bodyText = () => h.ev(() => document.body.innerText.replace(/\s+/g, ' '))
const noSideScroll = async () => {
  const over = await h.ev(() => document.documentElement.scrollWidth - window.innerWidth)
  if (over > 1) throw new Error(`หน้าล้นด้านข้าง ${over}px`)
}
const buttons = () => h.ev(() => [...document.querySelectorAll('button, a')].filter(b => b.getClientRects().length).map(b => b.textContent.replace(/\s+/g, ' ').trim()))

try {
  const dir = await mkdtemp(join(tmpdir(), 'qa-cut-'))
  const synthetic = join(dir, 'เสื้อคอกลม ทดสอบ.ai')
  await writeFile(synthetic, buildPdf([teePage(0), teePage(1), teePage(2)]))
  const largeCanvas = join(dir, 'เสื้อแคนวาสใหญ่ S-XL.ai')
  await writeFile(largeCanvas, buildPdf([largeCanvasPage(2, 'L'), largeCanvasPage(0, 'S'), largeCanvasPage(3, 'xl')]))
  const broken = join(dir, 'ไม่ใช่ PDF.ai')
  await writeFile(broken, '%!PS-Adobe-3.0 ไฟล์ทดสอบที่ไม่ได้บันทึกแบบ PDF Compatible')

  await fetch(stack.origin + '/__qa/reset', { method: 'POST' })
  await sql('update public.production_settings set materials_check = false')
  const accounts = await (await fetch(stack.origin + '/__qa/accounts')).json()
  const id = k => accounts.find(a => a.key === k).id
  const [{ id: job }] = await as(id('admin1'), `public.receive_job(p_confirmation_no => 'SC889001', p_customer_name => 'ร้านทดสอบใบสั่งตัด', p_job_name => 'เสื้อทีมฟุตบอล', p_product_type_code => 'tshirt',
    p_qty => 77, p_unit => 'ตัว', p_due_date => (current_date + 20), p_route_code => 'cut_only', p_confirmation_pdf_path => null,
    p_spare_qty => 0, p_confirmation_rev => 0, p_spec => '{}'::jsonb, p_needs_sample => false) as id`, [])
  await sql(`update public.jobs set spec = $2::jsonb where id = $1`, [job, JSON.stringify({ product: 'tshirt', p: { tshirt: { fabric_color: 'ดำ', sizes: [{ q: { S: 20, M: 30, L: 25, '5XL': 2 } }] } } })])

  await step('patterns-menu-and-empty', async () => {
    await h.goto('prod1', '#/patterns', 1440)
    await h.waitText('ยังไม่มีแพทเทิร์น')
    if (!(await buttons()).some(t => t.includes('คลังแพทเทิร์น'))) throw new Error('ไม่มีเมนูคลังแพทเทิร์น')
    return 'ฝ่ายผลิตเห็นเมนู + หน้าว่างบอกวิธีนำเข้า'
  })

  await step('import-not-pdf-compatible', async () => {
    await h.uploadFiles('input[type="file"]', [broken])
    await h.waitText('Create PDF Compatible File', 15000)
    return 'ไฟล์ที่ไม่ได้บันทึกแบบ PDF Compatible บอกวิธีแก้'
  })

  await step('import-synthetic-tee', async () => {
    await h.uploadFiles('input[type="file"]', [synthetic])
    await h.waitText('ระบบเดาชิ้นเสื้อยืดให้แล้ว', 20000)
    const sizes = await h.ev(() => [...document.querySelectorAll('select[aria-label^="ไซซ์ของหน้า"]')].map(s => s.value))
    if (sizes.join() !== 'SS,S,M') throw new Error('ไซซ์เริ่มต้น ' + sizes.join())
    for (const [i, v] of ['S', 'M', 'L'].entries()) await h.selectOption('select[aria-label^="ไซซ์ของหน้า"]', v, { index: i })
    const names = await h.ev(() => [...document.querySelectorAll('input[aria-label^="ชื่อชิ้นที่"]')].map(i => i.value))
    if (names.join() !== 'ตัวหน้า,ตัวหลัง,แขนขวา,แขนซ้าย,ขอบคอ') throw new Error('ชื่อชิ้น ' + names.join())
    const lines = await h.ev(() => [...document.querySelectorAll('select')].filter(s => s.closest('label')?.textContent.startsWith('เส้น')).length)
    if (lines !== 15) throw new Error(`ช่องเส้น ${lines} (ตัวเลขไซซ์ระบายทึบต้องไม่นับ)`)
    await h.screenshot('cut-import-1440', { fullPage: true })
    await h.clickButton('บันทึกเข้าคลัง · 3 ไซซ์')
    await h.waitText('บันทึกแพทเทิร์น "เสื้อคอกลม ทดสอบ" แล้ว')
    const [row] = await sql(`select product_type_code p, jsonb_array_length(data->'pieces') pieces, (select string_agg(s->>'id', ',') from jsonb_array_elements(data->'sizes') s) sizes from public.patterns`)
    if (row.p !== 'tshirt' || row.pieces !== 5 || row.sizes !== 'S,M,L') throw new Error(JSON.stringify(row))
    return 'เดาชิ้นเสื้อยืดครบ 5 · ตั้งไซซ์ S/M/L · บันทึกพร้อมสินค้าเสื้อยืด'
  })

  await step('import-large-canvas-and-size-labels', async () => {
    await h.goto('prod1', '#/patterns', 1440)
    await h.waitText('เสื้อคอกลม ทดสอบ')
    await h.uploadFiles('input[type="file"]', [largeCanvas])
    await h.waitText('ระบบเดาชิ้นเสื้อยืดให้แล้ว', 20000)
    const sizes = await h.ev(() => [...document.querySelectorAll('select[aria-label^="ไซซ์ของหน้า"]')].map(s => s.value))
    if (sizes.join() !== 'L,S,XL') throw new Error('ไซซ์จากตัวหนังสือในหน้า ' + sizes.join())
    const dims = await h.ev(() => [...document.querySelectorAll('p')].map(p => p.textContent).filter(t => t.startsWith('หน้าผ้า')))
    if (!dims[0]?.startsWith('หน้าผ้า 150 ซม.')) throw new Error('ขนาดหน้าผ้า ' + dims[0])
    const said = await h.ev(() => [...document.querySelectorAll('p')].some(p => p.textContent === 'ในไฟล์เขียนว่า “xl”'))
    if (!said) throw new Error('ไม่บอกไซซ์ที่เขียนในไฟล์')
    const badge = await h.ev(() => Math.max(...[...document.querySelectorAll('svg circle')].map(c => c.getBoundingClientRect().width)))
    if (badge > 40) throw new Error(`ตัวเลขบนผังใหญ่ ${badge}px`)
    await h.screenshot('cut-import-large-canvas')
    await h.clickButton('ยกเลิก')
    return 'ไฟล์ UserUnit 10 ได้หน้าผ้า 150 ซม. · ไซซ์ L/S/XL จากตัวหนังสือในหน้า · ตัวเลขบนผังขนาดปกติ'
  })

  await step('patterns-page-widths', async () => {
    for (const w of [375, 768]) {
      await h.goto('prod1', '#/patterns', w)
      await h.waitText('เสื้อคอกลม ทดสอบ')
      await noSideScroll()
      await h.screenshot(`cut-patterns-${w}`)
    }
    await h.goto('sup1', '#/patterns', 375)
    await h.waitText('เสื้อคอกลม ทดสอบ')
    if ((await buttons()).some(t => t.includes('นำเข้าไฟล์') || t.includes('ลบออกจากคลัง'))) throw new Error('ผู้ควบคุมงานเห็นปุ่มนำเข้า/ลบ')
    return '375/768 ไม่ล้น · ผู้ควบคุมงานดูได้อย่างเดียว'
  })

  await step('drawer-issue-button-production', async () => {
    await h.goto('prod1', `#/board?job=${job}`, 1440)
    await h.waitText('SC889001')
    await waitFor(() => h.ev(() => {
      const a = [...document.querySelectorAll('[role="dialog"] a')].find(x => x.textContent.trim() === 'ออกใบสั่งตัด')
      if (!a) return false
      if (!a.className.includes('bg-brand')) return 'ไม่ใช่ปุ่มหลัก'
      a.click()
      return true
    }), 'ปุ่มออกใบสั่งตัดในรายละเอียดงาน')
    await h.waitText('ออกใบสั่งตัด ฉบับที่ 1')
    return 'ปุ่ม "ออกใบสั่งตัด" ในรายละเอียดงานพาไปหน้าออกใบ'
  })

  await step('issue-form-prefill-and-issue', async () => {
    await h.goto('prod1', `#/cut-order?id=${job}`, 1440)
    await h.waitText('ออกใบสั่งตัด ฉบับที่ 1')
    const qty = await h.ev(() => Object.fromEntries([...document.querySelectorAll('input[aria-label^="จำนวนไซซ์"]')].map(i => [i.getAttribute('aria-label').replace('จำนวนไซซ์ ', ''), i.value])))
    if (JSON.stringify(qty) !== JSON.stringify({ S: '20', M: '30', L: '25' })) throw new Error('จำนวนเริ่มต้น ' + JSON.stringify(qty))
    await h.waitText('แพทเทิร์นนี้ไม่มีไซซ์ 5XL (2 ตัว)')
    await h.fillInput('input[placeholder="ชนิดผ้า · สี"]', 'ผ้าริบ · ดำ', { index: 1 })
    await h.fillInput('input[placeholder="เช่น ตัดผ้าสีดำก่อน"]', 'ตัดไซซ์ M ก่อน')
    await h.waitText('ตัวอย่างใบที่จะออก')
    await h.screenshot('cut-issue-form-1440', { fullPage: true })
    await h.clickButton('ออกใบสั่งตัด · 75 ตัว')
    await h.waitText('ออกใบสั่งตัดฉบับที่ 1 แล้ว')
    const text = await bodyText()
    for (const t of ['ရှေ့ခြမ်း', 'နောက်ခြမ်း', 'ညာဘက် လက်', 'ဘယ်ဘက် လက်', 'လည်ပင်းပတ်', 'ตัดไซซ์ M ก่อน', 'ผ้าริบ · ดำ', 'ดำ']) if (!text.includes(t)) throw new Error('ใบไม่มี ' + t)
    const [ev] = await sql(`select payload from public.events where job_id = $1 and type = 'cut_order_issued'`, [job])
    if (ev?.payload.total !== 75) throw new Error(JSON.stringify(ev))
    const tick = await h.ev(() => document.querySelectorAll('.cs-table input, .cs-table .done').length)
    if (tick) throw new Error('ตารางมีช่องติ๊ก')
    return 'ดึงจำนวนจากใบยืนยัน · เตือนไซซ์ที่ไม่มี · ออกใบ 75 ตัว · ใบสองภาษา ไม่มีช่องติ๊ก'
  })

  await step('print-a4-landscape', async () => {
    const pdf = await h.printPdf('cut-sheet')
    const raw = (await import('node:fs')).readFileSync(pdf.path, 'latin1')
    const pages = (raw.match(/\/Type\s*\/Page[^s]/g) ?? []).length
    const box = raw.match(/\/MediaBox\s*\[\s*0 0 ([\d.]+) ([\d.]+)/)
    if (pdf.header !== '%PDF-' || pages !== 1) throw new Error(`PDF ${pages} หน้า`)
    if (!box || Number(box[1]) < Number(box[2])) throw new Error('ไม่ใช่แนวนอน ' + box?.slice(1).join('×'))
    return `PDF ${pages} หน้า แนวนอน ${box[1]}×${box[2]} pt`
  })

  await step('cut-order-page-widths', async () => {
    const hash = await h.ev(() => location.hash)
    for (const w of [375, 768]) {
      await h.goto('prod1', hash, w)
      await h.waitText('พิมพ์ใบสั่งตัด')
      await noSideScroll()
      await h.screenshot(`cut-order-${w}`)
    }
    await h.goto('prod1', hash, 1440)
    await h.waitText('พิมพ์ใบสั่งตัด')
    return 'หน้าใบสั่งตัด 375/768 ไม่ล้นด้านข้าง'
  })

  await step('drawer-shows-issued', async () => {
    await h.goto('prod1', `#/board?job=${job}`, 375)
    await h.waitText('ใบสั่งตัด · ออกแล้ว')
    await h.waitText('ออกใบสั่งตัด ฉบับที่ 1 · 75 ตัว')
    await noSideScroll()
    return 'รายละเอียดงานขึ้น "ใบสั่งตัด · ออกแล้ว" + ประวัติ'
  })

  await step('cut-staff-and-admin-view-only', async () => {
    for (const who of ['staff_single', 'admin1']) {
      await h.goto(who, `#/cut-order?id=${job}`, 375)
      await h.waitText(who === 'staff_single' ? 'ညှပ်ဖို့ စာရွက်' : 'พิมพ์ใบสั่งตัด')
      if ((await buttons()).some(t => t.includes('ออกใบสั่งตัดใหม่'))) throw new Error(`${who} เห็นปุ่มออกใบ`)
      await noSideScroll()
      await h.screenshot(`cut-view-${who}-375`)
    }
    return 'พนักงานตัด (พม่า) + แอดมินเปิดดู/พิมพ์ได้ ออกใบไม่ได้'
  })

  await step('reissue-keeps-history', async () => {
    await h.goto('prod1', `#/cut-order?id=${job}`, 768)
    await h.clickButton('ออกใบสั่งตัดใหม่')
    await h.waitText('ออกใบสั่งตัด ฉบับที่ 2')
    await h.fillInput('input[aria-label="จำนวนไซซ์ L"]', '0')
    await h.clickButton('ออกใบสั่งตัด · 50 ตัว')
    await h.waitText('ออกใบสั่งตัดฉบับที่ 2 แล้ว')
    await h.selectOption('select', '1')
    await h.waitText('ฉบับเก่า · ใช้ฉบับที่ 2')
    await noSideScroll()
    return 'ฉบับ 2 เป็นฉบับใช้ · ฉบับ 1 ยังเปิดดูได้'
  })

  await step('many-pieces-and-sizes-fit-a4', async () => {
    const SIZES = ['SS', 'S', 'M', 'L', 'XL', '2XL', '3XL', '4XL', '5XL', '6XL', '7XL', '8XL']
    const pieces = Array.from({ length: 10 }, (_, i) => ({ key: `p${i + 1}`, th: `ชิ้นทดสอบยาวมาก ${i + 1}`, per: i === 2 ? 2 : 1, fabric: i === 9 ? 'rib' : 'main' }))
    const data = { pieces, sizes: SIZES.map(id => ({ id, w: 150, h: 120, shapes: pieces.map((p, i) => ({ piece: p.key, d: `M${(i % 5) * 30} ${Math.floor(i / 5) * 50}h25v40h-25Z`, box: [(i % 5) * 30, Math.floor(i / 5) * 50, 25, 40] })) })) }
    const [{ r: pattern }] = await as(id('prod1'), `public.save_pattern(null, 0, 'โปโลทดสอบ 10 ชิ้น', null, null, $2::jsonb) as r`, [JSON.stringify(data)])
    const [{ id: big }] = await as(id('admin1'), `public.receive_job(p_confirmation_no => 'SC889002', p_customer_name => 'ร้านทดสอบไซซ์ครบ', p_job_name => 'เสื้อโปโลบริษัท', p_product_type_code => 'tshirt',
      p_qty => 15000, p_unit => 'ตัว', p_due_date => (current_date + 30), p_route_code => 'cut_only', p_confirmation_pdf_path => null,
      p_spare_qty => 0, p_confirmation_rev => 0, p_spec => '{}'::jsonb, p_needs_sample => false) as id`, [])
    await as(id('prod1'), `public.issue_cut_order($2::uuid, $3::uuid, 1, $4::jsonb, '{}'::jsonb, null) as r`, [big, pattern.id, JSON.stringify(Object.fromEntries(SIZES.map(s => [s, 1250])))])
    await h.goto('prod1', `#/cut-order?id=${big}`, 1440)
    await h.waitText('พิมพ์ใบสั่งตัด')
    const over = await h.ev(() => {
      const out = []
      document.querySelectorAll('.cs-page').forEach((pg, i) => {
        const parts = [...pg.children].map(c => `${c.className.split(' ')[0]}=${Math.round(c.getBoundingClientRect().height)}`).join(' ')
        const rowsH = [...pg.querySelectorAll('.cs-table tr')].map(r => Math.round(r.getBoundingClientRect().height)).join('/')
        if (pg.scrollHeight > pg.clientHeight + 1 || pg.scrollWidth > pg.clientWidth + 1) out.push(`หน้า ${i + 1} ล้น ${pg.scrollWidth}×${pg.scrollHeight} > ${pg.clientWidth}×${pg.clientHeight} (${parts} · แถว ${rowsH})`)
        pg.querySelectorAll('.cs-table th, .cs-table td').forEach(c => { if (c.scrollWidth > c.clientWidth + 1) out.push(`หน้า ${i + 1} ช่อง "${c.textContent.trim().slice(0, 20)}" ล้น`) })
        pg.querySelectorAll('.cs-left').forEach(c => { if (c.scrollWidth > c.clientWidth + 1) out.push(`หน้า ${i + 1} ช่องผังซ้ายล้น ${c.scrollWidth} > ${c.clientWidth}`) })
        const table = pg.querySelector('.cs-table').getBoundingClientRect()
        pg.querySelectorAll('.cs-left *').forEach(e => { const r = e.getBoundingClientRect(); if (r.width && r.right > table.left - 1) out.push(`หน้า ${i + 1} "${e.textContent.trim().slice(0, 15)}" ชนตาราง`) })
        const heights = [...pg.querySelectorAll('.cs-table tbody tr')].map(r => Math.round(r.getBoundingClientRect().height))
        if (Math.max(...heights) - Math.min(...heights) > 2) out.push(`หน้า ${i + 1} แถวสูงไม่เท่ากัน ${heights.join('/')}`)
      })
      return { out, pages: document.querySelector('.cs-sheet')?.querySelectorAll('.cs-page').length ?? 0 }
    })
    if (over.out.length) throw new Error(over.out.slice(0, 5).join(' · '))
    if (over.pages !== 2) throw new Error(`ควรมีตาราง 2 หน้า ได้ ${over.pages}`)
    if (!(await bodyText()).includes('แผ่น 1/2')) throw new Error('ไม่บอกเลขแผ่น')
    const pdf = await h.printPdf('cut-many')
    const raw = (await import('node:fs')).readFileSync(pdf.path, 'latin1')
    const pages = (raw.match(/\/Type\s*\/Page[^s]/g) ?? []).length
    if (pages !== 2) throw new Error(`PDF ${pages} หน้า`)
    await h.ev(() => {
      for (const el of document.body.children) if (!el.classList.contains('cut-print')) el.style.display = 'none'
      document.querySelector('.cut-print').style.display = 'block'
    })
    await h.screenshot('cut-many-print', { fullPage: true })
    await h.ev(() => {
      for (const el of document.body.children) el.style.display = ''
    })
    return '10 ชิ้น × 12 ไซซ์ × 1,250 ตัว: 2 แผ่น (5+5) ไม่มีช่องล้น · แถวสูงเท่ากัน · PDF 2 หน้า'
  })

  await step('double-click-issues-once', async () => {
    await h.goto('prod1', `#/cut-order?id=${job}`, 1440)
    await h.clickButton('ออกใบสั่งตัดใหม่')
    await h.waitText('ออกใบสั่งตัด ฉบับที่ 3')
    await h.ev(() => {
      const b = [...document.querySelectorAll('button')].find(x => /^ออกใบสั่งตัด · /.test(x.textContent.trim()))
      b.click(); b.click(); b.click()
    })
    await h.waitText('ออกใบสั่งตัดฉบับที่ 3 แล้ว')
    await new Promise(r => setTimeout(r, 800))
    const [{ n }] = await sql('select count(*)::int n from public.job_cut_orders where job_id = $1', [job])
    if (n !== 3) throw new Error(`มีใบ ${n} ฉบับ (ควรเป็น 3)`)
    return 'กดรัว 3 ครั้งได้ใบเดียว'
  })

  if (process.env.QA_PATTERN_FILE) {
    await step('real-file-local-only', async () => {
      await h.goto('prod1', '#/patterns', 1440)
      await h.uploadFiles('input[type="file"]', [process.env.QA_PATTERN_FILE])
      await h.waitText('ระบบเดาชิ้นเสื้อยืดให้แล้ว', 60000)
      await h.screenshot('cut-real-import', { fullPage: true })
      await h.clickButton(/^บันทึกเข้าคลัง · \d+ ไซซ์$/)
      await h.waitText('แล้ว')
      await sql(`update public.jobs set spec = $2::jsonb where id = $1`, [job, JSON.stringify({ product: 'tshirt', p: { tshirt: { fabric_color: 'ดำ', sizes: [{ q: { S: 12, M: 40, L: 35, XL: 20, '2XL': 8, '3XL': 4 } }] } } })])
      await h.goto('prod1', `#/cut-order?id=${job}`, 1440)
      await h.clickButton('ออกใบสั่งตัดใหม่')
      const options = await h.ev(() => [...document.querySelectorAll('select option')].map(o => [o.value, o.textContent]))
      const real = options.find(([, t]) => !t.includes('ทดสอบ') && t.includes('ไซซ์') === false && t.includes('ชิ้น'))
      if (real) await h.selectOption('select', real[0])
      await h.clickButton(/^ออกใบสั่งตัด · /)
      await h.waitText('แล้ว · กด')
      await h.printPdf('cut-real-sheet')
      await h.screenshot('cut-real-sheet', { fullPage: true })
      return 'ไฟล์จริงนำเข้า + ออกใบ + PDF (เก็บในเครื่อง)'
    })
  }
} finally {
  await chrome.close()
  await stack.close?.()
}
const failed = results.filter(r => !r).length
console.log(failed ? `ไม่ผ่าน ${failed}` : `ผ่านทั้งหมด ${results.length}`)
process.exit(failed ? 1 : 0)
