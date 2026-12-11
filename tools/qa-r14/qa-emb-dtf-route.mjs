// หน้ารับงาน: เส้นทาง ปัก + DTF ตามหมวดสินค้า · คำอธิบายเส้นทางงานบริการ · ทุกเส้นจบที่ QC + Packing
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
const dialogText = () => h.ev(() => document.querySelector('[role="dialog"]')?.innerText.replace(/\s+/g, ' ') ?? '')
const routeSel = () => h.ev(() => {
  const sel = [...document.querySelectorAll('[role="dialog"] select')].find(s => [...s.options].some(o => o.value === 'normal'))
  return sel ? { value: sel.value, options: [...sel.options].map(o => o.value).filter(Boolean) } : null
})
const pick = (has, value) => h.ev(([has, value]) => {
  const sel = [...document.querySelectorAll('[role="dialog"] select')].find(s => [...s.options].some(o => o.value === has))
  sel.value = value
  sel.dispatchEvent(new Event('change', { bubbles: true }))
}, [has, value])
const noSideScroll = async () => {
  const over = await h.ev(() => document.documentElement.scrollWidth - window.innerWidth)
  if (over > 1) throw new Error(`หน้าล้นด้านข้าง ${over}px`)
}

try {
  await fetch(stack.origin + '/__qa/reset', { method: 'POST' })
  for (const width of [1440, 768, 375]) {
    await step(`receive-routes-${width}`, async () => {
      await h.goto('admin1', '#/', width)
      await h.clickButton('รับงานใหม่')
      await h.waitText('รับงานเข้าโรงงาน')
      await waitFor(async () => !!(await routeSel()), 'ช่องเส้นทาง', 10000)
      let r = await routeSel()
      if (!r.options.includes('emb_dtf') || r.options.includes('sew_only')) throw new Error('ยังไม่เลือกสินค้า: ' + r.options)
      if (!/เลือกสินค้า "งานบริการ" ก่อน/.test(await dialogText())) throw new Error('ไม่มีคำอธิบายเส้นทางงานบริการ')
      await pick('polo', 'polo')
      await waitFor(async () => !(await routeSel()).options.includes('emb_dtf_flat'), 'โปโลไม่มีเส้นผ้าผืน')
      await pick('normal', 'emb_dtf')
      await waitFor(async () => /ลำดับสถานี: ตัดงาน → ส่งปัก → รีดฟิล์ม → เย็บงาน → QC \+ Packing/.test(await dialogText()), 'ลำดับสถานีปัก + DTF')
      await noSideScroll()
      await h.ev(() => [...document.querySelectorAll('[role="dialog"] select')].find(s => [...s.options].some(o => o.value === 'normal'))?.scrollIntoView({ block: 'center' }))
      await h.screenshot(`emb-dtf-polo-${width}`)
      await pick('polo', 'apron')
      await waitFor(async () => (await routeSel()).value === 'emb_dtf_flat', 'เปลี่ยนเป็นผ้ากันเปื้อน = สลับเป็นปัก + DTF ผ้าผืน')
      if (!/ลำดับสถานี: ตัดงาน → ส่งปัก → เย็บงาน → รีดฟิล์ม → QC \+ Packing/.test(await dialogText())) throw new Error('ลำดับผ้าผืน')
      await pick('polo', 'service')
      await waitFor(async () => { const o = (await routeSel()).options; return ['sew_only', 'print_only', 'print_press_only', 'press_only', 'dtf_only', 'cut_only'].every(x => o.includes(x)) }, 'สินค้างานบริการมีเส้นทางงานบริการครบ')
      if (/เลือกสินค้า "งานบริการ" ก่อน/.test(await dialogText())) throw new Error('เลือกงานบริการแล้วไม่ควรมีคำอธิบายนี้')
      await pick('normal', 'sew_only')
      await waitFor(async () => /ลำดับสถานี: เย็บงาน → QC \+ Packing/.test(await dialogText()), 'เย็บอย่างเดียวจบที่ QC')
      await noSideScroll()
      if (width === 375) await h.screenshot(`service-routes-${width}`)
      return 'ไม่เลือกสินค้า: มีปัก + DTF + คำอธิบาย · โปโล → ปัก + DTF · ผ้ากันเปื้อน → ผ้าผืน · งานบริการ → เส้นงานบริการ'
    })
  }
} finally {
  await chrome.close?.()
  await stack.close?.()
}
console.log(`ผ่าน ${results.filter(Boolean).length} / ${results.length}`)
process.exit(results.every(Boolean) ? 0 : 1)
