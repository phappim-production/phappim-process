import { useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Card, DueLabel, Pill, ViewSwitch } from '../../components/ui'
import type { Tone } from '../../components/tone'
import { dangerBtn, fieldClass, primaryBtn, secondaryBtn } from '../../components/Dialog'
import { DateTimeInput } from '../../components/DateTimeInput'
import { IconCalculator, IconCart, IconCheck, IconClipboard, IconPencil, IconPrinter, IconSearch, IconX } from '../../components/icons'
import { canAddExpense, canIssuePurchase, canOrderPurchase, canSeePurchasePrice, canSetPurchasePrice, type EmployeeRole } from '../../auth/access'
import { isJobId } from '../../data/useFactoryData'
import { boardStatics, staffNames } from '../../data/lookups'
import { fromBangkokInput, toBangkokInput } from '../../data/materialsCheck'
import { yearOutOfRange } from '../../proto/format'
import { printWhenFontsReady } from '../../lib/printFonts'
import { supabase } from '../../lib/supabase'
import { dueDate, thaiError } from '../../data/live'
import {
  asciiDigits, buyableMaterials, MAX_PO_PRICE, parseAmount, parsePoQty, cancelPurchaseOrder, draftProblem, isPoLate, issuePurchaseOrder, lineEta, loadJobMaterials, loadPurchaseOrders, markPoOrdered,
  MAX_PO_LINES, PO_STAGE_LABEL, poLineText, poMatchesQuery, poStage, poTotal, qtyText, receivePoLine, setPoPrice, sortPurchaseOrders, thaiDateTime, updatePurchaseOrder,
  type DraftLine, type PoJob, type PoMaterial, type PoStage, type PurchaseOrder,
} from '../../data/purchase'
import { ExpenseLink } from '../expenses/ExpenseLink'
import { PoSheet } from './PoSheet'
import './poSheet.css'

type Ready = { now: Date; orders: PurchaseOrder[]; names: Map<string, string>; products: Map<string, string>; job: PoJob | null; materials: PoMaterial[] }
type Load = { status: 'loading' } | { status: 'error'; message: string } | { status: 'ready'; data: Ready; refreshError: string | null }
type Notice = { ok: boolean; text: string } | null
type Run = (task: () => Promise<{ ok: true } | { ok: false; reason: string }>, ok: string) => Promise<boolean>

const STAGE_TONE: Record<PoStage, Tone> = { pending: 'warn', ordered: 'info', received: 'ok', closed: 'neutral', cancelled: 'neutral' }
type Tab = 'pending' | 'ordered' | 'received' | 'cancelled'
const TABS: readonly Tab[] = ['pending', 'ordered', 'received', 'cancelled']
const TAB_LABEL: Record<Tab, string> = { pending: 'รอสั่งซื้อ', ordered: 'สั่งแล้ว รอของ', received: 'ได้รับครบ', cancelled: 'ยกเลิก / ปิดตามงาน' }
const tabOf = (stage: PoStage): Tab => stage === 'closed' ? 'cancelled' : stage
const UNITS = ['หลา', 'เมตร', 'กิโลกรัม', 'ม้วน', 'ชิ้น', 'หลอด', 'แผ่น', 'กล่อง', 'ถุง']
const baht = (n: number) => n.toLocaleString('th-TH', { minimumFractionDigits: 0, maximumFractionDigits: 2 })

async function loadJob(jobId: string): Promise<PoJob | null> {
  if (!supabase) throw new Error('ยังไม่ได้ตั้งค่า Supabase')
  const { data, error } = await supabase.from('jobs').select('id, confirmation_no, customer_name, job_name, product_type_code, due_date, phase').eq('id', jobId).maybeSingle()
  if (error) throw new Error(thaiError(error.message))
  const j = data as { id: string; confirmation_no: string; customer_name: string; job_name: string; product_type_code: string | null; due_date: string; phase: string } | null
  return j && { id: j.id, no: j.confirmation_no, customer: j.customer_name, jobName: j.job_name, product: j.product_type_code, due: j.due_date, phase: j.phase }
}

export default function PurchasePage({ openId, role }: { openId: string; role: EmployeeRole }) {
  const jobId = isJobId(openId) ? openId.toLowerCase() : ''
  const prices = canSeePurchasePrice(role)
  const [load, setLoad] = useState<Load>({ status: 'loading' })
  const [nonce, setNonce] = useState(0)
  const [notice, setNotice] = useState<Notice>(null)
  const [busy, setBusy] = useState(false)
  const reload = useCallback(() => setNonce(n => n + 1), [])

  useEffect(() => {
    let live = true
    void (async () => {
      try {
        const [orders, names, statics, job, materials] = await Promise.all([
          loadPurchaseOrders({ jobId: jobId || undefined, prices }),
          staffNames.get().catch(() => new Map<string, string>()),
          boardStatics.get().catch(() => null),
          jobId ? loadJob(jobId) : Promise.resolve(null),
          jobId && canIssuePurchase(role) ? loadJobMaterials(jobId) : Promise.resolve([]),
        ])
        const products = new Map((statics?.products ?? []).map(p => [p.code, p.name]))
        if (live) setLoad({ status: 'ready', data: { now: new Date(), orders, names, products, job, materials }, refreshError: null })
      } catch (e) {
        const message = e instanceof Error ? e.message : 'โหลดไม่สำเร็จ'
        // โหลดซ้ำเบื้องหลังพลาด (เน็ตหลุดตอนสลับแอป) ต้องไม่ล้างฟอร์มที่กรอกค้างอยู่
        if (live) setLoad(prev => prev.status === 'ready' ? { ...prev, refreshError: message } : { status: 'error', message })
      }
    })()
    return () => { live = false }
  }, [jobId, prices, role, nonce])

  useEffect(() => {
    const onFocus = () => { if (document.visibilityState === 'visible') reload() }
    document.addEventListener('visibilitychange', onFocus)
    const timer = window.setInterval(reload, 60_000)
    return () => { document.removeEventListener('visibilitychange', onFocus); window.clearInterval(timer) }
  }, [reload])

  const run: Run = async (task, ok) => {
    setBusy(true)
    setNotice(null)
    const r = await task()
    setBusy(false)
    setNotice(r.ok ? { ok: true, text: ok } : { ok: false, text: r.reason })
    if (r.ok) reload()
    return r.ok
  }

  if (openId && !jobId) return <Shell><p role="alert" className="text-danger">ไม่พบงานนี้ · เปิดจากรายละเอียดงานอีกครั้ง</p></Shell>
  if (load.status === 'loading') return <Shell><p role="status" className="text-muted">กำลังโหลด…</p></Shell>
  if (load.status === 'error') {
    return (
      <Shell>
        <p role="alert" className="text-danger">โหลดใบจัดซื้อไม่สำเร็จ · {load.message}</p>
        <button type="button" className={secondaryBtn} onClick={() => { setLoad({ status: 'loading' }); reload() }}>ลองอีกครั้ง</button>
      </Shell>
    )
  }
  const { data, refreshError } = load
  if (jobId && !data.job) return <Shell><p role="alert" className="text-danger">ไม่พบงานนี้ · เปิดจากรายละเอียดงานอีกครั้ง</p></Shell>
  return (
    <div className="mx-auto grid w-full max-w-4xl grid-cols-[minmax(0,1fr)] gap-4 p-3 sm:p-6">
      {refreshError && (
        <div role="alert" className="flex flex-wrap items-center gap-2 rounded-xl bg-warn-soft p-3 text-warn">
          <span className="min-w-0 flex-1 font-semibold">อัปเดตข้อมูลล่าสุดไม่สำเร็จ · ที่เห็นอาจไม่ใช่ล่าสุด ({refreshError})</span>
          <button type="button" className={secondaryBtn} onClick={reload}>ลองอีกครั้ง</button>
        </div>
      )}
      {data.job ? <JobView data={data} job={data.job} role={role} busy={busy} run={run} notice={notice} /> : <ListView data={data} role={role} busy={busy} run={run} notice={notice} />}
    </div>
  )
}

function Shell({ children }: { children: ReactNode }) {
  return (
    <div className="mx-auto max-w-xl p-4 sm:p-6">
      <Card className="grid gap-3 p-5">
        <h1 className="text-xl font-bold">ใบจัดซื้อ</h1>
        {children}
      </Card>
    </div>
  )
}

function NoticeBar({ notice }: { notice: Notice }) {
  if (!notice) return null
  return <p role={notice.ok ? 'status' : 'alert'} className={`rounded-xl p-3 font-semibold ${notice.ok ? 'bg-ok-soft text-ok' : 'bg-danger-soft text-danger'}`}>{notice.text}</p>
}

function ListView({ data, role, busy, run, notice }: { data: Ready; role: EmployeeRole; busy: boolean; run: Run; notice: Notice }) {
  const [tab, setTab] = useState<Tab>('pending')
  const [query, setQuery] = useState('')
  const now = data.now
  const counts = new Map(TABS.map(s => [s, data.orders.filter(o => tabOf(poStage(o)) === s).length]))
  const searching = !!query.trim()
  const orders = sortPurchaseOrders(data.orders, now)
  const shown = orders.filter(o => searching ? poMatchesQuery(o, query) : tabOf(poStage(o)) === tab)
  const late = orders.filter(o => isPoLate(o, now)).length
  const lateShown = tab === 'ordered' && !searching
  return (
    <>
      <div className="grid gap-2">
        <h1 className="flex items-center gap-2 text-2xl font-bold"><IconCart className="size-6 text-brand" />ใบจัดซื้อ</h1>
        <p className={`text-muted ${orders.length ? 'hidden sm:block' : ''}`}>
          {role === 'purchasing' ? 'ใบที่แอดมิน / ฝ่ายผลิตส่งมาให้สั่งของ · สั่งแล้วกด "บันทึกสั่งซื้อแล้ว" ใส่วันที่ของจะถึง · ของมาแล้วติ๊กทีละรายการ' : 'ออกใบจัดซื้อได้จากรายละเอียดงาน → ปุ่ม "ออกใบจัดซื้อ"'}
        </p>
        {late > 0 && (
          <div role="alert">
            {lateShown
              ? <p className="rounded-xl bg-danger-soft px-3 py-2 font-semibold text-danger">ของเลยวันที่คาดว่าจะถึง {late} ใบ · ตามร้าน แล้วติ๊กได้รับ หรือเลื่อนวันพร้อมเหตุผล</p>
              : (
                <button type="button" onClick={() => { setTab('ordered'); setQuery('') }}
                  className="flex min-h-12 w-full items-center justify-between gap-3 rounded-xl bg-danger-soft px-3 text-left font-semibold text-danger">
                  <span>ของเลยวันที่คาดว่าจะถึง {late} ใบ</span><span className="shrink-0 underline">ดูใบ</span>
                </button>
              )}
          </div>
        )}
      </div>
      <NoticeBar notice={notice} />
      {!searching && <ViewSwitch variant="sub" label="สถานะใบจัดซื้อ" value={tab} onChange={setTab}
        options={TABS.map(s => [s, `${TAB_LABEL[s]} (${counts.get(s) ?? 0})`] as const)} />}
      <label className="relative block">
        <span className="sr-only">ค้นหาใบจัดซื้อ</span>
        <IconSearch className="pointer-events-none absolute top-1/2 left-3 size-5 -translate-y-1/2 text-muted" />
        <input value={query} onChange={e => setQuery(e.target.value)} placeholder="ค้นเลขใบ · ลูกค้า · ชื่องาน · ร้าน · วัตถุดิบ" className={`${fieldClass} pl-10 text-ellipsis`} />
      </label>
      {searching && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p role="status" className="font-semibold">{shown.length ? `พบ ${shown.length} ใบ จากทุกสถานะ` : `ไม่พบใบที่ตรงกับ "${query.trim()}"`}</p>
          <button type="button" className={secondaryBtn} onClick={() => setQuery('')}>ล้างคำค้น</button>
        </div>
      )}
      {shown.length === 0 ? !searching && <Card className="p-5 text-muted">ไม่มีใบ{TAB_LABEL[tab]}</Card> : (
        <div className="grid gap-3">
          {shown.map(o => <PoCard key={o.id} po={o} data={data} role={role} busy={busy} run={run} showJob now={now} />)}
        </div>
      )}
      {canAddExpense(role) && <a href="#/expenses" className={`${secondaryBtn} justify-self-start`}><IconCalculator className="size-5" />บันทึกค่าใช้จ่ายของงานอื่น</a>}
    </>
  )
}

function JobView({ data, job, role, busy, run, notice }: { data: Ready; job: PoJob; role: EmployeeRole; busy: boolean; run: Run; notice: Notice }) {
  const canIssue = canIssuePurchase(role)
  const closed = job.phase === 'done' || job.phase === 'cancelled'
  const buyable = buyableMaterials(data.materials, data.orders)
  const [issuing, setIssuing] = useState(false)
  const now = data.now
  return (
    <>
      <div className="grid gap-1">
        <h1 className="flex items-center gap-2 text-2xl font-bold"><IconCart className="size-6 text-brand" />ใบจัดซื้อ · {job.no}</h1>
        <p className="text-muted">{job.jobName} · {job.customer}{job.product ? ` · ${data.products.get(job.product) ?? job.product}` : ''}</p>
      </div>
      <NoticeBar notice={notice} />
      {canIssue && !closed && !issuing && (
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className={primaryBtn} disabled={busy || buyable.length === 0} onClick={() => setIssuing(true)}><IconCart className="size-5" />ออกใบจัดซื้อ</button>
          {buyable.length === 0 && <span className="text-muted">ไม่มีรายการที่ต้องซื้อ · เพิ่มรายการวัตถุดิบ (ที่ยังไม่ได้รับ และไม่ใช่ของสต็อก) ในรายละเอียดงานก่อน</span>}
        </div>
      )}
      {canIssue && closed && <p className="text-muted">งานนี้{job.phase === 'done' ? 'เสร็จ' : 'ถูกยกเลิก'}แล้ว ออกใบจัดซื้อใหม่ไม่ได้</p>}
      {issuing && (
        <DraftForm title="ออกใบจัดซื้อ" materials={buyable} initial={[]} supplier="" note="" busy={busy}
          onCancel={() => setIssuing(false)}
          onSubmit={async (lines, supplier, note) => {
            const ok = await run(async () => {
              const r = await issuePurchaseOrder(job.id, lines, supplier, note)
              return r.ok ? { ok: true } : r
            }, `ออกใบจัดซื้อแล้ว ${lines.length} รายการ · แจ้งจัดซื้อแล้ว`)
            if (ok) setIssuing(false)
          }} />
      )}
      {data.orders.length === 0 && !issuing && <Card className="p-5 text-muted">งานนี้ยังไม่มีใบจัดซื้อ</Card>}
      <div className="grid gap-3">
        {data.orders.map(o => <PoCard key={o.id} po={o} data={data} role={role} busy={busy} run={run} now={now} />)}
      </div>
      <div className="flex flex-wrap gap-2">
        <ExpenseLink jobId={job.id} role={role} />
        <a href="#/purchase" className={secondaryBtn}>ดูใบจัดซื้อทั้งหมด</a>
      </div>
    </>
  )
}

type Mode = 'idle' | 'order' | 'edit' | 'cancel'
const PRINT_EVENT = 'pp142:po-print'

function PoCard({ po, data, role, busy, run, showJob, now }: { po: PurchaseOrder; data: Ready; role: EmployeeRole; busy: boolean; run: Run; showJob?: boolean; now: Date }) {
  const stage = poStage(po)
  const late = isPoLate(po, now)
  const [mode, setMode] = useState<Mode>('idle')
  const [printing, setPrinting] = useState(false)
  const [copied, setCopied] = useState(false)
  const [pricing, setPricing] = useState(false)
  const canOrder = canOrderPurchase(role) && (stage === 'pending' || stage === 'ordered')
  const canIssue = canIssuePurchase(role)
  const jobDone = po.job?.phase === 'done'
  const blocksCancel = po.status === 'ordered' && po.lines.some(l => l.receivedAt)
  const product = po.job?.product ? data.products.get(po.job.product) ?? po.job.product : ''
  const contactId = po.orderedBy ?? po.issuedBy
  const text = poLineText(po, { product, contact: contactId ? data.names.get(contactId) ?? '' : '', now })
  const total = poTotal(po)
  const canPrice = canSetPurchasePrice(role) && stage !== 'cancelled'

  async function copy() {
    try { await navigator.clipboard.writeText(text); setCopied(true); window.setTimeout(() => setCopied(false), 2500) }
    catch { window.prompt('คัดลอกข้อความนี้', text) }
  }
  // ใบคงอยู่จนการ์ดอื่นสั่งพิมพ์ · มือถือบางรุ่นยิง afterprint ก่อนพิมพ์จริง ถ้าถอดตอนนั้นจะพิมพ์หน้าจอแอปแทน
  useEffect(() => {
    const other = (e: Event) => { if ((e as CustomEvent<number>).detail !== po.id) setPrinting(false) }
    window.addEventListener(PRINT_EVENT, other)
    return () => window.removeEventListener(PRINT_EVENT, other)
  }, [po.id])
  async function print() {
    window.dispatchEvent(new CustomEvent(PRINT_EVENT, { detail: po.id }))
    setPrinting(true)
    await new Promise(r => requestAnimationFrame(r))
    await printWhenFontsReady()
  }

  return (
    <Card className={`grid gap-3 p-4 sm:p-5 ${late ? 'border-danger/50' : ''}`} data-po={po.docNo}>
      <div>
        <div className="flex items-center justify-between gap-2">
          <h2 className="min-w-0 text-xl font-bold tracking-tight [overflow-wrap:anywhere]">{po.docNo}</h2>
          <Pill tone={late ? 'danger' : STAGE_TONE[stage]}>{late ? 'ของเลยวันถึง' : PO_STAGE_LABEL[stage]}</Pill>
        </div>
        {showJob && po.job && <p className="text-muted [overflow-wrap:anywhere]">{[po.docNo.startsWith(po.job.no) ? '' : po.job.no, po.job.customer, po.job.jobName, product].filter(Boolean).join(' · ')}</p>}
      </div>
      <dl className="grid gap-x-4 gap-y-1 text-base sm:grid-cols-2">
        {po.job && (stage === 'pending' || stage === 'ordered') && <Meta label="ส่งลูกค้า"><DueLabel long job={{ due: dueDate(po.job.due), phase: po.job.phase }} now={now} /></Meta>}
        <Meta label="ออกใบ">{thaiDateTime(po.issuedAt)}{po.issuedBy && data.names.get(po.issuedBy) ? ` · ${data.names.get(po.issuedBy)}` : ''}</Meta>
        {po.supplier && <Meta label="ร้าน / คู่ค้า">{po.supplier}</Meta>}
        {po.orderedAt && <Meta label="สั่งซื้อเมื่อ">{thaiDateTime(po.orderedAt)}{po.orderedBy && data.names.get(po.orderedBy) ? ` · ${data.names.get(po.orderedBy)}` : ''}</Meta>}
        {po.eta && stage !== 'cancelled' && <Meta label="คาดว่าของถึง"><span className={late ? 'font-semibold text-danger' : ''}>{thaiDateTime(po.eta)} น.</span></Meta>}
        {po.note && <Meta label="หมายเหตุ">{po.note}</Meta>}
        {stage === 'closed' && <Meta label="ปิดตามงาน">งานถูกยกเลิกแล้ว · ใบนี้บันทึกสั่ง / ได้รับ / ยกเลิกต่อไม่ได้</Meta>}
        {stage === 'cancelled' && <Meta label="ยกเลิก">{po.cancelledAt ? thaiDateTime(po.cancelledAt) : ''} · {po.cancelReason}</Meta>}
      </dl>
      {jobDone && (stage === 'pending' || stage === 'ordered') && (
        <p className="rounded-xl bg-warn-soft px-3 py-2 text-warn">
          <span className="font-semibold">งานเสร็จแล้ว</span> · {stage === 'ordered' ? 'ของที่เหลือมาแล้วติ๊กได้รับได้ตามปกติ' : 'ใบนี้ยังไม่ได้สั่งซื้อ · ไม่ต้องใช้แล้วให้แอดมิน / ฝ่ายผลิตยกเลิกใบ'}
        </p>
      )}
      <ul className="grid gap-2">
        {po.lines.map(l => (
          <LineRow key={l.id} line={l} eta={lineEta(po, l)} canReceive={canOrderPurchase(role) && po.status === 'ordered' && stage !== 'closed'}
            priceMode={canPrice ? 'edit' : canSeePurchasePrice(role) ? 'view' : 'none'} pricing={pricing} busy={busy} run={run} />
        ))}
      </ul>
      {canSeePurchasePrice(role) && total !== null && <p className="font-semibold">รวมราคาก่อน VAT {baht(total)} บาท</p>}

      {mode === 'order' && <OrderForm po={po} busy={busy} run={run} onDone={() => setMode('idle')} />}
      {mode === 'cancel' && <CancelForm po={po} busy={busy} run={run} onDone={() => setMode('idle')} />}
      {mode === 'edit' && po.job && <EditPo po={po} jobId={po.job.id} orders={data.orders} busy={busy} run={run} onDone={() => setMode('idle')} />}

      {mode === 'idle' && (
        <div className="flex flex-wrap gap-2">
          {canOrder && po.status === 'pending' && <button type="button" className={`${primaryBtn} w-full sm:w-auto`} disabled={busy} onClick={() => setMode('order')}><IconCheck className="size-5" />บันทึกสั่งซื้อแล้ว</button>}
          {canOrder && po.status === 'ordered' && <button type="button" className={secondaryBtn} disabled={busy} onClick={() => setMode('order')}>เลื่อนวันของถึง / แก้ร้าน</button>}
          {canIssue && stage === 'pending' && !jobDone && <button type="button" className={secondaryBtn} disabled={busy} onClick={() => setMode('edit')}><IconPencil className="size-5" />แก้รายการ</button>}
          {canPrice && <button type="button" className={`${secondaryBtn} sm:hidden`} aria-expanded={pricing} onClick={() => setPricing(v => !v)}>{pricing ? 'ซ่อนช่องราคา' : total === null ? 'ใส่ราคา' : 'แก้ราคา'}</button>}
          {stage !== 'cancelled' && (<>
            <button type="button" className={secondaryBtn} onClick={() => void copy()}><IconClipboard className="size-5" />{copied ? 'คัดลอกแล้ว · วางใน LINE ได้เลย' : 'คัดลอกข้อความ LINE'}</button>
            <button type="button" className={secondaryBtn} onClick={() => void print()}><IconPrinter className="size-5" />พิมพ์ใบจัดซื้อ</button>
          </>)}
          {showJob && po.job && <ExpenseLink jobId={po.job.id} role={role} />}
          {canIssue && (stage === 'pending' || stage === 'ordered') && (
            blocksCancel
              ? <span className="self-center text-sm text-muted">ได้รับของแล้วบางรายการ ยกเลิกใบไม่ได้</span>
              : <button type="button" className={dangerBtn} disabled={busy} onClick={() => setMode('cancel')}><IconX className="size-5" />ยกเลิกใบ</button>
          )}
        </div>
      )}
      {printing && createPortal(<div className="po-print"><style>{'@page { size: A4; margin: 0; }'}</style><PoSheet po={po} product={product} names={data.names} /></div>, document.body)}
    </Card>
  )
}

function Meta({ label, children }: { label: string; children: ReactNode }) {
  return <div className="flex min-w-0 gap-2"><dt className="shrink-0 text-muted">{label}</dt><dd className="min-w-0 [overflow-wrap:anywhere]">{children}</dd></div>
}

function LineRow({ line: l, eta, canReceive, priceMode, pricing, busy, run }: {
  line: PurchaseOrder['lines'][number]; eta: string | null; canReceive: boolean; priceMode: 'edit' | 'view' | 'none'; pricing: boolean; busy: boolean; run: Run
}) {
  const received = !!l.receivedAt
  const label = (
    <span className="min-w-0 flex-1">
      <span className="flex flex-wrap items-baseline justify-between gap-x-3">
        <span className="min-w-0 font-semibold [overflow-wrap:anywhere]">{l.name}</span>
        <span className="shrink-0 tabular-nums">{qtyText(l.qty)} {l.unit}</span>
      </span>
      {l.note && <span className="block text-muted [overflow-wrap:anywhere]">{l.note}</span>}
      {eta && <span className="block text-muted">รายการนี้คาดว่าถึง {thaiDateTime(eta)} น.</span>}
      {received && l.receivedAt && <span className="block text-ok">ได้รับแล้ว {thaiDateTime(l.receivedAt)} น.</span>}
      {l.gone && <span className="block text-muted">รายการนี้ถูกลบจากงานแล้ว</span>}
      {priceMode === 'edit' && !pricing && l.price !== null && <span className="block text-muted sm:hidden">ราคา {baht(l.price)} บาท</span>}
    </span>
  )
  return (
    <li className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
      {canReceive && !l.gone ? (
        <button type="button" role="checkbox" aria-checked={received} disabled={busy}
          onClick={() => void run(async () => receivePoLine(l.id, !received), received ? `ยกเลิกติ๊ก "${l.name}" แล้ว` : `ได้รับ "${l.name}" แล้ว · ติ๊กในรายการวัตถุดิบของงานให้แล้ว`)}
          className={`flex min-h-12 min-w-0 items-center gap-3 rounded-xl border px-3 py-2 text-left disabled:opacity-60 ${received ? 'border-ok/40 bg-ok-soft' : 'border-line bg-card hover:bg-brand-soft'}`}>
          <span aria-hidden className={`grid size-7 shrink-0 place-items-center rounded-md border-2 ${received ? 'border-ok bg-ok text-white' : 'border-line'}`}>{received && <IconCheck className="size-5" />}</span>
          {label}
        </button>
      ) : (
        <div className={`flex min-h-12 min-w-0 items-center gap-3 rounded-xl border px-3 py-2 ${received ? 'border-ok/40 bg-ok-soft' : 'border-line'}`}>
          {received && <IconCheck className="size-5 shrink-0 text-ok" />}
          {label}
        </div>
      )}
      {priceMode === 'edit' && <div className={pricing ? '' : 'hidden sm:block'}><PriceInput key={`${l.id}:${l.price}`} line={l} busy={busy} run={run} /></div>}
      {priceMode === 'view' && <span className="text-muted sm:text-right">{l.price === null ? 'ยังไม่ใส่ราคา' : `${baht(l.price)} บาท`}</span>}
    </li>
  )
}

function PriceInput({ line: l, busy, run }: { line: PurchaseOrder['lines'][number]; busy: boolean; run: Run }) {
  const [value, setValue] = useState(l.price === null ? '' : String(l.price))
  const id = useId()
  const parsed = value.trim() === '' ? null : parseAmount(value)
  const problem = value.trim() !== '' && parsed === null ? 'ราคาต้องเป็นตัวเลข เช่น 1,250.50' : parsed !== null && parsed > MAX_PO_PRICE ? 'ราคาสูงเกินไป (ไม่เกิน 100 ล้านบาท)' : ''
  const invalid = !!problem
  const changed = parsed !== l.price
  return (
    <form className="flex flex-wrap items-center gap-2 sm:w-64" data-unsaved={changed || undefined} onSubmit={e => {
      e.preventDefault()
      if (invalid || !changed) return
      void run(async () => setPoPrice(l.id, parsed), parsed === null ? `ลบราคา "${l.name}" แล้ว` : `บันทึกราคา "${l.name}" ${baht(parsed)} บาท`)
    }}>
      <label htmlFor={id} className="basis-full text-sm text-muted"><span className="sr-only">{l.name} · </span>ราคารวมทั้งรายการ ก่อน VAT (บาท)</label>
      <input id={id} inputMode="decimal" autoComplete="off" value={value} placeholder="ราคาก่อน VAT" aria-invalid={invalid}
        onChange={e => setValue(asciiDigits(e.target.value).replace(/[^\d.,]/g, '').slice(0, 14))} className={`${fieldClass} flex-1 text-right`} />
      <button type="submit" disabled={busy || invalid || !changed} className={secondaryBtn}>บันทึก</button>
      {problem && <span role="alert" className="basis-full text-sm text-danger">{problem}</span>}
    </form>
  )
}

function OrderForm({ po, busy, run, onDone }: { po: PurchaseOrder; busy: boolean; run: Run; onDone: () => void }) {
  const changing = po.status === 'ordered'
  const [eta, setEta] = useState(po.eta ? toBangkokInput(new Date(po.eta)) : '')
  const [supplier, setSupplier] = useState(po.supplier ?? '')
  const [reason, setReason] = useState('')
  const [problem, setProblem] = useState('')
  const etaId = useId()
  const sending = useRef(false)
  async function submit(e: FormEvent) {
    e.preventDefault()
    if (sending.current) return
    const at = fromBangkokInput(eta)
    if (!at) { setProblem('เลือกวันเวลาที่คาดว่าของจะถึง'); return }
    if (yearOutOfRange(eta)) { setProblem('ปีไม่ถูกต้อง · ระบบใช้ปี ค.ศ. (พ.ศ. 2569 = ค.ศ. 2026) เลือกจากปฏิทินใหม่'); return }
    const moved = !po.eta || new Date(po.eta).getTime() !== at.getTime()
    if (moved && at.getTime() <= Date.now()) { setProblem('วันเวลาที่คาดว่าของจะถึงต้องหลังเวลานี้'); return }
    if (changing && moved && !reason.trim()) { setProblem('ใส่เหตุผลที่เลื่อนวันของถึง'); return }
    setProblem('')
    sending.current = true
    const ok = await run(async () => markPoOrdered(po.id, at, supplier, reason), changing ? `บันทึกวันของถึงใหม่ ${thaiDateTime(at.toISOString())} น. แล้ว` : `บันทึกสั่งซื้อแล้ว · คาดว่าของถึง ${thaiDateTime(at.toISOString())} น. · แจ้งในรายการวัตถุดิบของงานแล้ว`)
    sending.current = false
    if (ok) onDone()
  }
  return (
    <form onSubmit={e => void submit(e)} className="grid gap-3 rounded-xl bg-paper p-3" data-po-form="order" data-unsaved>
      <p className="font-semibold">{changing ? 'เลื่อนวันของถึง / แก้ร้าน' : 'สั่งของกับร้านแล้ว · ใส่วันที่ของจะถึง'}</p>
      <div className="grid gap-1">
        <label htmlFor={etaId} className="font-medium">วันเวลาที่คาดว่าของจะถึง (เวลาไทย)</label>
        <DateTimeInput id={etaId} label="วันเวลาที่คาดว่าของจะถึง" value={eta} onChange={v => { setEta(v); setProblem('') }} />
      </div>
      <label className="grid gap-1">
        <span className="font-medium">ร้าน / คู่ค้า <span className="font-normal text-muted">(ไม่ใส่ก็ได้)</span></span>
        <input value={supplier} maxLength={80} onChange={e => setSupplier(e.target.value)} placeholder="เช่น ร้านผ้าประตูน้ำ" className={fieldClass} />
      </label>
      {changing && (
        <label className="grid gap-1">
          <span className="font-medium">เหตุผลที่เลื่อน <span className="font-normal text-muted">(ต้องใส่เมื่อเปลี่ยนวัน)</span></span>
          <input value={reason} maxLength={200} onChange={e => setReason(e.target.value)} placeholder="เช่น ร้านของหมด ได้พรุ่งนี้" className={fieldClass} />
        </label>
      )}
      {problem && <p role="alert" className="text-danger">{problem}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={busy || !eta} className={primaryBtn}>{busy ? 'กำลังบันทึก…' : 'บันทึก'}</button>
        <button type="button" disabled={busy} className={secondaryBtn} onClick={onDone}>ยกเลิก</button>
        {!eta && <span className="text-muted">เลือกวันเวลาที่ของจะถึงก่อน</span>}
      </div>
    </form>
  )
}

function CancelForm({ po, busy, run, onDone }: { po: PurchaseOrder; busy: boolean; run: Run; onDone: () => void }) {
  const [reason, setReason] = useState('')
  return (
    <form className="grid gap-3 rounded-xl bg-danger-soft/40 p-3" data-unsaved onSubmit={e => {
      e.preventDefault()
      if (!reason.trim()) return
      void run(async () => cancelPurchaseOrder(po.id, reason), `ยกเลิกใบ ${po.docNo} แล้ว`).then(ok => { if (ok) onDone() })
    }}>
      <label className="grid gap-1">
        <span className="font-semibold">เหตุผลที่ยกเลิกใบ {po.docNo}</span>
        <input value={reason} maxLength={200} onChange={e => setReason(e.target.value)} placeholder="เช่น ลูกค้าส่งผ้ามาเอง" className={fieldClass} />
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <button type="submit" disabled={busy || !reason.trim()} className={dangerBtn}>ยืนยันยกเลิกใบ</button>
        <button type="button" disabled={busy} className={secondaryBtn} onClick={onDone}>ไม่ยกเลิก</button>
        {!reason.trim() && <span className="text-muted">ใส่เหตุผลก่อน</span>}
      </div>
    </form>
  )
}

function EditPo({ po, jobId, orders, busy, run, onDone }: { po: PurchaseOrder; jobId: string; orders: PurchaseOrder[]; busy: boolean; run: Run; onDone: () => void }) {
  const [materials, setMaterials] = useState<PoMaterial[] | 'loading' | string>('loading')
  useEffect(() => {
    let live = true
    loadJobMaterials(jobId).then(m => { if (live) setMaterials(m) }, (e: unknown) => { if (live) setMaterials(e instanceof Error ? e.message : 'โหลดไม่สำเร็จ') })
    return () => { live = false }
  }, [jobId])
  if (materials === 'loading') return <p role="status" className="text-muted">กำลังโหลดรายการวัตถุดิบ…</p>
  if (typeof materials === 'string') return <p role="alert" className="text-danger">โหลดรายการวัตถุดิบไม่สำเร็จ · {materials}</p>
  const initial: DraftLine[] = po.lines.flatMap(l => l.materialId ? [{ materialId: l.materialId, name: l.name, qty: String(l.qty), unit: l.unit, note: l.note ?? '' }] : [])
  return (
    <DraftForm title={`แก้รายการใบ ${po.docNo}`} hint="เปลี่ยนจำนวนหรือหน่วยแล้ว ราคาที่จัดซื้อใส่ไว้ของรายการนั้นจะถูกล้าง ให้จัดซื้อใส่ราคาใหม่" materials={buyableMaterials(materials, orders, po.id)} initial={initial} supplier={po.supplier ?? ''} note={po.note ?? ''} busy={busy}
      onCancel={onDone}
      onSubmit={async (lines, supplier, note) => {
        if (await run(async () => updatePurchaseOrder(po.id, lines, supplier, note), `แก้ใบ ${po.docNo} แล้ว`)) onDone()
      }} />
  )
}

function DraftForm({ title, hint, materials, initial, supplier: supplier0, note: note0, busy, onCancel, onSubmit }: {
  title: string; hint?: string; materials: PoMaterial[]; initial: DraftLine[]; supplier: string; note: string; busy: boolean
  onCancel: () => void; onSubmit: (lines: DraftLine[], supplier: string, note: string) => Promise<void>
}) {
  const [lines, setLines] = useState<DraftLine[]>(initial)
  const [supplier, setSupplier] = useState(supplier0)
  const [note, setNote] = useState(note0)
  const [touched, setTouched] = useState(false)
  const sending = useRef(false)
  const unitList = useId()
  const picked = new Map(lines.map(l => [l.materialId, l]))
  const problem = draftProblem(lines)
  const toggle = (m: PoMaterial) => setLines(ls => picked.has(m.id) ? ls.filter(l => l.materialId !== m.id) : [...ls, { materialId: m.id, name: m.name, qty: '', unit: '', note: '' }])
  const patch = (id: number, p: Partial<DraftLine>) => setLines(ls => ls.map(l => l.materialId === id ? { ...l, ...p } : l))
  const buyable = useMemo(() => new Set(materials.map(m => m.id)), [materials])
  const all = [...materials, ...lines.filter(l => !buyable.has(l.materialId)).map(l => ({ id: l.materialId, name: l.name, checked_at: null, eta: null, stock_item_id: null, key: null }))]
  const unavailable = lines.filter(l => !buyable.has(l.materialId))
  const blocked = unavailable.length > 0 ? `เอา ${unavailable.map(l => `"${l.name}"`).join(', ')} ออกก่อน (ซื้อไม่ได้แล้ว)` : null

  async function submit(e: FormEvent) {
    e.preventDefault()
    setTouched(true)
    if (problem || blocked || sending.current) return
    sending.current = true
    await onSubmit(lines, supplier, note)
    sending.current = false
  }

  return (
    <form onSubmit={e => void submit(e)} className="grid gap-4 rounded-2xl border border-brand/30 bg-card p-4 shadow-card" data-po-form="draft" data-unsaved>
      <div>
        <h2 className="text-lg font-bold">{title}</h2>
        <p className="text-muted">เลือกวัตถุดิบจากรายการของงานนี้ แล้วใส่จำนวนที่จะซื้อ · ของสต็อก ฟิล์ม และของที่ได้รับแล้วไม่ขึ้นที่นี่</p>
        {hint && <p className="text-muted">{hint}</p>}
      </div>
      {all.length === 0 && <p className="text-muted">ไม่มีรายการที่ต้องซื้อ</p>}
      <datalist id={unitList}>{UNITS.map(u => <option key={u} value={u} />)}</datalist>
      <ul className="grid gap-2">
        {all.map(m => {
          const l = picked.get(m.id)
          const gone = !buyable.has(m.id)
          return (
            <li key={m.id} className={`grid gap-2 rounded-xl border p-2 ${l ? 'border-brand/40 bg-brand-soft/40' : 'border-line'}`}>
              <button type="button" role="checkbox" aria-checked={!!l} disabled={busy} onClick={() => toggle(m)}
                className="flex min-h-12 min-w-0 items-center gap-3 rounded-lg px-2 text-left">
                <span aria-hidden className={`grid size-7 shrink-0 place-items-center rounded-md border-2 ${l ? 'border-brand bg-brand text-white' : 'border-line'}`}>{l && <IconCheck className="size-5" />}</span>
                <span className="min-w-0">
                  <span className="block font-semibold [overflow-wrap:anywhere]">{m.name}</span>
                  {gone && <span className="block text-sm text-danger">ซื้อไม่ได้แล้ว (ได้รับแล้ว · อยู่ในใบอื่น · ผูกสต็อก หรือถูกลบ) · กดเพื่อเอาออก</span>}
                </span>
              </button>
              {l && !gone && (
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-[8rem_8rem_minmax(0,1fr)]">
                  <label className="grid gap-1"><span className="text-sm font-medium">จำนวน</span>
                    <input inputMode="decimal" autoComplete="off" value={l.qty} placeholder="60" aria-invalid={touched && parsePoQty(l.qty) === null}
                      onChange={e => patch(m.id, { qty: asciiDigits(e.target.value).replace(/[^\d.,]/g, '').slice(0, 12) })} className={fieldClass} /></label>
                  <label className="grid gap-1"><span className="text-sm font-medium">หน่วย</span>
                    <input list={unitList} value={l.unit} maxLength={20} placeholder="หลา" onChange={e => patch(m.id, { unit: e.target.value })} className={fieldClass} /></label>
                  <label className="col-span-2 grid gap-1 sm:col-span-1"><span className="text-sm font-medium">รายละเอียด <span className="font-normal text-muted">(สี · เบอร์ · ไม่ใส่ก็ได้)</span></span>
                    <input value={l.note} maxLength={200} placeholder="เช่น สีดำ หน้ากว้าง 60 นิ้ว" onChange={e => patch(m.id, { note: e.target.value })} className={fieldClass} /></label>
                </div>
              )}
            </li>
          )
        })}
      </ul>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="grid gap-1"><span className="font-medium">ร้าน / คู่ค้า <span className="font-normal text-muted">(ไม่ใส่ก็ได้ · จัดซื้อใส่ทีหลังได้)</span></span>
          <input value={supplier} maxLength={80} onChange={e => setSupplier(e.target.value)} placeholder="เช่น ร้านผ้าประตูน้ำ" className={fieldClass} /></label>
        <label className="grid gap-1"><span className="font-medium">หมายเหตุถึงจัดซื้อ <span className="font-normal text-muted">(ไม่ใส่ก็ได้)</span></span>
          <input value={note} maxLength={300} onChange={e => setNote(e.target.value)} placeholder="เช่น ต้องได้ก่อนวันพุธ" className={fieldClass} /></label>
      </div>
      {blocked && <p role="alert" className="text-danger">{blocked}</p>}
      {touched && !blocked && problem && <p role="alert" className="text-danger">{problem}</p>}
      <div className="flex flex-wrap items-center gap-2">
        <button type="submit" disabled={busy || lines.length === 0 || lines.length > MAX_PO_LINES || !!blocked} className={primaryBtn}>
          <IconCart className="size-5" />{busy ? 'กำลังบันทึก…' : `บันทึก ${lines.length} รายการ`}
        </button>
        <button type="button" disabled={busy} className={secondaryBtn} onClick={onCancel}>ยกเลิก</button>
        {lines.length === 0 && <span className="text-muted">เลือกวัตถุดิบอย่างน้อย 1 รายการ</span>}
        {lines.length > MAX_PO_LINES && <span className="text-danger">ใบเดียวไม่เกิน {MAX_PO_LINES} รายการ</span>}
      </div>
    </form>
  )
}
