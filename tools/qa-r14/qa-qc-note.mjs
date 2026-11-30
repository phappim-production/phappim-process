// QC + Packing กดเสร็จพร้อมหมายเหตุ (ไม่บังคับ) ผ่านหน้าจอจริง · ระบบจำลองในเครื่องเท่านั้น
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

async function atQc(no) {
  const got = await client.rpc('admin1', 'receive_job', {
    p_confirmation_no: no, p_customer_name: 'ลูกค้า QC จำลอง', p_job_name: 'เสื้อทีม', p_product_type_code: 'tshirt',
    p_qty: 5, p_unit: 'ตัว', p_due_date: '2099-01-20', p_route_code: 'normal', p_confirmation_pdf_path: null,
    p_spare_qty: 0, p_confirmation_rev: 0, p_spec: {}, p_needs_sample: false,
  })
  assert.ok(got.ok, JSON.stringify(got.body))
  await sql("update public.jobs set phase = 'production', station_seq = private.last_seq(route_code), station_status = 'doing', station_started_at = now(), first_piece_ok = true where id = $1", [got.body])
  const qc = await client.rpc('qc', 'record_qc', { p_job: got.body, p_passed: 5, p_request: null })
  assert.ok(qc.ok, JSON.stringify(qc.body))
  return got.body
}
const finishVia = async (id, note, width = 1440) => {
  await t.goto('qc', `#/board?job=${id}`, width)
  await t.clickButton(/QC \+ Packing\s*เสร็จ$/)
  await t.waitText('หมายเหตุ (ไม่บังคับ)')
  if (note) await t.fillInput('textarea[maxlength="500"]', note)
  await t.clickButton('ยืนยัน', { exact: true })
  await waitFor(async () => (await sql('select phase from public.jobs where id = $1', [id]))[0].phase === 'done', 'งานเสร็จ', 10000)
}
const lastDone = async id => (await sql("select payload from public.events where job_id = $1 and type = 'station_done' order by at desc, id desc limit 1", [id]))[0].payload

try {
  await sql('update public.production_settings set materials_check = false')

  await step('qc-finish-with-note', async () => {
    const id = await atQc('SC-QN-1')
    await finishVia(id, '  แพ็ค 2 กล่อง · ฝากส่งพร้อม SC-QN-9  ')
    const p = await lastDone(id)
    assert.equal(p.note, 'แพ็ค 2 กล่อง · ฝากส่งพร้อม SC-QN-9')
    await t.goto('admin1', `#/board?job=${id}`, 1440)
    await t.waitText('หมายเหตุ: แพ็ค 2 กล่อง · ฝากส่งพร้อม SC-QN-9', 10000)
  })

  await step('qc-finish-without-note', async () => {
    const id = await atQc('SC-QN-2')
    await finishVia(id, '')
    assert.equal('note' in (await lastDone(id)), false)
  })

  await step('note-box-fits-375', async () => {
    const id = await atQc('SC-QN-3')
    await t.goto('qc', `#/board?job=${id}`, 375)
    await t.clickButton(/QC \+ Packing\s*เสร็จ$/)
    await t.waitText('หมายเหตุ (ไม่บังคับ)')
    await new Promise(r => setTimeout(r, 600))
    const fit = await t.ev(() => {
      const box = document.querySelector('textarea[maxlength="500"]')?.getBoundingClientRect()
      return { over: document.documentElement.scrollWidth - window.innerWidth, inside: !!box && box.right <= window.innerWidth + 1, font: box ? parseFloat(getComputedStyle(document.querySelector('textarea[maxlength="500"]')).fontSize) : 0 }
    })
    assert.ok(fit.over <= 0 && fit.inside, JSON.stringify(fit))
    assert.ok(fit.font >= 16, `ตัวอักษร ${fit.font}px`)
  })

  await step('sample-job-from-qc-queue-with-note', async () => {
    const got = await client.rpc('admin1', 'receive_job', {
      p_confirmation_no: 'SC-QN-5', p_customer_name: 'ลูกค้า QC จำลอง', p_job_name: 'เสื้อทีม', p_product_type_code: 'tshirt',
      p_qty: 5, p_unit: 'ตัว', p_due_date: '2099-01-20', p_route_code: 'normal', p_confirmation_pdf_path: null,
      p_spare_qty: 0, p_confirmation_rev: 0, p_spec: {}, p_needs_sample: true,
    })
    assert.ok(got.ok, JSON.stringify(got.body))
    await sql("update public.jobs set phase = 'sample', sample_round = 1, station_seq = private.last_seq(route_code), station_status = 'doing', station_started_at = now() where id = $1", [got.body])
    await t.goto('qc', '#/board?station=qc_pack', 1440)
    await t.waitText('SC-QN-5')
    await t.clickButton(/QC \+ Packing\s*เสร็จ$/)
    await t.waitText('หมายเหตุ (ไม่บังคับ)')
    await t.fillInput('textarea[maxlength="500"]', 'ตัวอย่างใส่ถุงแยก 1 ตัว')
    await t.clickButton('ยืนยัน', { exact: true })
    await waitFor(async () => (await sql('select phase from public.jobs where id = $1', [got.body]))[0].phase === 'sample_review', 'ตัวอย่างไปรอผล', 10000)
    assert.equal((await lastDone(got.body)).note, 'ตัวอย่างใส่ถุงแยก 1 ตัว')
  })

  await step('other-stations-have-no-note-box', async () => {
    const got = await client.rpc('admin1', 'receive_job', {
      p_confirmation_no: 'SC-QN-4', p_customer_name: 'ลูกค้า QC จำลอง', p_job_name: 'เสื้อทีม', p_product_type_code: 'tshirt',
      p_qty: 5, p_unit: 'ตัว', p_due_date: '2099-01-20', p_route_code: 'normal', p_confirmation_pdf_path: null,
      p_spare_qty: 0, p_confirmation_rev: 0, p_spec: {}, p_needs_sample: false,
    })
    await sql("update public.jobs set phase = 'production', station_seq = 1, station_status = 'doing', station_started_at = now() where id = $1", [got.body])
    await t.goto('prod1', `#/board?job=${got.body}`, 1440)
    await t.clickButton(/พิมพ์งาน\s*เสร็จ$|พิมพ์เสร็จ$/)
    await t.waitText('ยืนยัน')
    assert.equal(await t.ev(() => document.body.innerText.includes('หมายเหตุ (ไม่บังคับ)')), false)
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
