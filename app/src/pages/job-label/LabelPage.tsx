
import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { Card, ViewSwitch } from '../../components/ui'
import { IconClipboard, IconImage } from '../../components/icons'
import { dueDate, thaiError, type JobRow } from '../../data/live'
import { isJobId } from '../../data/useFactoryData'
import { signMockups } from '../../data/mockups'
import { supabase } from '../../lib/supabase'
import { qrMatrix, qrSvgPath } from './qr'
import { sampleText } from './sampleText'
import { printWhenFontsReady } from '../../lib/printFonts'
import { qtyText } from '../../data/cutCount'
import { claimStations, SYMPTOM_NAME, toJobClaim } from '../../data/claims'
import { DirectPrint } from './DirectPrint'
import { LARGE_STICKER, renderSticker, shareSticker, STICKER, stickerFileName } from './sticker'
import { useT } from '../../i18n/lang'
import { Tr } from '../../i18n/Tr'
import './label.css'

type LabelJob = Pick<JobRow, 'id' | 'confirmation_no' | 'customer_name' | 'job_name' | 'product_type_code' |
  'qty' | 'count_after_cut' | 'cut_counted_at' | 'unit' | 'due_date' | 'route_code' | 'needs_sample' | 'develop' | 'sample_round' | 'phase' | 'mockup_path' | 'claim'>
type Station = { seq: number; station_code: string }
type Label = {
  job: LabelJob
  product: string
  route: string
  stations: (Station & { name: string })[]
  qr: { size: number; path: string }
  mockupUrl?: string | undefined
}
type LoadState =
  | { status: 'loading' }
  | { status: 'missing' }
  | { status: 'error'; message: string }
  | { status: 'ready'; label: Label }

const day = new Intl.DateTimeFormat('th-TH-u-ca-buddhist', { dateStyle: 'medium', timeZone: 'Asia/Bangkok' })
const shortDay = new Intl.DateTimeFormat('th-TH-u-ca-buddhist', { day: 'numeric', month: 'short', year: '2-digit', timeZone: 'Asia/Bangkok' })
const quantity = new Intl.NumberFormat('th-TH')
const columns = 'id, confirmation_no, customer_name, job_name, product_type_code, qty, count_after_cut, cut_counted_at, unit, due_date, route_code, needs_sample, develop, sample_round, phase, mockup_path, claim'

async function loadLabel(jobId: string, signal: AbortSignal): Promise<Label | null> {
  if (!supabase) throw new Error('ยังไม่ได้ตั้งค่า Supabase')
  const { data, error } = await supabase.from('job_live').select(columns).eq('id', jobId).abortSignal(signal).maybeSingle()
  if (error) throw new Error(error.message)
  if (!data) return null
  const job = data as LabelJob
  const [product, route, steps] = await Promise.all([
    supabase.from('product_types').select('name').eq('code', job.product_type_code).abortSignal(signal).maybeSingle(),
    supabase.from('routes').select('name').eq('code', job.route_code).abortSignal(signal).maybeSingle(),
    supabase.from('route_stations').select('seq, station_code').eq('route_code', job.route_code).order('seq').abortSignal(signal),
  ])
  const failed = [product, route, steps].find(result => result.error)
  if (failed?.error) throw new Error(failed.error.message)

  const rows = (steps.data ?? []) as Station[]
  const names = new Map<string, string>()
  if (rows.length > 0) {
    const result = await supabase.from('stations').select('code, name').in('code', rows.map(row => row.station_code)).abortSignal(signal)
    if (result.error) throw new Error(result.error.message)
    for (const row of result.data) names.set(row.code, row.name)
  }
  // ขอลิงก์รูปไม่ได้ = พิมพ์ใบได้โดยไม่มีรูป
  const mockupUrl = job.mockup_path ? (await signMockups([job.mockup_path])).get(job.mockup_path) : undefined
  const matrix = qrMatrix('https://pp142.pages.dev/#/board?job=' + encodeURIComponent(job.id))
  return {
    job,
    product: product.data?.name ?? job.product_type_code,
    route: route.data?.name ?? job.route_code,
    stations: rows.map(row => ({ ...row, name: names.get(row.station_code) ?? row.station_code })),
    qr: { size: matrix.length + 8, path: qrSvgPath(matrix) },
    mockupUrl,
  }
}

const labelQty = (job: LabelJob) => job.count_after_cut && !job.cut_counted_at ? qtyText({ qty: job.qty, unit: job.unit, countPending: true }) : `${quantity.format(job.qty)} ${job.unit}`

type LabelSize = 'a5' | 'sticker' | 'large'
const SIZE_KEY = 'pp142.label.size'

function savedSize(): LabelSize {
  try { const v = localStorage.getItem(SIZE_KEY); return v === 'sticker' || v === 'large' ? v : 'a5' } catch { return 'a5' }
}

const SIZE_NOTE: Record<LabelSize, string> = {
  a5: 'กระดาษ A5 มีช่องเซ็นรับงานทุกสถานี',
  sticker: 'สติกเกอร์เล็ก สำหรับเครื่องพิมพ์พกพา',
  large: 'สติกเกอร์ใหญ่ สำหรับเครื่อง Xprinter XP-420B',
}

const percent = (part: number, whole: number) => `${part / whole * 100}%`
const MOCKUP_PLACE = {
  position: 'absolute', objectFit: 'contain',
  left: percent(LARGE_STICKER.mockup.x, LARGE_STICKER.width), top: percent(LARGE_STICKER.mockup.y, LARGE_STICKER.height),
  width: percent(LARGE_STICKER.mockup.width, LARGE_STICKER.width), height: percent(LARGE_STICKER.mockup.height, LARGE_STICKER.height),
} as const

type StickerState = { status: 'loading' } | { status: 'error'; message: string } | { status: 'ready'; url: string; blob: Blob }

function useSticker(label: Label | null, spec: typeof STICKER | typeof LARGE_STICKER, mockup: boolean): StickerState {
  const [state, setState] = useState<StickerState>({ status: 'loading' })
  useEffect(() => {
    if (!label) return
    let live = true
    let url = ''
    const { job, product, stations, qr } = label
    const claim = toJobClaim(job.claim)
    const steps = claimStations(claim, stations.map(s => s.station_code))
    renderSticker({
      no: job.confirmation_no, customer: job.customer_name, jobName: job.job_name || product, qty: labelQty(job),
      due: `ส่ง ${shortDay.format(dueDate(job.due_date))}`, claim: !!claim, mockup,
      stations: stations.filter(s => steps.includes(s.station_code)).map(s => s.name),
    }, qr, spec).then(blob => {
      if (!live) return
      url = URL.createObjectURL(blob)
      setState({ status: 'ready', url, blob })
    }).catch((e: unknown) => {
      if (live) setState({ status: 'error', message: e instanceof Error ? e.message : 'สร้างรูปสติกเกอร์ไม่สำเร็จ โหลดหน้าใหม่แล้วลองอีกครั้ง' })
    })
    return () => { live = false; if (url) URL.revokeObjectURL(url) }
  }, [label, spec, mockup])
  return state
}

function LabelSheet({ label, printedOn }: { label: Label; printedOn: string }) {
  const { job, product, route, stations, qr, mockupUrl } = label
  const claim = toJobClaim(job.claim)
  const steps = claimStations(claim, stations.map(s => s.station_code))
  return (
    <article className="job-label-sheet">
      <header className={`job-label-heading${mockupUrl ? ' has-mockup' : ''}`}>
        <div className="min-w-0">
          <p>{claim ? 'ใบปะงาน · งานเคลม' : 'ใบปะงาน'}</p>
          <h1>{job.confirmation_no}</h1>
        </div>
        {mockupUrl && <img className="job-label-mockup" src={mockupUrl} alt={`รูปม็อคอัพงาน ${job.confirmation_no}`} />}
        <svg className="job-label-qr" viewBox={'0 0 ' + qr.size + ' ' + qr.size}
          role="img" aria-label="QR เปิดรายละเอียดงาน" shapeRendering="crispEdges">
          <rect width={qr.size} height={qr.size} fill="white" />
          <path d={qr.path} fill="currentColor" />
        </svg>
      </header>
      <dl className="job-label-details">
        <div><dt>ลูกค้า</dt><dd>{job.customer_name}</dd></div>
        <div><dt>ชื่องาน</dt><dd>{job.job_name || '—'}</dd></div>
        <div><dt>สินค้า</dt><dd>{product}</dd></div>
        <div><dt>จำนวน</dt><dd>{labelQty(job)}</dd></div>
        <div><dt>กำหนดส่ง</dt><dd>{day.format(dueDate(job.due_date))}</dd></div>
        <div><dt>เส้นทาง</dt><dd>{route}</dd></div>
        <div><dt>ตัวอย่าง</dt><dd>{sampleText(job)}</dd></div>
        <div><dt>วันที่พิมพ์ใบ</dt><dd>{printedOn}</dd></div>
        {claim && <div><dt>งานเดิม</dt><dd>{claim.jobNo}</dd></div>}
        {claim && <div><dt>{claim.decision === 'remake' ? 'ผลิตใหม่ ของเดิมเสีย' : 'ต้องแก้'}</dt><dd>{[claim.symptoms.map(s => SYMPTOM_NAME[s]).join(' · '), claim.finding || claim.detail, claim.sizes && `ไซซ์ ${claim.sizes}`].filter(Boolean).join(' · ')}</dd></div>}
      </dl>
      <table className="job-label-stations" aria-label="ลำดับสถานี">
        <thead><tr>
          <th scope="col">สถานี</th>
          <th scope="col">วันที่</th>
          <th scope="col">ผู้รับ</th>
          <th scope="col">ลายเซ็น</th>
        </tr></thead>
        <tbody>
          {stations.filter(s => steps.includes(s.station_code)).map(({ seq, name }, i) => (
            <tr key={seq}><th scope="row">{i + 1}. {name}</th><td /><td /><td /></tr>
          ))}
          {stations.length === 0 && <tr><td colSpan={4}>ยังไม่ได้กำหนดสถานี</td></tr>}
        </tbody>
      </table>
    </article>
  )
}

export default function LabelPage({ jobId }: { jobId: string }) {
  const [state, setState] = useState<LoadState>(() => ({ status: isJobId(jobId) ? 'loading' : 'missing' }))
  const t = useT()
  const [size, setSize] = useState<LabelSize>(savedSize)
  const label = state.status === 'ready' ? state.label : null
  const [mockupBroken, setMockupBroken] = useState(false)
  const mockupUrl = mockupBroken ? undefined : label?.mockupUrl
  const [largeOpened, setLargeOpened] = useState(size === 'large')
  const small = useSticker(label, STICKER, false)
  const large = useSticker(largeOpened ? label : null, LARGE_STICKER, !!mockupUrl)
  const sticker = size === 'large' ? large : small
  const [printedOn, setPrintedOn] = useState(() => day.format(new Date()))
  useEffect(() => {
    if (!isJobId(jobId)) return
    const controller = new AbortController()
    void loadLabel(jobId.toLowerCase(), controller.signal).then(label => {
      if (!controller.signal.aborted) setState(label ? { status: 'ready', label } : { status: 'missing' })
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) {
        setState({ status: 'error', message: thaiError(error instanceof Error ? error.message : undefined) })
      }
    })
    return () => controller.abort()
  }, [jobId])

  if (state.status !== 'ready') {
    return (
      <div className="mx-auto max-w-xl p-4 sm:p-6">
        <Card className="p-5">
          <h1 className="mb-2 text-xl font-bold">ใบปะงาน</h1>
          {state.status === 'loading' && <p role="status" className="text-muted">กำลังโหลดใบปะงาน…</p>}
          {state.status === 'missing' && <p role="alert" className="text-danger">ไม่พบงานนี้</p>}
          {state.status === 'error' && <p role="alert" className="text-danger">โหลดใบปะงานไม่สำเร็จ · {state.message}</p>}
        </Card>
      </div>
    )
  }

  const pickSize = (next: LabelSize) => {
    setSize(next)
    if (next === 'large') setLargeOpened(true)
    try { localStorage.setItem(SIZE_KEY, next) } catch { /* จำขนาดไม่ได้ก็พิมพ์ได้ */ }
  }
  const print = () => {
    setPrintedOn(day.format(new Date()))
    // ให้ React อัปเดตวันที่บนใบก่อนเปิดกล่องพิมพ์
    requestAnimationFrame(() => void printWhenFontsReady())
  }
  const { job } = state.label
  const picture = sticker.status === 'ready' ? sticker : null
  const sheet = size === 'a5' ? <LabelSheet label={state.label} printedOn={printedOn} />
    : picture && (
      <div className="job-sticker-frame" data-size={size}>
        <img className="job-sticker" src={picture.url} alt={`สติกเกอร์งาน ${job.confirmation_no} · ${job.customer_name} · ${labelQty(job)}`} />
        {size === 'large' && mockupUrl && <img src={mockupUrl} alt="" onError={() => setMockupBroken(true)} style={MOCKUP_PLACE} />}
      </div>
    )
  return (
    <div className="mx-auto grid max-w-[680px] grid-cols-[minmax(0,1fr)] gap-3 p-4 sm:p-6">
      <ViewSwitch label={t('ขนาดใบปะงาน')} value={size} onChange={pickSize}
        options={[['a5', 'A5'], ['sticker', t('50 × 70 มม.')], ['large', t('95 × 145 มม.')]]} />
      <p className="text-muted"><Tr th={SIZE_NOTE[size]} /></p>
      {size === 'sticker' && <DirectPrint key={job.id} picture={picture} />}
      <div className="flex flex-wrap justify-end gap-2">
        {size === 'sticker' && (
          <button type="button" disabled={!picture} onClick={() => { if (picture) void shareSticker(picture.blob, stickerFileName(job.confirmation_no)) }}
            className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl border border-line px-5 font-semibold text-brand hover:bg-brand-soft disabled:opacity-50 max-sm:w-full">
            <IconImage className="size-5 shrink-0" /><Tr th="ส่งรูปเข้าแอปเครื่องพิมพ์" />
          </button>
        )}
        <button type="button" disabled={size !== 'a5' && !picture} onClick={print}
          className={`inline-flex min-h-12 items-center justify-center gap-2 rounded-xl px-5 font-semibold disabled:opacity-50 max-sm:w-full ${size === 'sticker' ? 'border border-line text-brand hover:bg-brand-soft' : 'bg-brand text-white hover:bg-brand-700'}`}>
          <IconClipboard className="size-5 shrink-0" />{size === 'a5' ? <Tr th="พิมพ์" /> : <Tr th="พิมพ์จากคอม" />}
        </button>
      </div>
      {size === 'sticker' && (
        <p className="text-muted"><Tr th="ถ้าพิมพ์ตรงไม่ได้: กดส่งรูป แล้วเลือกแอปของเครื่องพิมพ์ หรือบันทึกรูปแล้วเปิดในแอป" /></p>
      )}
      {size === 'large' && <p className="text-muted"><Tr th="หน้าต่างพิมพ์: เลือก Xprinter XP-420B · กระดาษ USER · ระยะขอบ ไม่มี · ขนาด 100%" /></p>}
      {size !== 'a5' && sticker.status === 'loading' && <p role="status" className="text-muted"><Tr th="กำลังสร้างสติกเกอร์…" /></p>}
      {size !== 'a5' && sticker.status === 'error' && <p role="alert" className="text-danger">{sticker.message}</p>}
      {sheet && <Card className={size === 'a5' ? '' : 'grid place-items-center p-4'}>{sheet}</Card>}
      {sheet && createPortal(<div className="job-label-print" data-size={size}>{sheet}</div>, document.body)}
    </div>
  )
}
