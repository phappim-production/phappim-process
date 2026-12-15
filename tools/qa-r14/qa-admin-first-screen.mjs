// จอแอดมิน: ช่องค้นหาและการ์ดงานแรกของหน้าสถานีต้องอยู่ในจอแรกที่ 375 / 768 / 1440 · รายการที่ขาดในหน้ารับงานกดแล้วไปที่ช่องนั้น · ระบบจำลองในเครื่องเท่านั้น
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
    await t.screenshot(`admin-fail-${id}`).catch(() => {})
  }
}

async function receive(no, customer, qty, dueDays, status) {
  const got = await client.rpc('admin1', 'receive_job', {
    p_confirmation_no: no, p_customer_name: customer, p_job_name: 'เสื้อทีม', p_product_type_code: 'tshirt',
    p_qty: qty, p_unit: 'ตัว', p_due_date: new Date(Date.now() + dueDays * 86_400_000).toISOString().slice(0, 10), p_route_code: 'cut_only',
    p_confirmation_pdf_path: null, p_spare_qty: 0, p_confirmation_rev: 0, p_spec: {}, p_needs_sample: false,
  })
  assert.ok(got.ok, JSON.stringify(got.body))
  await sql(`update public.jobs set phase = 'production', station_seq = 1, station_status = $2,
    station_started_at = case when $2 = 'queued' then null else now() end, first_piece_ok = true where id = $1`, [got.body, status])
  return got.body
}

const SIZES = [[375, 812], [768, 1024], [1440, 900]]
async function open(role, hash, [width, height]) {
  await t.goto(role, hash, width)
  await tab.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width <= 480 })
  await t.ev(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))
}
const measure = () => t.ev(() => {
  const box = el => { const r = el?.getBoundingClientRect(); return r ? { top: Math.round(r.top), bottom: Math.round(r.bottom) } : null }
  const bottomNav = [...document.querySelectorAll('nav')].map(n => n.getBoundingClientRect()).find(r => r.height && r.bottom >= innerHeight - 2 && r.top > innerHeight / 2 && r.width > innerWidth / 2)
  const card = [...document.querySelectorAll('[data-scroll="dashboard"] section li')].find(li => li.textContent.includes('SC69001'))
  const rail = document.querySelector('nav[aria-label="เลือกสถานี"]')
  return {
    limit: Math.round(bottomNav?.top ?? innerHeight), search: box(document.querySelector('[data-scroll="dashboard"] input[type="search"]')), card: box(card),
    receive: box([...document.querySelectorAll('button')].find(b => b.textContent.includes('รับงานใหม่'))), rail: box(rail),
    over: document.documentElement.scrollWidth - innerWidth,
    small: [...document.querySelectorAll('[data-scroll="dashboard"] button, [data-scroll="dashboard"] summary, [data-scroll="dashboard"] input')]
      .filter(b => b.getClientRects().length && b.getBoundingClientRect().height < 48).map(b => b.textContent.slice(0, 30)),
  }
})

try {
  await fetch(stack.origin + '/__qa/reset', { method: 'POST' })
  await sql('update public.production_settings set materials_check = false')
  const blunt = await receive('SC69001', 'ร้านเสื้อทีมสยาม', 50, -1, 'doing')
  const held = await client.rpc('staff_single', 'open_issue', { p_job: blunt, p_reason: 'ใบมีดทื่อ' })
  assert.ok(held.ok, JSON.stringify(held.body))
  await receive('SC69002', 'โรงเรียนบ้านหนองบัว', 100, 2, 'doing')
  await receive('SC69003', 'ร้านคิวรอ', 40, 5, 'queued')
  await receive('SC69004', 'ร้านคิวรอ', 40, 6, 'queued')

  for (const size of SIZES) {
    await step(`board-first-card-${size[0]}`, async () => {
      await open('admin1', '#/board', size)
      await t.waitText('SC69001')
      const m = await measure()
      const text = `ค้นหา ${m.search?.top} · การ์ดแรก ${m.card?.top}–${m.card?.bottom} / ${m.limit}`
      assert.ok(m.search && m.search.bottom <= m.limit, `ช่องค้นหาไม่อยู่ในจอแรก · ${text}`)
      assert.ok(m.card && m.card.bottom <= m.limit, `การ์ดแรกไม่อยู่ในจอแรก · ${text}`)
      assert.ok(m.receive && m.receive.bottom <= m.limit, 'ไม่เห็นปุ่มรับงานใหม่')
      assert.ok(m.over <= 1, `หน้าล้นด้านข้าง ${m.over}px`)
      assert.deepEqual(m.small, [], 'ปุ่มเตี้ยกว่า 48 px')
      await t.screenshot(`admin-board-${size[0]}`)
      return text
    })
  }

  for (const size of SIZES) {
    await step(`filters-open-${size[0]}`, async () => {
      await open('admin1', '#/board', size)
      await t.waitText('SC69001')
      await t.ev(() => [...document.querySelectorAll('summary')].find(s => s.textContent.includes('ตัวกรอง')).click())
      await t.selectOption('details select', 'hold')
      await waitFor(() => t.ev(() => !document.body.innerText.includes('SC69002')), 'กรองเหลืองานติดปัญหา')
      await t.waitText('SC69001')
      await t.waitText('ทุกสถานี · 1 งาน')
      const over = await t.ev(() => document.documentElement.scrollWidth - innerWidth)
      assert.ok(over <= 1, `หน้าล้นด้านข้าง ${over}px`)
      await t.screenshot(`admin-filters-${size[0]}`)
      await t.clickButton('ล้างตัวกรอง')
      await t.waitText('SC69002')
    })
  }

  for (const size of SIZES) {
    await step(`filters-scope-sup1-${size[0]}`, async () => {
      await open('sup1', '#/board', size)
      await t.waitText('ตัวกรอง')
      const outside = () => t.ev(() => [...document.querySelectorAll('details *')].filter(e => e.getClientRects().length && e.getBoundingClientRect().right > innerWidth).map(e => e.textContent.slice(0, 30)))
      assert.deepEqual(await outside(), [], 'ตอนปิดมีส่วนที่เลยขอบจอ')
      await t.ev(() => [...document.querySelectorAll('summary')].find(s => s.textContent.includes('ตัวกรอง')).click())
      await t.waitText('งานของฉัน')
      assert.deepEqual(await outside(), [], 'ตอนเปิดมีส่วนที่เลยขอบจอ')
      await t.screenshot(`admin-filters-sup1-${size[0]}`)
      await t.clickButton('ทั้งโรงงาน')
      await t.waitText('SC69001')
    })
  }

  for (const size of SIZES) {
    await step(`receive-missing-jump-${size[0]}`, async () => {
      await open('admin1', '#/board', size)
      await t.clickButton('รับงานใหม่')
      await t.waitText('รับงานเข้าโรงงาน')
      await waitFor(() => t.ev(() => document.querySelectorAll('#receive-missing button').length === 7), 'รายการที่ขาด 7 ปุ่ม', 10000)
      const seen = []
      for (const label of ['เลขที่ใบยืนยัน', 'ชื่อลูกค้า', 'ประเภทสินค้า', 'จำนวน', 'กำหนดส่ง', 'เส้นทางผลิต', 'ขึ้นตัวอย่างหรือไม่']) {
        await t.clickButton(label, { exact: true, inside: '#receive-missing' })
        await new Promise(r => setTimeout(r, 700))
        const f = await t.ev(() => {
          const el = document.activeElement
          const r = el.getBoundingClientRect()
          const bar = document.getElementById('receive-missing').closest('.sticky').getBoundingClientRect()
          const dlg = document.querySelector('[role="dialog"]')
          return { tag: el.tagName, section: el.closest('section')?.getAttribute('aria-label'), top: Math.round(r.top), bottom: Math.round(r.bottom), bar: Math.round(bar.top), over: dlg.scrollWidth - dlg.clientWidth, text: el.closest('label')?.textContent.slice(0, 40) ?? '' }
        })
        assert.ok(['INPUT', 'SELECT'].includes(f.tag), `${label}: ไม่ได้ไปที่ช่องกรอก ${JSON.stringify(f)}`)
        assert.ok(f.top >= 0 && f.bottom <= f.bar, `${label}: ช่องถูกบัง ${JSON.stringify(f)}`)
        assert.ok(f.over <= 1, `${label}: กล่องรับงานล้นด้านข้าง ${f.over}px`)
        seen.push(f.section)
      }
      assert.deepEqual(seen, ['ข้อมูลงาน', 'ข้อมูลงาน', 'ข้อมูลงาน', 'ข้อมูลงาน', 'กำหนดส่ง', 'เส้นทางผลิต', 'ขึ้นตัวอย่าง'])
      const bar = await t.ev(() => Math.round(document.getElementById('receive-missing').closest('.sticky').getBoundingClientRect().height))
      await t.screenshot(`admin-receive-${size[0]}`)
      return `7 รายการไปถูกช่อง · แถบล่างสูง ${bar}px`
    })
  }

  await step('receive-no-draft-choice', async () => {
    await open('admin1', '#/board', SIZES[0])
    await t.clickButton('รับงานใหม่')
    await t.waitText('ยังไม่มีใบที่บันทึกเข้าระบบ · เลือกวิธีรับงาน')
    const seen = await t.ev(() => {
      const dlg = document.querySelector('[role="dialog"]')
      const bar = document.getElementById('receive-missing').closest('.sticky').getBoundingClientRect()
      return [...dlg.querySelectorAll('section[aria-label="เลือกใบยืนยัน"] :is(a, button)')].map(b => ({ text: b.textContent, bottom: Math.round(b.getBoundingClientRect().bottom), bar: Math.round(bar.top) }))
    })
    assert.deepEqual(seen.slice(0, 2).map(b => b.text), ['เปิดฟอร์มใบยืนยัน (ใบใหม่)', 'กรอกเองที่นี่ (ข้อ 2)'])
    assert.ok(seen.slice(0, 2).every(b => b.bottom <= b.bar), JSON.stringify(seen))
    await t.screenshot('admin-receive-open-375')
    await t.clickButton('กรอกเองที่นี่ (ข้อ 2)')
    assert.equal(await t.ev(() => document.activeElement.placeholder), 'เช่น SC691451')
  })

  await step('receive-drafts-load-failed', async () => {
    await open('admin1', '#/board', SIZES[0])
    await t.ev(() => {
      const real = window.fetch
      window.fetch = (input, init) => String(input?.url ?? input).includes('confirmation_drafts')
        ? Promise.resolve(new Response('{"message":"ล้มเหลว"}', { status: 500, headers: { 'content-type': 'application/json' } })) : real(input, init)
    })
    await t.clickButton('รับงานใหม่')
    await t.waitText('โหลดรายการใบยืนยันไม่สำเร็จ ตรวจอินเทอร์เน็ตแล้วเปิดหน้านี้ใหม่')
    assert.ok(await t.ev(() => !document.body.innerText.includes('ยังไม่มีใบที่บันทึกเข้าระบบ')), 'บอกผิดว่าไม่มีใบ')
  })

  await step('receive-locked-goes-to-form', async () => {
    const saved = await client.rpc('admin1', 'save_confirmation_draft', { p_data: {
      product: 'tshirt', h: { doc_no: 'SC69100', customer: 'ร้านใบล็อก', due_date: '2569-12-30' }, p: { tshirt: {} },
    } })
    assert.ok(saved.ok, JSON.stringify(saved.body))
    await open('admin1', '#/board', SIZES[0])
    await t.clickButton('รับงานใหม่')
    await waitFor(() => t.ev(() => [...document.querySelectorAll('[role="dialog"] option')].some(o => o.textContent.includes('SC69100'))), 'มีใบในรายการ', 10000)
    await t.ev(() => {
      const s = document.querySelector('[role="dialog"] section[aria-label="เลือกใบยืนยัน"] select')
      s.value = [...s.options].find(o => o.textContent.includes('SC69100')).value
      s.dispatchEvent(new Event('change', { bubbles: true }))
    })
    await t.waitText('แก้ใบนี้ในฟอร์ม')
    await t.clickButton('จำนวน', { exact: true, inside: '#receive-missing' })
    assert.equal(await t.ev(() => document.activeElement.textContent), 'แก้ใบนี้ในฟอร์ม')
    await t.screenshot('admin-receive-locked-375')
    return 'ช่องจำนวนล็อกจากใบ → ไปปุ่มแก้ใบในฟอร์ม'
  })
} finally {
  await chrome.close()
  await stack.close?.()
}
const failed = results.filter(r => !r).length
console.log(failed ? `ไม่ผ่าน ${failed}` : `ผ่านทั้งหมด ${results.length}`)
process.exit(failed ? 1 : 0)
