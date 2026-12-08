import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { canCancelDevelop, canOpenProductionFromDevelop, canOrderDevelop, canWorkDevelop, type EmployeeRole } from '../../auth/access'
import { Dialog, dangerBtn, fieldClass, okBtn, primaryBtn, secondaryBtn } from '../../components/Dialog'
import {
  IconAlert, IconCheck, IconChevronLeft, IconClipboard, IconPencil, IconPlay, IconPlus, IconPrinter, IconSparkles, IconX,
} from '../../components/icons'
import { Card, Pill, ViewSwitch } from '../../components/ui'
import { TONE } from '../../components/tone'
import { rpc } from '../../data/useFactoryData'
import { INBOX_KEY } from '../../data/confirmationDrafts'
import { openFormWindow } from '../../lib/install'
import {
  bangkokDay, developSeed, dueTone, EVENT_LABEL, hasPatternTask, isMultiPart, lineDrafts, lineJobState, lineLeftText, lineProblems, lineRequests, lineRoutes, lineText,
  MAX_SAMPLE_QTY, outputsText, partHeading, partTasks, prodLine, productLabel, productsText, purposeText, RESULT, sizeLine, sortOrders, STATUS, thaiDate, unitFor, URGENCY,
  type DevelopEvent, type DevelopItem, type DevelopPart, type DevelopOrder, type DevelopProduct, type DevelopResult, type LineDraft, type LineJob,
} from '../../data/develop'
import { ROUTES, STATION_NAME } from '../../proto/model'
import { DevelopForm } from './DevelopForm'
import { PhotoPicker, PhotoStrip } from './DevelopPhotos'
import { loadEvents, uploadDevelopPhotos, useDevelop, useLineJobs } from './useDevelop'
import { DateInput } from '../../components/DateTimeInput'

type Tab = 'todo' | 'done' | 'cancelled'
type Form = ({ kind: 'new'; copy: DevelopOrder | null } | { kind: 'edit'; order: DevelopOrder }) & { at: string }
type Notice = { ok: boolean; text: string } | null
type PageNotice = { ok: boolean; text: string; at: string }

const stamp = (iso: string | null) => (iso ? new Date(iso).toLocaleString('th-TH', { timeZone: 'Asia/Bangkok', day: 'numeric', month: 'short', year: '2-digit', hour: '2-digit', minute: '2-digit' }) : '')
const toTop = () => requestAnimationFrame(() => document.querySelector('main')?.scrollTo(0, 0))
const go = (id: number | null) => { window.location.hash = id === null ? '#/develop' : `#/develop?id=${id}`; toTop() }

export default function DevelopPage({ role, userId, openId }: { role: EmployeeRole; userId: string; openId: string }) {
  const { state, refresh } = useDevelop()
  const viewId = Number(openId) > 0 ? Number(openId) : null
  const [openForm, setForm] = useState<Form | null>(null)
  // ฟอร์มผูกกับลิงก์ที่เปิดอยู่ตอนกด · กดลิงก์อื่น (เช่น จากกล่องจดหมาย) แล้วฟอร์มปิดเอง
  const form = openForm?.at === openId ? openForm : null
  const [tab, setTab] = useState<Tab>('todo')
  const [pageNotice, setNotice] = useState<PageNotice | null>(null)
  const notice: Notice = pageNotice?.at === openId ? pageNotice : null

  if (state.status === 'loading') return <main className="p-5"><p role="status" className="text-muted">กำลังโหลดงาน R&D…</p></main>
  if (state.status === 'error') {
    return (
      <main className="mx-auto grid max-w-3xl gap-3 p-4 sm:p-6">
        <p role="alert" className="flex items-center gap-2 rounded-xl bg-danger-soft px-3 py-2 font-medium text-danger"><IconAlert className="size-5 shrink-0" />{state.message}</p>
        <button type="button" className={`${primaryBtn} justify-self-start`} onClick={() => void refresh()}>ลองอีกครั้ง</button>
      </main>
    )
  }
  const { data } = state
  const today = bangkokDay(state.loadedAt)
  const nameOf = (id: string | null) => (id ? data.names.get(id) ?? 'ไม่ทราบชื่อ' : '')

  if (form) {
    return (
      <DevelopForm products={data.products} base={form.kind === 'edit' ? form.order : null} copyFrom={form.kind === 'new' ? form.copy : null} today={today}
        onCancel={() => { setForm(null); toTop() }}
        onSaved={(id, created) => {
          setNotice({ ok: true, text: created ? 'สั่งงานแล้ว · ฝ่ายผลิตได้รับแจ้งในกล่องจดหมาย' : 'บันทึกการแก้แล้ว', at: String(id) })
          setForm(null)
          void refresh()
          go(id)
        }} />
    )
  }

  if (viewId) {
    const order = data.orders.find(o => o.id === viewId)
    if (!order) {
      return (
        <main className="mx-auto grid max-w-3xl gap-3 p-4 sm:p-6">
          <p role="alert" className="rounded-xl bg-warn-soft px-3 py-2 font-medium text-warn">ไม่พบใบสั่งงานนี้ (อาจเก่าเกิน 300 ใบล่าสุด หรือลิงก์ผิด)</p>
          <button type="button" className={`${secondaryBtn} justify-self-start`} onClick={() => go(null)}>กลับไปรายการ</button>
        </main>
      )
    }
    return (
      <OrderView key={order.id} order={order} role={role} userId={userId} today={today} products={data.products} nameOf={nameOf} notice={notice}
        onBack={() => { setNotice(null); go(null) }}
        onEdit={() => { setForm({ kind: 'edit', order, at: openId }); toTop() }}
        onCopy={() => { setForm({ kind: 'new', copy: order, at: openId }); toTop() }}
        onDone={async text => { setNotice({ ok: true, text, at: openId }); toTop(); await refresh() }} />
    )
  }

  const counts = { todo: 0, done: 0, cancelled: 0 }
  for (const o of data.orders) counts[o.status === 'done' ? 'done' : o.status === 'cancelled' ? 'cancelled' : 'todo']++
  const shown = sortOrders(data.orders.filter(o => (tab === 'todo' ? o.status === 'open' || o.status === 'doing' : o.status === tab)))
  return (
    <div className="mx-auto grid w-full max-w-5xl gap-4 p-4 sm:p-6">
      <div className="flex flex-wrap items-center gap-3">
        <span className="grid size-12 shrink-0 place-items-center rounded-2xl bg-brand-soft text-brand"><IconSparkles className="size-7" /></span>
        <div className="min-w-0 flex-1">
          <h1 className="text-xl font-bold text-ink sm:text-2xl">งาน R&amp;D</h1>
          <p className="text-sm text-muted">ใบสั่งงาน R&amp;D ภายใน · ไม่ส่งลูกค้า</p>
        </div>
        {canOrderDevelop(role) && (
          <button type="button" className={primaryBtn} onClick={() => { setForm({ kind: 'new', copy: null, at: openId }); toTop() }}>
            <IconPlus className="size-5" />สั่งงานใหม่
          </button>
        )}
      </div>
      {notice && <NoticeBar notice={notice} />}
      <ViewSwitch label="สถานะใบสั่งงาน" value={tab} onChange={setTab} options={[
        ['todo', `ต้องทำ (${counts.todo})`], ['done', `เสร็จแล้ว (${counts.done})`], ['cancelled', `ยกเลิก (${counts.cancelled})`],
      ]} />
      {shown.length === 0 ? (
        <Card className="grid justify-items-center gap-3 p-8 text-center">
          <IconSparkles className="size-10 text-muted" />
          <p className="text-lg font-semibold">{tab === 'todo' ? 'ไม่มีงาน R&D ค้าง' : tab === 'done' ? 'ยังไม่มีงานที่เสร็จ' : 'ไม่มีใบที่ยกเลิก'}</p>
          {tab === 'todo' && canOrderDevelop(role) && <p className="text-muted">กด "สั่งงานใหม่" เพื่อส่งงานให้ฝ่ายผลิต</p>}
        </Card>
      ) : (
        <ul className="grid gap-3 md:grid-cols-2">
          {shown.map(o => <li key={o.id}><OrderCard order={o} today={today} nameOf={nameOf} onOpen={() => { setNotice(null); go(o.id) }} /></li>)}
        </ul>
      )}
    </div>
  )
}

function NoticeBar({ notice }: { notice: NonNullable<Notice> }) {
  return (
    <p role={notice.ok ? 'status' : 'alert'} className={`flex items-center gap-2 rounded-xl px-3 py-2 font-medium print:hidden ${notice.ok ? 'bg-ok-soft text-ok' : 'bg-danger-soft text-danger'}`}>
      {notice.ok ? <IconCheck className="size-5 shrink-0" /> : <IconAlert className="size-5 shrink-0" />}{notice.text}
    </p>
  )
}

const statusEdge: Record<DevelopOrder['status'], string> = { open: 'border-l-warn', doing: 'border-l-info', done: 'border-l-ok', cancelled: 'border-l-line' }

function OrderCard({ order: o, today, nameOf, onOpen }: { order: DevelopOrder; today: string; nameOf: (id: string | null) => string; onOpen: () => void }) {
  const due = dueTone(o, today)
  const tasks = [...new Set(o.spec.items.flatMap(i => i.parts.flatMap(p => partTasks(p).split(', ').filter(Boolean))))]
  return (
    <button type="button" onClick={onOpen} className={`grid h-full w-full gap-2 rounded-2xl border border-line border-l-4 bg-card p-4 text-left shadow-card hover:border-brand ${statusEdge[o.status]}`}>
      <span className="flex flex-wrap items-center gap-2">
        <span className="font-bold text-brand">{o.doc_no}</span>
        <Pill tone={STATUS[o.status].tone} dot>{STATUS[o.status].label}</Pill>
        {o.urgency !== 'normal' && o.status !== 'done' && o.status !== 'cancelled' && <Pill tone={URGENCY[o.urgency].tone}>{URGENCY[o.urgency].label}</Pill>}
        {o.result && <Pill tone={RESULT[o.result].tone}>{RESULT[o.result].label}</Pill>}
      </span>
      <span className="text-lg font-semibold [overflow-wrap:anywhere]">{productsText(o.spec) || '—'}</span>
      {tasks.length > 0 && <span className="text-muted [overflow-wrap:anywhere]">{tasks.slice(0, 4).join(' · ')}{tasks.length > 4 ? ` · อีก ${tasks.length - 4} อย่าง` : ''}</span>}
      <span className="flex flex-wrap gap-x-3 gap-y-1 text-sm">
        {due && <span className={`font-semibold ${TONE[due.tone].text}`}>{due.text}</span>}
        <span className="text-muted">สั่งโดย {nameOf(o.created_by) || '—'} · {thaiDate(o.created_at.slice(0, 10)) || stamp(o.created_at)}</span>
        {o.status === 'doing' && <span className="text-info">ผู้รับงาน {nameOf(o.taken_by)}</span>}
      </span>
    </button>
  )
}

type Cell = { label: string; value: ReactNode; wide?: boolean }
const isEmpty = (v: ReactNode) => v === '' || v === null || v === undefined || v === false

const partCells = (p: DevelopPart, it: DevelopItem, products: readonly DevelopProduct[], sample: string): Cell[] => [
  { label: 'งานที่ต้องทำ', value: partTasks(p), wide: true },
  { label: 'ไซซ์', value: hasPatternTask(p) ? sizeLine(p) : '', wide: true },
  { label: 'ข้อมูลตั้งต้น', value: p.sources.join(', ') },
  { label: 'ผ้า / วัสดุ', value: p.material },
  { label: 'จำนวนตัวอย่าง', value: sample },
  { label: 'สเปกผลิต', value: prodLine(p, it, products), wide: true },
  { label: 'โจทย์', value: p.detail, wide: true },
]

const SHARED_LABELS = new Set(['งานที่ต้องทำ', 'ไซซ์', 'ข้อมูลตั้งต้น', 'ผ้า / วัสดุ'])
function setCells(it: DevelopItem, products: readonly DevelopProduct[]): { common: Cell[]; parts: Cell[][] } {
  const per = it.parts.map(p => partCells(p, it, products, ''))
  const shared = new Set([...SHARED_LABELS].filter(label => {
    const values = per.map(cells => cells.find(c => c.label === label)?.value)
    return per.length > 1 && typeof values[0] === 'string' && values[0] !== '' && values.every(v => v === values[0])
  }))
  return { common: per[0].filter(c => shared.has(c.label)), parts: per.map(cells => cells.filter(c => !shared.has(c.label))) }
}

// ช่องครึ่งที่ไม่มีคู่ขยายเต็มแถว ตารางในใบพิมพ์จึงไม่มีช่องโหว่
function spans(cells: readonly Cell[]): (Cell & { wide: boolean })[] {
  const shown = cells.filter(c => !isEmpty(c.value))
  const out: (Cell & { wide: boolean })[] = []
  let col = 0
  shown.forEach((c, i) => {
    const wide = Boolean(c.wide) || (col === 0 && (i + 1 === shown.length || Boolean(shown[i + 1].wide)))
    out.push({ ...c, wide })
    col = wide ? 0 : 1 - col
  })
  return out
}

function Rows({ cells }: { cells: readonly Cell[] }) {
  return (
    <dl className="grid gap-2 print:grid-cols-2 print:gap-0 print:border-t print:border-l print:border-ink/30">
      {spans(cells).map(c => (
        <div key={c.label} className={`grid gap-1 sm:grid-cols-[10rem_1fr] sm:gap-3 print:grid-cols-[7rem_1fr] print:gap-0 print:border-r print:border-b print:border-ink/30 ${c.wide ? 'print:col-span-2' : ''}`}>
          <dt className="text-muted print:border-r print:border-ink/30 print:px-1.5">{c.label}</dt>
          <dd className="min-w-0 [overflow-wrap:anywhere] whitespace-pre-line print:px-1.5">{c.value}</dd>
        </div>
      ))}
    </dl>
  )
}

function OrderView({ order: o, role, userId, today, products, nameOf, notice, onBack, onEdit, onCopy, onDone }: {
  order: DevelopOrder; role: EmployeeRole; userId: string; today: string; products: readonly DevelopProduct[]; nameOf: (id: string | null) => string; notice: Notice
  onBack: () => void; onEdit: () => void; onCopy: () => void; onDone: (text: string) => Promise<void>
}) {
  const [events, setEvents] = useState<DevelopEvent[] | null>(null)
  const [dialog, setDialog] = useState<'take' | 'finish' | 'cancel' | null>(null)
  const [copied, setCopied] = useState(false)
  const stampKey = `${o.status}|${o.updated_at}|${o.finished_at ?? ''}`
  useEffect(() => {
    let alive = true
    loadEvents(o.id).then(e => { if (alive) setEvents(e) }, () => { if (alive) setEvents([]) })
    return () => { alive = false }
  }, [o.id, stampKey])
  const active = o.status === 'open' || o.status === 'doing'
  const lineJobs = useLineJobs(o.id, stampKey)
  const lineLeft = Array.isArray(lineJobs) ? lineLeftText(lineJobs) : ''
  const mine = o.created_by === userId
  const due = dueTone(o, today)
  const s = o.spec
  const text = useMemo(() => lineText(o, nameOf(o.created_by), products), [o, nameOf, products])

  async function copy() {
    try { await navigator.clipboard.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 2500) }
    catch { window.prompt('คัดลอกข้อความนี้', text) }
  }

  return (
    <div className="print-flow print-doc mx-auto grid w-full max-w-3xl gap-4 p-4 sm:p-6 print:max-w-none print:gap-1.5 print:p-0 print:text-sm print:leading-[1.35] print:[page:develop]">
      <button type="button" className={`${secondaryBtn} justify-self-start print:hidden`} onClick={onBack}><IconChevronLeft className="size-5" />รายการงาน R&amp;D</button>
      {notice && <NoticeBar notice={notice} />}

      <div className="hidden items-end justify-between gap-4 border-b-2 border-ink pb-1 print:flex">
        <div>
          <p className="text-xl font-bold leading-tight">ใบสั่งงาน R&amp;D</p>
          <p className="text-xs">ภาพพิมพ์ 142 · ใช้ภายใน ไม่ส่งลูกค้า</p>
        </div>
        <div className="text-right">
          <p>เลขที่ <b className="text-base">{o.doc_no}</b></p>
          <p className="text-xs">สถานะ: {STATUS[o.status].label} · ความด่วน: <b>{URGENCY[o.urgency].label}</b></p>
        </div>
      </div>
      <header className="flex flex-wrap items-start gap-3 print:hidden">
        <div className="min-w-0 flex-1">
          <p className="text-sm text-muted">ใบสั่งงาน R&amp;D · ใช้ภายใน ไม่ส่งลูกค้า</p>
          <h1 className="text-2xl font-bold text-brand">{o.doc_no}</h1>
        </div>
        <div className="flex flex-wrap gap-2">
          <Pill tone={STATUS[o.status].tone} dot>{STATUS[o.status].label}</Pill>
          <Pill tone={URGENCY[o.urgency].tone}>{URGENCY[o.urgency].label}</Pill>
        </div>
      </header>

      <div className="flex flex-wrap gap-2 print:hidden">
        {o.status === 'open' && canWorkDevelop(role) && <button type="button" className={primaryBtn} onClick={() => setDialog('take')}><IconPlay className="size-5" />รับงาน</button>}
        {o.status === 'doing' && canWorkDevelop(role) && (
          <button type="button" className={okBtn} disabled={!!lineLeft} aria-describedby={lineLeft ? 'finish-blocked' : undefined} onClick={() => setDialog('finish')}>
            <IconCheck className="size-5" />บันทึกผล
          </button>
        )}
        {active && canOrderDevelop(role) && <button type="button" className={secondaryBtn} onClick={onEdit}><IconPencil className="size-5" />แก้ใบ</button>}
        <button type="button" className={secondaryBtn} onClick={() => window.print()}><IconPrinter className="size-5" />พิมพ์ / PDF</button>
        <button type="button" className={secondaryBtn} onClick={() => void copy()}><IconClipboard className="size-5" />{copied ? 'คัดลอกแล้ว' : 'สรุปส่งไลน์'}</button>
        {canOrderDevelop(role) && <button type="button" className={secondaryBtn} onClick={onCopy}><IconPlus className="size-5" />สั่งงานต่อจากใบนี้</button>}
        {active && canCancelDevelop(role, mine) && <button type="button" className={dangerBtn} onClick={() => setDialog('cancel')}><IconX className="size-5" />ยกเลิกใบ</button>}
      </div>
      {o.status === 'open' && !canWorkDevelop(role) && <p className="text-muted print:hidden">รอฝ่ายผลิตกด "รับงาน"</p>}
      {o.status === 'doing' && canWorkDevelop(role) && lineLeft && (
        <p id="finish-blocked" className="text-warn print:hidden">บันทึกผลได้เมื่อตัวอย่างเดินไลน์ครบ · ยังอยู่ในไลน์: {lineLeft}</p>
      )}
      <LineJobs jobs={lineJobs} />

      <Card className="p-4 sm:p-5 print:rounded-none print:border-0 print:p-0 print:shadow-none">
        <Rows cells={[
          { label: 'สั่งโดย', value: `${nameOf(o.created_by) || '—'} · ${stamp(o.created_at)}` },
          { label: 'วันที่ต้องการ', value: due ? <span className={`font-semibold ${TONE[due.tone].text}`}>{due.text}</span> : 'ไม่ระบุ' },
          { label: 'ทำเพื่อ', value: purposeText(s) },
          { label: 'อ้างอิง', value: s.ref },
          { label: 'ผู้รับงาน', value: o.taken_by ? `${nameOf(o.taken_by)} · ${stamp(o.taken_at)}` : '' },
        ]} />
      </Card>

      <section className="grid gap-3 print:gap-1.5">
        <h2 className="text-lg font-bold print:mt-1 print:text-sm">รายการงาน ({s.items.length})</h2>
        {s.items.map((it, i) => {
          const multi = isMultiPart(it)
          const sample = it.qty ? `${it.qty.toLocaleString('th-TH')} ${unitFor(it, products)}` : ''
          const only = it.parts[0]
          return (
            <Card key={i} className={`border-l-4 border-l-brand p-4 sm:p-5 print:rounded-none print:border-0 print:p-0 print:shadow-none ${multi ? '' : 'print:break-inside-avoid'}`}>
              <h3 className="mb-2 text-lg font-bold print:mb-0 print:break-after-avoid print:border print:border-b-0 print:border-ink/30 print:bg-paper print:px-1.5 print:text-sm [overflow-wrap:anywhere]">
                {i + 1}. {productLabel(it)}
                {!multi && only?.style && <span className="font-normal text-muted"> · {only.style}</span>}
                {multi && sample && <span className="font-normal text-muted"> · ตัวอย่าง {sample}</span>}
              </h3>
              {multi ? (() => {
                const { common, parts } = setCells(it, products)
                return (
                  <div className="grid gap-3 print:gap-0">
                    {common.length > 0 && <Rows cells={common} />}
                    {it.parts.map((p, j) => (
                      <div key={j} className="grid gap-2 print:gap-0 print:break-inside-avoid">
                        <h4 className="font-bold text-brand print:border print:border-b-0 print:border-ink/30 print:px-1.5 print:text-ink [overflow-wrap:anywhere]">{i + 1}.{j + 1} {partHeading(p, j)}</h4>
                        <Rows cells={parts[j]} />
                      </div>
                    ))}
                  </div>
                )
              })() : only && <Rows cells={partCells(only, it, products, sample)} />}
            </Card>
          )
        })}
      </section>

      {o.photos.length > 0 && (
        <Card className="grid gap-3 p-4 sm:p-5 print:break-inside-avoid print:grid-cols-[7rem_1fr] print:gap-2 print:border-0 print:p-0 print:shadow-none">
          <h2 className="text-lg font-bold print:text-sm print:font-normal print:text-muted">รูปอ้างอิง</h2>
          <PhotoStrip paths={o.photos} label="รูปอ้างอิง" />
        </Card>
      )}

      {(outputsText(s) || s.files_at || s.notes) && (
        <Card className="p-4 sm:p-5 print:rounded-none print:border-0 print:p-0 print:shadow-none">
          <h2 className="mb-2 text-lg font-bold print:hidden">สิ่งที่ต้องส่งคืน</h2>
          <Rows cells={[{ label: 'ส่งคืน', value: outputsText(s), wide: true }, { label: 'เก็บไว้ที่', value: s.files_at }, { label: 'หมายเหตุ', value: s.notes, wide: true }]} />
        </Card>
      )}

      {o.status === 'done' && o.result && (
        <Card className={`grid gap-3 border-l-4 p-4 sm:p-5 print:break-inside-avoid print:gap-1 print:rounded-none print:border-0 print:p-0 print:shadow-none ${o.result === 'pass' ? 'border-l-ok' : o.result === 'rework' ? 'border-l-warn' : 'border-l-danger'}`}>
          <h2 className="flex flex-wrap items-center gap-2 text-lg font-bold print:gap-0 print:text-sm">ผลงาน<span className="print:hidden"><Pill tone={RESULT[o.result].tone}>{RESULT[o.result].label}</Pill></span><span className="hidden print:inline">: {RESULT[o.result].label}</span></h2>
          <Rows cells={[
            { label: 'บันทึกโดย', value: `${nameOf(o.finished_by)} · ${stamp(o.finished_at)}` },
            { label: 'ไฟล์ / ตัวอย่างอยู่ที่', value: o.result_where ?? '' },
            { label: 'บันทึกผล', value: o.result_note ?? '', wide: true },
          ]} />
          <PhotoStrip paths={o.result_photos} label="รูปผลงาน" />
        </Card>
      )}
      {o.status === 'done' && o.result === 'pass' && canOpenProductionFromDevelop(role) && <ToProduction order={o} products={products} />}
      {o.status === 'cancelled' && (
        <p className="rounded-xl bg-paper px-4 py-3">ยกเลิกโดย {nameOf(o.cancelled_by)} · {stamp(o.cancelled_at)} · เหตุผล: {o.cancel_reason}</p>
      )}

      {active && (
        <section className="hidden grid-cols-[7rem_1fr_1fr_1fr] gap-x-4 border border-ink/30 px-3 py-2 print:grid print:break-inside-avoid">
          <h2 className="row-span-3 self-center font-bold">ฝ่ายผลิตกรอก <span className="block text-xs font-normal">แล้วบันทึกผลในระบบ</span></h2>
          {[['ผู้รับงาน', ''], ['วันที่รับงาน', ''], ['วันที่เสร็จ', ''], ['ผล:  ☐ ผ่าน ใช้ได้   ☐ ต้องแก้ต่อ   ☐ ไม่ผ่าน', 'col-span-2'], ['ไฟล์ / ตัวอย่างอยู่ที่', ''], ['บันทึกผล', 'col-span-3']].map(([l, span]) => (
            <div key={l} className={`min-h-6 border-b border-dotted border-muted pt-1.5 ${span}`}>{l}</div>
          ))}
        </section>
      )}

      {o.status !== 'cancelled' && (
        <section aria-label="ช่องลงชื่อ" className="hidden grid-cols-3 gap-4 pt-2 print:grid print:break-inside-avoid">
          {[['ผู้สั่งงาน', nameOf(o.created_by)], ['ผู้อนุมัติ', ''], ['ฝ่ายผลิต', o.taken_by ? nameOf(o.taken_by) : '']].map(([role, name]) => (
            <div key={role} className="grid gap-0.5 text-center">
              <div className="h-8 border-b border-ink" />
              <p>( {name || ' '.repeat(30)} )</p>
              <p><b>{role}</b> · วันที่ ___/___/_____</p>
            </div>
          ))}
        </section>
      )}

      <section className="grid gap-2 print:hidden">
        <h2 className="text-lg font-bold print:text-base">ประวัติ</h2>
        {events === null ? <p role="status" className="text-muted">กำลังโหลดประวัติ…</p> : events.length === 0 ? <p className="text-muted">ยังไม่มีประวัติ</p> : (
          <ol className="grid gap-1">
            {events.map(e => (
              <li key={e.id} className="flex flex-wrap gap-x-2 rounded-lg bg-paper px-3 py-2">
                <span className="font-semibold">{EVENT_LABEL[e.kind] ?? e.kind}</span>
                <span>{nameOf(e.by)}</span>
                <span className="text-muted">{stamp(e.at)}</span>
                {typeof e.data.result === 'string' && e.data.result in RESULT && <span>· {RESULT[e.data.result as DevelopResult].label}</span>}
                {typeof e.data.reason === 'string' && <span>· {e.data.reason}</span>}
              </li>
            ))}
          </ol>
        )}
      </section>

      {dialog === 'take' && <TakeDialog order={o} products={products} today={today} onClose={() => setDialog(null)}
        onDone={async sent => { setDialog(null); await onDone(sent ? `รับงานแล้ว · ส่ง ${sent} งานเข้าคิวขึ้นตัวอย่าง · บันทึกผลเมื่อตัวอย่างเดินไลน์ครบ` : 'รับงานแล้ว · บันทึกผลเมื่อทำเสร็จ') }} />}
      {dialog === 'finish' && <FinishDialog order={o} onClose={() => setDialog(null)} onDone={async () => { setDialog(null); await onDone('บันทึกผลแล้ว · คนสั่งงานได้รับแจ้งในกล่องจดหมาย') }} />}
      {dialog === 'cancel' && <CancelDialog order={o} onClose={() => setDialog(null)} onDone={async () => { setDialog(null); await onDone('ยกเลิกใบแล้ว') }} />}
    </div>
  )
}

const CONFIRMATION_FORM = '/confirmation'

function ToProduction({ order: o, products }: { order: DevelopOrder; products: readonly DevelopProduct[] }) {
  const [error, setError] = useState('')
  function open(index: number) {
    setError('')
    const seed = developSeed(o, index, products)
    if (!seed) return
    try { window.localStorage.setItem(INBOX_KEY, JSON.stringify({ develop_seed: seed })) } catch {
      setError('เปิดฟอร์มไม่ได้ (พื้นที่เบราว์เซอร์เต็ม) · เปิดฟอร์มใบยืนยัน กด "ล้างฟอร์ม" แล้วกลับมากดอีกครั้ง')
      return
    }
    const win = openFormWindow()
    if (win) win.location.href = CONFIRMATION_FORM
    else window.location.href = CONFIRMATION_FORM
  }
  return (
    <Card className="grid gap-3 border-l-4 border-l-ok p-4 sm:p-5 print:hidden">
      <h2 className="text-lg font-bold print:text-base">ผลิตจริงต่อ?</h2>
      <p>เปิดใบยืนยันการผลิตใบใหม่ เลือกสินค้าและชื่องานไว้ให้ · ผ้า แบบ ไซซ์ และผลงานจาก {o.doc_no} อยู่ใน &quot;หมายเหตุถึงฝ่ายผลิต&quot; · ใส่เลขที่ใบ ข้อมูลลูกค้า จำนวน กำหนดส่ง และแนบม็อคอัพ แล้วกด &quot;บันทึกเข้าระบบ&quot;</p>
      <div className="flex flex-wrap gap-2">
        {o.spec.items.map((it, i) => (
          <button key={i} type="button" className={`${okBtn} [overflow-wrap:anywhere]`} onClick={() => open(i)}>
            <IconPlus className="size-5 shrink-0" />{o.spec.items.length > 1 ? `ใบยืนยันผลิตจริง: ${i + 1}. ${productLabel(it)}` : 'เปิดใบยืนยันผลิตจริงจากงานนี้'}
          </button>
        ))}
      </div>
      <p className="text-sm text-muted">ใบ R&amp;D นี้ไม่เปลี่ยน · สินค้าใหม่ที่ยังไม่มีในฟอร์ม เลือกสินค้าในฟอร์มก่อน แล้วรายละเอียดจะเติมให้</p>
      {error && <p role="alert" className="text-danger">{error}</p>}
    </Card>
  )
}

function useRun() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const run = async (name: string, args: Record<string, unknown>, uploadPhotos?: () => Promise<string[] | string | null>) => {
    setBusy(true); setError('')
    try {
      const photos = uploadPhotos ? await uploadPhotos() : null
      if (typeof photos === 'string') { setError(photos); return false }
      const r = await rpc(name, photos ? { ...args, p_photos: photos } : args)
      if (!r.ok) { setError(r.reason); return false }
      return true
    } finally { setBusy(false) }
  }
  return { busy, error, setError, run }
}

function DialogError({ text }: { text: string }) {
  return text ? <p role="alert" className="flex items-center gap-2 rounded-xl bg-danger-soft px-3 py-2 font-medium text-danger"><IconAlert className="size-5 shrink-0" />{text}</p> : null
}

function LineJobs({ jobs }: { jobs: LineJob[] | 'error' | null }) {
  if (jobs === 'error') return <p role="alert" className="text-danger print:hidden">โหลดงานตัวอย่างในไลน์ไม่สำเร็จ · โหลดหน้าใหม่</p>
  if (!jobs?.length) return null
  return (
    <Card className="grid gap-3 p-4 sm:p-5 print:hidden">
      <h2 className="text-lg font-bold">ตัวอย่างในไลน์ผลิต ({jobs.length})</h2>
      <ul className="grid gap-2">
        {jobs.map(j => {
          const state = lineJobState(j)
          return (
            <li key={j.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-line px-3 py-2">
              <a href={`#/board?job=${encodeURIComponent(j.id)}`} className="inline-flex min-h-12 items-center font-bold text-brand underline">{j.no}</a>
              <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{j.name}</span>
              <Pill tone={state.tone} dot>{state.text}</Pill>
            </li>
          )
        })}
      </ul>
      <p className="text-sm text-muted">สถานีกดเริ่ม/เสร็จตามปกติ · เดินครบทุกสถานีแล้วฝ่ายผลิตกด "บันทึกผล" ที่ใบนี้ งานตัวอย่างจะปิดตาม</p>
    </Card>
  )
}

function TakeDialog({ order, products, today, onClose, onDone }: {
  order: DevelopOrder; products: readonly DevelopProduct[]; today: string; onClose: () => void; onDone: (sent: number) => Promise<void>
}) {
  const { busy, error, setError, run } = useRun()
  const items = order.spec.items
  const [drafts, setDrafts] = useState<LineDraft[]>(() => lineDrafts(items, products))
  const [due, setDue] = useState(order.due_date && order.due_date >= today ? order.due_date : '')
  const picked = drafts.filter(d => d.picked).length
  const set = (i: number, patch: Partial<LineDraft>) => { setError(''); setDrafts(ds => ds.map((d, k) => (k === i ? { ...d, ...patch } : d))) }
  const submit = () => {
    const problems = lineProblems(drafts, due, today, products)
    if (problems.length) { setError(problems.join(' · ')); return }
    void run('take_develop_order', { p_id: order.id, p_lines: lineRequests(items, drafts, products), p_due: picked ? due : null })
      .then(async ok => { if (ok) await onDone(picked) })
  }
  return (
    <Dialog title={`รับงาน ${order.doc_no}`} icon={IconPlay} wide onClose={() => { if (!busy) onClose() }}>
      <div className="mt-3 grid gap-4">
        <p>ระบบบันทึกชื่อคุณเป็นผู้รับงาน · งานที่ติ๊กจะต่อท้ายคิว <b>ขึ้นตัวอย่าง</b> ทันที (ไม่ผ่านรอผลิต) และเดินสถานีตามเส้นทางที่เลือก</p>
        <ul className="grid gap-3">
          {items.map((it, i) => {
            const d = drafts[i]
            const category = products.find(p => p.code === d.product)?.category
            const routes = lineRoutes(category)
            const unit = products.find(p => p.code === d.product)?.unit ?? unitFor(it, products)
            return (
              <li key={i} className={`grid gap-3 rounded-xl border p-3 ${d.picked ? 'border-brand' : 'border-line'}`}>
                <label className="flex min-h-12 items-center gap-3 font-semibold">
                  <input type="checkbox" className="size-6 shrink-0 accent-brand" checked={d.picked} disabled={busy} onChange={e => set(i, { picked: e.target.checked })} />
                  <span className="min-w-0 [overflow-wrap:anywhere]">{i + 1}. {productLabel(it)} <span className="font-normal text-muted">· ส่งเข้าคิวขึ้นตัวอย่าง</span></span>
                </label>
                {d.picked && (
                  <div className="grid gap-3 sm:grid-cols-2">
                    <label className="grid gap-1">
                      <span className="font-semibold">ชนิดสินค้าในไลน์</span>
                      <select className={fieldClass} value={d.product} disabled={busy}
                        onChange={e => { const code = e.target.value; const cat = products.find(p => p.code === code)?.category; set(i, { product: code, route: d.route && lineRoutes(cat).includes(d.route) ? d.route : '' }) }}>
                        <option value="">— เลือกชนิดสินค้า —</option>
                        {products.map(p => <option key={p.code} value={p.code}>{p.name}</option>)}
                      </select>
                    </label>
                    <label className="grid gap-1">
                      <span className="font-semibold">เส้นทางผลิต</span>
                      <select className={fieldClass} value={d.route} disabled={busy} onChange={e => set(i, { route: e.target.value as LineDraft['route'] })}>
                        <option value="">— เลือกเส้นทาง —</option>
                        {routes.map(r => <option key={r} value={r}>{ROUTES[r].name}</option>)}
                      </select>
                    </label>
                    <label className="grid gap-1">
                      <span className="font-semibold">จำนวนตัวอย่าง ({unit})</span>
                      <input className={fieldClass} inputMode="numeric" maxLength={4} value={d.qty} disabled={busy} onChange={e => set(i, { qty: e.target.value.replace(/[^0-9]/g, '') })} />
                    </label>
                    <p className="self-end text-sm text-muted sm:pb-3">{d.route ? `ลำดับสถานี: ${ROUTES[d.route].stations.map(st => STATION_NAME[st]).join(' → ')}` : `ไม่เกิน ${MAX_SAMPLE_QTY.toLocaleString('th-TH')} ${unit}`}</p>
                  </div>
                )}
              </li>
            )
          })}
        </ul>
        {picked > 0 && (
          <label className="grid gap-1">
            <span className="font-semibold">วันที่ต้องการตัวอย่าง</span>
            <DateInput label="วันที่ต้องการตัวอย่าง" value={due} min={today} disabled={busy} onChange={v => { setError(''); setDue(v) }} />
          </label>
        )}
        <DialogError text={error} />
        <div className="grid grid-cols-2 gap-2">
          <button type="button" className={secondaryBtn} disabled={busy} onClick={onClose}>ยังไม่รับ</button>
          <button type="button" className={primaryBtn} disabled={busy} onClick={submit}>
            {busy ? 'กำลังบันทึก…' : picked ? `รับงาน · ส่ง ${picked} งานเข้าคิว` : 'รับงาน (ไม่ส่งเข้าไลน์)'}
          </button>
        </div>
      </div>
    </Dialog>
  )
}

function FinishDialog({ order, onClose, onDone }: { order: DevelopOrder; onClose: () => void; onDone: () => Promise<void> }) {
  const { busy, error, setError, run } = useRun()
  const [result, setResult] = useState<DevelopResult | null>(null)
  const [where, setWhere] = useState(order.spec.files_at)
  const [note, setNote] = useState('')
  const [files, setFiles] = useState<File[]>([])
  const needNote = result !== null && result !== 'pass' && !note.trim()
  const submit = () => {
    if (!result) { setError('เลือกผล (ผ่าน ใช้ได้ / ต้องแก้ต่อ / ไม่ผ่าน)'); return }
    if (needNote) { setError(`ผล "${RESULT[result].label}" ต้องบอกสาเหตุหรือสิ่งที่ต้องแก้ในช่องบันทึกผล`); return }
    void run('finish_develop_order', { p_id: order.id, p_result: result, p_where: where.trim() || null, p_note: note.trim() || null }, async () => {
      if (!files.length) return null
      const up = await uploadDevelopPhotos(files, 'รูปผลงาน')
      return up.ok ? up.paths : up.reason
    }).then(async ok => { if (ok) await onDone() })
  }
  return (
    <Dialog title={`บันทึกผล ${order.doc_no}`} icon={IconCheck} wide onClose={() => { if (!busy) onClose() }}>
      <div className="mt-3 grid gap-4">
        <div className="grid gap-2">
          <span className="font-semibold">ผล</span>
          <div role="group" aria-label="ผล" className="grid gap-2 sm:grid-cols-3">
            {(Object.keys(RESULT) as DevelopResult[]).map(r => (
              <button key={r} type="button" aria-pressed={result === r} disabled={busy} onClick={() => setResult(r)}
                className={`min-h-12 rounded-xl border px-3 font-semibold ${result === r ? (r === 'pass' ? 'border-ok bg-ok text-white' : r === 'rework' ? 'border-warn bg-warn text-white' : 'border-danger bg-danger text-white') : 'border-line bg-card hover:border-brand'}`}>
                {RESULT[r].label}
              </button>
            ))}
          </div>
        </div>
        <label className="grid gap-2">
          <span className="font-semibold">ไฟล์ / ตัวอย่างอยู่ที่</span>
          <input className={fieldClass} value={where} maxLength={300} disabled={busy} placeholder="เช่น ไดรฟ์ Develop/2569 · ตัวอย่างอยู่ชั้นวาง A" onChange={e => setWhere(e.target.value)} />
        </label>
        <label className="grid gap-2">
          <span className="font-semibold">บันทึกผล {result && result !== 'pass' ? <span className="text-danger">(ต้องกรอก)</span> : <span className="font-normal text-muted">(ไม่บังคับ)</span>}</span>
          <textarea className={`${fieldClass} min-h-28 py-2`} value={note} maxLength={2000} disabled={busy} placeholder="สิ่งที่พบ ค่าที่ได้ การใช้ผ้าต่อตัว ข้อเสนอแนะ" onChange={e => setNote(e.target.value)} />
        </label>
        <div className="grid gap-2">
          <span className="font-semibold">รูปผลงาน <span className="font-normal text-muted">(ไม่บังคับ)</span></span>
          <PhotoPicker kept={[]} files={files} onKept={() => undefined} onFiles={setFiles} disabled={busy} label="รูปผลงาน" />
        </div>
        <DialogError text={error} />
        <div className="grid grid-cols-2 gap-2">
          <button type="button" className={secondaryBtn} disabled={busy} onClick={onClose}>ปิด</button>
          <button type="button" className={okBtn} disabled={busy} onClick={submit}>{busy ? 'กำลังบันทึก…' : 'บันทึกผล'}</button>
        </div>
      </div>
    </Dialog>
  )
}

function CancelDialog({ order, onClose, onDone }: { order: DevelopOrder; onClose: () => void; onDone: () => Promise<void> }) {
  const { busy, error, setError, run } = useRun()
  const [reason, setReason] = useState('')
  return (
    <Dialog title={`ยกเลิกใบ ${order.doc_no}`} icon={IconX} onClose={() => { if (!busy) onClose() }}>
      <div className="mt-3 grid gap-3">
        <label className="grid gap-2">
          <span className="font-semibold">เหตุผลที่ยกเลิก <span className="text-danger">(ต้องกรอก)</span></span>
          <input className={fieldClass} value={reason} maxLength={300} disabled={busy} placeholder="เช่น สั่งซ้ำ · ลูกค้าไม่เอาแล้ว" onChange={e => setReason(e.target.value)} />
        </label>
        <DialogError text={error} />
        <div className="grid grid-cols-2 gap-2">
          <button type="button" className={secondaryBtn} disabled={busy} onClick={onClose}>ไม่ยกเลิก</button>
          <button type="button" className={dangerBtn} disabled={busy}
            onClick={() => { if (!reason.trim()) { setError('ใส่เหตุผลที่ยกเลิก'); return } void run('cancel_develop_order', { p_id: order.id, p_reason: reason.trim() }).then(async ok => { if (ok) await onDone() }) }}>
            {busy ? 'กำลังบันทึก…' : 'ยกเลิกใบนี้'}
          </button>
        </div>
      </div>
    </Dialog>
  )
}
