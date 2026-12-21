import { useEffect, useRef, useState } from 'react'
import { ViewSwitch } from '../../components/ui'
import { IconPrinter } from '../../components/icons'
import { Tr } from '../../i18n/Tr'
import { useT } from '../../i18n/lang'
import { canPrintDirect, pickPrinter, PRINT_ERRORS, PrintError, printRows, type PrinterDevice, type PrintErrorCode } from '../../lib/printer/bluetooth'
import type { Darkness } from '../../lib/printer/protocol'
import { stickerRows } from './sticker'

const NAME_KEY = 'pp142.printer.name'
const DARK_KEY = 'pp142.printer.darkness'
const read = (key: string) => { try { return localStorage.getItem(key) } catch { return null } }
const write = (key: string, value: string | null) => {
  try { if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value) } catch { /* จำไม่ได้ก็พิมพ์ได้ */ }
}
const savedDarkness = (): Darkness => { const v = read(DARK_KEY); return v === 'light' || v === 'dark' ? v : 'normal' }

// โหลดหน้าเว็บใหม่แล้ว Chrome ให้เลือกเครื่องพิมพ์อีกครั้ง · ระหว่างเปิดเว็บอยู่ใช้เครื่องเดิมได้เลย
let current: PrinterDevice | null = null

type State =
  | { step: 'idle' } | { step: 'connecting' } | { step: 'printing'; percent: number }
  | { step: 'done'; confirmed: boolean } | { step: 'error'; code: PrintErrorCode; name: string }

export function DirectPrint({ picture }: { picture: Blob | null }) {
  const t = useT()
  const [state, setState] = useState<State>({ step: 'idle' })
  const [printer, setPrinter] = useState(() => read(NAME_KEY))
  const [darkness, setDarkness] = useState(savedDarkness)
  const live = useRef(true)
  useEffect(() => { live.current = true; return () => { live.current = false } }, [])

  if (!canPrintDirect()) {
    return <p className="text-muted"><Tr th="พิมพ์ตรงทางบลูทูธใช้ได้กับ Chrome บนมือถือ Android เท่านั้น · เครื่องนี้ใช้ปุ่มส่งรูปแทน" /></p>
  }

  const busy = state.step === 'connecting' || state.step === 'printing'
  const remember = (device: PrinterDevice) => {
    current = device
    if (!device.name) return
    write(NAME_KEY, device.name)
    if (live.current) setPrinter(device.name)
  }
  const show = (next: State) => { if (live.current) setState(next) }
  const print = async () => {
    if (!picture || busy) return
    let device = current
    show({ step: 'connecting' })
    try {
      device ??= await pickPrinter(printer)
      if (!device) { show({ step: 'idle' }); return }
      const rows = await stickerRows(picture)
      const { confirmed } = await printRows(device, rows, { darkness, onProgress: r => show({ step: 'printing', percent: Math.round(r * 100) }) })
      remember(device)
      show({ step: 'done', confirmed })
    } catch (e) {
      const code = e instanceof PrintError ? e.code : 'unknown'
      if (code === 'connect' || code === 'unsupported') current = null
      else if (device) remember(device)
      show({ step: 'error', code, name: device?.name || printer || '?' })
    }
  }
  const forget = () => {
    current = null
    write(NAME_KEY, null)
    setPrinter(null)
    setState({ step: 'idle' })
  }

  return (
    <section aria-label={t('พิมพ์ตรงทางบลูทูธ')} className="grid gap-3">
      <button type="button" disabled={!picture || busy} onClick={() => void print()}
        className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-brand px-5 font-semibold text-white hover:bg-brand-700 disabled:opacity-50">
        <IconPrinter className="size-5 shrink-0" />
        {state.step === 'connecting' ? <Tr th="กำลังต่อเครื่องพิมพ์…" />
          : state.step === 'printing' ? <Tr th="กำลังพิมพ์ {n}%" vars={{ n: state.percent }} />
          : <Tr th="พิมพ์ตรงทางบลูทูธ" />}
      </button>
      {state.step === 'done' && (state.confirmed
        ? <p role="status" className="font-semibold text-ok"><Tr th="พิมพ์เสร็จแล้ว" /></p>
        : <p role="status" className="font-semibold text-warn"><Tr th="ส่งงานพิมพ์แล้ว แต่เครื่องพิมพ์ไม่ตอบกลับ · ดูว่าสติกเกอร์ออกครบไหม" /></p>)}
      {state.step === 'error' && <p role="alert" className="font-semibold text-danger"><Tr th={PRINT_ERRORS[state.code]} vars={{ name: state.name }} /></p>}
      <div className="flex flex-wrap items-center gap-3">
        <span className="text-muted"><Tr th="ความเข้ม" /></span>
        <ViewSwitch label={t('ความเข้ม')} value={darkness} onChange={next => { setDarkness(next); write(DARK_KEY, next) }}
          options={[['light', t('อ่อน')], ['normal', t('ปกติ')], ['dark', t('เข้ม')]]} />
      </div>
      {printer
        ? <div className="flex flex-wrap items-center gap-x-3">
            <span className="text-muted"><Tr th="เครื่องพิมพ์: {name}" vars={{ name: printer }} /></span>
            <button type="button" disabled={busy} onClick={forget} className="min-h-12 font-semibold text-brand disabled:opacity-50"><Tr th="เปลี่ยนเครื่องพิมพ์" /></button>
          </div>
        : <p className="text-muted"><Tr th="ครั้งแรก: เปิดเครื่องพิมพ์ ปิดแอป Fun Print กดปุ่มนี้ แล้วเลือกชื่อเครื่องพิมพ์จากรายการ" /></p>}
    </section>
  )
}
