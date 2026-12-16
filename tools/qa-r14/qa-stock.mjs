// สต็อกวัตถุดิบผ่านหน้าจอจริง: เพิ่มรายการ → นับ → รับเข้า → เบิกให้งาน → ใกล้หมดเตือน → ยกเลิกรายการ · สิทธิ์ทุกบทบาท · 375/768/1440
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
const item = async (name, variant) => (await sql('select id, on_hand::float8 as on_hand from public.stock_items where name = $1 and variant = $2', [name, variant]))[0]

async function fill(label, value) {
  const id = await waitFor(() => t.ev(text => {
    const el = [...document.querySelectorAll('[role="dialog"] label')].find(l => l.textContent.replace(/\s+/g, ' ').trim().startsWith(text))
    return el?.htmlFor || false
  }, label), `ช่อง "${label}"`)
  await t.fillInput(`[id="${id}"]`, value)
}
const save = async label => {
  await t.clickButton(label, { exact: true, inside: '[role="dialog"]' })
  await t.waitGone('กำลังบันทึก…', 10000)
}
const cardButton = async (cardText, label) => {
  const ok = await waitFor(() => t.ev((card, lbl) => {
    const li = [...document.querySelectorAll('main li, li')].find(el => el.textContent.includes(card) && el.querySelector('button'))
    const btn = li && [...li.querySelectorAll('button')].find(b => (b.textContent.trim().startsWith(lbl) || b.getAttribute('aria-label') === lbl) && !b.disabled)
    if (!btn) return false
    btn.scrollIntoView({ block: 'center' })
    btn.click()
    return true
  }, cardText, label), `ปุ่ม "${label}" ของ ${cardText}`)
  return ok
}
const clickAria = label => waitFor(() => t.ev(l => {
  const b = document.querySelector(`button[aria-label="${l}"]`)
  if (!b || b.disabled) return false
  b.click()
  return true
}, label), `ปุ่ม "${label}"`)
const overflow = () => t.ev(() => document.documentElement.scrollWidth - window.innerWidth)
let jobId = ''

try {
  await sql('update public.production_settings set materials_check = false')
  const got = await client.rpc('admin1', 'receive_job', {
    p_confirmation_no: 'SC-QS-1', p_customer_name: 'ลูกค้าสต็อกจำลอง', p_job_name: 'เสื้อทีม', p_product_type_code: 'tshirt',
    p_qty: 50, p_unit: 'ตัว', p_due_date: '2099-01-20', p_route_code: 'normal', p_confirmation_pdf_path: null,
    p_spare_qty: 0, p_confirmation_rev: 0, p_spec: {}, p_needs_sample: false,
  })
  assert.ok(got.ok, JSON.stringify(got.body))
  jobId = got.body

  await step('empty-state-and-add-fabric', async () => {
    await t.goto('admin1', '#/stock', 1440)
    await t.waitText('ยังไม่มีผ้าในสต็อก')
    await clickAria('เพิ่มรายการ')
    await fill('ชื่อผ้า', 'ไมโครเรียบ')
    await fill('สี', 'ขาว')
    await fill('จุดสั่งซื้อ', '50')
    await save('เพิ่มรายการ')
    await t.waitText('เพิ่ม "ไมโครเรียบ · ขาว" แล้ว')
    await t.waitText('ยังไม่ได้นับ')
    assert.equal((await item('ไมโครเรียบ', 'ขาว')).on_hand, 0)
  })

  await step('count-opening-stock', async () => {
    await cardButton('ไมโครเรียบ · ขาว', 'นับ')
    await fill('ยอดที่นับได้', '120.5')
    await t.waitText('ต่างจากในระบบ +120.5')
    await save('บันทึกการนับ')
    await t.waitText('บันทึกการนับ ไมโครเรียบ · ขาว = 120.5 หลา แล้ว')
    assert.equal((await item('ไมโครเรียบ', 'ขาว')).on_hand, 120.5)
  })

  await step('receive-fabric-new-supplier-with-price', async () => {
    await cardButton('ไมโครเรียบ · ขาว', 'รับเข้า')
    await fill('จำนวนที่รับ', '100')
    await fill('ร้านที่ซื้อ', 'ร้านผ้าจำลอง')
    await fill('ราคาต่อหลา', '85')
    await t.waitText('รวม 8,500 บาท')
    await save('บันทึกรับเข้า')
    await t.waitText('รับ ไมโครเรียบ · ขาว 100 หลา เข้าสต็อกแล้ว')
    assert.equal((await item('ไมโครเรียบ', 'ขาว')).on_hand, 220.5)
    assert.equal((await sql("select kind from public.vendors where name = 'ร้านผ้าจำลอง'"))[0]?.kind, 'supplier')
  })

  await step('paper-roll-receive', async () => {
    await t.clickButton('กระดาษ', { exact: true })
    await clickAria('เพิ่มรายการ')
    await t.clickButton('กระดาษ', { exact: true, inside: '[role="dialog"]' })
    await fill('ชื่อกระดาษ', 'กระดาษซับ 100 แกรม')
    await fill('หน้ากว้าง', '44 นิ้ว')
    await fill('ความยาวต่อม้วน', '100')
    await fill('จุดสั่งซื้อ', '150')
    await save('เพิ่มรายการ')
    await cardButton('กระดาษซับ 100 แกรม · 44 นิ้ว', 'รับเข้า')
    await fill('จำนวนที่รับ', '3')
    await t.waitText('รวม 300 เมตร')
    await fill('ร้านที่ซื้อ', 'ร้านกระดาษจำลอง')
    await fill('ราคาต่อม้วน', '2500')
    await save('บันทึกรับเข้า')
    await t.waitText('3 ม้วน')
    assert.equal((await item('กระดาษซับ 100 แกรม', '44 นิ้ว')).on_hand, 300)
  })

  await step('production-issues-to-job-via-search', async () => {
    await t.goto('prod1', '#/stock', 768)
    await t.waitText('ไมโครเรียบ · ขาว')
    const hasReceive = await t.ev(() => [...document.querySelectorAll('button')].some(b => b.textContent.startsWith('รับเข้า')))
    assert.equal(hasReceive, false, 'ฝ่ายผลิตไม่ควรเห็นปุ่มรับเข้า')
    await cardButton('ไมโครเรียบ · ขาว', 'เบิก')
    await fill('จำนวนที่เบิก', '300')
    await save('บันทึกเบิก')
    await t.waitText('ยอดคงเหลือไม่พอ: เหลือ 220.5 หลา')
    await fill('จำนวนที่เบิก', '30.25')
    await save('บันทึกเบิก')
    await t.waitText('เลือกเลขงานที่ใช้ของนี้')
    await fill('เลขงาน', 'QS-1')
    await t.clickButton('SC-QS-1', { inside: '[role="dialog"]' })
    await save('บันทึกเบิก')
    await t.waitText('เบิก ไมโครเรียบ · ขาว 30.25 หลา ให้งาน SC-QS-1 แล้ว')
    assert.equal((await item('ไมโครเรียบ', 'ขาว')).on_hand, 190.25)
    const ev = (await sql("select payload from public.events where job_id = $1 and type = 'stock_issued'", [jobId]))[0]?.payload
    assert.equal(ev?.item, 'ไมโครเรียบ · ขาว')
  })

  await step('issue-without-job-needs-reason-then-low-alert', async () => {
    await cardButton('ไมโครเรียบ · ขาว', 'เบิก')
    await fill('จำนวนที่เบิก', '150')
    await t.clickButton('ไม่ระบุงาน', { exact: true, inside: '[role="dialog"]' })
    await save('บันทึกเบิก')
    await t.waitText('ใส่เหตุผลที่เบิก')
    await t.clickButton('ของเสีย / พิมพ์เสีย', { exact: true, inside: '[role="dialog"]' })
    await save('บันทึกเบิก')
    await t.waitText('ใกล้หมด')
    const alert = await sql("select title, audience::text from public.inbox_messages where kind = 'stock_low'")
    assert.deepEqual(alert, [{ title: 'ใกล้หมด: ไมโครเรียบ · ขาว', audience: '{admin,production,manager}' }])
    await t.goto('prod1', '#/inbox', 1440)
    await t.waitText('ใกล้หมด: ไมโครเรียบ · ขาว')
    await t.clickButton(/ใกล้หมด: ไมโครเรียบ/)
    await waitFor(() => t.ev(() => location.hash === '#/stock'), 'เปิดหน้าสต็อกจากกล่องจดหมาย')
  })

  await step('production-sees-no-price-history', async () => {
    await t.goto('prod1', '#/stock', 1440)
    await t.clickButton('ประวัติ', { exact: true })
    await t.waitText('ร้าน ร้านผ้าจำลอง')
    assert.equal(await t.ev(() => document.body.innerText.includes('บาท/')), false)
  })

  await step('admin-sees-price-in-history', async () => {
    await t.goto('admin1', '#/stock', 1440)
    await t.clickButton('ประวัติ', { exact: true })
    await t.waitText('85 บาท/หลา · รวม 8,500 บาท')
    await t.waitText('ยกเลิกการเบิกได้เฉพาะฝ่ายผลิต')
  })

  await step('production-voids-issue-from-history', async () => {
    await t.goto('prod1', '#/stock', 1440)
    await t.clickButton('ประวัติ', { exact: true })
    await t.waitText('SC-QS-1')
    const ok = await t.ev(() => {
      const li = [...document.querySelectorAll('li')].find(el => el.textContent.includes('SC-QS-1') && el.textContent.includes('−30.25'))
      const btn = li && [...li.querySelectorAll('button')].find(b => b.textContent.trim() === 'ยกเลิกรายการ')
      if (!btn) return false
      btn.click()
      return true
    })
    assert.ok(ok, 'ไม่พบปุ่มยกเลิกของรายการเบิก')
    await save('ยืนยันยกเลิก')
    await t.waitText('ใส่เหตุผลที่ยกเลิก')
    await fill('เหตุผลที่ยกเลิก', 'ใส่ผิดงาน')
    await save('ยืนยันยกเลิก')
    await t.waitText('ยกเลิกรายการแล้ว')
    assert.equal((await item('ไมโครเรียบ', 'ขาว')).on_hand, 70.5)
    await t.waitText('ยกเลิกแล้ว')
  })

  await step('db-error-shows-inside-dialog', async () => {
    await t.goto('admin1', '#/stock', 1440)
    await cardButton('ไมโครเรียบ · ขาว', 'แก้ไข')
    await t.ev(() => { const box = document.querySelector('[role="dialog"] input[type="checkbox"]'); if (box?.checked) box.click() })
    await save('บันทึก')
    const shown = await waitFor(() => t.ev(() => document.querySelector('[role="dialog"] [role="alert"]')?.textContent ?? false), 'ข้อความผิดพลาดในกล่อง')
    assert.match(shown, /ยังมีของเหลือ 70.5 หลา/)
    await t.clickButton('ยกเลิก', { exact: true, inside: '[role="dialog"]' })
  })

  await step('job-history-shows-issue', async () => {
    await t.goto('admin1', `#/board?job=${jobId}`, 1440)
    await t.clickButton('ประวัติงาน').catch(() => {})
    await t.waitText('เบิกวัตถุดิบ: ไมโครเรียบ · ขาว', 10000)
    await t.waitText('ยกเลิกเบิกวัตถุดิบ: ไมโครเรียบ · ขาว', 10000)
  })

  await step('manager-prices-only', async () => {
    await t.goto('manager', '#/stock', 1440)
    await t.waitText('ไมโครเรียบ · ขาว')
    const buttons = await t.ev(() => [...document.querySelectorAll('main button, button')].map(b => b.getAttribute('aria-label') || b.textContent.trim()))
    assert.ok(!buttons.some(b => ['เบิก', 'นับ', 'รับเข้า', 'แก้ไข', 'เพิ่มรายการ', 'ชนิดของ'].includes(b)), JSON.stringify(buttons))
    await t.clickButton('ประวัติ', { exact: true })
    await t.waitText('85 บาท/หลา')
  })

  await step('staff-cannot-open-qc-sees-no-price', async () => {
    await t.goto('staff_single', '#/stock', 1440)
    await t.waitText('บทบาทของคุณเปิดหน้านี้ไม่ได้')
    assert.equal(await t.ev(() => document.body.innerText.includes('ไมโครเรียบ')), false)
    for (const role of ['staff_qc', 'qc']) {
      await t.goto(role, '#/stock', 1440)
      await t.waitText('ไมโครเรียบ · ขาว')
      await t.clickButton('ประวัติ', { exact: true })
      await t.waitText('รับเข้า · ไมโครเรียบ · ขาว', 10000)
      assert.equal(await t.ev(() => document.body.innerText.includes('บาท')), false, role)
    }
  })

  await step('no-overflow-375-768-1440', async () => {
    const out = []
    for (const width of [375, 768, 1440]) {
      await t.goto('prod1', '#/stock', width)
      await t.waitText('ไมโครเรียบ · ขาว')
      out.push([width, 'list', await overflow()])
      await cardButton('ไมโครเรียบ · ขาว', 'เบิก')
      await t.waitText('จำนวนที่เบิก')
      out.push([width, 'dialog', await overflow()])
      await t.clickButton('ยกเลิก', { exact: true, inside: '[role="dialog"]' })
      await t.clickButton('ประวัติ', { exact: true })
      await t.waitText('ร้านผ้าจำลอง')
      out.push([width, 'history', await overflow()])
      if (width === 375) await t.screenshot('qa-stock-375')
    }
    const bad = out.filter(([, , o]) => o > 0)
    assert.deepEqual(bad, [], JSON.stringify(out))
    const small = await t.ev(() => [...document.querySelectorAll('main button')].filter(b => b.getClientRects().length && b.getBoundingClientRect().height < 48).map(b => b.getAttribute('aria-label') || b.textContent.trim()))
    assert.deepEqual(small, [])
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
