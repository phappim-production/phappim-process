// ช่องค้นหาบนบอร์ดค้นงานที่เสร็จแล้วและพ้นบอร์ดได้ทุกบทบาท · งานยกเลิกไม่ขึ้น · ระบบจำลองในเครื่องเท่านั้น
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
const bodyText = () => h.ev(() => document.body.innerText.replace(/\s+/g, ' '))
const doneText = () => h.ev(() => document.querySelector('[data-done-search]')?.innerText.replace(/\s+/g, ' ') ?? '')
const dialogText = () => h.ev(() => document.querySelector('[role="dialog"]')?.innerText.replace(/\s+/g, ' ') ?? '')
const noSideScroll = async () => {
  const over = await h.ev(() => document.documentElement.scrollWidth - window.innerWidth)
  if (over > 1) throw new Error(`หน้าล้นด้านข้าง ${over}px`)
}
const boardSearch = async () => {
  const has = () => h.ev(() => !!document.querySelector('input[type="search"]'))
  if (!(await has())) await h.clickButton('ทุกสถานี')
  await waitFor(has, 'ช่องค้นหาบนบอร์ด')
}

try {
  await fetch(stack.origin + '/__qa/reset', { method: 'POST' })
  await sql('update public.production_settings set materials_check = false')
  const accounts = await (await fetch(stack.origin + '/__qa/accounts')).json()
  const id = k => accounts.find(a => a.key === k).id
  const receive = async (no) => {
    const [{ id: job }] = await as(id('admin1'), `public.receive_job(p_confirmation_no => $2, p_customer_name => 'ร้านค้นงานเก่า', p_job_name => 'เสื้อทีมเก่า', p_product_type_code => 'tshirt',
      p_qty => 80, p_unit => 'ตัว', p_due_date => (current_date + 5), p_route_code => 'cut_only', p_confirmation_pdf_path => null,
      p_spare_qty => 0, p_confirmation_rev => 0, p_spec => '{}'::jsonb, p_needs_sample => false) as id`, [no])
    return job
  }
  const old = await receive('SC777201')
  const recent = await receive('SC777202')
  const cancelled = await receive('SC777203')
  await sql(`update public.jobs set phase = 'done', station_seq = null, finished_at = now() - interval '20 days', delivered_at = now() - interval '10 days' where id = $1`, [old])
  await sql(`update public.jobs set phase = 'done', station_seq = null, finished_at = now() - interval '2 days', delivered_at = now() - interval '1 day' where id = $1`, [recent])
  await sql(`update public.jobs set phase = 'cancelled' where id = $1`, [cancelled])

  const roles = [['admin1', 1440], ['manager', 1440], ['prod1', 768], ['sup1', 375], ['qc', 375], ['staff_single', 375]]
  for (const [who, width] of roles) {
    await step(`find-done-${who}-${width}`, async () => {
      await h.goto(who, '#/board', width)
      await boardSearch()
      await h.fillInput('input[type="search"]', 'ร้านค้นงานเก่า')
      await waitFor(async () => /SC777201/.test(await doneText()), 'ผลค้นงานที่เสร็จแล้ว', 12000)
      const done = await doneText()
      if (!/งานที่เสร็จแล้ว · พ้นบอร์ดไปแล้ว/.test(done) || !/จัดส่งแล้ว \d+ \S+/.test(done)) throw new Error(done)
      if (/SC777203/.test(await bodyText())) throw new Error('งานยกเลิกไม่ควรขึ้น')
      if (/ไม่พบงานตามที่เลือก/.test(await bodyText())) throw new Error('เจองานที่เสร็จแล้ว ไม่ควรขึ้นว่าไม่พบงาน')
      const clipped = await h.ev(() => [...document.querySelectorAll('[data-done-search] button')].some(b => b.getBoundingClientRect().right > (b.closest('[data-done-search]')?.getBoundingClientRect().right ?? 0) + 1))
      if (clipped) throw new Error('การ์ดผลค้นล้นกรอบ')
      const onBoard = await h.ev(() => [...document.querySelectorAll('li')].some(li => !li.closest('[data-done-search]') && li.textContent.includes('SC777202')))
      if (onBoard && /SC777202/.test(done)) throw new Error('งานที่อยู่บนบอร์ดของบทบาทนี้ไม่ควรซ้ำในผลงานเสร็จแล้ว')
      if (!onBoard && !/SC777202/.test(done)) throw new Error('งานเสร็จที่ไม่อยู่บนบอร์ดของบทบาทนี้ควรค้นเจอ')
      await noSideScroll()
      if (width === 375 || who === 'admin1') {
        await h.ev(() => document.querySelector('[data-done-search]')?.scrollIntoView({ block: 'center' }))
        await h.screenshot(`find-done-${who}-${width}`)
      }
      await h.ev(() => [...document.querySelectorAll('[data-done-search] button')].find(b => b.textContent.includes('SC777201'))?.click())
      await waitFor(async () => /SC777201/.test(await dialogText()), 'เปิดรายละเอียดงานที่เสร็จแล้ว', 12000)
      await waitFor(async () => /ร้านค้นงานเก่า/.test(await dialogText()), 'รายละเอียดงานโหลดครบ', 12000)
      return 'ค้นเจอ · ไม่มีงานยกเลิก · เปิดรายละเอียดได้'
    })
  }

  await step('find-done-by-number-staff', async () => {
    await h.goto('staff_single', '#/board', 375)
    await boardSearch()
    await h.fillInput('input[type="search"]', 'SC777201')
    await waitFor(async () => /SC777201/.test(await doneText()), 'ค้นด้วยเลขที่ใบยืนยัน', 12000)
    await h.fillInput('input[type="search"]', 'SC777203')
    await new Promise(r => setTimeout(r, 1500))
    if (await doneText()) throw new Error('ค้นเลขงานยกเลิกไม่ควรมีผล: ' + await doneText())
    await waitFor(async () => /ไม่พบงานตามที่เลือก/.test(await bodyText()), 'ไม่เจออะไรเลย = บอกว่าไม่พบงาน')
    return 'ค้นด้วยเลขที่ได้ · เลขงานยกเลิกไม่มีผล'
  })

  await step('find-on-board-by-job-name', async () => {
    await as(id('admin1'), `public.receive_job(p_confirmation_no => 'SC777204', p_customer_name => 'ร้านชื่องานบนบอร์ด', p_job_name => 'เสื้อกีฬาสีม่วงทอง', p_product_type_code => 'tshirt',
      p_qty => 30, p_unit => 'ตัว', p_due_date => (current_date + 5), p_route_code => 'cut_only', p_confirmation_pdf_path => null,
      p_spare_qty => 0, p_confirmation_rev => 0, p_spec => '{}'::jsonb, p_needs_sample => false) as id`, [])
    await sql(`update public.jobs set phase = 'done', station_seq = null, finished_at = now() - interval '1 day', delivered_at = now() - interval '1 day' where confirmation_no = 'SC777204'`)
    for (const width of [375, 1440]) {
      await h.goto('admin1', '#/board', width)
      await boardSearch()
      await h.fillInput('input[type="search"]', 'กีฬาสีม่วง')
      await waitFor(() => h.ev(() => [...document.querySelectorAll('li')].some(li => !li.closest('[data-done-search]') && li.textContent.includes('SC777204'))), 'งานเสร็จบนบอร์ดค้นด้วยชื่องาน', 12000)
      await new Promise(r => setTimeout(r, 1500))
      if (/SC777204/.test(await doneText())) throw new Error('งานบนบอร์ดขึ้นซ้ำในผลงานที่เสร็จแล้ว: ' + await doneText())
      await noSideScroll()
    }
    await h.goto('admin1', '#/jobs', 1440)
    await h.fillInput('input[aria-label="ค้นหางาน"]', 'กีฬาสีม่วง')
    await waitFor(async () => (await bodyText()).split('SC777204').length === 2, 'ช่องค้นหาหน้าภาพรวมเจอครั้งเดียว', 12000)
    await new Promise(r => setTimeout(r, 1500))
    const times = (await bodyText()).split('SC777204').length - 1
    if (times !== 1) throw new Error(`หน้าภาพรวมขึ้น SC777204 ${times} ครั้ง`)
    return 'ค้นด้วยชื่องานเจอบนบอร์ด · ไม่ซ้ำในผลงานที่เสร็จแล้ว'
  })

  await step('burmese-labels', async () => {
    await h.goto('staff_single', '#/board', 375)
    await boardSearch()
    const toggled = await h.ev(() => { const b = [...document.querySelectorAll('button')].find(x => /မြန်မာ|ภาษาพม่า|MY/.test(x.textContent)); b?.click(); return !!b })
    if (!toggled) throw new Error('ไม่พบปุ่มสลับภาษา')
    await h.fillInput('input[type="search"]', 'SC777201')
    await waitFor(async () => /ပြီးသွားတဲ့ အလုပ်/.test(await doneText()) && /SC777201/.test(await doneText()) && /ပို့ပြီး/.test(await doneText()), 'หัวข้อและป้ายภาษาพม่า', 12000)
    await h.ev(() => document.querySelector('[data-done-search]')?.scrollIntoView({ block: 'center' }))
    await h.screenshot('find-done-my-375')
    await h.ev(() => [...document.querySelectorAll('button')].find(x => x.getAttribute('aria-label') === 'เปลี่ยนเป็นภาษาไทย')?.click())
    return 'หัวข้อและป้ายเป็นภาษาพม่า'
  })

  await step('overview-finder-still-works', async () => {
    await h.goto('admin1', '#/jobs', 1440)
    await h.fillInput('input[aria-label="ค้นหางาน"]', 'SC777201')
    await waitFor(async () => /งานที่เสร็จแล้ว · ซ่อนจากกระดานแล้ว[\s\S]*SC777201/.test(await bodyText()), 'ช่องค้นหาหน้าภาพรวม', 12000)
    return 'หน้าภาพรวมยังค้นงานที่เสร็จแล้วได้'
  })
} finally {
  await chrome.close()
  await stack.close?.()
}
const failed = results.filter(r => !r).length
console.log(failed ? `ไม่ผ่าน ${failed}` : `ผ่านทั้งหมด ${results.length}`)
process.exit(failed ? 1 : 0)
