// รูปม็อคอัพคมพอพิมพ์ PDF: ฟอร์มเก็บ 2400 px (ฝาก IndexedDB) → ส่งเข้าระบบ 2000 px → สั่งซ้ำใช้ไฟล์เดิมไม่บีบซ้ำ · รูปเล็กเตือนตอนเลือก · ระบบจำลองในเครื่องเท่านั้น
import assert from 'node:assert/strict'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startLocalStack } from './server.mjs'
import { openChrome, waitFor } from './chrome.mjs'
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

function jpegSize(bytes) {
  for (let i = 2; i < bytes.length - 9;) {
    if (bytes[i] !== 0xff) { i++; continue }
    const m = bytes[i + 1]
    const len = (bytes[i + 2] << 8) | bytes[i + 3]
    if (m >= 0xc0 && m <= 0xc3) return { h: (bytes[i + 5] << 8) | bytes[i + 6], w: (bytes[i + 7] << 8) | bytes[i + 8] }
    i += 2 + len
  }
  return null
}
const idbKeys = () => t.ev(() => new Promise(res => {
  const r = indexedDB.open('pp142-images', 1)
  r.onupgradeneeded = () => { if (!r.result.objectStoreNames.contains('imgs')) r.result.createObjectStore('imgs') }
  r.onsuccess = () => { const q = r.result.transaction('imgs').objectStore('imgs').getAllKeys(); q.onsuccess = () => res(q.result) }
  r.onerror = () => res(null)
}))
const naturalWidth = src => t.ev(s => new Promise(res => { const i = new Image(); i.onload = () => res({ w: i.naturalWidth, h: i.naturalHeight }); i.onerror = () => res(null); i.src = s }), src)

async function fillTshirt(no) {
  await t.goto('admin1', '', 1440, '/confirmation')
  await t.waitText('ใบยืนยันการผลิต')
  await t.ev(() => { if (document.body.classList.contains('preview')) togglePreview(false); state = fresh(); state.pickOpen = false; renderForm() })
  for (const [k, v] of [['doc_no', no], ['issue_date', '2099-01-01'], ['admin', 'แอดมิน 1'], ['due_date', '2099-01-20'], ['customer', 'ร้านรูปคมจำลอง'], ['contact', 'คุณเอ'], ['phone', '0800000000'], ['job_name', 'เสื้อทีม']]) {
    await t.fillInput(`[data-s="h"][data-k="${k}"]`, v)
  }
  await t.ev(() => {
    const radio = (s, k, v) => document.querySelector(`input[type="radio"][data-s="${s}"][data-k="${k}"][value="${v}"]`)?.click()
    const check = (s, k, v) => { const el = document.querySelector(`input[type="checkbox"][data-s="${s}"][data-k="${k}"][value="${v}"]`); if (el && !el.checked) el.click() }
    radio('h', 'sample', 'ไม่ขึ้นตัวอย่าง')
    radio('h', 'delivery', 'ลูกค้ารับเองที่โรงงาน')
    radio('p', 'fabric', 'ไมโครเรียบ'); check('p', 'fit', 'ทรงยูนิเซ็กส์'); radio('p', 'neck', 'คอกลม'); radio('p', 'neck_fabric', 'ผ้าเดียวกับตัว')
    radio('p', 'sleeve', 'แขนสั้น'); radio('p', 'sleeve_end', 'ลาแขนปกติ'); check('p', 'size_sets', 'ไซซ์ผู้ใหญ่'); radio('p', 'size_chart', 'ตารางไซซ์มาตรฐานโรงงาน')
    check('p', 'print_method', 'ซับลิเมชั่น เฉพาะจุด'); radio('p', 'color_match', 'ตามไฟล์ (คลาดเคลื่อนได้ตามปกติของงานพิมพ์)'); radio('p', 'side_seam', 'โพ้งปกติ')
    radio('p', 'hem', 'ลา 1 เข็ม'); radio('p', 'thread', 'ตามสีผ้า'); radio('p', 'neck_label', 'ไม่มี'); radio('p', 'size_label', 'ไม่มี')
    radio('p', 'fold', 'พับแยกตัว'); radio('p', 'bag', 'แพ็ค 1/1 (ถุงแยกตัว)'); radio('p', 'outer_pack', 'ไม่มีแพ็คใหญ่')
  })
  await t.fillInput('[data-s="p"][data-k="fabric_color"]', 'ขาว')
  await t.fillInput('input[data-t="sizes"][data-r="0"][data-c="label"]', 'สีขาว')
  await t.fillInput('input[data-t="sizes"][data-r="0"][data-c="q:M"]', '40')
}

const NO = 'SC-SHARP-1'
let bigPath = ''
let stored = ''
try {
  await t.goto('admin1', '', 1440, '/confirmation')
  await t.waitText('ใบยืนยันการผลิต')
  const b64 = await t.ev(() => {
    const c = document.createElement('canvas'); c.width = 3600; c.height = 2400
    const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height)
    g.strokeStyle = '#000'; g.lineWidth = 1
    for (let x = 0; x < c.width; x += 6) { g.beginPath(); g.moveTo(x + 0.5, 0); g.lineTo(x + 0.5, c.height); g.stroke() }
    g.fillStyle = '#c00'; g.font = '28px sans-serif'
    for (let y = 60; y < c.height; y += 80) g.fillText('ขนาดลาย 8 x 10 ซม. · FRONT LOGO 3600x2400', 40, y)
    return c.toDataURL('image/jpeg', 0.95).split(',')[1]
  })
  const dir = await mkdtemp(join(tmpdir(), 'qa-sharp-'))
  bigPath = join(dir, 'big-mockup.jpg')
  await writeFile(bigPath, Buffer.from(b64, 'base64'))

  await step('form-keeps-2400px-in-indexeddb', async () => {
    await fillTshirt(NO)
    await t.uploadFiles('input[type=file][data-img]', [bigPath])
    await waitFor(() => t.ev(() => !readingImgs && state.imgs.length === 1 && !!state.imgs[0].ref), 'รูปเข้าในฟอร์ม', 20000)
    const m = await t.ev(() => ({ w: state.imgs[0].w, h: state.imgs[0].h, ref: state.imgs[0].ref }))
    assert.deepEqual([m.w, m.h], [2400, 1600])
    const saved = await t.ev(() => JSON.parse(localStorage.getItem('phappim-confirm-v1')).imgs[0])
    assert.equal(saved.src, '', 'localStorage ไม่เก็บ base64 ของรูปที่ฝาก IndexedDB แล้ว')
    assert.equal(saved.ref, m.ref)
    assert.ok((await idbKeys()).includes(m.ref))
    return `${m.w}x${m.h}`
  })

  await step('reload-restores-full-image', async () => {
    await t.goto('admin1', '', 1440, '/confirmation')
    await waitFor(() => t.ev(() => !restoring && state.imgs.length === 1 && /^data:image\//.test(state.imgs[0].src)), 'ดึงรูปคืนหลังรีเฟรช', 15000)
    const size = await naturalWidth(await t.ev(() => state.imgs[0].src))
    assert.deepEqual(size, { w: 2400, h: 1600 })
    const docImg = await t.ev(() => { renderDoc(); return document.querySelector('#doc .d-imgs img')?.getAttribute('src')?.slice(0, 30) ?? null })
    assert.match(docImg ?? '', /^data:image\/jpeg/)
  })

  await step('save-sends-2000px-ref-not-base64', async () => {
    await t.fillInput('[data-s="h"][data-k="doc_no"]', NO)
    await catchAlerts()
    await waitFor(() => t.ev(() => state.imgs.every(m => sysCopies.get(m.src))), 'เตรียมสำเนาเข้าระบบไว้ก่อนกด', 15000)
    // แท็บระบบต้องเปิดในจังหวะกด (Safari / iPad บล็อกหน้าต่างที่เปิดหลังรองาน async)
    const opened = await t.ev(() => { let n = 0; window.open = () => { n++; return null }; document.querySelector('[data-act="savedb"]').click(); return n })
    assert.equal(opened, 1, 'เปิดแท็บระบบทันทีในจังหวะกด')
    await t.waitText(`ส่งใบ ${NO} แล้ว`, 15000)
    const out = await t.ev(() => JSON.parse(localStorage.getItem('pp142.confirmation.outbox')))
    assert.equal(out.mockups.length, 1)
    assert.ok(out.mockups[0].ref && !out.mockups[0].data, JSON.stringify(out.mockups[0]).slice(0, 120))
    assert.ok((await idbKeys()).includes(out.mockups[0].ref))
    return `outbox ${JSON.stringify(out).length} ตัวอักษร`
  })

  await step('system-stores-2000px-and-cleans-up', async () => {
    const ref = await t.ev(() => JSON.parse(localStorage.getItem('pp142.confirmation.outbox')).mockups[0].ref)
    await t.goto('admin1', '#/board?confirmation=save', 1440)
    await t.waitText(`บันทึกใบยืนยัน ${NO} เข้าระบบแล้ว`, 20000)
    const [d] = await sql('select data from public.confirmation_drafts where confirmation_no = $1', [NO])
    stored = d.data.mockups[0].path
    const obj = stack.r2Store.get(`mockups/${stored}`)
    assert.ok(obj, 'ไฟล์อยู่ใน R2')
    const size = jpegSize(obj.bytes)
    assert.deepEqual(size, { w: 2000, h: 1333 })
    assert.equal((await idbKeys()).includes(ref), false, 'ลบสำเนาที่ส่งแล้วออกจาก IndexedDB')
    return `${size.w}x${size.h} · ${Math.round(obj.bytes.length / 1024)} KB`
  })

  await step('reorder-reuses-file-without-recompress', async () => {
    const [d] = await sql('select data from public.confirmation_drafts where confirmation_no = $1', [NO])
    const got = await client.rpc('admin1', 'receive_job', {
      p_confirmation_no: NO, p_customer_name: 'ร้านรูปคมจำลอง', p_job_name: 'เสื้อทีม', p_product_type_code: 'tshirt',
      p_qty: 40, p_unit: 'ตัว', p_due_date: '2099-01-20', p_route_code: 'plain', p_confirmation_pdf_path: null,
      p_spare_qty: 0, p_confirmation_rev: 0, p_spec: d.data, p_needs_sample: false,
    })
    assert.ok(got.ok, JSON.stringify(got.body))
    assert.ok((await client.rpc('admin1', 'set_job_mockup', { p_job: got.body, p_path: stored })).ok)
    await t.goto('admin1', `#/board?job=${got.body}`, 1440)
    await t.clickButton('สั่งซ้ำ (ลูกค้าสั่งงานเดิมอีกครั้ง)')
    await tab.ev(() => { window.open = () => null })
    await t.clickButton('สั่งซ้ำจากใบนี้', { exact: true })
    await waitFor(() => tab.ev(() => location.pathname.startsWith('/confirmation') && document.body.innerText.includes(`ใบสั่งซ้ำจากงาน ${'SC-SHARP-1'}`)), 'ฟอร์มเปิดใบสั่งซ้ำ', 15000)
    await waitFor(() => t.ev(() => !restoring && state.imgs.length === 1 && /^data:image\//.test(state.imgs[0].src)), 'รูปสั่งซ้ำ', 15000)
    assert.equal(await t.ev(() => document.body.innerText.includes('ดึงจากงานเดิมไม่ได้')), false, 'ไม่เตือนว่ารูปหายทั้งที่รูปกำลังดึงคืน')
    const src = await t.ev(() => state.imgs[0].src)
    assert.deepEqual(await naturalWidth(src), { w: 2000, h: 1333 })
    const bytes = Buffer.from(src.split(',')[1], 'base64')
    assert.equal(bytes.length, stack.r2Store.get(`mockups/${stored}`).bytes.length, 'สั่งซ้ำใช้ไฟล์เดิมทั้งไฟล์ ไม่บีบซ้ำ')
  })

  await step('saved-file-reopened-keeps-images-after-refresh', async () => {
    await t.goto('admin1', '', 1440, '/confirmation')
    await waitFor(() => t.ev(() => !restoring && state.imgs.length === 1 && !!state.imgs[0].src), 'ฟอร์มพร้อม', 15000)
    const file = await t.ev(async () => {
      let blob = null
      const keep = URL.createObjectURL
      URL.createObjectURL = b => { blob = b; return 'blob:qa' }
      document.querySelector('[data-act="savefile"]').click()
      URL.createObjectURL = keep
      return JSON.parse(await blob.text())
    })
    assert.equal('ref' in file.imgs[0], false, 'ไฟล์ไม่พา ref ของเครื่องนี้')
    assert.match(file.imgs[0].src, /^data:image\/jpeg/)
    await t.ev(async f => {
      const db = await new Promise(r => { const q = indexedDB.open('pp142-images', 1); q.onsuccess = () => r(q.result) })
      await new Promise(r => { const tx = db.transaction('imgs', 'readwrite'); tx.objectStore('imgs').clear(); tx.oncomplete = r })
      state = fresh(); renderForm(); save()
      loadData(f, 'เปิดไฟล์')
    }, file)
    await waitFor(() => t.ev(() => !!state.imgs[0]?.ref), 'ฝากรูปจากไฟล์เข้าเครื่องใหม่', 15000)
    await new Promise(r => setTimeout(r, 500))
    await t.goto('admin1', '', 1440, '/confirmation')
    await waitFor(() => t.ev(() => !restoring && state.imgs.length === 1 && /^data:image\//.test(state.imgs[0].src)), 'รูปยังอยู่หลังรีเฟรช', 15000)
  })

  await step('small-image-warns-on-pick', async () => {
    await t.goto('admin1', '', 375, '/confirmation')
    await t.waitText('ใบยืนยันการผลิต')
    await t.ev(() => { if (document.body.classList.contains('preview')) togglePreview(false); state = fresh(); state.pickOpen = false; state.product = 'tshirt'; renderForm() })
    const small = await t.ev(() => {
      const c = document.createElement('canvas'); c.width = 384; c.height = 212
      const g = c.getContext('2d'); g.fillStyle = '#888'; g.fillRect(0, 0, c.width, c.height)
      return c.toDataURL('image/jpeg', 0.9).split(',')[1]
    })
    const smallPath = join(await mkdtemp(join(tmpdir(), 'qa-small-')), 'Mock up.jpg')
    await writeFile(smallPath, Buffer.from(small, 'base64'))
    await catchAlerts()
    await t.uploadFiles('input[type=file][data-img]', [smallPath])
    await waitFor(() => t.ev(() => !readingImgs && state.imgs.length === 1), 'รูปเล็กเข้าในฟอร์ม', 20000)
    const alerts = await t.ev(() => window.__alerts)
    assert.equal(alerts.length, 1, JSON.stringify(alerts))
    assert.match(alerts[0], /รูปเล็กเกินไป พิมพ์แล้วจะแตกไม่ชัด: Mock up\.jpg \(384×212 px\)/)
    assert.match(alerts[0], /ด้านยาว 1200 px ขึ้นไป/)
    assert.equal(await t.ev(() => document.querySelector('.imgs .img-small')?.textContent), 'รูปเล็ก 384×212 px · พิมพ์แล้วไม่ชัด ใช้ไฟล์ต้นฉบับ')
    await t.ev(() => { window.__alerts = [] })
    await t.uploadFiles('input[type=file][data-img]', [bigPath])
    await waitFor(() => t.ev(() => !readingImgs && state.imgs.length === 2), 'รูปใหญ่เข้าในฟอร์ม', 20000)
    assert.deepEqual(await t.ev(() => window.__alerts), [], 'รูปใหญ่ไม่เตือน')
    assert.equal(await t.ev(() => document.querySelectorAll('.imgs .img-small').length), 1)
    assert.equal(await t.ev(() => document.documentElement.scrollWidth <= innerWidth), true, 'จอ 375 ไม่ล้นข้าง')
    await t.ev(() => document.querySelector('.imgs').scrollIntoView({ block: 'center' }))
    await t.screenshot('small-mockup-warning')
    return 'เตือนตอนเลือก + ป้ายใต้รูปเล็ก · รูปใหญ่ไม่เตือน'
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
