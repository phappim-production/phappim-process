// กดงานที่ 2 ระหว่างงานแรกกำลังบันทึก · เน็ตหลุดหลังฐานบันทึกสต็อกแล้วกดซ้ำ · แบบในงานตัดจนผ้าหมด · ช่องที่ฟอร์มบังคับ · รายชื่อบริษัทใหม่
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
const rpc = async (who, fn, args) => { const r = await client.rpc(who, fn, args); assert.ok(r.ok, `${fn}: ${JSON.stringify(r.body)}`); return r.body }
const noSideScroll = async () => assert.ok(await t.ev(() => document.documentElement.scrollWidth <= window.innerWidth), 'หน้าล้นด้านข้าง')

// __net: wait = ค้างคำขอไว้จนปล่อย · drop = คำขอไปไม่ถึง · lose = ฐานบันทึกแล้วแต่คำตอบหาย
await tab.send('Page.addScriptToEvaluateOnNewDocument', { source: `(() => {
  const real = window.fetch
  window.__net = []
  window.__sent = []
  window.fetch = async (input, init) => {
    const url = String(input?.url ?? input), body = String(init?.body ?? '')
    if (url.includes('/rpc/')) window.__sent.push(url.split('/rpc/')[1].split('?')[0] + ' ' + body)
    const i = window.__net.findIndex(r => url.includes(r.url) && body.includes(r.body))
    const rule = i < 0 ? null : window.__net.splice(i, 1)[0]
    if (rule?.how === 'wait') await new Promise(go => { window.__release = go })
    if (rule?.how === 'drop') throw new TypeError('Failed to fetch')
    const reply = await real(input, init)
    if (rule?.how === 'lose') throw new TypeError('Failed to fetch')
    return reply
  }
})()` })
const net = (url, body, how) => t.ev((u, b, h) => { window.__net.push({ url: u, body: b, how: h }) }, url, body, how)
const sentCount = (fn, body) => t.ev((f, b) => window.__sent.filter(s => s.startsWith(f + ' ') && s.includes(b)).length, fn, body)

const receive = (no, extra = {}) => rpc('admin1', 'receive_job', {
  p_confirmation_no: no, p_customer_name: 'ลูกค้าตรวจบั๊ก', p_job_name: 'เสื้อทีม', p_product_type_code: 'tshirt',
  p_qty: 20, p_unit: 'ตัว', p_due_date: '2099-01-20', p_route_code: 'plain', p_confirmation_pdf_path: null,
  p_spare_qty: 0, p_confirmation_rev: 0, p_spec: {}, p_needs_sample: false, ...extra,
})
const doing = async no => {
  const id = await receive(no)
  await sql("update public.jobs set station_status = 'doing', station_started_at = now() where id = $1", [id])
  return id
}
const inCard = (no, label) => waitFor(() => t.ev((n, l) => {
  const card = [...document.querySelectorAll('article')].find(a => a.textContent.includes(n))
  const btn = card && [...card.querySelectorAll('button')].find(b => b.textContent.trim() === l && !b.disabled)
  if (!btn) return false
  btn.scrollIntoView({ block: 'center' })
  btn.click()
  return true
}, no, label), `ปุ่ม "${label}" ของ ${no}`)
const stationOf = async id => (await sql('select current_station s from public.job_live where id = $1', [id]))[0].s

try {
  await sql('update public.production_settings set materials_check = false')

  for (const width of [375, 1440]) {
    await step(`second-job-saves-while-first-is-saving-${width}`, async () => {
      const [a, b] = [await doing(`SC-BC-A${width}`), await doing(`SC-BC-B${width}`)]
      await t.goto('prod1', '#/board?station=cut', width)
      for (const no of [`SC-BC-A${width}`, `SC-BC-B${width}`]) await inCard(no, 'ตัดงานเสร็จ')
      await net('/rpc/finish_station', a, 'wait')
      await inCard(`SC-BC-A${width}`, 'ยืนยัน')
      await waitFor(() => t.ev(() => !!window.__release), 'งานแรกกำลังบันทึก')
      await inCard(`SC-BC-B${width}`, 'ยืนยัน')
      await waitFor(async () => (await stationOf(b)) === 'sew', 'งานที่ 2 บันทึกระหว่างรองานแรก')
      assert.equal(await stationOf(a), 'cut')
      await t.ev(() => {
        const card = [...document.querySelectorAll('article')].find(x => x.textContent.includes('SC-BC-A'))
        for (const btn of card.querySelectorAll('button')) btn.click()
      })
      await noSideScroll()
      await t.ev(() => window.__release())
      await waitFor(async () => (await stationOf(a)) === 'sew', 'งานแรกบันทึกต่อ')
      assert.equal(await sentCount('finish_station', a), 1, 'งานเดียวกันต้องส่งครั้งเดียว')
    })

    await step(`failed-job-message-survives-other-job-${width}`, async () => {
      const [a, b] = [await doing(`SC-BC-E${width}`), await doing(`SC-BC-F${width}`)]
      await t.goto('prod1', '#/board?station=cut', width)
      for (const no of [`SC-BC-E${width}`, `SC-BC-F${width}`]) await inCard(no, 'ตัดงานเสร็จ')
      await net('/rpc/finish_station', a, 'drop')
      await inCard(`SC-BC-E${width}`, 'ยืนยัน')
      const failed = () => t.ev(no => [...document.querySelectorAll('[role="alert"], [role="status"]')].some(x => x.textContent.includes(`${no}:`)), `SC-BC-E${width}`)
      await waitFor(failed, 'ข้อความผิดพลาดของงานแรก')
      await inCard(`SC-BC-F${width}`, 'ยืนยัน')
      await waitFor(async () => (await stationOf(b)) === 'sew', 'งานที่ 2 เสร็จ')
      await waitFor(() => t.ev(no => ![...document.querySelectorAll('article')].some(x => x.textContent.includes(no)), `SC-BC-F${width}`), 'งานที่ 2 ออกจากคิว')
      assert.equal(await failed(), true, 'ข้อความของงานแรกถูกทับ')
      await t.screenshot(`bug-check-station-${width}`)
      await sql("update public.jobs set phase = 'cancelled' where id = any($1::uuid[])", [[a, b]]).catch(() => {})
    })
  }

  await step('stock-receipt-lost-reply-is-not-doubled', async () => {
    const item = await rpc('admin1', 'save_stock_item', { p_id: null, p_kind: 'fabric', p_name: 'ผ้าเน็ตหลุด', p_variant: 'ขาว', p_roll_m: null, p_reorder_at: 0, p_active: true })
    const moves = async () => (await sql("select count(*)::int n, coalesce(sum(qty), 0)::float8 q from public.stock_moves where item_id = $1 and type = 'receive'", [item]))[0]
    const field = async (label, value) => {
      const id = await waitFor(() => t.ev(text => [...document.querySelectorAll('[role="dialog"] label')].find(l => l.textContent.trim().startsWith(text))?.htmlFor || false, label), `ช่อง "${label}"`)
      await t.fillInput(`[id="${id}"]`, value)
    }
    const open = async () => {
      await t.clickButton(/^รับเข้า$|^รับของเข้า$/)
      await field('จำนวนที่รับ', '40')
      await field('ร้านที่ซื้อ', 'ร้านเน็ตหลุด')
      await field('ราคาต่อ', '50')
    }
    const submit = () => t.ev(() => { document.querySelector('[role="dialog"] form').requestSubmit() })
    await t.goto('admin1', '#/stock', 375)
    await t.clickButton('ผ้า', { exact: true })
    await t.waitText('ผ้าเน็ตหลุด')
    await open()
    await net('/rpc/receive_stock', '', 'lose')
    await submit()
    await waitFor(() => t.ev(() => document.querySelector('[role="dialog"] [role="alert"]')?.textContent || false), 'ข้อความเน็ตหลุด')
    assert.deepEqual(await moves(), { n: 1, q: 40 })
    await submit()
    await waitFor(() => t.ev(() => !document.querySelector('[role="dialog"]')), 'กล่องปิดหลังกดซ้ำ')
    assert.deepEqual(await moves(), { n: 1, q: 40 }, 'กดซ้ำแล้วยอดเบิ้ล')
    await open()
    await submit()
    await waitFor(() => t.ev(() => !document.querySelector('[role="dialog"]')), 'กล่องปิด')
    assert.deepEqual(await moves(), { n: 2, q: 80 }, 'เปิดกล่องใหม่แล้วต้องเป็นรายการใหม่')
  })

  await step('cut-all-styles-in-job-drawer', async () => {
    const id = await receive('SC-BC-CUT', { p_qty: 0, p_route_code: 'cut_sew', p_spec: { app: 'phappim-confirm', v: 1, product: 'svc_cut_sew', h: { doc_no: 'SC-BC-CUT' }, p: { svc_cut_sew: {
      garment_code: 'tshirt', cut_all: ['ตัดจนผ้าลูกค้าหมด (นับจำนวนหลังตัด)'], sizes: [{ label: 'สีขาว', q: {} }, { label: 'สีดำ', q: { M: '30' } }] } } } })
    for (const width of [375, 768, 1440]) {
      await t.goto('prod1', `#/board?job=${id}`, width)
      await t.waitText('แบบในงานนี้ (2 แบบ)')
      const rows = await t.ev(() => [...document.querySelectorAll('[role="dialog"] li')].map(li => li.textContent.replace(/\s+/g, ' ')).filter(x => /สีขาว|สีดำ/.test(x)))
      assert.ok(rows.some(x => /สีขาว.*นับหลังตัด/.test(x)) && rows.some(x => /สีดำ.*ประมาณ 30 ตัว/.test(x)), JSON.stringify(rows))
      await noSideScroll()
      await t.ev(() => [...document.querySelectorAll('h3')].find(h => h.textContent.includes('แบบในงานนี้')).scrollIntoView({ block: 'center' }))
      await t.screenshot(`bug-check-cut-all-${width}`)
    }
  })

  await step('form-requires-the-field-that-sets-the-route', async () => {
    await t.goto('admin1', '', 375, '/confirmation')
    await t.ev(() => { state = fresh(); state.pickOpen = false; state.product = 'svc_print'; Object.assign(scope('p'), { items: [{ name: 'ลาย A', w: '150', h: '100', qty: '30' }] }); renderForm(); window.open = () => null })
    await t.fillInput('[data-s="h"][data-k="doc_no"]', 'SC-BC-PRINT')
    await t.fillInput('[data-s="h"][data-k="customer"]', 'ลูกค้าพิมพ์')
    const before = tab.dialogs.length
    await t.clickButton('บันทึกเข้าระบบ', { exact: true })
    await waitFor(() => tab.dialogs.length > before, 'กล่องเตือน')
    assert.match(tab.dialogs.at(-1).message, /ต้องแก้ 1 รายการก่อนบันทึกเข้าระบบ/)
    assert.equal(await t.ev(() => localStorage.getItem('pp142.confirmation.outbox')), null)
    assert.ok(await t.ev(() => document.querySelector('#fld_p_print_output')?.classList.contains('missing')), 'ช่องที่ขาดต้องขึ้นแดง')
    await t.screenshot('bug-check-form-missing-375')
    await t.ev(() => [...document.querySelectorAll('input[data-k="print_output"]')].find(i => i.value.startsWith('ส่งกระดาษ')).click())
    await t.clickButton('บันทึกเข้าระบบ', { exact: true })
    await waitFor(() => t.ev(() => localStorage.getItem('pp142.confirmation.outbox') !== null), 'เลือกแล้วบันทึกได้')
  })

  await step('form-inch-size-quantity-and-unit', async () => {
    await t.goto('admin1', '', 375, '/confirmation')
    await t.ev(() => {
      state = fresh(); state.pickOpen = false; state.product = 'svc_sew'
      Object.assign(scope('p'), { garment: PRODUCTS.scrub.name, size_sets: ['อื่นๆ'], size_sets__other: '28", 30"', supplied: [{ item: 'ชิ้นหน้า', unit: 'ชิ้น' }] })
      renderForm()
    })
    await t.fillInput('input[data-t="supplied"][data-c="sz:28\\""]', '25')
    assert.equal(await t.ev(() => scope('p').supplied[0]['sz:28"']), '25')
    assert.equal(await t.ev(() => prod().unit), 'ชุด')
  })

  await step('manager-reloads-vendor-list', async () => {
    const id = await receive('SC-BC-VEN', { p_route_code: 'cut_only' })
    await rpc('prod1', 'request_outsource', { p_job: id, p_vendor: null, p_to_station: 'cut', p_lead_days: 3, p_note: null }).catch(async () => {
      await t.goto('prod1', `#/board?job=${id}`, 1440)
      await t.clickButton('ขอส่งออกบริษัทภายนอก', { exact: true })
      await t.clickButton('ส่งคำขอให้ผู้บริหาร', { exact: true })
      await t.waitText('รอผู้บริหารอนุมัติ (แจ้งในกล่องจดหมาย)', 15000)
    })
    await t.goto('manager', `#/board?job=${id}`, 375)
    await t.clickButton('อนุมัติส่งออก', { exact: true })
    await t.waitText('แล้วกดโหลดรายชื่อใหม่')
    await sql(`insert into public.vendors (name, stations) values ('บริษัทเพิ่มทีหลัง', '{cut}')`)
    const listed = () => t.ev(() => [...document.querySelectorAll('select option')].some(o => o.textContent.includes('บริษัทเพิ่มทีหลัง')))
    assert.equal(await listed(), false)
    await t.clickButton('โหลดรายชื่อใหม่', { exact: true })
    await waitFor(listed, 'บริษัทใหม่ขึ้นในรายการ')
    await noSideScroll()
    await t.screenshot('bug-check-vendor-375')
  })

  assert.deepEqual(chrome.externalAttempts, [])
  assert.deepEqual(tab.logs.filter(l => !/Failed to load resource|Failed to fetch/.test(l.text)), [])
} finally {
  await chrome.close()
  await stack.close()
}
console.log(`${results.filter(Boolean).length}/${results.length} ผ่าน`)
if (results.some(r => !r)) process.exitCode = 1
