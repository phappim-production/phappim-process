// นับคำขอไปฐานข้อมูลต่อการเปลี่ยน 1 ครั้งบนบอร์ดที่เปิดค้าง และพิสูจน์ว่าอีกเครื่องเห็นเท่ากับโหลดหน้าใหม่ · ระบบจำลองในเครื่องเท่านั้น
// QA_BASELINE=1 = พิมพ์จำนวนอย่างเดียว ใช้วัดโค้ดชุดเก่าเทียบ
import assert from 'node:assert/strict'
import { startLocalStack } from './server.mjs'
import { openChrome, waitFor } from './chrome.mjs'
import { createClient } from '../qa-suite/lib/client.mjs'

const BASELINE = process.env.QA_BASELINE === '1'
const stack = await startLocalStack()
if (!/^http:\/\/127\.0\.0\.1:/.test(stack.origin)) throw new Error('ต้องเป็นระบบในเครื่องเท่านั้น')
const chrome = await openChrome({ origin: stack.origin, filesOrigin: stack.filesOrigin })
const client = createClient(stack)
const live = chrome.wrap(chrome.main)
const freshTab = await chrome.newTab({ isolated: true })
const fresh = chrome.wrap(freshTab)
const actorTab = await chrome.newTab({ isolated: true })
const actor = chrome.wrap(actorTab)
const results = []
const delay = ms => new Promise(r => setTimeout(r, ms))
const sql = async (q, params = []) => {
  const r = await (await fetch(stack.origin + '/__qa/sql', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sql: q, params }) })).json()
  if (r.message) throw new Error(r.message)
  return r.rows
}
const rpc = async (who, name, args) => {
  const got = await client.rpc(who, name, args)
  assert.ok(got.ok, `${name}: ${JSON.stringify(got.body)}`)
  return got.body
}

// ตารางใน publication supabase_realtime ของฐานจริง · ตารางอื่นไม่ส่งสัญญาณ
const PUBLISHED = ['delay_reports', 'develop_orders', 'events', 'inbox_messages', 'inbox_reads', 'issues', 'job_cut_orders', 'job_material_photos', 'job_materials', 'job_plans',
  'job_substeps', 'jobs', 'machine_assignments', 'machine_bookings', 'machine_status_log', 'outsource_requests', 'outsource_runs', 'purchase_order_lines', 'purchase_orders',
  'qc_results', 'sample_results', 'sewing_machines', 'stock_items', 'stock_kinds', 'stock_moves']

async function installCapture() {
  await sql('create table private.qa_changes (seq bigserial primary key, tbl text, op text, rec jsonb, old jsonb)')
  // Realtime ส่งแถวเดิมมาแค่ primary key
  await sql(`create function private.qa_capture() returns trigger language plpgsql security definer as $$
    begin
      insert into private.qa_changes (tbl, op, rec, old) values (tg_table_name, tg_op,
        case when tg_op = 'DELETE' then null else to_jsonb(new) end,
        case when tg_op = 'INSERT' then null else (select jsonb_object_agg(a.attname, to_jsonb(old) -> a.attname::text) from pg_index i join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any(i.indkey) where i.indrelid = tg_relid and i.indisprimary) end);
      return null;
    end $$`)
  for (const t of PUBLISHED) await sql(`create trigger qa_capture after insert or update or delete on public.${t} for each row execute function private.qa_capture()`)
}

const listeners = new Set([live, actor])
let seen = 0
let pumping = true
const startPump = async () => {
  while (pumping) {
    const rows = await sql('select seq, tbl, op, rec, old from private.qa_changes where seq > $1 order by seq', [seen]).catch(() => [])
    for (const r of rows) {
      seen = Number(r.seq)
      for (const t of listeners) await t.ev(c => window.__qaRealtime?.(c) ?? 0, { table: r.tbl, type: r.op, record: r.rec, old: r.old }).catch(() => {})
    }
    await delay(40)
  }
}
let pump = null

const clearRequests = t => t.ev(() => performance.clearResourceTimings())
const requests = t => t.ev(() => performance.getEntriesByType('resource').map(e => new URL(e.name).pathname).filter(p => p.startsWith('/rest/v1/')).map(p => p.slice(9)))
async function quiet(t, ms = 2200) {
  let n = -1, since = Date.now()
  await waitFor(async () => {
    const now = (await requests(t)).length
    if (now !== n) { n = now; since = Date.now() }
    return Date.now() - since >= ms
  }, 'คำขอหยุด', 20_000)
  return requests(t)
}
// กล่องจดหมายมีรอบโหลดของตัวเอง ไม่ใช่คำขอของบอร์ด
const board = names => names.filter(n => !n.startsWith('inbox_'))
const mainText = t => t.ev(() => (document.querySelector('[data-scroll="dashboard"]') ?? document.querySelector('main') ?? document.body).innerText.replace(/\s+/g, ' ').replace(/อัปเดต [\d:]+ น\./g, ''))
let liveRole = 'prod1'
async function show(hash, role = 'prod1', prep = null) {
  if (role !== liveRole) { await live.goto(role, hash, 1440); liveRole = role }
  else await live.ev(x => { location.hash = x }, hash)
  await prep?.(live)
  await quiet(live, 900)
}

const openBookings = t => t.clickButton(/^ตารางจอง/)

const table = []
async function step(id, fn) {
  try {
    const d = await fn()
    console.log(`PASS ${id} ${d ?? ''}`); results.push(true)
  } catch (e) {
    console.log(`FAIL ${id} · ${e?.message ?? e}`); results.push(false)
  }
}

const firstDiff = (a, b) => {
  let i = 0
  while (i < a.length && a[i] === b[i]) i++
  return `"${a.slice(Math.max(0, i - 40), i + 60)}" ≠ "${b.slice(Math.max(0, i - 40), i + 60)}"`
}
async function sameAsFresh(hash, role = 'prod1', prep = null) {
  const open = await mainText(live)
  await fresh.goto(role, hash, 1440)
  await prep?.(fresh)
  await quiet(fresh, 900)
  const want = await mainText(fresh)
  if (!BASELINE && open !== want) throw new Error(`จอที่เปิดค้างไม่ตรงกับจอโหลดใหม่: ${firstDiff(open, want)}`)
}

// การเปลี่ยนจากอีกเครื่อง: จอที่เปิดค้างต้องเหมือนจอที่เพิ่งโหลดใหม่ทุกตัวอักษร และต้องต่างจากก่อนเปลี่ยน
async function change(id, { hash = '#/board', role = 'prod1', prep = null, max, same = false }, act) {
  await step(id, async () => {
    await show(hash, role, prep)
    const before = await mainText(live)
    await clearRequests(live)
    await act()
    const asked = board(await quiet(live))
    table.push([id, asked.length])
    const after = await mainText(live)
    await sameAsFresh(hash, role, prep)
    const names = Object.entries(asked.reduce((a, n) => ({ ...a, [n]: (a[n] ?? 0) + 1 }), {})).map(([n, c]) => c > 1 ? `${n}×${c}` : n).join(', ')
    if (BASELINE) return `${asked.length} คำขอ`
    if (!same) assert.notEqual(after, before, `จอไม่เปลี่ยนเลย ตรวจอะไรไม่ได้ · ${names}`)
    assert.ok(asked.length <= max, `${asked.length} คำขอ เกิน ${max}: ${names}`)
    return `${asked.length} คำขอ (${names})`
  })
}

try {
  await fetch(stack.origin + '/__qa/reset', { method: 'POST' })
  await sql('update public.production_settings set materials_check = true')
  const receive = (no, due = 20) => rpc('admin1', 'receive_job', {
    p_confirmation_no: no, p_customer_name: `ร้านทดสอบ ${no}`, p_job_name: 'เสื้อทีม', p_product_type_code: 'tshirt', p_qty: 60, p_unit: 'ตัว',
    p_due_date: new Date(Date.now() + due * 86_400_000).toISOString().slice(0, 10), p_route_code: 'cut_only', p_confirmation_pdf_path: null,
    p_spare_qty: 0, p_confirmation_rev: 0, p_spec: {}, p_needs_sample: false,
  })
  const at = (id, seq, status) => sql(`update public.jobs set phase = 'production', station_seq = ${seq}, station_status = $2, stage_entered_at = now(),
    station_started_at = case when $2 = 'queued' then null else now() end, first_piece_ok = true, cut_counted_at = case when ${seq} > 1 then now() end where id = $1`, [id, status])
  const waiting = await receive('SC77000')
  const cut = await receive('SC77001'), cut2 = await receive('SC77002'), held = await receive('SC77003'), out = await receive('SC77004'), qc = await receive('SC77005')
  for (const id of [cut, cut2, out]) await at(id, 1, 'queued')
  await at(held, 1, 'doing')
  await at(qc, 2, 'doing')
  const sewJobs = []
  const [{ route }] = await sql(`select route_code as route from public.route_stations where station_code = 'sew' limit 1`)
  if (route) for (const no of ['SC77010', 'SC77011']) {
    const id = await receive(no)
    await sql(`update public.jobs set route_code = $2, phase = 'production', station_status = 'queued', station_seq = (select seq from public.route_stations where route_code = $2 and station_code = 'sew' limit 1),
      first_piece_ok = true, cut_counted_at = now(), stage_entered_at = now() where id = $1`, [id, route])
    sewJobs.push(id)
  }
  const [sewA, sewB] = sewJobs
  assert.ok(sewA, 'หาเส้นทางที่มีสถานีเย็บไม่พบ')

  await installCapture()
  pump = startPump()
  await live.goto('prod1', '#/board', 1440)
  await live.waitText('SC77001')
  console.log(`เปิดหน้า: ${(await quiet(live)).length} คำขอ`)

  await change('material-add', { max: 4, hash: '#/board' }, () => rpc('admin1', 'add_job_material', { p_job: waiting, p_name: 'ผ้าทดสอบ 60 หลา', p_eta: new Date(Date.now() + 3 * 86_400_000).toISOString() }))
  await change('release', { max: 6 }, () => rpc('admin1', 'release_job', { p_job: waiting }))
  await change('job-plan', { max: 4 }, () => rpc('prod1', 'set_job_plan', { p_job: cut, p_start: new Date(Date.now() + 3600_000).toISOString(), p_finish: new Date(Date.now() + 5 * 86_400_000).toISOString() }))
  await change('start-station', { max: 5 }, () => rpc('staff_single', 'start_station', { p_job: cut }))
  await change('station-eta', { max: 5, role: 'staff_single' }, () => rpc('staff_single', 'set_station_eta', { p_job: cut, p_station: 'cut', p_finish: new Date(Date.now() + 5 * 3600_000).toISOString() }))
  await change('station-note', { max: 5, role: 'staff_single' }, () => rpc('staff_single', 'add_station_note', { p_job: cut, p_station: 'cut', p_note: 'หมายเหตุจากเครื่องอื่น' }))
  await change('open-issue', { max: 6 }, () => rpc('staff_single', 'open_issue', { p_job: held, p_reason: 'ใบมีดทื่อ' }))
  await change('close-issue', { max: 6 }, () => rpc('prod1', 'close_issue', { p_job: held }))
  await change('finish-station', { max: 5 }, () => rpc('staff_single', 'finish_station', { p_job: cut }))
  const plan = { p_last_station: 'cut', p_arrive_at: new Date(Date.now() + 3600_000).toISOString(), p_lead_days: 2, p_back_at: new Date(Date.now() + 3 * 86_400_000).toISOString() }
  let request
  await change('request-send-out', { max: 6, hash: '#/reviews', role: 'manager' }, async () => { request = await rpc('prod1', 'request_send_out', { p_job: out, ...plan }) })
  await change('approve-send-out', { max: 6 }, () => rpc('manager', 'approve_send_out', { p_req: request, p_vendor: 2, p_arrive_at: plan.p_arrive_at, p_lead_days: 2, p_back_at: plan.p_back_at }))
  const [{ id: run }] = await sql('select id from public.outsource_runs order by id desc limit 1')
  await change('receive-back', { max: 6 }, () => rpc('admin1', 'receive_back', { p_run: run }))
  await change('qc-reject', { max: 6 }, () => rpc('qc', 'send_rework', { p_job: qc, p_qty: 5, p_reason: 'ตะเข็บหลุด', p_source_station: 'cut' }))
  await change('machine-status', { max: 2, hash: '#/sewing' }, () => rpc('prod1', 'set_machine_status', { p_machine_code: 'SN-008', p_status: 'broken', p_note: 'มอเตอร์เสีย', p_repair_eta: new Date(Date.now() + 2 * 86_400_000).toISOString() }))
  await change('start-sewing', { max: 6, hash: '#/sewing' }, () => rpc('prod1', 'start_sewing', { p_job: sewA }))
  await change('sewing-issue', { max: 6, hash: '#/sewing' }, () => rpc('prod1', 'report_sewing_issue', { p_job: sewA, p_reason: 'ด้ายขาด' }))
  await change('book-machines', { max: 6, hash: '#/sewing', prep: openBookings }, () => rpc('prod1', 'book_machines', { p_job: sewB, p_starts: new Date(Date.now() + 86_400_000).toISOString(), p_ends: new Date(Date.now() + 2 * 86_400_000).toISOString() }))
  await change('split-job', { max: 14 }, () => rpc('admin1', 'split_job', { p_job: cut2, p_qty: 20 }))
  await change('new-job', { max: 14 }, () => receive('SC77020'))
  await change('material-photo', { max: 0, same: true }, async () => { await sql(`insert into public.job_material_photos (job_id, path) values ($1, $2)`, [waiting, `stations/${waiting}/qa.jpg`]) })

  await step('actor-click', async () => {
    await actor.goto('staff_single', '#/board', 1440)
    await actor.waitText('SC77002')
    await quiet(actor)
    await show('#/board')
    await clearRequests(actor); await clearRequests(live)
    const at0 = Date.now()
    await actor.clickButton(/^เริ่ม(?!ก่อนคิว)/)
    await actor.confirmStationEta()
    await actor.waitText('กำลังทำ')
    const ms = Date.now() - at0
    const mine = board(await quiet(actor)), theirs = board(await quiet(live))
    table.push(['actor-click (เครื่องที่กด)', mine.length], ['actor-click (เครื่องที่ดู)', theirs.length])
    await sameAsFresh('#/board')
    if (!BASELINE) assert.ok(theirs.length <= 6, theirs.join(', '))
    if (!BASELINE) assert.ok(mine.length <= 8, mine.join(', '))
    return `เครื่องที่กด ${mine.length} คำขอ · เครื่องที่ดู ${theirs.length} คำขอ (${theirs.join(', ')}) · เห็นผลใน ${ms} ms`
  })

  const setHidden = (t, hidden) => t.ev(v => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => v ? 'hidden' : 'visible' })
    document.dispatchEvent(new Event('visibilitychange'))
  }, hidden)
  await step('hidden-tab-catches-up', async () => {
    await show('#/board')
    await setHidden(live, true)
    await clearRequests(live)
    await rpc('staff_single', 'open_issue', { p_job: held, p_reason: 'ผ้ามีตำหนิ' })
    await rpc('prod1', 'set_job_plan', { p_job: held, p_start: new Date(Date.now() + 3600_000).toISOString(), p_finish: new Date(Date.now() + 6 * 86_400_000).toISOString() })
    const away = board(await quiet(live))
    await setHidden(live, false)
    const back = board(await quiet(live)).slice(away.length)
    table.push(['ซ่อนแท็บระหว่างมีคนกด 2 ครั้ง', away.length], ['กลับมาที่แท็บ', back.length])
    await sameAsFresh('#/board')
    if (!BASELINE) { assert.equal(away.length, 0, away.join(', ')); assert.ok(back.length <= 9, back.join(', ')) }
    return `ซ่อน ${away.length} · กลับมา ${back.length} (${back.join(', ')})`
  })

  await step('silent-change-seen-on-return', async () => {
    await sql("insert into public.mockup_sheets (job_id, rev, status) values ($1, 1, 'approved')", [held])
    await setHidden(live, true)
    await setHidden(live, false)
    const asked = board(await quiet(live))
    assert.ok(asked.includes('job_spec_sheets') && asked.includes('job_spec_acks'), asked.join(', '))
    await sameAsFresh('#/board')
    return 'ม็อคอัพที่เปลี่ยนโดยไม่มีสัญญาณ เห็นตอนกลับมาที่แท็บ'
  })

  await step('reconnect-loads-everything', async () => {
    await sql('alter table public.job_plans disable trigger qa_capture')
    await rpc('prod1', 'set_job_plan', { p_job: cut2, p_start: new Date(Date.now() + 3600_000).toISOString(), p_finish: new Date(Date.now() + 8 * 86_400_000).toISOString() })
    await sql('alter table public.job_plans enable trigger qa_capture')
    await live.ev(() => window.dispatchEvent(new Event('online')))
    const asked = board(await quiet(live))
    await sameAsFresh('#/board')
    return `ต่อเน็ตกลับโหลดทั้งบอร์ด ${asked.length} คำขอ`
  })

  await step('failed-part-retries', async () => {
    stack.setConfig({ failTables: ['job_plans'] })
    await rpc('prod1', 'set_job_plan', { p_job: waiting, p_start: new Date(Date.now() + 3600_000).toISOString(), p_finish: new Date(Date.now() + 9 * 86_400_000).toISOString() })
    await quiet(live)
    stack.setConfig({ failTables: [] })
    await delay(32_000)
    await sameAsFresh('#/board')
    await rpc('prod1', 'set_machine_status', { p_machine_code: 'SN-007', p_status: 'broken', p_note: 'รออะไหล่', p_repair_eta: new Date(Date.now() + 2 * 86_400_000).toISOString() })
    await quiet(live)
    await sameAsFresh('#/board')
    return 'ส่วนที่อ่านไม่ได้ถูกโหลดซ้ำเองใน 30 วินาที ไม่ต้องรอคนกด'
  })

  await step('change-before-realtime-confirms', async () => {
    const unsignalled = async (action) => {
      listeners.delete(live)
      await action()
      await delay(300)
      listeners.add(live)
    }
    await live.ev(() => { window.__qaHoldConfirm = true; location.hash = '#/stock' })
    await quiet(live)
    await live.ev(() => { location.hash = '#/board' })
    await live.waitText('SC77001')
    await quiet(live, 3000)
    await unsignalled(() => rpc('staff_single', 'close_issue', { p_job: held }).catch(() => rpc('prod1', 'close_issue', { p_job: held })))
    await clearRequests(live)
    await live.ev(() => { window.__qaHoldConfirm = false; window.__qaConfirm(null, 'ok') })
    const asked = board(await quiet(live))
    await sameAsFresh('#/board')
    return `ฐานยืนยันช้า งานที่เปลี่ยนก่อนยืนยันไม่ค้าง · ${asked.length} คำขอ`
  })

  await step('subscription-error-shows-offline', async () => {
    await live.ev(() => window.__qaConfirm(null, 'error'))
    await live.waitText('ขาดการเชื่อมต่อ')
    await live.ev(() => window.__qaConfirm(null, 'ok'))
    await live.waitGone('ขาดการเชื่อมต่อ')
    await quiet(live)
  })

  await step('warm-return-to-board', async () => {
    await live.ev(() => { location.hash = '#/stock' })
    await quiet(live)
    await clearRequests(live)
    await live.ev(() => { location.hash = '#/board' })
    await live.waitText('SC77001')
    const asked = board(await quiet(live))
    table.push(['เข้าหน้าอื่นแล้วกลับบอร์ด', asked.length])
    return `${asked.length} คำขอ`
  })

  if (chrome.externalAttempts.length) throw new Error('มีการเรียกออกนอกเครื่อง: ' + chrome.externalAttempts.join(', '))
  const errors = chrome.main.logs.filter(e => !/failed to load resource/i.test(String(e.text ?? '')))
  await step('console-clean', async () => { assert.equal(errors.length, 0, JSON.stringify(errors).slice(0, 400)) })
} catch (e) {
  console.log('FAIL setup · ' + (e?.stack ?? e)); results.push(false)
} finally {
  pumping = false
  await pump
  console.log('\nจำนวนคำขอ\n' + table.map(([k, n]) => `${String(n).padStart(4)}  ${k}`).join('\n'))
  const bad = results.filter(x => !x).length
  console.log(bad ? `ไม่ผ่าน ${bad} จาก ${results.length}` : `ผ่านทั้งหมด ${results.length}`)
  await chrome.close()
  await stack.close()
  process.exit(bad ? 1 : 0)
}
