// ฝ่ายผลิตขอส่งออกโดยไม่เลือกบริษัท → ผู้บริหารเห็นคำขอในรายการรออนุมัติ → เลือกบริษัท ปรับจำนวนวัน แล้วอนุมัติ → งานออกจริง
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
const noSideScroll = () => tab.ev(() => document.documentElement.scrollWidth <= window.innerWidth)
const vendorSelect = () => tab.ev(() => [...document.querySelectorAll('select')].some(s => s.getClientRects().length && [...s.options].some(o => o.textContent === '— เลือกบริษัท —')))

try {
  await sql('update public.production_settings set materials_check = false')
  await sql(`insert into public.vendors (name, stations) values ('บริษัทตัดเอ ทดสอบ', '{cut}')`)
  const [v2] = await sql(`insert into public.vendors (name, stations) values ('บริษัทตัดบี ทดสอบ', '{cut}') returning id`)
  const client = createClient(stack)
  const receive = async no => {
    const got = await client.rpc('admin1', 'receive_job', {
      p_confirmation_no: no, p_customer_name: 'ลูกค้าส่งออก', p_job_name: 'เสื้อทีม', p_product_type_code: 'tshirt',
      p_qty: 20, p_unit: 'ตัว', p_due_date: '2099-01-20', p_route_code: 'cut_only', p_confirmation_pdf_path: null,
      p_spare_qty: 0, p_confirmation_rev: 0, p_spec: { product: 'tshirt', h: { doc_no: no }, p: {} }, p_needs_sample: false,
    })
    assert.ok(got.ok, JSON.stringify(got.body))
    return got.body
  }

  for (const width of [375, 1440]) {
    const no = `SC-OSV-${width}`
    const jobId = await receive(no)

    await step(`production-asks-without-vendor-${width}`, async () => {
      await t.goto('prod1', `#/board?job=${jobId}`, width)
      await t.clickButton('ขอส่งออกบริษัทภายนอก', { exact: true })
      await t.waitText('ผู้บริหารเลือกบริษัทและอนุมัติ')
      assert.equal(await vendorSelect(), false, 'ฟอร์มฝ่ายผลิตต้องไม่มีช่องเลือกบริษัท')
      assert.equal(await tab.ev(() => document.body.innerText.includes('เพิ่มบริษัทใหม่')), false)
      await t.fillInput('input[placeholder^="เช่น ส่งรถบริษัท"]', 'ด่วน ลูกค้ารอ')
      assert.ok(await noSideScroll(), 'หน้าล้นด้านข้าง')
      await t.screenshot(`outsource-ask-${width}`)
      await t.clickButton('ส่งคำขอให้ผู้บริหาร', { exact: true })
      await t.waitText('รอผู้บริหารอนุมัติ (แจ้งในกล่องจดหมาย)', 15000)
      const [r] = await sql('select vendor_id, note, status from public.outsource_requests where job_id = $1', [jobId])
      assert.deepEqual(r, { vendor_id: null, note: 'ด่วน ลูกค้ารอ', status: 'pending' })
    })

    await step(`manager-sees-request-in-review-list-${width}`, async () => {
      await t.goto('manager', '#/reviews', width)
      await t.waitText('ขอส่งออกรออนุมัติ')
      await t.waitText(no)
      await t.waitText('ยังไม่เลือกบริษัท')
      assert.ok(await noSideScroll(), 'หน้าล้นด้านข้าง')
    })

    await step(`manager-picks-vendor-and-approves-${width}`, async () => {
      await t.goto('manager', `#/board?job=${jobId}`, width)
      await t.waitText('ผู้บริหารเลือกตอนอนุมัติ')
      await t.clickButton('อนุมัติส่งออก', { exact: true })
      await t.waitText('เลือกบริษัท แล้วอนุมัติส่งออก')
      assert.equal(await vendorSelect(), true, 'ผู้บริหารต้องมีช่องเลือกบริษัท')
      assert.equal(await tab.ev(() => document.body.innerText.includes('เพิ่มบริษัทใหม่')), false, 'ผู้บริหารเพิ่มบริษัทไม่ได้')
      assert.equal(await tab.ev(() => document.body.innerText.includes('บริษัททำถึงสถานี')), false, 'สถานีตามคำขอ แก้ไม่ได้')
      const blocked = await tab.ev(() => [...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'กรอกให้ครบก่อน')?.disabled)
      assert.equal(blocked, true, 'ยังไม่เลือกบริษัท ต้องกดอนุมัติไม่ได้')
      const v2Id = String(v2.id)
      await tab.ev(id => {
        const s = [...document.querySelectorAll('select')].find(x => [...x.options].some(o => o.textContent === '— เลือกบริษัท —'))
        Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, id)
        s.dispatchEvent(new Event('change', { bubbles: true }))
      }, v2Id)
      const backBefore = await tab.ev(() => document.querySelectorAll('[data-datetime-input]')[1].dataset.value)
      await t.fillInput('input[type="number"]', '3')
      const backAfter = await tab.ev(() => document.querySelectorAll('[data-datetime-input]')[1].dataset.value)
      assert.ok(backAfter > backBefore, `เปลี่ยนจำนวนวันแล้ววันของกลับต้องเลื่อนตาม (${backBefore} → ${backAfter})`)
      assert.ok(await noSideScroll(), 'หน้าล้นด้านข้าง')
      await t.screenshot(`outsource-approve-${width}`)
      await t.clickButton('อนุมัติส่งออก', { exact: true })
      await t.waitText('อนุมัติแล้ว · ส่ง', 15000)
      await t.waitText('บริษัทตัดบี ทดสอบ')
      const [run] = await sql(`select r.vendor_id, r.lead_days::text d, r.note, j.station_status from public.outsource_runs r join public.jobs j on j.id = r.job_id where r.job_id = $1`, [jobId])
      assert.deepEqual(run, { vendor_id: v2.id, d: '3', note: 'ด่วน ลูกค้ารอ', station_status: 'out' })
      const [r] = await sql('select vendor_id, status from public.outsource_requests where job_id = $1', [jobId])
      assert.deepEqual(r, { vendor_id: v2.id, status: 'approved' })
      await t.screenshot(`outsource-approved-${width}`)
    })
  }

  await step('no-console-errors', async () => {
    const errs = (tab.logs ?? []).filter(l => !/favicon|fonts\.g|realtime|websocket/i.test(`${l.text} ${l.url ?? ''}`))
    assert.deepEqual(errs, [], JSON.stringify(errs.map(e => `${e.text} ${e.url ?? ''}`).slice(0, 5)))
  })
} finally {
  await chrome.close()
  await stack.close?.()
}
const passed = results.filter(Boolean).length
console.log(`qa-outsource-manager-vendor ${passed}/${results.length}`)
process.exit(passed === results.length ? 0 : 1)
