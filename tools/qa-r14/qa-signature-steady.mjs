// ลากกรอบตัดลายเซ็นทีละน้อย: รูปต้องอยู่นิ่งตลอดการลากและหลังปล่อยนิ้ว ทั้งมือถือ (หน้าต่างชิดล่าง + เลื่อนอยู่) และจอใหญ่ (หน้าต่างกลางจอ)
import assert from 'node:assert/strict'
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
const imgTop = () => tab.ev(() => document.querySelector('[data-crop-area] img').getBoundingClientRect().top)
const mouse = (type, x, y, buttons) => tab.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons, clickCount: type === 'mouseMoved' ? 0 : 1 })

async function slowDrag(from, to, steps) {
  const r = await tab.ev(() => { const b = document.querySelector('[data-crop-area] img').getBoundingClientRect(); return { x: b.left, y: b.top, w: b.width, h: b.height } })
  const a = { x: r.x + r.w * from[0], y: r.y + r.h * from[1] }
  const b = { x: r.x + r.w * to[0], y: r.y + r.h * to[1] }
  const tops = [await imgTop()]
  await mouse('mousePressed', a.x, a.y, 1)
  tops.push(await imgTop())
  for (let i = 1; i <= steps; i++) {
    await mouse('mouseMoved', a.x + (b.x - a.x) * i / steps, a.y + (b.y - a.y) * i / steps, 1)
    tops.push(await imgTop())
  }
  await mouse('mouseReleased', b.x, b.y, 0)
  await new Promise(r => setTimeout(r, 100))
  tops.push(await imgTop())
  const box = await tab.ev(() => { const e = document.querySelector('[data-crop-area] [aria-hidden]'); return e ? { w: e.offsetWidth, h: e.offsetHeight } : null })
  return { tops, box, want: { w: b.x - a.x, h: b.y - a.y } }
}

let jobId = null
try {
  const fixtures = await createFixtures(tab)
  const draft = { app: 'phappim-confirm', v: 1, product: 'tshirt', h: { doc_no: 'SC-STEADY-1', customer: 'ลูกค้าเซ็น', job_name: 'เสื้อทีม' }, p: { tshirt: {} }, imgs: [] }
  const client = createClient(stack)
  assert.ok((await client.rpc('admin1', 'save_confirmation_draft', { p_data: draft })).ok)
  const got = await client.rpc('admin1', 'receive_job', {
    p_confirmation_no: 'SC-STEADY-1', p_customer_name: 'ลูกค้าเซ็น', p_job_name: 'เสื้อทีม', p_product_type_code: 'tshirt',
    p_qty: 20, p_unit: 'ตัว', p_due_date: '2099-01-20', p_route_code: 'cut_only', p_confirmation_pdf_path: null,
    p_spare_qty: 0, p_confirmation_rev: 0, p_spec: draft, p_needs_sample: false,
  })
  assert.ok(got.ok, JSON.stringify(got.body))
  jobId = got.body

  for (const width of [375, 768, 1440]) {
    await step(`image-stays-still-while-dragging-${width}`, async () => {
      await t.goto('admin1', `#/board?job=${jobId}`, width)
      await t.clickButton('ตัดลายเซ็นลูกค้า', { exact: true })
      await t.uploadFiles('input[type="file"][aria-label="เลือกรูปหรือ PDF ใบที่ลูกค้าเซ็น"]', [fixtures.paths.frontPng])
      await waitFor(() => tab.ev(() => { const i = document.querySelector('[data-crop-area] img'); return !!i?.complete && i.naturalWidth > 0 }), 'รูปใบที่เซ็นโหลด')
      await tab.ev(() => { const d = document.querySelector('[role="dialog"]'); d.scrollTop = d.scrollHeight })
      await new Promise(r => setTimeout(r, 200))
      const first = await slowDrag([0.3, 0.4], [0.7, 0.6], 40)
      const second = await slowDrag([0.6, 0.5], [0.2, 0.2], 40)
      for (const [name, d] of [['ลากครั้งแรก', first], ['ลากใหม่ทับกรอบเดิม', second]]) {
        const moved = Math.max(...d.tops) - Math.min(...d.tops)
        assert.ok(moved < 1, `${name}: รูปขยับ ${moved.toFixed(1)}px ระหว่างลาก (${d.tops.map(v => v.toFixed(0)).join(',')})`)
        assert.ok(d.box && Math.abs(d.box.w - Math.abs(d.want.w)) < 4 && Math.abs(d.box.h - Math.abs(d.want.h)) < 4,
          `${name}: กรอบไม่ตรงกับที่ลาก ${JSON.stringify(d.box)} vs ${JSON.stringify(d.want)}`)
      }
      await t.screenshot(`signature-steady-${width}`)
      await t.clickButton('ยกเลิก', { exact: true })
    })
  }
} finally {
  await chrome.close()
  await stack.close?.()
}
const passed = results.filter(Boolean).length
console.log(`qa-signature-steady ${passed}/${results.length}`)
process.exit(passed === results.length ? 0 : 1)
