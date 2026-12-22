import { useEffect, useRef, useState } from 'react'
import { Card, CardHeader, Pill, ViewSwitch } from '../../components/ui'
import type { Tone } from '../../components/tone'
import { IconBluetooth, IconPrinter } from '../../components/icons'
import { Tr } from '../../i18n/Tr'
import { useT } from '../../i18n/lang'
import { canPrintDirect, checkPrinter, pickPrinter, PRINT_ERRORS, PrintError, printRows, type PrinterDevice, type PrintErrorCode } from '../../lib/printer/bluetooth'
import type { Darkness } from '../../lib/printer/protocol'
import { PrinterScene, type SceneLink } from './PrinterScene'
import { onePrintAtATime, usePrinterWorking } from '../../lib/printer/working'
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
  | { step: 'idle' } | { step: 'cancelled' } | { step: 'picking' } | { step: 'connecting'; name: string }
  | { step: 'printing'; percent: number } | { step: 'done'; confirmed: boolean } | { step: 'error'; code: PrintErrorCode; name: string }

const LINK_ERRORS: readonly PrintErrorCode[] = ['off', 'denied', 'connect', 'unsupported']

const FIRST_TIME = [
  { th: 'เปิดเครื่องพิมพ์และบลูทูธมือถือ' },
  { th: 'ปิดแอป Fun Print ให้สนิท' },
  { th: 'กดเชื่อมต่อ แล้วแตะชื่อเครื่องพิมพ์' },
]

export function DirectPrint({ picture }: { picture: { url: string; blob: Blob } | null }) {
  const t = useT()
  const [state, setState] = useState<State>({ step: 'idle' })
  const [printer, setPrinter] = useState(() => current ? current.name ?? '' : read(NAME_KEY))
  const [darkness, setDarkness] = useState(savedDarkness)
  const occupied = usePrinterWorking()
  const live = useRef(true)
  useEffect(() => { live.current = true; return () => { live.current = false } }, [])

  if (!canPrintDirect()) {
    return (
      <Card>
        <CardHeader icon={IconPrinter} tone="neutral" title={<Tr th="เครื่องนี้พิมพ์ตรงทางบลูทูธไม่ได้" />}
          sub={<Tr th="ใช้ได้กับ Chrome บนมือถือ Android เท่านั้น · เครื่องนี้ใช้ปุ่มส่งรูปแทน" />} />
      </Card>
    )
  }

  const show = (next: State) => { if (live.current) setState(next) }
  const remember = (device: PrinterDevice) => {
    current = device
    if (device.name) write(NAME_KEY, device.name)
    if (live.current) setPrinter(device.name ?? '')
  }
  const run = (blob: Blob | null) => onePrintAtATime(async () => {
    let device = current
    try {
      if (!device) {
        show({ step: 'picking' })
        device = await pickPrinter(printer || null)
      }
      if (!device) { show({ step: 'cancelled' }); return }
      show({ step: 'connecting', name: device.name ?? '' })
      if (blob) {
        const rows = await stickerRows(blob)
        const { confirmed } = await printRows(device, rows, { darkness, onProgress: r => show({ step: 'printing', percent: Math.round(r * 100) }) })
        remember(device)
        show({ step: 'done', confirmed })
      } else {
        await checkPrinter(device)
        remember(device)
        show({ step: 'idle' })
      }
    } catch (e) {
      const code = e instanceof PrintError ? e.code : 'unknown'
      if (code === 'connect' || code === 'unsupported') current = null
      else if (device) remember(device)
      show({ step: 'error', code, name: device?.name || printer || '?' })
    }
  })
  const forget = () => {
    current = null
    write(NAME_KEY, null)
    setPrinter(null)
    setState({ step: 'idle' })
  }

  const known = printer !== null
  const busy = state.step === 'picking' || state.step === 'connecting' || state.step === 'printing'
  const waiting = occupied && !busy
  const nameOf = (name: string) => name || t('เครื่องพิมพ์ไม่มีชื่อ')
  const { link, tone }: { link: SceneLink; tone: Tone } =
    busy ? { link: 'searching', tone: 'info' }
    : state.step === 'done' ? { link: 'on', tone: state.confirmed ? 'ok' : 'warn' }
    : state.step === 'error' ? { link: 'broken', tone: 'danger' }
    : current ? { link: 'on', tone: 'ok' } : { link: 'off', tone: 'neutral' }
  const paper = picture && (state.step === 'printing' || state.step === 'done')
    ? { url: picture.url, percent: state.step === 'printing' ? state.percent : 100 } : null

  return (
    <Card aria-label={t('พิมพ์ตรงทางบลูทูธ')}>
      <PrinterScene link={link} tone={tone} paper={paper} />
      <div className="grid gap-4 p-4 sm:p-5">
        <div role={state.step === 'error' ? 'alert' : 'status'} className="grid justify-items-center gap-1 text-center">
          <h2 className={`text-xl font-bold ${state.step === 'error' ? 'text-danger' : state.step === 'done' ? state.confirmed ? 'text-ok' : 'text-warn' : ''}`}>
            {waiting ? <Tr th="เครื่องพิมพ์กำลังทำงานอยู่" />
              : state.step === 'picking' ? <Tr th="แตะชื่อเครื่องพิมพ์ในรายการ" />
              : state.step === 'connecting' ? <Tr th="กำลังเชื่อมต่อ {name}…" vars={{ name: nameOf(state.name) }} />
              : state.step === 'printing' ? state.percent < 100 ? <Tr th="กำลังพิมพ์ {n}%" vars={{ n: state.percent }} /> : <Tr th="รอสติกเกอร์ออกให้หมด…" />
              : state.step === 'done' ? state.confirmed ? <Tr th="พิมพ์เสร็จแล้ว" /> : <Tr th="ส่งงานพิมพ์แล้ว" />
              : state.step === 'error' ? LINK_ERRORS.includes(state.code) ? <Tr th="เชื่อมต่อไม่สำเร็จ" /> : <Tr th="ยังพิมพ์ไม่ได้" />
              : known ? nameOf(printer) : <Tr th="เชื่อมต่อเครื่องพิมพ์พกพา" />}
          </h2>
          {waiting && <p className="text-muted"><Tr th="รอใบก่อนหน้าออกให้หมด แล้วกดพิมพ์ใบนี้" /></p>}
          {state.step === 'picking' && <p className="text-muted"><Tr th="Chrome จะเปิดรายการบลูทูธให้เลือก" /></p>}
          {state.step === 'connecting' && <p className="text-muted"><Tr th="วางเครื่องพิมพ์ไว้ใกล้มือถือ" /></p>}
          {state.step === 'error' && <p><Tr th={PRINT_ERRORS[state.code]} vars={{ name: state.name }} /></p>}
          {state.step === 'done' && !state.confirmed && <p><Tr th="เครื่องพิมพ์ไม่ตอบกลับ · ดูว่าสติกเกอร์ออกครบไหม" /></p>}
          {state.step === 'cancelled' && <p className="text-muted"><Tr th="ไม่เห็นชื่อเครื่องพิมพ์ในรายการ? เปิดเครื่องพิมพ์ ปิดแอป Fun Print แล้วลองใหม่" /></p>}
          {!occupied && !busy && state.step !== 'error' && state.step !== 'done' && known && (current
            ? <Pill tone="ok" dot><Tr inline th="พร้อมพิมพ์" /></Pill>
            : <Pill tone="neutral"><Tr inline th="เครื่องที่ใช้ครั้งก่อน" /></Pill>)}
        </div>

        {!known && state.step === 'idle' && (
          <ol className="grid gap-2">
            {FIRST_TIME.map((step, i) => (
              <li key={step.th} className="flex items-center gap-3">
                <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-full bg-brand-soft font-bold text-brand">{i + 1}</span>
                <span className="items-start"><Tr th={step.th} /></span>
              </li>
            ))}
          </ol>
        )}

        {state.step === 'printing' && (
          <div role="progressbar" aria-label={t('พิมพ์ตรงทางบลูทูธ')} aria-valuenow={state.percent} aria-valuemin={0} aria-valuemax={100} className="h-2.5 overflow-hidden rounded-full bg-info-soft">
            <div className="h-full rounded-full bg-info motion-safe:transition-[width] motion-safe:duration-700 motion-safe:ease-linear" style={{ width: `${state.percent}%` }} />
          </div>
        )}

        {!busy && (
          <button type="button" disabled={waiting || known && !picture} onClick={() => void run(known && picture ? picture.blob : null)}
            className="inline-flex min-h-14 w-full items-center justify-center gap-2 rounded-xl bg-brand px-5 text-lg font-semibold text-white hover:bg-brand-700 disabled:opacity-50">
            {known ? <IconPrinter className="size-6 shrink-0" /> : <IconBluetooth className="size-6 shrink-0" />}
            {!known ? <Tr th="เชื่อมต่อเครื่องพิมพ์" /> : !picture ? <Tr th="กำลังสร้างสติกเกอร์…" /> : state.step === 'done' ? <Tr th="พิมพ์อีกใบ" /> : <Tr th="พิมพ์สติกเกอร์" />}
          </button>
        )}

        {known && !busy && (
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-line pt-4">
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 max-sm:w-full">
              <span className="text-muted"><Tr th="ความเข้ม" /></span>
              <ViewSwitch label={t('ความเข้ม')} value={darkness} onChange={next => { setDarkness(next); write(DARK_KEY, next) }}
                options={[['light', t('อ่อน')], ['normal', t('ปกติ')], ['dark', t('เข้ม')]]} />
            </div>
            <button type="button" onClick={forget} className="min-h-12 rounded-xl px-3 font-semibold text-brand hover:bg-brand-soft max-sm:w-full"><Tr th="เปลี่ยนเครื่องพิมพ์" /></button>
          </div>
        )}
      </div>
    </Card>
  )
}
