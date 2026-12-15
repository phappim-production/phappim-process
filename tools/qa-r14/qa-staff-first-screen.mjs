// จอพนักงานสถานีบนมือถือ 375 × 812: ปุ่มที่ใช้ทำงานต่อต้องอยู่ในจอแรกเหนือเมนูล่าง ทั้งไทยและพม่า · ระบบจำลองในเครื่องเท่านั้น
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
    await t.screenshot(`staff-fail-${id}`).catch(() => {})
  }
}

async function receive(no, customer, qty, dueDays) {
  const got = await client.rpc('admin1', 'receive_job', {
    p_confirmation_no: no, p_customer_name: customer, p_job_name: 'เสื้อทีม', p_product_type_code: 'tshirt',
    p_qty: qty, p_unit: 'ตัว', p_due_date: new Date(Date.now() + dueDays * 86_400_000).toISOString().slice(0, 10), p_route_code: 'cut_only',
    p_confirmation_pdf_path: null, p_spare_qty: 0, p_confirmation_rev: 0, p_spec: {}, p_needs_sample: false,
  })
  assert.ok(got.ok, JSON.stringify(got.body))
  return got.body
}
const atStation = (id, seq, status) => sql(`update public.jobs set phase = 'production', station_seq = ${seq}, station_status = $2,
  station_started_at = case when $2 = 'queued' then null else now() end, first_piece_ok = true where id = $1`, [id, status])

async function open(role, lang, hash = '#/board') {
  await t.goto(role, hash, 375)
  await t.ev(l => localStorage.setItem('pp142-lang', l), lang)
  await t.goto(role, hash, 375)
  await tab.send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 1, mobile: true })
  await t.ev(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))
}

// ตำแหน่งปุ่มเทียบขอบบนของเมนูล่าง · ข้อความปุ่มภาษาพม่ามีคำไทยตัวเล็กอยู่ด้วยจึงค้นด้วยคำไทยได้
const place = (pattern, selector) => t.ev((src, sel) => {
  const dialog = document.querySelector('[role="dialog"]')
  const bottomNav = dialog ? null : [...document.querySelectorAll('nav')].map(n => n.getBoundingClientRect()).find(r => r.height && r.bottom >= innerHeight - 2 && r.top > innerHeight / 2)
  const navTop = bottomNav ? bottomNav.top : innerHeight
  const re = src ? new RegExp(src) : null
  const pool = sel ? [...document.querySelectorAll(sel)] : [...document.querySelectorAll(dialog ? '[role="dialog"] button' : '[data-scroll="dashboard"] button')]
  const el = pool.find(b => b.getClientRects().length && (!re || re.test(b.textContent.replace(/\s+/g, ' '))))
  if (!el) return { found: false, navTop }
  const r = el.getBoundingClientRect()
  return { found: true, top: Math.round(r.top), bottom: Math.round(r.bottom), height: Math.round(r.height), navTop: Math.round(navTop) }
}, pattern?.source ?? null, selector ?? null)

const visible = async (label, pattern, selector) => {
  const p = await place(pattern, selector)
  assert.ok(p.found, `ไม่พบ ${label}`)
  assert.ok(p.bottom <= p.navTop, `${label} อยู่ที่ ${p.top}–${p.bottom} px ต่ำกว่าเมนูล่าง ${p.navTop} px`)
  assert.ok(p.height >= 48, `${label} สูง ${p.height} px`)
  return `${label} ${p.top}–${p.bottom}/${p.navTop}`
}
const noSideScroll = async () => {
  const over = await t.ev(() => document.documentElement.scrollWidth - innerWidth)
  assert.ok(over <= 1, `หน้าล้นด้านข้าง ${over}px`)
}

try {
  await fetch(stack.origin + '/__qa/reset', { method: 'POST' })
  await sql('update public.production_settings set materials_check = false')

  const blunt = await receive('SC69001', 'ร้านเสื้อทีมสยาม', 50, -1)
  await atStation(blunt, 1, 'doing')
  const held = await client.rpc('staff_single', 'open_issue', { p_job: blunt, p_reason: 'ใบมีดทื่อ' })
  assert.ok(held.ok, JSON.stringify(held.body))
  const doing = await receive('SC69002', 'โรงเรียนบ้านหนองบัว', 100, 2)
  await atStation(doing, 1, 'doing')
  for (const [i, no] of ['SC69003', 'SC69004'].entries()) await atStation(await receive(no, 'ร้านคิวรอ', 40, 5 + i), 1, 'queued')
  const qcJob = await receive('TEST-QC01', 'โรงเรียนบ้านหนองบัว', 20, 30)
  await sql(`update public.jobs set cut_counted_at = now() where id = $1`, [qcJob])
  await atStation(qcJob, 2, 'queued')

  for (const lang of ['th', 'my']) {
    await step(`cut-board-${lang}`, async () => {
      await open('staff_single', lang)
      await t.waitText('SC69002')
      const out = [await visible('ตัดงานเสร็จ', /ตัดงาน ?เสร็จ/), await visible('พักงาน', /พักงาน\s*$/)]
      await noSideScroll()
      await t.screenshot(`staff-cut-board-${lang}-375`)
      return out.join(' · ')
    })
    await step(`cut-todo-tab-count-${lang}`, async () => {
      await open('staff_single', lang)
      await t.waitText('SC69002')
      const tab = await t.ev(() => [...document.querySelectorAll('[role="tab"]')].find(b => b.textContent.includes('ต้องทำตอนนี้'))?.textContent.replace(/\s+/g, ' ') ?? '')
      assert.match(tab, /ต้องทำตอนนี้.*1/, `แท็บไม่บอกจำนวนปัญหา: ${tab}`)
      return tab
    })
    await step(`qc-start-${lang}`, async () => {
      await open('staff_qc', lang)
      await t.waitText('TEST-QC01')
      const out = await visible('ปุ่มเริ่ม', /เริ่ม(?!ก่อนคิว)/)
      await noSideScroll()
      const rail = await t.ev(() => {
        const nav = document.querySelector('nav[aria-label]:not([aria-label="เมนูหลัก"])')
        return nav ? nav.scrollWidth - nav.clientWidth : 0
      })
      assert.ok(rail <= 1, `แถบสถานีต้องเลื่อนข้าง ${rail}px`)
      await t.screenshot(`staff-qc-start-${lang}-375`)
      return out
    })
  }

  await sql(`update public.jobs set station_status = 'doing', station_started_at = now() where id = $1`, [qcJob])
  for (const lang of ['th', 'my']) {
    await step(`qc-record-opens-at-form-${lang}`, async () => {
      await open('staff_qc', lang)
      await t.waitText('TEST-QC01')
      await t.clickButton(/บันทึกผล QC/)
      await waitFor(() => t.ev(() => !!document.querySelector('[role="dialog"] input[type="number"]')), 'ฟอร์มผล QC')
      await new Promise(r => setTimeout(r, 1500))
      const out = [await visible('ช่องจำนวนที่ผ่าน', null, '[role="dialog"] input[type="number"]'), await visible('บันทึกผ่าน', /บันทึกผ่าน|ใส่จำนวนเต็ม/)]
      const head = await t.ev(() => {
        const no = [...document.querySelectorAll('[role="dialog"] *')].find(n => n.children.length === 0 && n.textContent.trim() === 'TEST-QC01')
        const r = no?.getBoundingClientRect()
        return r ? r.top >= 0 && r.bottom <= innerHeight : false
      })
      assert.ok(head, 'มองไม่เห็นเลขงานตอนกรอกผล QC')
      await t.screenshot(`staff-qc-record-${lang}-375`)
      return out.join(' · ')
    })
  }
} finally {
  await chrome.close()
  await stack.close?.()
}
const failed = results.filter(r => !r).length
console.log(failed ? `ไม่ผ่าน ${failed}` : `ผ่านทั้งหมด ${results.length}`)
process.exit(failed ? 1 : 0)
