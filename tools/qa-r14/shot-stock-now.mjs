// ภาพหน้าสต็อกด้วยข้อมูลจำลองแบบเดียวกับของจริง · node shot-stock-now.mjs <ชื่อชุด>
import { startLocalStack } from './server.mjs'
import { openChrome } from './chrome.mjs'
import { createClient } from '../qa-suite/lib/client.mjs'

const stack = await startLocalStack()
const chrome = await openChrome({ origin: stack.origin, filesOrigin: stack.filesOrigin })
const t = chrome.wrap(chrome.main)
const client = createClient(stack)
const rpc = async (who, fn, args) => { const r = await client.rpc(who, fn, args); if (!r.ok) throw new Error(`${fn}: ${JSON.stringify(r.body)}`); return r.body }
try {
  await stack.db.execSuper('update public.production_settings set materials_check = false')
  const job = await rpc('admin1', 'receive_job', {
    p_confirmation_no: 'SC-SHOT-1', p_customer_name: 'ลูกค้าจำลอง', p_job_name: 'เสื้อทีม', p_product_type_code: 'tshirt',
    p_qty: 50, p_unit: 'ตัว', p_due_date: '2099-01-20', p_route_code: 'normal', p_confirmation_pdf_path: null,
    p_spare_qty: 0, p_confirmation_rev: 0, p_spec: {}, p_needs_sample: false,
  })
  const papers = [['กระดาษซับลิเมชั่น 50 แกรม', 500, 500], ['กระดาษซับลิเมชั่น 70 แกรม', 200, 600], ['กระดาษซับลิเมชั่น 100 แกรม', 100, 0]]
  for (const [name, roll, qty] of papers) {
    const id = await rpc('admin1', 'save_stock_item', { p_id: null, p_kind: 'paper', p_name: name, p_variant: '', p_roll_m: roll, p_reorder_at: roll, p_active: true })
    await rpc('prod1', 'count_stock', { p_item: id, p_qty: qty, p_note: null })
  }
  const bags = [['17×25 ซม.', 100], ['20×30 ซม.', 2300], ['25×35 ซม.', 2600], ['35×45 ซม.', 300]]
  let bagId = 0
  for (const [v, qty] of bags) {
    const id = await rpc('admin1', 'save_stock_item', { p_id: null, p_kind: 'bag', p_name: 'ถุงแพ็ค 1:1', p_variant: v, p_roll_m: 100, p_reorder_at: 1000, p_active: true })
    await rpc('prod1', 'count_stock', { p_item: id, p_qty: qty, p_note: null })
    bagId ||= id
  }
  const fabric = await rpc('admin1', 'save_stock_item', { p_id: null, p_kind: 'fabric', p_name: 'ไมโครเรียบ', p_variant: 'ขาว', p_roll_m: null, p_reorder_at: 50, p_active: true })
  await rpc('admin1', 'receive_stock', { p_item: fabric, p_qty: 120, p_rolls: null, p_supplier: 'ร้านผ้าจำลอง', p_unit_price: 85, p_note: null })
  await rpc('prod1', 'issue_stock', { p_item: fabric, p_qty: 30, p_job: job, p_reason: null, p_note: null })
  await rpc('prod1', 'issue_stock', { p_item: bagId, p_qty: 20, p_job: job, p_reason: null, p_note: null })

  const tag = process.argv[2] ?? 'now'
  for (const [who, tab, width, name] of [
    ['prod1', 'ถุงแพ็ค', 375, `${tag}-bags-375`], ['prod1', 'กระดาษ', 375, `${tag}-paper-375`],
    ['admin1', 'ถุงแพ็ค', 1440, `${tag}-bags-1440`], ['prod1', 'ประวัติ', 375, `${tag}-history-375`], ['owner', 'ถุงแพ็ค', 768, `${tag}-bags-768`],
  ]) {
    await t.goto(who, '#/stock', width)
    await t.waitText('สต็อกวัตถุดิบ')
    await t.clickButton(tab, { exact: true })
    await new Promise(r => setTimeout(r, 600))
    await t.screenshot(name, { fullPage: true })
  }
  await t.goto('prod1', '#/stock', 375)
  await t.waitText('ต้องสั่งซื้อ')
  await t.ev(() => window.scrollTo(0, 0))
  await t.screenshot(`${tag}-top-375`)
  await t.clickButton('ถุงแพ็ค', { exact: true })
  await t.ev(() => [...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'เบิก' && !b.disabled)?.click())
  await t.waitText('เลือกจำนวนเร็ว').catch(() => {})
  await new Promise(r => setTimeout(r, 400))
  await t.screenshot(`${tag}-issue-375`)
  console.log('done')
} finally {
  await chrome.close()
  await stack.close?.()
}
