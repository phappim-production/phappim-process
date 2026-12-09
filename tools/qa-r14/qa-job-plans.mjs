// ฝ่ายผลิตนัดวันเริ่ม + วันคาดว่าเสร็จหลังปล่อยงาน · เลื่อนต้องมีเหตุผล · แอดมินเห็นบนบอร์ด รายละเอียดงาน หน้ากำหนดส่ง และกล่องจดหมาย · ระบบจำลองในเครื่องเท่านั้น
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
  const b = [...document.querySelectorAll('[role="dialog"] button')].find(x => /บันทึกวันนัด|เลื่อนวันต้องบอกเหตุผล|เลือกวันเริ่ม|วันที่ยังเหมือนเดิม|วันคาดว่าเสร็จต้อง/.test(x.textContent))
  return b ? { disabled: b.disabled, text: b.textContent.trim() } : null
})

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
    await waitDialog(/นัดวันเริ่มและวันคาดว่าเสร็จ ให้แอดมินแจ้งลูกค้า/, 'แผงนัดวันฝั่งฝ่ายผลิต')
    await h.clickButton('นัดวัน', { exact: true, inside: '[role="dialog"]' })
    await waitFor(async () => (await planButton())?.disabled === true && /เลือกวันเริ่ม/.test((await planButton()).text), 'ยังไม่เลือกวันเสร็จ = ปุ่มบอกเหตุผล')
    await h.fillInput('[role="dialog"] [data-plan="start"] input[type="date"]', bkk(0))
    await h.fillInput('[role="dialog"] [data-plan="finish"] input[type="date"]', bkk(6))
    if (/เหตุผลที่เลื่อน/.test(await dialogText())) throw new Error('นัดครั้งแรกไม่ควรถามเหตุผล')
    await h.screenshot('plan-form-375', { fullPage: true })
    await noSideScroll()
    await h.clickButton('บันทึกวันนัด', { inside: '[role="dialog"]' })
    await waitDialog(/บันทึกวันนัดแล้ว/, 'บันทึกสำเร็จ')
    const [p] = await sql('select start_on::text s, finish_on::text f, reason from public.job_plans where job_id = $1', [job])
    if (p?.s !== bkk(0) || p?.f !== bkk(6) || p.reason !== null) throw new Error(JSON.stringify(p))
    await waitDialog(/คาดว่าเสร็จ \d+ \S+/, 'แผงแสดงวันที่นัด')
    const msgs = await sql("select count(*)::int n from public.inbox_messages where kind = 'job_plan' and job_id = $1", [job])
    if (msgs[0].n !== 0) throw new Error('นัดครั้งแรกที่ทันวันส่ง ไม่ควรแจ้งแอดมิน')
    return `เริ่ม ${p.s} · เสร็จ ${p.f}`
  })

  await step('production-reschedule-needs-reason-768', async () => {
    await h.goto('prod1', `#/board?job=${job}`, 768)
    await waitDialog(/คาดว่าเสร็จ/, 'แผงนัดวัน')
    await h.clickButton('เลื่อนวัน', { exact: true, inside: '[role="dialog"]' })
    await waitFor(async () => /วันที่ยังเหมือนเดิม/.test((await planButton())?.text ?? ''), 'วันเดิม = กดบันทึกไม่ได้ บอกเหตุผล')
    await h.fillInput('[role="dialog"] [data-plan="finish"] input[type="date"]', bkk(25))
    await waitDialog(/เลยวันส่งลูกค้า \(.+\) · บันทึกได้ แต่แอดมินจะได้รับแจ้งเตือน/, 'เตือนเลยวันส่ง')
    const b = await planButton()
    if (!b?.disabled || !/เลื่อนวันต้องบอกเหตุผล/.test(b.text)) throw new Error(JSON.stringify(b))
    await h.fillInput('[role="dialog"] [data-plan="reason"] textarea', 'ผ้ามาช้า 3 วัน')
    await h.screenshot('plan-reschedule-768', { fullPage: true })
    await noSideScroll()
    await h.clickButton('บันทึกวันนัด', { inside: '[role="dialog"]' })
    await waitDialog(/เลื่อนวันแล้ว · แจ้งแอดมินแล้ว/, 'เลื่อนสำเร็จ')
    const [m] = await sql("select title, body, audience from public.inbox_messages where kind = 'job_plan' and job_id = $1", [job])
    if (!/^เลื่อนวันเสร็จ · ไม่ทันวันส่ง SC888101/.test(m?.title) || !/เหตุผล: ผ้ามาช้า 3 วัน/.test(m.body) || m.audience.join() !== 'admin') throw new Error(JSON.stringify(m))
    await waitDialog(/เลื่อนวันผลิต: เริ่ม/, 'ประวัติงานบอกการเลื่อน', 12000)
    return 'ต้องใส่เหตุผล · เตือนเลยวันส่ง · แจ้งแอดมินพร้อมเหตุผล'
  })

  await step('admin-sees-late-plan-1440', async () => {
    await h.goto('admin1', '#/board', 1440)
    await h.waitText('ไม่ทันวันส่ง')
    await h.screenshot('plan-board-late-1440')
    await h.goto('admin1', `#/board?job=${job}`, 1440)
    await waitDialog(/เหตุผลที่เลื่อนล่าสุด: ผ้ามาช้า 3 วัน/, 'รายละเอียดงานบอกเหตุผล')
    await waitDialog(/ฝ่ายผลิตนัดเสร็จ คาดว่าเสร็จ \d+ \S+ · ไม่ทันวันส่ง/, 'หัวรายละเอียดงานบอกวันที่ฝ่ายผลิตนัด')
    await h.screenshot('plan-drawer-admin-1440')
    return 'การ์ดแดง ไม่ทันวันส่ง · รายละเอียดงานมีเหตุผล'
  })

  await step('deliveries-page-shows-plan', async () => {
    await h.goto('admin1', '#/deliveries', 1440)
    await h.waitText('SC888101')
    const text = await bodyText()
    if (!/คาดว่าเสร็จ \d+ \S+ · ไม่ทันวันส่ง/.test(text) || !/ยังไม่นัดวันเสร็จ/.test(text)) throw new Error(text.slice(0, 600))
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
    await sql("update public.job_plans set start_on = current_date - 6, finish_on = current_date - 1 where job_id = $1", [late])
    await h.goto('prod1', `#/board?job=${late}`, 375)
    await waitDialog(/เลยวันที่นัดเสร็จ/, 'ป้ายเลยวันที่นัด')
    await h.clickButton('เลื่อนวัน', { exact: true, inside: '[role="dialog"]' })
    await waitFor(async () => /วันคาดว่าเสร็จต้องไม่ก่อนวันนี้/.test((await planButton())?.text ?? ''), 'วันเดิมผ่านไปแล้ว = ปุ่มบอกเหตุผล')
    await h.fillInput('[role="dialog"] [data-plan="finish"] input[type="date"]', bkk(3))
    await h.fillInput('[role="dialog"] [data-plan="reason"] textarea', 'ตัดงานช้า')
    await h.clickButton('บันทึกวันนัด', { inside: '[role="dialog"]' })
    await waitDialog(/เลื่อนวันแล้ว/, 'เลื่อนจากวันที่เลยแล้ว')
    await waitDialog(/คาดว่าเสร็จ \d+ \S+/, 'ป้ายกลับเป็นวันใหม่')
    if (/เลยวันที่นัดเสร็จ/.test(await dialogText())) throw new Error('ป้ายแดงยังค้าง')
    return 'นัดเลยวันแล้วขึ้นแดง · เลื่อนไปวันใหม่ได้ ป้ายกลับเป็นปกติ'
  })

  await step('split-part-gets-own-plan', async () => {
    const [{ x: part }] = await as(id('admin1'), 'public.split_job($2::uuid, 20) as x', [job])
    const rows = await sql('select job_id from public.job_plans where job_id = any($1::uuid[])', [[job, part]])
    if (rows.length !== 1 || rows[0].job_id !== job) throw new Error(JSON.stringify(rows))
    await h.goto('prod1', `#/board?job=${part}`, 375)
    await waitDialog(/นัดวันเริ่มและวันคาดว่าเสร็จ ให้แอดมินแจ้งลูกค้า/, 'ส่วนที่แบ่งออกยังไม่มีวันนัด')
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
