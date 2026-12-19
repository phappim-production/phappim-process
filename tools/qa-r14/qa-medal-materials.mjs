// เหรียญอะคริลิค + ไม้ในใบเดียว: กรอกฟอร์ม → PDF สองฉบับ → บันทึกเข้าระบบ → รับงาน → รายละเอียดงานบอกวัสดุแต่ละแถว · ระบบจำลองในเครื่องเท่านั้น
import assert from 'node:assert/strict'
import { startLocalStack } from './server.mjs'
import { openChrome, waitFor } from './chrome.mjs'
import { createClient } from '../qa-suite/lib/client.mjs'

const stack = await startLocalStack()
const chrome = await openChrome({ origin: stack.origin, filesOrigin: stack.filesOrigin })
const tab = chrome.main
const t = chrome.wrap(tab)
const client = createClient(stack)
const results = []
const step = async (id, fn) => {
  try { console.log(`PASS ${id} ${(await fn()) ?? ''}`); results.push(true) } catch (e) { console.log(`FAIL ${id} · ${e.message}`); results.push(false) }
}
const BOTH = 'อะคริลิค + ไม้ (ระบุวัสดุในตารางจำนวน)'
const ACRYLIC = 'อะคริลิค หนา 0.5 ซม. (พิมพ์สี)'
const WOOD = 'ไม้ยางพารา หนา 1 ซม. (สลักเลเซอร์)'
const radio = (k, v, s = 'p') => t.ev((k, v, s) => document.querySelector(`input[type="radio"][data-s="${s}"][data-k="${k}"][value="${v}"]`).click(), k, v, s)
const pickMat = (r, v) => t.ev((r, v) => { const el = document.querySelector(`select[data-t="items"][data-r="${r}"][data-c="mat"]`); el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })) }, r, v)
const itemsWhy = () => t.ev(() => validate().filter(m => m.id === 'fld_p_items').map(m => m.why).join(' '))

try {
  await t.goto('admin1', '', 1440, '/confirmation')
  await t.waitText('ใบยืนยันการผลิต')
  await t.ev(() => {
    if (document.body.classList.contains('preview')) togglePreview(false)
    state = fresh(); state.pickOpen = false; state.product = 'medal'
    Object.assign(state.h, { doc_no: 'SC-MEDAL-1', customer: 'งานวิ่งจำลอง', job_name: 'เหรียญ', issue_date: '2099-01-01', due_date: '2099-01-20', due_time: '10:00', admin: 'แอดมิน 1', contact: 'คุณเอ', phone: '0800000000', delivery: 'ลูกค้ารับเองที่โรงงาน', sample: 'ไม่ขึ้นตัวอย่าง' })
    renderForm()
  })

  await step('material-column-only-for-both', async () => {
    await radio('material', ACRYLIC)
    assert.equal(await t.ev(() => !!document.querySelector('select[data-c="mat"]')), false)
    await radio('material', BOTH)
    assert.equal(await t.ev(() => !!document.querySelector('select[data-c="mat"]')), true)
  })

  await step('needs-both-materials', async () => {
    await t.fillInput('input[data-t="items"][data-r="0"][data-c="name"]', 'ลาย A')
    await t.fillInput('input[data-t="items"][data-r="0"][data-c="qty"]', '100')
    assert.match(await itemsWhy(), /กรอกครบ/)
    await pickMat(0, ACRYLIC)
    assert.match(await itemsWhy(), /ต้องมีทั้งสองวัสดุ/)
    await t.ev(() => document.querySelector('[data-act="addrow"][data-id="items"]').click())
    await t.fillInput('input[data-t="items"][data-r="1"][data-c="name"]', 'ลาย A')
    await t.fillInput('input[data-t="items"][data-r="1"][data-c="qty"]', '50')
    await pickMat(1, WOOD)
    assert.equal(await itemsWhy(), '')
  })

  await step('no-page-overflow-375-768-1440', async () => {
    await radio('shape', 'วงกลม 6 × 6 ซม.'); await radio('sides', 'ด้านเดียว'); await radio('ribbon', 'ไม่มีสาย'); await radio('pack', 'ถุงแยกเหรียญ')
    const out = []
    for (const w of [375, 768, 1440]) {
      await t.goto('admin1', '', w, '/confirmation')
      await t.waitText('ใบยืนยันการผลิต')
      await new Promise(r => setTimeout(r, 400))
      assert.equal(await t.ev(() => document.querySelectorAll('select[data-c="mat"]').length), 2, 'ค่าที่กรอกยังอยู่หลังโหลดใหม่')
      out.push([w, await t.ev(() => document.documentElement.scrollWidth - window.innerWidth)])
      await t.ev(() => document.getElementById('fld_p_material').scrollIntoView({ block: 'start' }))
      await t.screenshot(`qa-medal-form-${w}`)
    }
    assert.deepEqual(out.filter(([, o]) => o > 0), [])
  })

  await step('both-copies-show-material-per-row', async () => {
    for (const copy of ['cust', 'fac']) {
      const rows = await t.ev(c => { setCopy(c); togglePreview(true); return [...document.querySelectorAll('#doc table.dt tbody tr')].map(r => [...r.children].map(x => x.textContent)) }, copy)
      assert.deepEqual(rows, [['1', 'ลาย A', ACRYLIC, '100'], ['2', 'ลาย A', WOOD, '50']], copy)
      await new Promise(r => setTimeout(r, 400))
      await t.ev(() => scrollTo(0, 0))
      await t.screenshot(`qa-medal-${copy}`)
      await t.ev(() => togglePreview(false))
    }
  })

  let spec
  await step('save-sheet', async () => {
    await t.ev(() => {
      const c = document.createElement('canvas'); c.width = 1400; c.height = 1400
      const x = c.getContext('2d'); x.fillStyle = '#c98'; x.arc(700, 700, 600, 0, 7); x.fill()
      state.imgs = [{ name: 'ลาย A', src: c.toDataURL('image/jpeg', 0.8), w: 1400, h: 1400 }]; rerender()
    })
    assert.deepEqual(await t.ev(() => validate().map(m => m.label || m.id)), [])
    await tab.ev(() => { window.alert = m => { window.__a = m }; window.confirm = () => true; window.open = () => null })
    await waitFor(() => t.ev(() => { prepSysCopies(); return state.imgs.every(m => sysCopies.get(m.src) !== undefined) }), 'เตรียมรูปม็อคอัพ')
    await t.clickButton('บันทึกเข้าระบบ')
    await t.waitText('ส่งใบ SC-MEDAL-1 แล้ว')
    spec = await t.ev(() => JSON.parse(localStorage.getItem('pp142.confirmation.outbox')))
    assert.deepEqual(spec.p.medal.items.map(r => [r.mat, r.qty]), [[ACRYLIC, '100'], [WOOD, '50']])
    await t.goto('admin1', '#/board?confirmation=save', 1440)
    await t.waitText('บันทึกใบยืนยัน SC-MEDAL-1 เข้าระบบแล้ว', 15000)
  })

  await step('job-detail-shows-material', async () => {
    const { imgs: _i, sent_sig: _s, pickOpen: _p, mockups: _m, ...rest } = spec
    const got = await client.rpc('admin1', 'receive_job', {
      p_confirmation_no: 'SC-MEDAL-1', p_customer_name: 'งานวิ่งจำลอง', p_job_name: 'เหรียญ', p_product_type_code: 'medal',
      p_qty: 150, p_unit: 'เหรียญ', p_due_date: '2099-01-20', p_route_code: 'outside', p_confirmation_pdf_path: null,
      p_spare_qty: 0, p_confirmation_rev: 0, p_spec: rest, p_needs_sample: false,
    })
    assert.ok(got.ok, JSON.stringify(got.body))
    await t.goto('admin1', `#/board?job=${got.body}`, 375)
    await t.waitText('SC-MEDAL-1')
    await t.waitText(`ลาย A · ${WOOD}`)
    await t.waitText(`ลาย A · ${ACRYLIC}`)
    assert.ok(await t.ev(() => document.documentElement.scrollWidth <= window.innerWidth))
    await t.ev(w => [...document.querySelectorAll('p')].find(p => p.textContent.includes(w))?.scrollIntoView({ block: 'center' }), WOOD)
    await t.screenshot('qa-medal-job-375')
  })

  await step('back-to-one-material-clears-rows', async () => {
    const left = await t.goto('admin1', '', 1440, '/confirmation').then(() => t.waitText('ใบยืนยันการผลิต')).then(() => t.ev(b => {
      state.pickOpen = false; state.product = 'medal'; const v = scope('p'); v.material = b; v.items = [{ name: 'ก', mat: 'x', qty: '1' }]; rerender()
      document.querySelector('input[type="radio"][data-k="material"]').click()
      return scope('p').items
    }, BOTH))
    assert.deepEqual(left, [{ name: 'ก', qty: '1' }])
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
