// แผงลายเซ็นในรายละเอียดงานต้องขึ้นครั้งเดียว ไม่ว่างานอยู่ขั้นไหน เปิดกี่ครั้ง หรือข้อมูลโหลดใหม่กี่รอบ
import assert from 'node:assert/strict'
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
const receive = async (no, materials) => {
  await sql(`update public.production_settings set materials_check = ${materials}`)
  const r = await client.rpc('admin1', 'receive_job', {
    p_confirmation_no: no, p_customer_name: 'ลูกค้าลายเซ็นจำลอง', p_job_name: 'เสื้อทีม', p_product_type_code: 'tshirt',
    p_qty: 20, p_unit: 'ตัว', p_due_date: '2099-01-20', p_route_code: 'normal', p_confirmation_pdf_path: null,
    p_spare_qty: 0, p_confirmation_rev: 0, p_spec: {}, p_needs_sample: false,
  })
  assert.ok(r.ok, JSON.stringify(r.body))
  return r.body
}
const panels = () => t.ev(() => [...document.querySelectorAll('[role="dialog"] p')].filter(p => p.textContent.startsWith('ลายเซ็นในใบฉบับโรงงาน')).length)
const signerRows = () => t.ev(() => document.querySelectorAll('[role="dialog"] [data-signer]').length)

try {
  const waiting = await receive('SC-SIG-1', true)
  const queued = await receive('SC-SIG-2', false)
  for (const [name, id] of [['รอผลิต', waiting], ['รอเริ่ม', queued]]) {
    await step(`one-panel-${name}`, async () => {
      await t.goto('admin1', `#/board?job=${id}`, 410)
      await t.waitText('ลายเซ็นในใบฉบับโรงงาน', 10000)
      await new Promise(r => setTimeout(r, 2500))
      const n = await panels()
      const rows = await signerRows()
      assert.equal(n, 1, `แผงลายเซ็น ${n} แผง · แถวผู้เซ็น ${rows}`)
      assert.equal(rows, 2)
      return `แผง ${n} · แถว ${rows}`
    })
  }
  await step('one-panel-after-live-updates', async () => {
    await t.goto('admin1', `#/board?job=${queued}`, 410)
    await t.waitText('ลายเซ็นในใบฉบับโรงงาน', 10000)
    for (const day of ['2099-02-01', '2099-02-02', '2099-02-03', '2099-02-04']) {
      await sql('update public.jobs set due_date = $1 where id = $2', [day, queued])
      await t.ev(() => window.dispatchEvent(new Event('online')))
      const shown = day.slice(8).replace(/^0/, '')
      await waitFor(async () => (await t.ev(() => document.body.innerText)).includes(`${shown} ก.พ.`), `กำหนดส่ง ${day}`, 10000)
    }
    await new Promise(r => setTimeout(r, 1500))
    const n = await panels()
    assert.equal(n, 1, `แผงลายเซ็น ${n} แผง`)
    return `แผง ${n} หลังโหลดใหม่ 4 รอบ`
  })
  await step('one-panel-after-switching-jobs', async () => {
    await t.goto('admin1', `#/board?job=${waiting}`, 410)
    await t.waitText('ลายเซ็นในใบฉบับโรงงาน', 10000)
    await t.ev(id => { location.hash = `#/board?job=${id}` }, queued)
    await t.waitText('SC-SIG-2', 10000)
    await new Promise(r => setTimeout(r, 2500))
    const n = await panels()
    assert.equal(n, 1, `แผงลายเซ็น ${n} แผง`)
    return `แผง ${n}`
  })
} finally {
  await chrome.close()
  await stack.close?.()
}
const fail = results.filter(r => !r).length
console.log(`ผ่าน ${results.length - fail} · ไม่ผ่าน ${fail}`)
process.exit(fail ? 1 : 0)
