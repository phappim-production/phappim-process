// หน้ารับงาน: เส้นทาง ปัก + DTF ตามหมวดสินค้า · กลุ่มเส้นทางงานบริการขึ้นทุกครั้ง · ทุกเส้นจบที่ QC + Packing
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
  await sql('update public.production_settings set materials_check = false')
  const productValue = () => h.ev(() => [...document.querySelectorAll('[role="dialog"] select')].find(s => [...s.options].some(o => o.value === 'polo'))?.value)
  const groups = () => h.ev(() => [...document.querySelectorAll('[role="dialog"] optgroup')].map(g => g.label + ': ' + [...g.children].map(o => o.textContent).join(' / ')))
  for (const width of [1440, 768, 375]) {
    await step(`receive-routes-${width}`, async () => {
      await h.goto('admin1', '#/', width)
      await h.clickButton('รับงานใหม่')
      await h.waitText('รับงานเข้าโรงงาน')
      await waitFor(async () => !!(await routeSel()), 'ช่องเส้นทาง', 10000)
      const r = await routeSel()
      for (const x of ['emb_dtf', 'cut_only', 'cut_sew', 'sew_only', 'print_only', 'print_press_only', 'press_only', 'dtf_only']) if (!r.options.includes(x)) throw new Error('ยังไม่เลือกสินค้า ไม่มี ' + x)
      const g = await groups()
      if (g.length !== 2 || !/^งานบริการ · ลูกค้าส่งของมา \(จบที่ QC \+ Packing\): ตัดอย่างเดียว \(ตัดงานลูกค้า\) \/ ตัด \+ เย็บ \/ เย็บอย่างเดียว \/ พิมพ์อย่างเดียว/.test(g[1])) throw new Error(JSON.stringify(g))
      await pick('polo', 'polo')
      await waitFor(async () => !(await routeSel()).options.includes('emb_dtf_flat'), 'โปโลไม่มีเส้นผ้าผืน')
      await pick('normal', 'emb_dtf')
      await waitFor(async () => /ลำดับสถานี: ตัดงาน → ส่งปัก → รีดฟิล์ม → เย็บงาน → QC \+ Packing/.test(await dialogText()), 'ลำดับสถานีปัก + DTF')
      await pick('polo', 'apron')
      await waitFor(async () => (await routeSel()).value === 'emb_dtf_flat', 'เปลี่ยนเป็นผ้ากันเปื้อน = สลับเป็นปัก + DTF ผ้าผืน')
      await pick('normal', 'print_only')
      await waitFor(async () => (await productValue()) === 'service', 'เลือกพิมพ์อย่างเดียว = สินค้าเป็นงานบริการ')
      await waitFor(async () => /ลำดับสถานี: พิมพ์งาน → QC \+ Packing/.test(await dialogText()), 'พิมพ์อย่างเดียวจบที่ QC')
      await pick('polo', 'tshirt')
      await waitFor(async () => (await routeSel()).value === '', 'เปลี่ยนเป็นเสื้อยืด = ล้างเส้นทางงานบริการ')
      await pick('normal', 'cut_only')
      await waitFor(async () => /ลำดับสถานี: ตัดงาน → QC \+ Packing/.test(await dialogText()), 'ตัดอย่างเดียวจบที่ QC')
      if ((await productValue()) !== 'tshirt') throw new Error('ตัดอย่างเดียวไม่ควรเปลี่ยนสินค้า')
      await noSideScroll()
      await h.ev(() => [...document.querySelectorAll('[role="dialog"] select')].find(s => [...s.options].some(o => o.value === 'normal'))?.scrollIntoView({ block: 'center' }))
      await h.screenshot(`service-group-${width}`)
      return g[1]
    })
  }
  for (const [no, route, stations] of [['SC778811', 'press_only', 'press'], ['SC778812', 'sew_only', 'sew'], ['SC778813', 'cut_only', 'cut']]) {
    await step(`receive-${route}`, async () => {
      await h.goto('admin1', '#/', 1440)
      await h.clickButton('รับงานใหม่')
      await h.waitText('รับงานเข้าโรงงาน')
      await waitFor(async () => !!(await routeSel()), 'ช่องเส้นทาง', 10000)
      await h.fillInput('[role="dialog"] input[placeholder*="SC"]', no)
      await h.ev(([no, route]) => {
        const dlg = document.querySelector('[role="dialog"]')
        const setVal = (el, val) => {
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, val)
          el.dispatchEvent(new Event('input', { bubbles: true }))
        }
        const inputs = [...dlg.querySelectorAll('input')]
        setVal(inputs.find(i => i.closest('label')?.textContent.includes('ชื่อลูกค้า')), 'ร้านทดสอบงานบริการ')
        if (route === 'cut_only') {
          const p = [...dlg.querySelectorAll('select')].find(s => [...s.options].some(o => o.value === 'polo'))
          p.value = 'tshirt'; p.dispatchEvent(new Event('change', { bubbles: true }))
        }
        const r = [...dlg.querySelectorAll('select')].find(s => [...s.options].some(o => o.value === 'normal'))
        r.value = route; r.dispatchEvent(new Event('change', { bubbles: true }))
      }, [no, route])
      await new Promise(r => setTimeout(r, 300))
      await h.ev(() => {
        const dlg = document.querySelector('[role="dialog"]')
        const setVal = (el, val) => {
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, val)
          el.dispatchEvent(new Event('input', { bubbles: true }))
        }
        setVal([...dlg.querySelectorAll('input')].find(i => i.closest('label')?.textContent.includes('จำนวน')), '20')
        for (const part of ['d', 'm', 'y']) {
          const s = dlg.querySelector(`select[data-part="${part}"]`)
          s.value = [...s.options].filter(o => o.value).at(-1).value
          s.dispatchEvent(new Event('change', { bubbles: true }))
        }
        const radios = [...dlg.querySelectorAll('input[name="needs-sample"]')]
        radios.find(r => r.closest('label')?.querySelector('.font-medium')?.textContent.trim() === 'ไม่ขึ้นตัวอย่าง').click()
      })
      await h.clickButton(/^รับงาน$/, { exact: true, inside: '[role="dialog"]' })
      await h.waitText(`ส่งงาน ${no} เข้าโรงงานแล้ว`, 12000)
      const [j] = await sql('select route_code, product_type_code, phase from public.jobs where confirmation_no = $1', [no])
      const want = route === 'cut_only' ? 'tshirt' : 'service'
      if (j.route_code !== route || j.product_type_code !== want) throw new Error(JSON.stringify(j))
      const [last] = await sql('select station_code from public.route_stations where route_code = $1 order by seq desc limit 1', [route])
      const [first] = await sql('select station_code from public.route_stations where route_code = $1 order by seq limit 1', [route])
      if (first.station_code !== stations || last.station_code !== 'qc_pack') throw new Error(JSON.stringify([first, last]))
      return `${j.product_type_code} · ${stations} → qc_pack`
    })
  }
} finally {
  await chrome.close?.()
  await stack.close?.()
}
console.log(`ผ่าน ${results.filter(Boolean).length} / ${results.length}`)
process.exit(results.every(Boolean) ? 0 : 1)
