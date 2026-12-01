// ใบงานบริการ (ตัดผ้าเลเซอร์): ตารางขนาดมีช่อง Ø เส้นผ่าศูนย์กลาง · ไม่ล้นจอ 375/768/1440 · ฉบับพิมพ์มีคอลัมน์ Ø · ระบบจำลองในเครื่องเท่านั้น
import assert from 'node:assert/strict'
import { startLocalStack } from './server.mjs'
import { openChrome } from './chrome.mjs'

const stack = await startLocalStack()
const chrome = await openChrome({ origin: stack.origin, filesOrigin: stack.filesOrigin })
const tab = chrome.main
const t = chrome.wrap(tab)
const results = []
const step = async (id, fn) => {
  try { console.log(`PASS ${id} ${(await fn()) ?? ''}`); results.push(true) } catch (e) { console.log(`FAIL ${id} · ${e.message}`); results.push(false) }
}

const open = async width => {
  await t.goto('admin1', '', width, '/confirmation')
  await t.waitText('ใบยืนยันการผลิต')
  await t.ev(() => {
    if (document.body.classList.contains('preview')) togglePreview(false)
    state = fresh(); state.pickOpen = false; state.product = 'service'
    Object.assign(state.h, { doc_no: 'SC-LASER-1', customer: 'ร้านตัดเลเซอร์จำลอง', job_name: 'ตัดผ้า', due_date: '2099-01-10' })
    Object.assign(scope('p'), { services: ['ตัดผ้าเลเซอร์'], material: 'ผ้าไมโครเรียบ', items: [{ name: 'วงกลมโลโก้', d: '20', qty: '100' }, { name: 'ป้ายสี่เหลี่ยม', w: '10', h: '15', qty: '50' }] })
    rerender()
  })
}

try {
  await step('form-has-diameter-column', async () => {
    await open(1440)
    const heads = await t.ev(() => [...document.querySelectorAll('#fld_p_items th')].map(th => th.textContent.trim()))
    assert.ok(heads.includes('Ø เส้นผ่าศูนย์กลาง (ซม.)'), JSON.stringify(heads))
    const d = await t.ev(() => document.querySelector('input[data-t="items"][data-r="0"][data-c="d"]')?.value)
    assert.equal(d, '20')
    await t.fillInput('input[data-t="items"][data-r="1"][data-c="d"]', '12.5')
    assert.equal(await t.ev(() => scope('p').items[1].d), '12.5')
    return heads.join(' | ')
  })

  await step('no-page-overflow-375-768-1440', async () => {
    const out = []
    for (const w of [375, 768, 1440]) {
      await open(w)
      await new Promise(r => setTimeout(r, 300))
      out.push([w, await t.ev(() => document.documentElement.scrollWidth - window.innerWidth)])
      if (w === 375) { await t.ev(() => document.getElementById('fld_p_items')?.scrollIntoView({ block: 'start' })); await t.screenshot('qa-round-size-375') }
    }
    assert.deepEqual(out.filter(([, o]) => o > 0), [], JSON.stringify(out))
  })

  await step('print-copy-shows-diameter', async () => {
    await open(1440)
    const doc = await t.ev(() => { renderDoc(); const tb = [...document.querySelectorAll('#doc table.dt')].find(x => x.textContent.includes('วงกลมโลโก้')); return tb ? { head: [...tb.querySelectorAll('th')].map(th => th.textContent), row: [...([...tb.querySelectorAll('tr')].find(tr => tr.textContent.includes('วงกลมโลโก้'))?.children ?? [])].map(td => td.textContent) } : null })
    assert.ok(doc, 'ไม่พบตารางรายการในฉบับพิมพ์')
    const hd = doc.head.find(h => h.includes('เส้นผ่าศูนย์กลาง')) ?? ''
    assert.equal(hd.replace(/\s+/g, ' '), 'Ø เส้นผ่าศูนย์กลาง (ซม.)', JSON.stringify([...hd].map(c => c.charCodeAt(0).toString(16))))
    assert.ok(doc.row.includes("20"), JSON.stringify(doc.row))
    return doc.head.join(' | ')
  })

  await step('round-and-square-rows-no-false-warning', async () => {
    await open(1440)
    await t.ev(() => {
      Object.assign(state.h, { issue_date: '2099-01-01', admin: 'แอดมิน 1', contact: 'คุณเอ', phone: '0800000000', delivery: 'ลูกค้ารับเองที่โรงงาน', sample: 'ไม่ขึ้นตัวอย่าง' })
      Object.assign(scope('p'), { work_detail: 'ตัดตามไฟล์', color_match: 'ตามไฟล์ (คลาดเคลื่อนได้ตามปกติของงานพิมพ์)', pack: 'ส่งคืนตามที่รับมา' })
      rerender()
    })
    const items = () => t.ev(() => validate().filter(m => m.id === 'fld_p_items').map(m => m.why))
    assert.deepEqual(await items(), [], 'ชิ้นทรงกลม + ชิ้นสี่เหลี่ยม ไม่ขึ้นเตือนว่ากรอกไม่ครบ')
    await t.ev(() => { scope('p').items[1].d = '15'; rerender() })
    assert.match((await items()).join(' '), /แถวที่ 2 ใส่ทั้ง กว้าง × สูง และ Ø/)
    return 'ไม่เตือนผิด · ใส่ทั้งคู่เตือน'
  })

  await step('customer-copy-shows-work-detail-and-no-zero-size', async () => {
    await open(1440)
    const doc = await t.ev(() => {
      scope('p').items = [{ name: 'ตัดเลเซอร์/วงกลม', w: '0', h: '0', d: '2.35', qty: '3000' }]
      scope('p').work_detail = 'เส้นผ่าศูนย์กลาง 2.35 ซม. (หลังตัดขนาดจะอยู่ที่ 2.3 ซม.)'
      rerender(); renderDoc()
      const text = document.querySelector('#doc').innerText
      const tb = [...document.querySelectorAll('#doc table.dt')].find(x => x.textContent.includes('ตัดเลเซอร์/วงกลม'))
      return { detail: text.includes('หลังตัดขนาดจะอยู่ที่ 2.3 ซม.'), heads: tb ? [...tb.querySelectorAll('th')].map(th => th.textContent) : [] }
    })
    assert.ok(doc.detail, 'ฉบับลูกค้ามีรายละเอียดการทำงาน')
    assert.equal(doc.heads.some(h => h.startsWith('กว้าง')), false, JSON.stringify(doc.heads))
    return doc.heads.join(' | ')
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
