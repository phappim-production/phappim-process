// หน้าใบจัดซื้อของแผนกจัดซื้อ: งานใกล้กำหนดส่งขึ้นก่อน · ค้นได้ทุกสถานะ · ของเลยวันถึงกดดูได้ · ใบแรกจบในจอเดียวที่ 375 / 768 / 1440 · ระบบจำลองในเครื่องเท่านั้น
import assert from 'node:assert/strict'
import { startLocalStack } from './server.mjs'
import { openChrome, waitFor } from './chrome.mjs'
import { createClient } from '../qa-suite/lib/client.mjs'

const stack = await startLocalStack()
if (!/^http:\/\/127\.0\.0\.1:/.test(stack.origin)) throw new Error('ต้องเป็นระบบในเครื่องเท่านั้น')
const chrome = await openChrome({ origin: stack.origin, filesOrigin: stack.filesOrigin })
const tab = chrome.main
const t = chrome.wrap(tab)
const client = createClient(stack)
const sql = async (query, params = []) => (await stack.db.execSuper(query, params)).rows
const call = async (role, name, args) => { const r = await client.rpc(role, name, args); assert.ok(r.ok, name + ' ' + JSON.stringify(r.body)); return r.body }
const results = []
const step = async (id, fn) => {
  const before = tab.logs.length
  try {
    const d = await fn()
    const errs = tab.logs.slice(before).filter(e => !String(e.text ?? '').startsWith("Blocked attempt to show a 'beforeunload'"))
    if (errs.length) throw new Error('console: ' + JSON.stringify(errs).slice(0, 400))
    console.log(`PASS ${id} ${d ?? ''}`); results.push(true)
  } catch (e) {
    console.log(`FAIL ${id} · ${e.message}`); results.push(false)
    await t.screenshot(`po-list-fail-${id}`).catch(() => {})
  }
}
const day = n => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() + n * 86_400_000))
const at = n => new Date(Date.now() + n * 86_400_000).toISOString()

async function order(no, customer, jobName, dueDays, materials) {
  const job = await call('admin1', 'receive_job', {
    p_confirmation_no: no, p_customer_name: customer, p_job_name: jobName, p_product_type_code: 'tshirt',
    p_qty: 120, p_unit: 'ตัว', p_due_date: day(dueDays), p_route_code: 'normal', p_confirmation_pdf_path: null,
    p_spare_qty: 0, p_confirmation_rev: 0, p_spec: {}, p_needs_sample: false,
  })
  const lines = []
  for (const name of materials) lines.push({ material_id: Number(await call('admin1', 'add_job_material', { p_job: job, p_name: name, p_eta: at(5) })), qty: 30, unit: 'หลา' })
  const po = await call('prod1', 'issue_purchase_order', { p_job: job, p_lines: lines })
  return { job, po: po.id }
}

const SIZES = [[375, 812], [768, 1024], [1440, 900]]
async function open(role, hash, [width, height]) {
  await t.goto(role, hash, width)
  await tab.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width <= 480 })
  await t.waitText('ใบจัดซื้อ')
  await waitFor(() => t.ev(() => document.querySelectorAll('[data-po]').length > 0), 'มีใบในหน้า', 10000)
}
const cards = () => t.ev(() => [...document.querySelectorAll('[data-po]')].map(c => c.dataset.po))
const layout = () => t.ev(() => {
  const nav = [...document.querySelectorAll('nav')].map(n => n.getBoundingClientRect()).find(r => r.height && r.bottom >= innerHeight - 2 && r.top > innerHeight / 2 && r.width > innerWidth / 2)
  const card = document.querySelector('[data-po]')
  const main = [...card.querySelectorAll('button')].find(b => b.textContent.includes('บันทึกสั่งซื้อแล้ว'))
  return {
    limit: Math.round(nav?.top ?? innerHeight), card: Math.round(card.getBoundingClientRect().height), main: main ? Math.round(main.getBoundingClientRect().bottom) : null,
    over: document.documentElement.scrollWidth - innerWidth,
    small: [...document.querySelectorAll('[data-po] button, [data-po] input')].filter(b => b.getClientRects().length && b.getBoundingClientRect().height < 48).map(b => b.textContent || b.placeholder),
  }
})
const search = async text => { await t.fillInput('input[placeholder^="ค้นเลขใบ"]', text); await new Promise(r => setTimeout(r, 200)); return cards() }

try {
  await fetch(stack.origin + '/__qa/reset', { method: 'POST' })
  await sql('update public.production_settings set materials_check = true')
  await order('SC770001', 'ร้านด่วนมาก', 'เสื้อวิ่งการกุศล', 2, ['ผ้าไมโคร', 'กุ๊นคอ', 'ด้ายขาว'])
  await order('SC770002', 'โรงเรียนตัวอย่าง', 'เสื้อกีฬาสี', 15, ['ผ้าจูติ'])
  await order('SC770003', 'บริษัทตัวอย่าง', 'เสื้อพนักงาน', 25, ['ผ้าวอร์ม', 'ซิป', 'ยางยืด'])
  const late = await order('SC770004', 'ร้านของเลย', 'เสื้อโปโล', 12, ['ผ้าคอตตอน'])
  const wait = await order('SC770005', 'ร้านรอของ', 'เสื้อทีม', 9, ['ผ้าทีเค', 'ด้าย'])
  await call('buyer', 'mark_po_ordered', { p_po: late.po, p_eta: at(1), p_supplier: 'ร้านผ้า ก' })
  await call('buyer', 'mark_po_ordered', { p_po: wait.po, p_eta: at(2), p_supplier: 'ร้านผ้า ข' })
  await sql("update public.purchase_orders set eta = now() - interval '1 day' where id = $1", [late.po])

  for (const size of SIZES) {
    await step(`urgent-first-${size[0]}`, async () => {
      await open('buyer', '#/purchase', size)
      assert.deepEqual(await cards(), ['SC770001', 'SC770002', 'SC770003'])
      const first = await t.ev(() => document.querySelector('[data-po]').innerText)
      assert.match(first, /ส่งลูกค้า/)
      assert.match(first, /อีก 2 วัน/)
      assert.match(first, /เสื้อวิ่งการกุศล/)
      const m = await layout()
      const text = `ใบแรก 3 รายการสูง ${m.card} · ปุ่มสั่งซื้อจบที่ ${m.main} / ${m.limit}`
      assert.ok(m.main <= m.limit, 'ปุ่มบันทึกสั่งซื้อแล้วไม่อยู่ในจอแรก · ' + text)
      assert.ok(m.over <= 1, `หน้าล้นด้านข้าง ${m.over}px`)
      assert.deepEqual(m.small, [], 'ปุ่มหรือช่องเตี้ยกว่า 48 px')
      await t.screenshot(`po-list-${size[0]}`)
      return text
    })
  }

  await step('late-banner-opens-late-first', async () => {
    await open('buyer', '#/purchase', SIZES[0])
    await t.clickButton(/ของเลยวันที่คาดว่าจะถึง 1 ใบ/)
    await t.waitText('SC770004')
    assert.deepEqual(await cards(), ['SC770004', 'SC770005'])
    await t.screenshot('po-list-late-375')
    return 'ใบที่เลยวันขึ้นก่อน แม้งานอีกใบส่งเร็วกว่า'
  })

  await step('search-all-status', async () => {
    await open('buyer', '#/purchase', SIZES[0])
    assert.deepEqual(await search('SC770004'), ['SC770004'])
    await t.waitText('พบ 1 ใบ จากทุกสถานะ')
    assert.deepEqual(await search('การกุศล'), ['SC770001'])
    assert.deepEqual(await search('sc 770005'), ['SC770005'])
    assert.deepEqual(await search('SC7700'), ['SC770004', 'SC770001', 'SC770005', 'SC770002', 'SC770003'])
    await t.screenshot('po-list-search-375')
    assert.deepEqual(await search('ไม่มีใบนี้'), [])
    await t.waitText('ไม่พบใบที่ตรงกับ')
    await t.clickButton('ล้างคำค้น')
    await waitFor(async () => (await cards()).length === 3, 'กลับแท็บเดิม')
    return 'เลขใบ ชื่องาน และช่องว่างในคำค้น'
  })

  await step('price-on-phone', async () => {
    await open('buyer', '#/purchase', SIZES[0])
    const shown = () => t.ev(() => [...document.querySelector('[data-po]').querySelectorAll('input')].filter(i => i.getClientRects().length).length)
    assert.equal(await shown(), 0, 'ช่องราคาเปิดอยู่ตั้งแต่แรก')
    await t.clickButton('ใส่ราคา')
    await waitFor(async () => await shown() === 3, 'ช่องราคา 3 ช่อง')
    await t.fillInput('[data-po] input[placeholder="ราคาก่อน VAT"]', '1,250.50', { index: 0 })
    await t.ev(() => document.querySelector('[data-po] form').requestSubmit())
    await t.waitText('บันทึกราคา "ผ้าไมโคร" 1,250.5 บาท')
    const m = await layout()
    assert.ok(m.over <= 1)
    assert.deepEqual(m.small, [])
    await t.screenshot('po-list-price-375')
    await t.clickButton('ซ่อนช่องราคา')
    await waitFor(async () => await shown() === 0, 'ช่องราคาปิด')
    assert.match(await t.ev(() => document.querySelector('[data-po]').innerText), /1,250\.5 บาท/)
    return 'ใส่ราคาแล้วปิดช่อง ยังเห็นราคาในรายการ'
  })

  await step('other-roles', async () => {
    await open('prod1', '#/purchase', SIZES[0])
    const prod = await t.ev(() => document.body.innerText)
    assert.ok(!prod.includes('ราคา') && !prod.includes('1,250'), 'ฝ่ายผลิตเห็นราคา')
    await open('manager', '#/purchase', SIZES[0])
    const m = await t.ev(() => document.body.innerText)
    const edit = await t.ev(() => [...document.querySelectorAll('button')].filter(b => /^(ใส่|แก้)ราคา$/.test(b.textContent)).length + document.querySelectorAll('input[placeholder="ราคาก่อน VAT"]').length)
    assert.ok(m.includes('1,250.5 บาท') && edit === 0, 'ผู้บริหารต้องเห็นราคาแต่แก้ไม่ได้')
    assert.ok((await layout()).over <= 1)
    return 'ฝ่ายผลิตไม่เห็นราคา · ผู้บริหารดูได้อย่างเดียว'
  })
} finally {
  await chrome.close()
  await stack.close?.()
}
const failed = results.filter(r => !r).length
console.log(failed ? `ไม่ผ่าน ${failed}` : `ผ่านทั้งหมด ${results.length}`)
process.exit(failed ? 1 : 0)
