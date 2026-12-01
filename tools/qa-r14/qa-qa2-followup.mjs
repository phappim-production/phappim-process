// ตรวจซ้ำรายงาน QA รอบ 2: ค้นงานที่เสร็จแล้วและซ่อนจากกระดาน · สลับบัญชีจากหน้าสลับบัญชีแล้วชื่อบนจอตรงบัญชี · Ø ขัดกันในใบยืนยัน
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
const sql = async (q, p = []) => (await stack.db.execSuper(q, p)).rows
const client = createClient(stack)
const rpc = async (who, fn, args) => { const r = await client.rpc(who, fn, args); assert.ok(r.ok, `${fn}: ${JSON.stringify(r.body)}`); return r.body }
const searchText = async text => {
  await t.fillInput('input[aria-label="ค้นหางาน"]', text)
  await new Promise(r => setTimeout(r, 900))
  return t.ev(() => document.querySelector('input[aria-label="ค้นหางาน"]')?.closest('div')?.parentElement?.querySelector('ul')?.innerText ?? '')
}

try {
  await sql('update public.production_settings set materials_check = false')
  const old = await rpc('admin1', 'receive_job', {
    p_confirmation_no: 'SC-QA2-OLD', p_customer_name: 'ลูกค้างานเก่าจำลอง', p_job_name: 'เสื้อทีม', p_product_type_code: 'tshirt',
    p_qty: 20, p_unit: 'ตัว', p_due_date: '2099-01-20', p_route_code: 'normal', p_confirmation_pdf_path: null,
    p_spare_qty: 0, p_confirmation_rev: 0, p_spec: {}, p_needs_sample: false,
  })
  await sql(`update public.jobs set phase = 'done', station_seq = null, finished_at = now() - interval '20 days', delivered_at = now() - interval '18 days' where id = $1`, [old])

  await step('hidden-done-job-found-by-search', async () => {
    await t.goto('admin1', '#/overview', 1440)
    await t.clickButton('ค้นหางาน', { exact: true })
    const one = await searchText('S')
    assert.ok(!one.includes('SC-QA2-OLD'), 'พิมพ์ตัวเดียวไม่ค้นงานที่ซ่อน')
    assert.ok(one.includes('พิมพ์อย่างน้อย 2 ตัวเพื่อค้นงานที่เสร็จแล้วด้วย') || !one.includes('งานที่เสร็จแล้ว'), one)
    const two = await searchText('QA2-OLD')
    assert.ok(two.includes('งานที่เสร็จแล้ว · ซ่อนจากกระดานแล้ว') && two.includes('SC-QA2-OLD'), two)
  })

  await step('switch-page-changes-account', async () => {
    for (const [key, name] of [['staff_qc', 'พนักงาน QC+Packing'], ['qc', 'ฝ่าย QC จำลอง'], ['staff_qc', 'พนักงาน QC+Packing']]) {
      await t.goto(null, '', 1440, '/__qa/switch', { wait: false })
      await waitFor(() => t.ev(() => document.querySelectorAll('button').length > 3), 'หน้าสลับบัญชี')
      await t.ev(k => { const li = [...document.querySelectorAll('li')].find(x => x.textContent.includes(k)); li?.querySelector('button')?.click() }, `${key === 'qc' ? 'qc@' : 'staff-qc@'}r14.invalid`)
      await waitFor(() => t.ev(n => document.body.innerText.includes(n), name), `ชื่อบัญชี ${name} บนจอ`, 15000)
    }
  })

  await step('diameter-conflict-explained-inline', async () => {
    await t.goto(null, '', 1440, '/confirmation', { wait: false })
    await waitFor(() => t.ev(() => typeof loadData === 'function'), 'ฟอร์มใบยืนยัน')
    await t.ev(() => loadData({ h: { doc_no: 'SC-QA2-D', customer: 'x' }, product: 'service', p: { service: { items: [{ name: 'ลายกลม', w: '10', h: '10', d: '8', qty: '5' }] } } }, 'x'))
    await t.waitText('แถวที่ 1 ใส่ทั้ง กว้าง × สูง และ Ø')
    const head = await t.ev(() => document.getElementById('progress')?.textContent)
    assert.match(head ?? '', /^ต้องแก้ \d+ ช่อง/)
    await t.fillInput('[data-t="items"][data-c="d"]', '')
    await waitFor(() => t.ev(() => !document.querySelector('.why-live')), 'ลบ Ø แล้วข้อความหาย')
    await t.screenshot('qa-qa2-diameter')
  })
} finally {
  await chrome.close()
  await stack.close?.()
}
const fail = results.filter(r => !r).length
console.log(`ผ่าน ${results.length - fail} · ไม่ผ่าน ${fail}`)
process.exit(fail ? 1 : 0)
