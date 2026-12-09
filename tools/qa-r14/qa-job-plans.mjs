// ฝ่ายผลิตนัดวันเวลาเริ่ม + วันเวลาคาดว่าเสร็จหลังปล่อยงาน · เลื่อนต้องมีเหตุผล · แอดมินเห็นบนบอร์ด รายละเอียดงาน หน้ากำหนดส่ง และกล่องจดหมาย · ระบบจำลองในเครื่องเท่านั้น
import { startLocalStack } from './server.mjs'
import { openChrome, waitFor } from './chrome.mjs'

const stack = await startLocalStack()
if (!/^http:\/\/127\.0\.0\.1:/.test(stack.origin)) throw new Error('ต้องเป็นระบบในเครื่องเท่านั้น')
const chrome = await openChrome({ origin: stack.origin, filesOrigin: stack.filesOrigin })
const h = chrome.wrap(chrome.main)
const logs = () => chrome.main.logs.filter(e => !String(e.text ?? '').startsWith("Blocked attempt to show a 'beforeunload'"))
const results = []

const sql = async (q, params = []) => {
  const r = await (await fetch(stack.origin + '/__qa/sql', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sql: q, params }) })).json()
  if (r.message) throw new Error(r.message)
  return r.rows
}
const as = (user, call, args) => sql(`with c as materialized (select set_config('request.jwt.claim.sub', $1, false) x) select ${call} from c`, [user, ...args])

async function step(id, fn) {
  const before = logs().length
  try {
    const d = await fn()
    const errs = logs().slice(before)
    if (errs.length) throw new Error('console: ' + JSON.stringify(errs).slice(0, 400))
    results.push(true)
    console.log(`PASS ${id} ${d ?? ''}`)
  } catch (e) {
    results.push(false)
    console.log(`FAIL ${id} · ${e?.message ?? e}`)
  }
}
const dialogText = () => h.ev(() => document.querySelector('[role="dialog"]')?.innerText.replace(/\s+/g, ' ') ?? '')
const waitDialog = (re, what, ms = 10000) => waitFor(async () => re.test(await dialogText()), what, ms)
const bodyText = () => h.ev(() => document.body.innerText.replace(/\s+/g, ' '))
const noSideScroll = async () => {
  const over = await h.ev(() => document.documentElement.scrollWidth - window.innerWidth)
  if (over > 1) throw new Error(`หน้าล้นด้านข้าง ${over}px`)
}
const bkk = days => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() + days * 86_400_000))
const planButton = () => h.ev(() => {
  const b = [...document.querySelectorAll('[role="dialog"] button')].find(x => x.textContent.trim() === 'บันทึกวันนัด')
  const hint = b?.getAttribute('aria-describedby') ? document.getElementById(b.getAttribute('aria-describedby'))?.textContent.trim() ?? '' : ''
  return b ? { disabled: b.disabled, text: hint } : null
})
const quickTime = (step, time) => h.ev((s, tm) => {
  const b = [...document.querySelectorAll(`[role="dialog"] [data-plan="${s}"] button[aria-pressed]`)].find(x => x.textContent.trim().startsWith(tm))
  b?.click()
  return b ? b.getAttribute('aria-pressed') : null
}, step, time)

try {
  await fetch(stack.origin + '/__qa/reset', { method: 'POST' })
  await sql('update public.production_settings set materials_check = true')
  const accounts = await (await fetch(stack.origin + '/__qa/accounts')).json()
  const id = k => accounts.find(a => a.key === k).id
  const release = async (no) => {
    const [{ id: job }] = await as(id('admin1'), `public.receive_job(p_confirmation_no => $2, p_customer_name => 'ร้านทดสอบนัดวัน', p_job_name => 'เสื้อทีม', p_product_type_code => 'tshirt',
      p_qty => 120, p_unit => 'ตัว', p_due_date => (current_date + 20), p_route_code => 'cut_only', p_confirmation_pdf_path => null,
      p_spare_qty => 0, p_confirmation_rev => 0, p_spec => '{}'::jsonb, p_needs_sample => false) as id`, [no])
    await as(id('admin1'), `public.add_job_material($2::uuid, 'ผ้าคอตตอน 60 หลา', now() + interval '2 days') as x`, [job])
    await as(id('admin1'), 'public.release_job($2::uuid) as x', [job])
    return job
  }
  const job = await release('SC888101')
  await release('SC888102')
  await sql('update public.production_settings set materials_check = false')
  const [{ id: old }] = await as(id('admin1'), `public.receive_job(p_confirmation_no => 'SC888103', p_customer_name => 'ร้านทดสอบนัดวัน', p_job_name => 'เสื้อทีม', p_product_type_code => 'tshirt',
    p_qty => 50, p_unit => 'ตัว', p_due_date => (current_date + 20), p_route_code => 'cut_only', p_confirmation_pdf_path => null,
    p_spare_qty => 0, p_confirmation_rev => 0, p_spec => '{}'::jsonb, p_needs_sample => false) as id`, [])
  await sql('update public.production_settings set materials_check = true')
  await sql("update public.jobs set created_at = now() - interval '3 days' where id = $1", [old])

  await step('board-shows-not-planned', async () => {
    await h.goto('admin1', '#/board', 1440)
    await h.waitText('SC888101')
    await h.waitText('ยังไม่นัดวันเสร็จ')
    await h.screenshot('plan-board-none-1440')
    return 'การ์ดงานที่ปล่อยแล้วขึ้น "ยังไม่นัดวันเสร็จ"'
  })

  await step('admin-sees-read-only-panel', async () => {
    await h.goto('admin1', `#/board?job=${job}`, 375)
    await waitDialog(/ฝ่ายผลิตยังไม่นัดวันเริ่มและวันคาดว่าเสร็จ/, 'แผงนัดวันฝั่งแอดมิน')
    const button = await h.ev(() => [...document.querySelectorAll('[role="dialog"] button')].some(b => ['นัดวัน', 'เลื่อนวัน'].includes(b.textContent.trim())))
    if (button) throw new Error('แอดมินเห็นปุ่มนัดวัน')
    await noSideScroll()
    return 'แอดมินเห็นว่ายังไม่นัด ไม่มีปุ่มแก้'
  })

  await step('production-sets-plan-375', async () => {
    await h.goto('prod1', `#/board?job=${job}`, 375)
    await waitDialog(/นัดวันเวลาเริ่มและวันเวลาคาดว่าเสร็จ ให้แอดมินแจ้งลูกค้า/, 'แผงนัดวันฝั่งฝ่ายผลิต')
    await h.clickButton('นัดวัน', { exact: true, inside: '[role="dialog"]' })
    await waitFor(async () => (await planButton())?.disabled === true && /เลือกวันเวลาเริ่ม/.test((await planButton()).text), 'ยังไม่เลือกวันเวลาเสร็จ = ปุ่มบอกเหตุผล')
    const startValue = await h.ev(() => document.querySelector('[role="dialog"] [data-plan="start"] [data-datetime-input]')?.getAttribute('data-value'))
    if (startValue !== `${bkk(0)}T09:00`) throw new Error('วันเวลาเริ่มตั้งต้นควรเป็นวันนี้ 09:00 · ได้ ' + startValue)
    await h.fillInput('[role="dialog"] [data-plan="start"] input[type="datetime-local"]', `${bkk(0)}T10:30`)
    const pressed = await h.ev(() => document.querySelector('[role="dialog"] [data-plan="finish"] button[aria-pressed="true"]')?.textContent.trim())
    if (!/^18:00/.test(pressed ?? '')) throw new Error('เวลาเสร็จตั้งต้นควรเป็น 18:00 · ได้ ' + pressed)
    await waitDialog(/วันส่งลูกค้า \d+ \S+/, 'กล่องบอกวันส่งลูกค้าก่อนเลือกวันเสร็จ')
    await h.fillInput('[role="dialog"] [data-plan="finish"] input[type="datetime-local"]', `${bkk(6)}T15:30`)
    if (await quickTime('finish', '13:00') === null) throw new Error('ไม่พบปุ่มเวลาเร็ว 13:00')
    await waitDialog(/ทันวันส่งลูกค้า \d+ \S+ · เสร็จก่อน \d+ วัน/, 'กล่องบอกว่าทันวันส่ง')
    if (/เหตุผลที่เลื่อน/.test(await dialogText())) throw new Error('นัดครั้งแรกไม่ควรถามเหตุผล')
    await h.screenshot('plan-form-375', { fullPage: true })
    await h.ev(() => document.querySelector('[role="dialog"] [data-plan="start"]')?.closest('section')?.scrollIntoView({ block: 'start' }))
    await h.screenshot('plan-form-top-375')
    await noSideScroll()
    await h.clickButton('บันทึกวันนัด', { inside: '[role="dialog"]' })
    await waitDialog(/บันทึกวันนัดแล้ว/, 'บันทึกสำเร็จ')
    const [p] = await sql("select to_char(start_at at time zone 'Asia/Bangkok', 'YYYY-MM-DD HH24:MI') s, to_char(finish_at at time zone 'Asia/Bangkok', 'YYYY-MM-DD HH24:MI') f, reason from public.job_plans where job_id = $1", [job])
    if (p?.s !== `${bkk(0)} 10:30` || p?.f !== `${bkk(6)} 13:00` || p.reason !== null) throw new Error(JSON.stringify(p))
    await waitDialog(/เริ่มทำ\s*\d+ \S+ 10:30 น\.[\s\S]*คาดว่าเสร็จ\s*\d+ \S+ 13:00 น\.[\s\S]*ส่งลูกค้า\s*\d+ \S+/, 'แผงแสดงวันเวลาที่นัด + วันส่ง')
    await h.ev(() => [...document.querySelectorAll('[role="dialog"] section h3')].find(x => x.textContent.includes('นัดวันผลิต'))?.closest('section')?.scrollIntoView({ block: 'start' }))
    await h.screenshot('plan-view-375')
    const msgs = await sql("select count(*)::int n from public.inbox_messages where kind = 'job_plan' and job_id = $1", [job])
    if (msgs[0].n !== 0) throw new Error('นัดครั้งแรกที่ทันวันส่ง ไม่ควรแจ้งแอดมิน')
    return `เริ่ม ${p.s} · เสร็จ ${p.f}`
  })

  await step('production-reschedule-needs-reason-768', async () => {
    await h.goto('prod1', `#/board?job=${job}`, 768)
    await waitDialog(/คาดว่าเสร็จ/, 'แผงนัดวัน')
    await h.clickButton('เลื่อนวัน', { exact: true, inside: '[role="dialog"]' })
    await waitFor(async () => /วันเวลายังเหมือนเดิม/.test((await planButton())?.text ?? ''), 'วันเวลาเดิม = กดบันทึกไม่ได้ บอกเหตุผล')
    await h.fillInput('[role="dialog"] [data-plan="finish"] input[type="datetime-local"]', `${bkk(25)}T11:00`)
    await waitDialog(/เลยวันส่งลูกค้า \(.+\) · บันทึกได้ แต่แอดมินจะได้รับแจ้งเตือน/, 'เตือนเลยวันส่ง')
    const b = await planButton()
    if (!b?.disabled || !/เลื่อนวันต้องบอกเหตุผล/.test(b.text)) throw new Error(JSON.stringify(b))
    await h.fillInput('[role="dialog"] [data-plan="reason"] textarea', 'ผ้ามาช้า 3 วัน')
    await h.screenshot('plan-reschedule-768', { fullPage: true })
    await noSideScroll()
    await h.clickButton('บันทึกวันนัด', { inside: '[role="dialog"]' })
    await waitDialog(/เลื่อนวันแล้ว · แจ้งแอดมินแล้ว/, 'เลื่อนสำเร็จ')
    const [m] = await sql("select title, body, audience from public.inbox_messages where kind = 'job_plan' and job_id = $1", [job])
    if (!/^เลื่อนวันเสร็จ · ไม่ทันวันส่ง SC888101/.test(m?.title) || !/คาดว่าเสร็จ .+ 11:00 น\. \(เดิม .+ 10:30 น\. – .+ 13:00 น\.\) · เหตุผล: ผ้ามาช้า 3 วัน/.test(m.body) || m.audience.join() !== 'admin') throw new Error(JSON.stringify(m))
    await waitDialog(/เลื่อนวันผลิต: เริ่ม/, 'ประวัติงานบอกการเลื่อน', 12000)
    return 'ต้องใส่เหตุผล · เตือนเลยวันส่ง · แจ้งแอดมินพร้อมเหตุผล'
  })

  await step('admin-sees-late-plan-1440', async () => {
    await h.goto('admin1', '#/board', 1440)
    await h.waitText('ไม่ทันวันส่ง')
    await h.screenshot('plan-board-late-1440')
    await h.goto('admin1', `#/board?job=${job}`, 1440)
    await waitDialog(/เหตุผลที่เลื่อนล่าสุด: ผ้ามาช้า 3 วัน/, 'รายละเอียดงานบอกเหตุผล')
    await waitDialog(/ฝ่ายผลิตนัดเสร็จ คาดว่าเสร็จ \d+ \S+ 11:00 น\. · ไม่ทันวันส่ง/, 'หัวรายละเอียดงานบอกวันเวลาที่ฝ่ายผลิตนัด')
    await h.screenshot('plan-drawer-admin-1440')
    return 'การ์ดแดง ไม่ทันวันส่ง · รายละเอียดงานมีเหตุผล'
  })

  await step('deliveries-page-shows-plan', async () => {
    await h.goto('admin1', '#/deliveries', 1440)
    await h.waitText('SC888101')
    const text = await bodyText()
    if (!/คาดว่าเสร็จ \d+ \S+ 11:00 น\. · ไม่ทันวันส่ง/.test(text) || !/ยังไม่นัดวันเสร็จ/.test(text)) throw new Error(text.slice(0, 600))
    await h.screenshot('plan-deliveries-1440')
    await h.goto('admin1', '#/deliveries', 375)
    await h.waitText('SC888101')
    await noSideScroll()
    return 'หน้ากำหนดส่งลูกค้าแสดงวันคาดว่าเสร็จข้างวันส่ง'
  })

  await step('admin-inbox-has-reschedule', async () => {
    await h.goto('admin1', '#/inbox', 375)
    await h.waitText('เลื่อนวันเสร็จ · ไม่ทันวันส่ง SC888101')
    await noSideScroll()
    return 'กล่องจดหมายแอดมินมีข้อความเลื่อนวัน'
  })

  await step('daily-reminder-for-unplanned', async () => {
    await as(id('prod1'), 'public.inbox_scan() as n', [])
    const [m] = await sql("select title, body, audience from public.inbox_messages where kind = 'job_plan' and job_id is null")
    if (!/^ยังไม่นัดวันเริ่ม\/วันเสร็จ 1 งาน/.test(m?.title) || !/SC888103/.test(m.body) || /SC888101|SC888102/.test(m.body) || m.audience.join() !== 'production') throw new Error(JSON.stringify(m))
    await h.goto('prod1', '#/inbox', 375)
    await h.waitText('ยังไม่นัดวันเริ่ม/วันเสร็จ 1 งาน')
    return 'เตือนฝ่ายผลิตรวม 1 ข้อความ · เฉพาะงานที่ปล่อยก่อนวันนี้และยังไม่นัด'
  })

  await step('overdue-plan-must-move-forward', async () => {
    const [{ id: late }] = await sql("select id from public.jobs where confirmation_no = 'SC888102'")
    await as(id('prod1'), `public.set_job_plan($2::uuid, current_date, current_date + 3) as x`, [late])
    await sql("update public.job_plans set start_at = now() - interval '6 days', finish_at = date_trunc('minute', now()) - interval '1 minute' where job_id = $1", [late])
    await h.goto('prod1', `#/board?job=${late}`, 375)
    await waitDialog(/เลยเวลานัดเสร็จ \d+ \S+ \d\d:\d\d น\./, 'ป้ายเลยเวลานัด (เลยไป 1 นาที)')
    await h.clickButton('เลื่อนวัน', { exact: true, inside: '[role="dialog"]' })
    await waitFor(async () => /เวลาคาดว่าเสร็จต้องไม่ก่อนตอนนี้/.test((await planButton())?.text ?? ''), 'เวลาเดิมผ่านไปแล้ว = ปุ่มบอกเหตุผล')
    await h.fillInput('[role="dialog"] [data-plan="finish"] input[type="datetime-local"]', `${bkk(3)}T16:00`)
    await h.fillInput('[role="dialog"] [data-plan="reason"] textarea', 'ตัดงานช้า')
    await h.clickButton('บันทึกวันนัด', { inside: '[role="dialog"]' })
    await waitDialog(/เลื่อนวันแล้ว/, 'เลื่อนจากวันที่เลยแล้ว')
    await waitDialog(/คาดว่าเสร็จ \d+ \S+ 16:00 น\./, 'ป้ายกลับเป็นวันเวลาใหม่')
    if (/เลยเวลานัดเสร็จ/.test(await dialogText())) throw new Error('ป้ายแดงยังค้าง')
    return 'เลยเวลานัด 1 นาทีขึ้นแดง · เลื่อนไปวันเวลาใหม่ได้ ป้ายกลับเป็นปกติ'
  })

  await step('split-part-gets-own-plan', async () => {
    const [{ x: part }] = await as(id('admin1'), 'public.split_job($2::uuid, 20) as x', [job])
    const rows = await sql('select job_id from public.job_plans where job_id = any($1::uuid[])', [[job, part]])
    if (rows.length !== 1 || rows[0].job_id !== job) throw new Error(JSON.stringify(rows))
    await h.goto('prod1', `#/board?job=${part}`, 375)
    await waitDialog(/นัดวันเวลาเริ่มและวันเวลาคาดว่าเสร็จ ให้แอดมินแจ้งลูกค้า/, 'ส่วนที่แบ่งออกยังไม่มีวันนัด')
    return 'งานแม่เก็บวันเดิม · ส่วนที่แบ่งออกต้องนัดเอง'
  })

  await step('supervisor-and-staff-read-only', async () => {
    for (const who of ['sup1', 'staff_single']) {
      await h.goto(who, `#/board?job=${job}`, 375)
      await waitDialog(/นัดวันผลิต/, `แผงนัดวัน (${who})`)
      const button = await h.ev(() => [...document.querySelectorAll('[role="dialog"] button')].some(b => ['นัดวัน', 'เลื่อนวัน'].includes(b.textContent.trim())))
      if (button) throw new Error(`${who} เห็นปุ่มนัดวัน`)
      await noSideScroll()
    }
    return 'ผู้ควบคุมงาน + พนักงานสถานีดูได้อย่างเดียว'
  })
} finally {
  await chrome.close()
  await stack.close?.()
}
const failed = results.filter(r => !r).length
console.log(failed ? `ไม่ผ่าน ${failed}` : `ผ่านทั้งหมด ${results.length}`)
process.exit(failed ? 1 : 0)
