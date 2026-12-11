// หน้ารับงานแบบแบ่งขั้น 1–6: เห็นสิ่งที่ยังขาด · ขั้นที่ครบขึ้นเครื่องหมายถูก · ปุ่มรับงานติดล่างเสมอ · ไม่ล้นทุกขนาดจอ
import { startLocalStack } from './server.mjs'
import { openChrome, waitFor } from './chrome.mjs'

const stack = await startLocalStack()
if (!/^http:\/\/127\.0\.0\.1:/.test(stack.origin)) throw new Error('ต้องเป็นระบบในเครื่องเท่านั้น')
const chrome = await openChrome({ origin: stack.origin, filesOrigin: stack.filesOrigin })
const h = chrome.wrap(chrome.main)
const logs = () => chrome.main.logs.filter(e => !String(e.text ?? '').startsWith("Blocked attempt to show a 'beforeunload'"))
const results = []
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
const state = () => h.ev(() => {
  const dlg = document.querySelector('[role="dialog"]')
  const steps = [...dlg.querySelectorAll('section')].map(s => ({ title: s.getAttribute('aria-label'), done: !!s.querySelector('h4 [aria-label="ครบแล้ว"]') }))
  const btn = [...dlg.querySelectorAll('button')].find(b => b.textContent.trim() === 'รับงาน')
  const bar = btn?.closest('.sticky')?.getBoundingClientRect()
  return {
    steps, enabled: btn ? !btn.disabled : null, missing: document.getElementById('receive-missing')?.textContent ?? '',
    barVisible: !!bar && bar.bottom <= innerHeight + 1 && bar.top >= 0,
    innerOver: dlg.scrollWidth - dlg.clientWidth, pageOver: document.documentElement.scrollWidth - innerWidth,
  }
})
const scrollDialog = to => h.ev(to => { const d = document.querySelector('[role="dialog"]'); d.scrollTop = to === 'end' ? d.scrollHeight : to }, to)
const fill = () => h.ev(() => {
  const dlg = document.querySelector('[role="dialog"]')
  const setVal = (el, val) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, val)
    el.dispatchEvent(new Event('input', { bubbles: true }))
  }
  const input = t => [...dlg.querySelectorAll('input')].find(i => i.closest('label')?.textContent.includes(t))
  setVal(dlg.querySelector('input[placeholder*="SC"]'), 'SC779901')
  setVal(input('ชื่อลูกค้า'), 'ร้านทดสอบหน้ารับงาน')
  setVal(input('ชื่องาน'), 'เสื้อโปโลทีมงาน')
  const sel = has => [...dlg.querySelectorAll('select')].find(s => [...s.options].some(o => o.value === has))
  const p = sel('polo'); p.value = 'polo'; p.dispatchEvent(new Event('change', { bubbles: true }))
  setVal(input('จำนวน'), '120')
  for (const part of ['d', 'm', 'y']) {
    const s = dlg.querySelector(`select[data-part="${part}"]`)
    s.value = [...s.options].filter(o => o.value).at(-1).value
    s.dispatchEvent(new Event('change', { bubbles: true }))
  }
})
const pickRouteAndSample = () => h.ev(() => {
  const dlg = document.querySelector('[role="dialog"]')
  const r = [...dlg.querySelectorAll('select')].find(s => [...s.options].some(o => o.value === 'normal'))
  r.value = 'emb_dtf'; r.dispatchEvent(new Event('change', { bubbles: true }))
  ;[...dlg.querySelectorAll('input[name="needs-sample"]')].find(x => x.closest('label').querySelector('.font-medium').textContent.trim() === 'ขึ้นตัวอย่าง').click()
})

try {
  await fetch(stack.origin + '/__qa/reset', { method: 'POST' })
  for (const width of [1440, 768, 375]) {
    await step(`receive-layout-${width}`, async () => {
      await h.goto('admin1', '#/', width)
      await h.clickButton('รับงานใหม่')
      await h.waitText('รับงานเข้าโรงงาน')
      await waitFor(async () => (await state()).steps.length === 6, 'หัวข้อ 6 ขั้น', 10000)
      let s = await state()
      if (s.enabled || !/^ยังขาด 7 อย่าง: เลขที่ใบยืนยัน/.test(s.missing) || !s.barVisible) throw new Error('ว่าง ' + JSON.stringify(s))
      if (s.steps.some(x => x.done)) throw new Error('ยังไม่กรอก ไม่ควรมีขั้นที่ครบ ' + JSON.stringify(s.steps))
      await h.screenshot(`receive-empty-${width}`)
      await fill()
      await waitFor(async () => (await state()).steps.filter(x => x.done).map(x => x.title).join() === 'ข้อมูลงาน,กำหนดส่ง', 'ขั้น 2–3 ครบ')
      s = await state()
      if (!/^ยังขาด 2 อย่าง: เส้นทางผลิต · ขึ้นตัวอย่างหรือไม่$/.test(s.missing)) throw new Error(s.missing)
      await scrollDialog(0)
      await h.ev(() => document.querySelector('[role="dialog"] section[aria-label="ข้อมูลงาน"]')?.scrollIntoView({ block: 'start' }))
      await h.screenshot(`receive-job-${width}`)
      await pickRouteAndSample()
      await waitFor(async () => (await state()).enabled === true, 'ครบแล้วกดรับงานได้')
      s = await state()
      if (s.missing || s.steps.filter(x => x.done).length !== 4 || !s.barVisible) throw new Error(JSON.stringify(s))
      await h.ev(() => document.querySelector('[role="dialog"] section[aria-label="เส้นทางผลิต"]')?.scrollIntoView({ block: 'start' }))
      await h.screenshot(`receive-route-${width}`)
      if (s.innerOver > 1 || s.pageOver > 1) throw new Error(`ล้นด้านข้าง ${s.innerOver}/${s.pageOver}px`)
      const chips = await h.ev(() => [...document.querySelectorAll('[aria-label="ลำดับสถานี"] .rounded-full')].map(c => c.textContent))
      if (chips.join('>') !== 'ตัดงาน>ส่งปัก>รีดฟิล์ม>เย็บงาน>QC + Packing') throw new Error(chips.join('>'))
      return `ว่าง: ยังขาด 7 · กรอกครบขั้น 2–5 · ปุ่มติดล่าง · สถานี ${chips.length} สี`
    })
  }
  await step('receive-submit', async () => {
    await h.clickButton(/^รับงาน$/, { exact: true, inside: '[role="dialog"]' })
    await h.waitText('ส่งงาน SC779901 เข้าโรงงานแล้ว', 12000)
    return 'รับงานได้จากหน้าใหม่'
  })
} finally {
  await chrome.close?.()
  await stack.close?.()
}
console.log(`ผ่าน ${results.filter(Boolean).length} / ${results.length}`)
process.exit(results.every(Boolean) ? 0 : 1)
