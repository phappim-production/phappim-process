// งาน R&D: แอดมินสั่ง → ฝ่ายผลิตรับจากกล่องจดหมาย → บันทึกผลพร้อมรูป → คนสั่งได้แจ้ง → ยกเลิกใบ → พิมพ์ · QC เปิดไม่ได้ · 375/768/1440 px · ระบบจำลองในเครื่องเท่านั้น
import { fileURLToPath } from 'node:url'
import { readFileSync } from 'node:fs'
import { startLocalStack } from './server.mjs'
import { openChrome, waitFor } from './chrome.mjs'

const stack = await startLocalStack()
if (!/^http:\/\/127\.0\.0\.1:/.test(stack.origin)) throw new Error('ต้องเป็นระบบในเครื่องเท่านั้น')
const chrome = await openChrome({ origin: stack.origin, filesOrigin: stack.filesOrigin })
const t = chrome.wrap(chrome.main)
const ignorable = e => /beforeunload|realtime\/v1\/websocket|fetching the script/.test(String(e.text ?? ''))
const logs = () => chrome.main.logs.filter(e => !ignorable(e))
const results = []
const sql = async (q, params = []) => {
  const r = await (await fetch(stack.origin + '/__qa/sql', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sql: q, params }) })).json()
  if (r.message) throw new Error(r.message)
  return r.rows
}
async function step(id, fn) {
  const before = logs().length
  try {
    const d = await fn()
    const errs = logs().slice(before)
    if (errs.length) throw new Error('console: ' + JSON.stringify(errs).slice(0, 400))
    results.push(true); console.log(`PASS ${id} ${d ?? ''}`)
  } catch (e) {
    results.push(false); console.log(`FAIL ${id} · ${e?.message ?? e}`)
    if (process.env.QA_DEBUG) console.log((await mainText().catch(() => '')).slice(0, 1500))
  }
}
const mainText = () => t.ev(() => document.querySelector('main')?.innerText.replace(/\s+/g, ' ') ?? '')
const expect = (cond, msg) => { if (!cond) throw new Error(msg) }
const waitLabel = label => waitFor(() => t.ev(l => Boolean(document.querySelector(`[aria-label="${l}"]`)), label), `ปุ่ม ${label}`)
const photo = fileURLToPath(new URL('./demo-img/mockup-front.png', import.meta.url))

try {
  await step('เมนู: แอดมินเห็น "งาน R&D" · หน้าว่างบอกวิธีสั่ง', async () => {
    await t.goto('admin1', '#/develop', 1440)
    await t.waitText('ไม่มีงาน R&D ค้าง')
    expect(await t.ev(() => [...document.querySelectorAll('nav a')].some(a => a.textContent.includes('งาน R&D'))), 'ไม่มีเมนู')
  })

  await step('สั่งงานว่าง: บอกทุกข้อที่ขาด ไม่ส่งเข้าระบบ', async () => {
    await t.clickButton('สั่งงานใหม่')
    await t.waitText('สั่งงาน R&D ใหม่')
    await t.clickButton('สั่งงาน', { exact: true })
    await t.waitText('ยังบันทึกไม่ได้ ต้องแก้ 2 ข้อ')
    expect((await sql('select count(*)::int n from public.develop_orders'))[0].n === 0, 'มีใบถูกบันทึก')
  })

  await step('แอดมินสั่งงาน 2 สินค้า + รูปอ้างอิง', async () => {
    await t.clickButton('ด่วน', { exact: true })
    await t.clickButton('เสื้อโปโล', { exact: true })
    await t.clickButton('แกะแพทเทิร์นจากของจริง')
    await t.fillInput('input[placeholder="เช่น L"]', 'L')
    await t.clickButton('XL', { exact: true })
    await t.fillInput('input[placeholder="ไม่ต้องทำตัวอย่าง เว้นว่าง"]', '3')
    await t.clickButton('เพิ่มงาน')
    await t.clickButton('หมวก (แก๊ป')
    await t.clickButton('ขึ้นตัวอย่าง', { index: 1 })
    await t.uploadFiles('input[type=file]', [photo], { index: 0 })
    await waitLabel('ไม่ใช้รูปอ้างอิงที่ 1')
    await t.clickButton('สั่งงาน', { exact: true })
    await t.waitText('สั่งงานแล้ว · ฝ่ายผลิตได้รับแจ้งในกล่องจดหมาย', 15000)
    const [o] = await sql('select doc_no, urgency, cardinality(photos) p, jsonb_array_length(spec->\'items\') n, spec->\'items\'->0->>\'qty\' qty from public.develop_orders')
    expect(o.urgency === 'urgent' && o.p === 1 && o.n === 2 && o.qty === '3', JSON.stringify(o))
    return o.doc_no
  })

  await step('ฝ่ายผลิต: แจ้งเตือนเปิดใบตรงใบ → รับงาน', async () => {
    await t.goto('prod1', '#/inbox', 768)
    await t.waitText('งาน R&D ใหม่')
    await t.clickButton('ด่วน · งาน R&D ใหม่')
    await t.waitText('รอรับงาน')
    expect((await t.ev(() => location.hash)).startsWith('#/develop?id='), 'ไม่ได้เปิดใบ')
    expect(!(await mainText()).includes('ยกเลิกใบ'), 'ฝ่ายผลิตเห็นปุ่มยกเลิกใบของคนอื่น')
    await t.clickButton('รับงาน', { exact: true })
    await t.waitText('ส่งเข้าคิวขึ้นตัวอย่าง')
  })

  await step('รับงาน: เลือกส่งงานเข้าคิวขึ้นตัวอย่าง (บอกทุกข้อที่ขาด · พิมพ์จำนวนด้วยคีย์จริง · 375 px ไม่ล้น)', async () => {
    const [{ id }] = await sql('select id from public.develop_orders')
    await t.goto('prod1', `#/develop?id=${id}`, 375)
    await t.clickButton('รับงาน', { exact: true })
    await t.clickButton('รับงาน · ส่ง 2 งานเข้าคิว', { inside: '[role="dialog"]' })
    await t.waitText('งานที่ 1: เลือกเส้นทางผลิตของตัวอย่าง')
    await t.waitText('ใส่วันที่ต้องการตัวอย่าง ก่อนส่งเข้าไลน์')
    expect((await sql('select status from public.develop_orders'))[0].status === 'open', 'ถูกรับไปแล้วทั้งที่ข้อมูลไม่ครบ')
    await t.ev(() => document.querySelector('[role="dialog"] input[type=checkbox]')?.click())
    await t.selectOption('[role="dialog"] select', 'plain', { index: 1 })
    const qty = await t.ev(() => { const el = [...document.querySelectorAll('[role="dialog"] input[inputmode=numeric]')][0]; el.focus(); el.select(); return el.getBoundingClientRect().width })
    expect(qty >= 80, `ช่องจำนวนแคบ ${qty}px`)
    await t.send('Input.insertText', { text: '2x' })
    await t.fillInput('[role="dialog"] input[type=date]', new Date(Date.now() + 5 * 864e5).toISOString().slice(0, 10))
    const ux = await t.measureFloorUx(375)
    expect(ux.docScrollWidth <= 375 && !ux.overflows.length, `375 px ล้น ${JSON.stringify(ux.overflows)}`)
    await t.screenshot('develop-take-to-line-375')
    await t.clickButton('รับงาน · ส่ง 1 งานเข้าคิว', { inside: '[role="dialog"]' })
    await t.waitText('รับงานแล้ว · ส่ง 1 งานเข้าคิวขึ้นตัวอย่าง')
    const jobs = await sql(`select j.confirmation_no, j.phase, j.station_seq, j.qty, j.route_code, j.develop, o.doc_no from public.jobs j join public.develop_orders o on o.id = j.develop_order_id`)
    expect(jobs.length === 1 && jobs[0].confirmation_no === `${jobs[0].doc_no}-2` && jobs[0].phase === 'sample' && jobs[0].station_seq === 1
      && jobs[0].qty === 2 && jobs[0].route_code === 'plain' && jobs[0].develop, JSON.stringify(jobs))
    await t.waitText('ตัวอย่างในไลน์ผลิต (1)')
    await t.waitText('ขึ้นตัวอย่าง · สถานีตัดงาน · รอคิว')
    await t.waitText('บันทึกผลได้เมื่อตัวอย่างเดินไลน์ครบ')
    expect(await t.ev(() => [...document.querySelectorAll('main button')].find(b => b.textContent.trim() === 'บันทึกผล')?.disabled === true), 'ปุ่มบันทึกผลยังกดได้')
    await t.screenshot('develop-in-line-375')
  })

  await step('บอร์ด: งานตัวอย่าง R&D อยู่คอลัมน์ขึ้นตัวอย่าง · รายละเอียดงานบอกที่มาและรายละเอียดจากใบ · ไม่มีปุ่มใบยืนยันลูกค้า', async () => {
    const [j] = await sql(`select id, confirmation_no from public.jobs where develop_order_id is not null`)
    await t.goto('prod1', '#/board', 1440)
    await t.waitText(j.confirmation_no)
    await t.goto('prod1', `#/board?job=${j.id}`, 1440)
    await t.waitText('ตัวอย่างจากใบ R&D')
    await t.waitText('งาน: ขึ้นตัวอย่าง')
    const text = await t.ev(() => document.querySelector('[role="dialog"]')?.innerText ?? document.body.innerText)
    expect(!/ดูใบยืนยัน|แนบใบยืนยัน|สั่งซ้ำจากใบนี้/.test(text), 'มีปุ่มของใบยืนยันลูกค้า')
    await t.screenshot('develop-job-drawer')
    for (const page of ['label', 'mockup', 'placement']) {
      await t.goto('prod1', `#/${page}?id=${j.id}`, 768)
      await t.waitText(j.confirmation_no)
      const body = await t.ev(() => document.body.innerText)
      expect(!/ผิดพลาด|ไม่สำเร็จ|ไม่พบงาน/.test(body), `${page}: ${body.slice(0, 200)}`)
    }
    await sql(`update public.jobs set phase = 'sample_review', station_seq = null, station_status = null where id = $1`, [j.id])
    await t.goto('admin1', `#/board?job=${j.id}`, 768)
    await t.waitText('ตัวอย่างเดินไลน์ครบแล้ว · ฝ่ายผลิตบันทึกผลที่ใบ R&D')
    expect(!/บันทึกผลตัวอย่าง|ตัวอย่างผ่าน/.test(await t.ev(() => document.body.innerText)), 'แอดมินยังเห็นปุ่มบันทึกผลตัวอย่าง')
  })

  await step('ตัวอย่างเดินครบ: ใบ R&D บอกรอบันทึกผล ปุ่มบันทึกผลกดได้', async () => {
    const [{ id }] = await sql('select id from public.develop_orders')
    await t.goto('prod1', `#/develop?id=${id}`, 768)
    await t.waitText('เดินไลน์ครบแล้ว · รอบันทึกผลที่ใบนี้')
    expect(await t.ev(() => [...document.querySelectorAll('main button')].find(b => b.textContent.trim() === 'บันทึกผล')?.disabled === false), 'ปุ่มบันทึกผลยังกดไม่ได้')
  })

  await step('บันทึกผล "ต้องแก้ต่อ" ต้องมีเหตุผล · แนบรูปผลงาน', async () => {
    await t.clickButton('บันทึกผล', { exact: true })
    await t.clickButton('ต้องแก้ต่อ', { inside: '[role="dialog"]' })
    await t.clickButton('บันทึกผล', { exact: true, inside: '[role="dialog"]' })
    await t.waitText('ต้องบอกสาเหตุหรือสิ่งที่ต้องแก้')
    await t.fillInput('[role="dialog"] textarea', 'ไหล่กว้างไป 1 ซม.')
    await t.uploadFiles('[role="dialog"] input[type=file]', [photo])
    await waitLabel('ไม่ใช้รูปผลงานที่ 1')
    await t.clickButton('บันทึกผล', { exact: true, inside: '[role="dialog"]' })
    await t.waitText('บันทึกผลแล้ว · คนสั่งงานได้รับแจ้งในกล่องจดหมาย', 15000)
    const [o] = await sql('select status, result, cardinality(result_photos) p from public.develop_orders')
    expect(o.status === 'done' && o.result === 'rework' && o.p === 1, JSON.stringify(o))
    const [j] = await sql(`select phase, delivered_at is not null delivered, (select result from public.sample_results r where r.job_id = j.id) r from public.jobs j where develop_order_id is not null`)
    expect(j.phase === 'done' && j.delivered && j.r === 'fail', `งานตัวอย่างไม่ปิดตาม ${JSON.stringify(j)}`)
    await t.waitText('ปิดงานแล้ว')
    await t.waitText('ไหล่กว้างไป 1 ซม.')
  })

  await step('รูปผลงานโหลดจากที่เก็บไฟล์ได้', async () => {
    const ok = await t.ev(async () => {
      for (let i = 0; i < 40; i++) {
        const img = [...document.querySelectorAll('main img')].find(x => x.alt.startsWith('รูปผลงาน'))
        if (img?.complete && img.naturalWidth > 0) return true
        await new Promise(r => setTimeout(r, 200))
      }
      return false
    })
    expect(ok, 'รูปไม่ขึ้น')
  })

  await step('แอดมิน (คนสั่ง) ได้แจ้งผล', async () => {
    await t.goto('admin1', '#/inbox', 1440)
    await t.waitText('งาน R&D เสร็จ')
    await t.waitText('ต้องแก้ต่อ')
  })

  await step('สั่งงานต่อจากใบเดิม แล้วคนสั่งยกเลิกเองได้ (ต้องมีเหตุผล)', async () => {
    const [{ id }] = await sql('select id from public.develop_orders')
    await t.goto('admin1', `#/develop?id=${id}`, 375)
    await t.clickButton('สั่งงานต่อจากใบนี้')
    await t.waitText('ตั้งต้นจากใบ')
    await t.clickButton('สั่งงาน', { exact: true })
    await t.waitText('สั่งงานแล้ว', 15000)
    await t.clickButton('ยกเลิกใบ', { exact: true })
    await t.clickButton('ยกเลิกใบนี้', { inside: '[role="dialog"]' })
    await t.waitText('ใส่เหตุผลที่ยกเลิก')
    await t.fillInput('[role="dialog"] input', 'สั่งซ้ำ')
    await t.clickButton('ยกเลิกใบนี้', { inside: '[role="dialog"]' })
    await t.waitText('ยกเลิกใบแล้ว')
    const rows = await sql('select status from public.develop_orders order by id')
    expect(rows.map(r => r.status).join() === 'done,cancelled', JSON.stringify(rows))
  })

  await step('ข้อความแจ้งไม่ค้างเมื่อกลับไปรายการ', async () => {
    await t.clickButton('รายการงาน R&D')
    await t.waitText('ต้องทำ (0)')
    expect(!(await mainText()).includes('ยกเลิกใบแล้ว'), 'ข้อความค้าง')
  })

  for (const width of [375, 768, 1440]) {
    await step(`จอ ${width} px: รายการ ใบ และฟอร์มไม่ล้นข้าง · ปุ่มหลักสูงพอ`, async () => {
      const [{ id }] = await sql('select id from public.develop_orders order by id limit 1')
      const out = []
      for (const hash of ['#/develop', `#/develop?id=${id}`]) {
        await t.goto('admin1', hash, width)
        await t.waitText(hash === '#/develop' ? 'งาน R&D' : 'DEV-')
        const ux = await t.measureFloorUx(width)
        expect(ux.docScrollWidth <= width && ux.mainOverflow <= 0 && !ux.overflows.length, `${hash} ล้น ${JSON.stringify(ux.overflows)}`)
        expect(!ux.smallButtons.length && !ux.badTokens.length, `${hash} ${JSON.stringify([ux.smallButtons, ux.badTokens])}`)
        out.push(ux.bodyFontSize)
      }
      await t.goto('admin1', '#/develop', width)
      await t.clickButton('สั่งงานใหม่')
      await t.waitText('รายการงาน')
      const ux = await t.measureFloorUx(width)
      expect(ux.docScrollWidth <= width && !ux.overflows.length && !ux.smallButtons.length, `ฟอร์ม ${JSON.stringify(ux)}`)
      const narrow = await t.ev(() => [...document.querySelectorAll('main input, main select, main textarea')]
        .filter(el => !['file', 'checkbox', 'radio'].includes(el.type) && el.getClientRects().length)
        .map(el => ({ name: el.getAttribute('aria-label') || el.placeholder || el.type, w: Math.round(el.getBoundingClientRect().width) }))
        .filter(x => x.w < 80))
      expect(!narrow.length, `ช่องกรอกแคบจนพิมพ์ไม่ได้ ${JSON.stringify(narrow)}`)
      await t.screenshot(`develop-form-${width}`)
      return out.join('/')
    })
  }

  await step('สเปกผลิต: กางเกงช้างได้ช่องเอว สะโพก ความยาว เป้า ยาง สีด้าย · หมวกได้ช่องหมวกเป็น ซม. · พิมพ์ด้วยคีย์จริงแล้วบันทึกและแสดงในใบ', async () => {
    const pants = [['ขนาดเอว', '28'], ['สะโพก', '40'], ['ความยาว (วัดจากขอบยางเอวบน)', '38'], ['เป้าหน้า', '11'], ['เป้าหลัง', '14.5'], ['ยางเอว', 'ยางทอ 1.5 นิ้ว'], ['สีด้าย', 'กรม']]
    const labels = () => t.ev(() => [...document.querySelectorAll('main label > span:first-child')].map(s => s.textContent.trim()))
    const typeInto = async (label, text, index = 0) => {
      const ok = await t.ev(([l, i]) => {
        const el = [...document.querySelectorAll('main label')].filter(x => x.firstElementChild?.textContent.trim().replace(/ \((นิ้ว|ซม\.)\)$/, '') === l)[i]?.querySelector('input')
        el?.focus()
        return Boolean(el)
      }, [label, index])
      expect(ok, `ไม่มีช่อง ${label}`)
      await t.send('Input.insertText', { text })
    }
    await t.goto('admin1', '#/develop', 375)
    await t.clickButton('สั่งงานใหม่')
    await t.waitText('รายการงาน')
    await t.clickButton('กางเกงช้าง')
    await t.clickButton('ขึ้นตัวอย่าง')
    await t.waitText('สเปกงานสำหรับผลิต')
    const shown = await labels()
    expect(pants.every(([l]) => shown.some(s => s.startsWith(l))) && shown.includes('ขนาดเอว (นิ้ว)') && !shown.some(s => s.startsWith('รอบอก')), `ช่องกางเกง ${JSON.stringify(shown)}`)
    for (const [l, v] of pants) await typeInto(l, v)
    const narrow = await t.ev(() => [...document.querySelectorAll('main input')].filter(el => el.type === 'text' && el.getClientRects().length && el.getBoundingClientRect().width < 80).length)
    const ux = await t.measureFloorUx(375)
    expect(!narrow && ux.docScrollWidth <= 375 && !ux.overflows.length, `375 px: แคบ ${narrow} · ${JSON.stringify(ux.overflows)}`)
    await t.ev(() => [...document.querySelectorAll('main label')].find(x => x.textContent.startsWith('ขนาดเอว'))?.scrollIntoView({ block: 'center' }))
    await t.screenshot('develop-prod-spec-375')
    await t.clickButton('เพิ่มงาน')
    await t.clickButton('หมวก (แก๊ป')
    await t.clickButton('ขึ้นตัวอย่าง', { index: 1 })
    expect((await labels()).includes('รอบศีรษะ (ซม.)'), 'หมวกไม่ได้ช่องหมวก')
    await typeInto('รอบศีรษะ', '58')
    await t.clickButton('สั่งงาน', { exact: true })
    await t.waitText('สั่งงานแล้ว', 15000)
    const [o] = await sql(`select id, spec->'items'->0->'parts'->0->'prod' p0, spec->'items'->1->'parts'->0->'prod' p1 from public.develop_orders order by id desc limit 1`)
    const want = { waist: '28', hip: '40', pants_len: '38', front_rise: '11', back_rise: '14.5', elastic: 'ยางทอ 1.5 นิ้ว', thread: 'กรม' }
    expect(Object.keys(o.p0 ?? {}).length === 7 && Object.entries(want).every(([k, v]) => o.p0[k] === v) && o.p1?.head === '58', JSON.stringify(o))
    await t.waitText('หน่วย นิ้ว: ขนาดเอว 28 · สะโพก 40 · ความยาว (วัดจากขอบยางเอวบน) 38 · เป้าหน้า 11 · เป้าหลัง 14.5 · ยางเอว ยางทอ 1.5 นิ้ว · สีด้าย กรม')
    await t.waitText('หน่วย ซม.: รอบศีรษะ 58')
    await t.screenshot('develop-prod-spec-view')
  })

  await step('ชุดนอน: แยกเสื้อ + กางเกงให้เอง · บอกชิ้นที่ยังไม่เลือกงาน · บันทึกแยกชิ้น · ใบแสดง 1.1 / 1.2 · 375 px ไม่ล้น', async () => {
    await t.goto('admin1', '#/develop', 375)
    await t.clickButton('สั่งงานใหม่')
    await t.waitText('รายการงาน')
    await t.clickButton('ชุดนอน')
    await t.waitText('ชิ้นในชุด')
    const titles = await t.ev(() => [...document.querySelectorAll('main section[aria-label^="ชิ้นที่"]')].map(x => x.getAttribute('aria-label')))
    expect(JSON.stringify(titles) === JSON.stringify(['ชิ้นที่ 1 · เสื้อ', 'ชิ้นที่ 2 · กางเกง']), `ชิ้น ${JSON.stringify(titles)}`)
    const kinds = await t.ev(() => [...document.querySelectorAll('main section[aria-label^="ชิ้นที่"]')].map(x => x.querySelector('[aria-label="ชนิดสเปก"] [aria-pressed="true"]')?.textContent))
    expect(JSON.stringify(kinds) === JSON.stringify(['เสื้อ', 'กางเกง']), `ชนิดสเปก ${JSON.stringify(kinds)}`)
    await t.clickButton('แกะแพทเทิร์นจากของจริง', { index: 0 })
    await t.clickButton('สั่งงาน', { exact: true })
    await t.waitText('งานที่ 1 ชิ้นกางเกง: เลือกงานที่ต้องทำ')
    await t.clickButton('แก้ / ปรับแพทเทิร์นเดิม', { index: 1 })
    const ux = await t.measureFloorUx(375)
    expect(ux.docScrollWidth <= 375 && !ux.overflows.length, `375 px ${JSON.stringify(ux.overflows)}`)
    await t.screenshot('develop-set-form-375')
    await t.clickButton('สั่งงาน', { exact: true })
    await t.waitText('สั่งงานแล้ว', 15000)
    const [o] = await sql(`select jsonb_path_query_array(spec, '$.items[0].parts[*].name') names, jsonb_path_query_array(spec, '$.items[0].parts[*].tasks') tasks from public.develop_orders order by id desc limit 1`)
    expect(JSON.stringify(o.names) === JSON.stringify(['เสื้อ', 'กางเกง']) && o.tasks[1][0] === 'แก้ / ปรับแพทเทิร์นเดิม', JSON.stringify(o))
    await t.waitText('1.1 เสื้อ')
    await t.waitText('1.2 กางเกง')
    await t.screenshot('develop-set-view-375')
    return 'เสื้อ + กางเกง'
  })

  await step('พิมพ์ใบที่ยังไม่เสร็จ: มีช่องให้ฝ่ายผลิตกรอก ไม่มีปุ่ม', async () => {
    const id = (await sql(`with c as materialized (select set_config('request.jwt.claim.sub', '91400000-0000-0000-0000-000000000003', false) x)
      select public.save_develop_order(null, 'normal', null, '{"items":[{"product":"ธงราว","tasks":["ทดลองผ้า / วัสดุ"]}]}'::jsonb) id from c`))[0].id
    await t.goto('admin1', `#/develop?id=${id}`, 1440)
    await t.waitText('ธงราว')
    const pdf = await t.printPdf('develop-open')
    expect(pdf.header === '%PDF-' && pdf.bytes > 5000, JSON.stringify(pdf))
    await t.send('Emulation.setEmulatedMedia', { media: 'print' })
    const print = await t.ev(() => {
      const visible = el => el && getComputedStyle(el).display !== 'none' && el.getClientRects().length > 0
      const form = [...document.querySelectorAll('h2')].find(h => h.textContent.includes('ฝ่ายผลิตกรอก'))
      const buttons = [...document.querySelectorAll('main button')].filter(visible).map(b => b.textContent.trim())
      const sign = document.querySelector('[aria-label="ช่องลงชื่อ"]')
      return { form: visible(form), buttons, sign: visible(sign) ? sign.innerText.replace(/\s+/g, ' ') : '' }
    })
    await t.send('Emulation.setEmulatedMedia', { media: '' })
    expect(print.form && print.buttons.length === 0, JSON.stringify(print))
    expect(['ผู้สั่งงาน', 'ผู้อนุมัติ', 'ฝ่ายผลิต', 'แอดมิน 1'].every(w => print.sign.includes(w)), `ช่องลงชื่อ ${print.sign}`)
    expect(await t.ev(() => getComputedStyle(document.querySelector('[aria-label="ช่องลงชื่อ"]')).display === 'none'), 'ช่องลงชื่อต้องไม่ขึ้นบนจอ')
    return pdf.path
  })

  await step('พิมพ์ใบ 2 งาน (ชุดนอนแยกเสื้อ + กางเกง) กรอกครบทุกช่อง + รูปอ้างอิง: ได้ A4 หน้าเดียว', async () => {
    const part = (name, style, prod, detail) => ({ name, style, tasks: ['แกะแพทเทิร์นจากของจริง', 'ทำไซซ์ (Grading)', 'ขึ้นตัวอย่าง'], sources: ['ของจริง / ตัวอย่าง', 'ตารางไซซ์'], base_size: 'M', sizes: ['S', 'L', 'XL', '2XL'], seam: 'รวมค่าเผื่อเย็บ', material: 'ผ้าซาตินเงา สีกรม', prod, detail })
    const top = { chest: '40', body_len: '28', shoulder: '17', sleeve_len: '22', sleeve_open: '6', thread: 'กรม' }
    const bottom = { waist: '28', hip: '40', pants_len: '38', front_rise: '11', back_rise: '14.5', elastic: 'ยางทอ 1.5 นิ้ว', thread: 'กรม' }
    const pajama = { product: 'ชุดนอน', product_code: 'pajama', qty: 2, unit: 'ชุด', parts: [part('เสื้อ', 'แขนยาว คอปก', top, 'ลูกค้าอยากได้ทรงหลวมขึ้น'), part('กางเกง', 'ขายาว เอวยาง', bottom, 'เอวยางยืด มีเชือกผูก\nปลายขาจั๊ม')] }
    const polo = { product: 'เสื้อโปโล', product_code: 'polo', qty: 2, unit: 'ตัว', parts: [part('', 'แขนยาว คอปก', top, 'ลูกค้าอยากได้ทรงหลวมขึ้น\nกระดุม 3 เม็ด')] }
    const spec = { purpose: ['พัฒนาสินค้าใหม่', 'เตรียมเสนอลูกค้า'], ref: 'ลูกค้าส่งตัวอย่างมา', items: [pajama, polo], outputs: ['ไฟล์แพทเทิร์น', 'ชิ้นตัวอย่าง', 'ตารางขนาดสำเร็จ'], formats: ['DXF', 'PDF ขนาดจริง'], files_at: 'ไดรฟ์ R&D / ชุดนอน', notes: 'ส่งก่อนประชุมวันศุกร์' }
    const id = (await sql(`with c as materialized (select set_config('request.jwt.claim.sub', '91400000-0000-0000-0000-000000000003', false) x)
      select public.save_develop_order(null, 'urgent', current_date + 5, $1::jsonb) id from c`, [JSON.stringify(spec)]))[0].id
    await t.goto('admin1', `#/develop?id=${id}`, 1440)
    await t.clickButton('แก้ใบ')
    await t.uploadFiles('input[type=file]', ['mockup-front.png', 'mockup-back.jpg', 'mockup-detail.webp'].map(f => fileURLToPath(new URL(`./demo-img/${f}`, import.meta.url))), { index: 0 })
    await waitLabel('ไม่ใช้รูปอ้างอิงที่ 3')
    await t.clickButton('บันทึกการแก้')
    await waitFor(async () => (await sql('select cardinality(photos) n from public.develop_orders where id = $1', [id]))[0].n === 3, 'รูปอ้างอิง 3 รูป', 20000)
    const out = []
    for (const [w, paper] of [[1440, { paperWidth: 8.5, paperHeight: 11 }], [375, { paperWidth: 8.27, paperHeight: 11.69 }]]) {
      await t.goto('admin1', `#/develop?id=${id}`, w)
      await t.waitText('ไฟล์แพทเทิร์น (DXF, PDF ขนาดจริง)')
      await t.waitText('ยางเอว ยางทอ 1.5 นิ้ว')
      const pdf = await t.printPdf(`develop-full-${w}`, paper)
      const raw = readFileSync(pdf.path, 'latin1')
      const pages = (raw.match(/\/Type\s*\/Page[^s]/g) || []).length
      const a4 = /MediaBox \[0 0 594\.9\d* 841\.9\d*\]/.test(raw)
      expect(pages === 1 && a4, `${w}px: ${pages} หน้า · A4 ${a4}`)
      const text = await mainText()
      expect(text.split('ต้นแบบ M → S, L, XL, 2XL').length - 1 === 2 && text.includes('1.1 เสื้อ · แขนยาว คอปก') && text.includes('1.2 กางเกง · ขายาว เอวยาง'), 'ค่าที่ทุกชิ้นเหมือนกันต้องแสดงครั้งเดียวต่อชุด')
      out.push(`${w}px 1 หน้า`)
    }
    return out.join(' · ')
  })

  await step('ใบที่ผ่าน: แอดมินเปิดใบยืนยันผลิตจริง ฟอร์มได้สินค้า ชื่องาน ผ้า เด็ก และหมายเหตุ', async () => {
    const as = uid => `with c as materialized (select set_config('request.jwt.claim.sub', '${uid}', false) x)`
    const spec = { items: [{ product: 'ชุดนอน', product_code: 'pajama', wearer: 'เด็ก', material: 'ผ้าซาตินเงา', tasks: ['ขึ้นตัวอย่าง'], prod: { waist: '22', thread: 'ขาว' } }, { product: 'หมวกแก๊ป', product_code: 'hat', tasks: ['ขึ้นตัวอย่าง'] }] }
    const id = (await sql(`${as('91400000-0000-0000-0000-000000000003')} select public.save_develop_order(null, 'normal', null, $1::jsonb) id from c`, [JSON.stringify(spec)]))[0].id
    await sql(`${as('91400000-0000-0000-0000-000000000005')} select public.take_develop_order($1) from c`, [id])
    await sql(`${as('91400000-0000-0000-0000-000000000005')} select public.finish_develop_order($1, 'pass', 'ราวตัวอย่าง', 'ทรงดี') from c`, [id])
    await t.goto('prod1', `#/develop?id=${id}`, 768)
    await t.waitText('ผลงาน')
    expect(!(await mainText()).includes('ผลิตจริงต่อ?'), 'ฝ่ายผลิตไม่ควรเห็นปุ่มเปิดใบยืนยัน')
    await t.goto('admin1', `#/develop?id=${id}`, 375)
    await t.waitText('ผลิตจริงต่อ?')
    const done = await t.printPdf('develop-done', { paperWidth: 8.27, paperHeight: 11.69 })
    expect((readFileSync(done.path, 'latin1').match(/\/Type\s*\/Page[^s]/g) || []).length === 1, 'ใบที่เสร็จแล้วพิมพ์เกิน 1 หน้า')
    const ux = await t.measureFloorUx(375)
    expect(ux.docScrollWidth <= 375 && !ux.overflows.length && !ux.smallButtons.length, JSON.stringify(ux))
    await t.ev(() => { window.open = () => null })
    await t.clickButton('ใบยืนยันผลิตจริง: 1. ชุดนอน (เด็ก)')
    await waitFor(() => t.ev(() => location.pathname.startsWith('/confirmation') && Boolean(document.querySelector('[data-k="job_name"]'))), 'ฟอร์มใบยืนยัน')
    const form = await t.ev(() => {
      const val = k => document.querySelector(`[data-k="${k}"]`)?.value ?? null
      const on = k => [...document.querySelectorAll(`input[data-k="${k}"]:checked`)].map(x => x.value)
      return { job: val('job_name'), other: val('fabric__other'), fabric: on('fabric'), wearer: on('wearer'), sets: on('size_sets'), notes: val('notes'), doc: val('doc_no'), banner: document.querySelector('#afterSave')?.innerText ?? '' }
    })
    expect(form.job === 'ชุดนอน (เด็ก)' && form.other === 'ผ้าซาตินเงา' && form.fabric[0] === 'อื่นๆ' && form.wearer[0] === 'เด็ก' && form.sets.join() === 'ไซซ์เด็ก', JSON.stringify(form))
    expect(/DEV-\d{4}-\d{3} งานที่ 1 · ผลตัวอย่าง: ผ่าน ใช้ได้/.test(form.notes) && form.notes.includes('ผลงาน: ทรงดี') && form.notes.includes('สเปกผลิต: หน่วย นิ้ว: ขนาดเอว 22 · สีด้าย ขาว') && !form.doc && form.banner.includes('ใบยืนยันผลิตจริงจากงาน R&D'), JSON.stringify(form))
    await t.screenshot('develop-to-confirmation')
    await t.ev(() => document.querySelector('[data-k="notes"]')?.scrollIntoView({ block: 'center' }))
    await t.screenshot('develop-to-confirmation-notes')
    await t.goto('admin1', '#/develop', 1440)
  })

  await step('QC และพนักงานสถานีไม่เห็นเมนูและเปิดลิงก์ตรงไม่ได้', async () => {
    for (const role of ['qc', 'staff_single']) {
      await t.goto(role, '#/develop', 768)
      const text = await t.ev(() => document.body.innerText)
      expect(!text.includes('ใบสั่งงาน R&D ภายใน'), `${role} เปิดได้`)
      expect(!(await t.ev(() => [...document.querySelectorAll('nav a')].some(a => a.textContent.includes('งาน R&D')))), `${role} เห็นเมนู`)
    }
  })
} finally {
  await chrome.close()
  await stack.close?.()
}
const failed = results.filter(r => !r).length
console.log(failed ? `ไม่ผ่าน ${failed}` : `ผ่านทั้งหมด ${results.length}`)
process.exit(failed ? 1 : 0)
