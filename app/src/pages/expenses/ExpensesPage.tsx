import { useCallback, useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { canAddExpense, canPriceStock, canSeeJobCosts, type EmployeeRole } from '../../auth/access'
import { DateInput } from '../../components/DateTimeInput'
import { dangerBtn, fieldClass, primaryBtn, secondaryBtn } from '../../components/Dialog'
import { IconAlertCircle, IconCalculator, IconCamera, IconCart, IconCheck, IconPlus, IconSearch } from '../../components/icons'
import { CostGroups, CostPills } from '../../components/JobCostDetail'
import { Card, CardHeader } from '../../components/ui'
import {
  addExpense, baht, costBeforeVat, draftForGap, emptyDraft, EXPENSE_CATEGORIES, EXPENSE_LABEL, EXPENSE_SEARCH_LIMIT, expenseProblem, expenseTotal, GAP_LABEL, gapChoices, hasReceipt, linkGap,
  loadExpenseJob, loadExpenses, loadGaps, loadPastNames, pricedElsewhere, receiptUses, searchExpenseJobs, thaiDay, uploadReceipt, voidExpense,
  type CostGap, type Expense, type ExpenseDraft, type ExpenseJob, type PastNames, type ReceiptUse, type VatChoice,
} from '../../data/expenses'
import { costText, loadJobCosts, pieceText, type JobCostSummary } from '../../data/jobCosts'
import { staffNames } from '../../data/lookups'
import { mockupThumbUrl, signMockups } from '../../data/mockups'
import { asciiDigits, parseAmount, qtyText, thaiDateTime } from '../../data/purchase'
import { requestSlot } from '../../data/requestId'
import { applyRead, clearFilled, confirmSlip, slipProblem, takeSlipValue, type SlipState } from '../../data/slipFill'
import { closeSlipReader, readSlip } from '../../data/slipReader'
import { bangkokDate } from '../../data/stock'
import { isJobId, type RpcResult } from '../../data/useFactoryData'
import { SlipReview } from './SlipReview'

type Ready = { job: ExpenseJob; gaps: CostGap[]; expenses: Expense[]; names: Map<string, string>; cost: JobCostSummary | 'failed' | null }
type Load = { status: 'loading' } | { status: 'missing' } | { status: 'error'; message: string } | { status: 'ready'; data: Ready; refreshError: string | null }
type Notice = { ok: boolean; text: string } | null
type Editing = { key: string; title: string; draft: ExpenseDraft; gap: CostGap | null } | null
type SaveResult = 'saved' | 'refused' | 'unsure'

const VAT_CHOICES: [VatChoice, string][] = [['included', 'รวม VAT แล้ว'], ['excluded', 'ไม่รวม VAT']]

const gapKey = (g: CostGap) => `${g.source}:${g.ref ?? ''}`
const gapName = (g: CostGap) => g.item && g.item !== GAP_LABEL[g.source] ? `${GAP_LABEL[g.source]} · ${g.item}` : GAP_LABEL[g.source]
const PHASE_NOTE: Record<string, string> = { done: 'งานเสร็จแล้ว', cancelled: 'งานยกเลิกแล้ว' }

export default function ExpensesPage({ openId, role }: { openId: string; role: EmployeeRole }) {
  return (
    <div className="mx-auto grid w-full max-w-3xl grid-cols-[minmax(0,1fr)] gap-4 p-3 sm:p-6">
      {isJobId(openId) ? <JobExpenses jobId={openId.toLowerCase()} role={role} /> : <PickJob missing={!!openId} />}
    </div>
  )
}

function Title({ children }: { children: ReactNode }) {
  return <h1 className="flex items-center gap-2 text-2xl font-bold"><IconCalculator className="size-6 shrink-0 text-brand" />{children}</h1>
}

function PickJob({ missing }: { missing: boolean }) {
  const [query, setQuery] = useState('')
  const [found, setFound] = useState<{ q: string; jobs: ExpenseJob[]; error?: string } | null>(null)
  const term = query.trim()
  const ready = term.length >= 2
  useEffect(() => {
    if (!ready) return
    const controller = new AbortController()
    const timer = setTimeout(() => {
      searchExpenseJobs(term, controller.signal)
        .then(jobs => { if (!controller.signal.aborted) setFound({ q: term, jobs }) })
        .catch((e: unknown) => { if (!controller.signal.aborted) setFound({ q: term, jobs: [], error: e instanceof Error ? e.message : 'ลองอีกครั้ง' }) })
    }, 300)
    return () => { clearTimeout(timer); controller.abort() }
  }, [term, ready])
  const result = ready && found?.q === term ? found : null
  return (
    <>
      <div className="grid gap-1">
        <Title>ค่าใช้จ่ายของงาน</Title>
        <p className="text-muted">ค้นงานที่จะบันทึกค่าจ้างบริษัทนอก ค่าฟิล์ม ค่าขนส่ง หรือค่าใช้จ่ายอื่น</p>
      </div>
      {missing && <p role="alert" className="text-danger">ไม่พบงานนี้ · ค้นหาใหม่</p>}
      <label className="relative block">
        <span className="sr-only">ค้นหางาน</span>
        <IconSearch className="pointer-events-none absolute top-1/2 left-3 size-5 -translate-y-1/2 text-muted" />
        <input value={query} onChange={e => setQuery(e.target.value)} autoComplete="off" placeholder="ค้นเลขงาน · ลูกค้า · ชื่องาน" className={`${fieldClass} pl-10 text-ellipsis`} />
      </label>
      {!ready && <p className="text-muted">พิมพ์อย่างน้อย 2 ตัว</p>}
      {ready && !result && <p role="status" className="text-muted">กำลังค้นหา…</p>}
      {result?.error && <p role="alert" className="text-danger">ค้นหาไม่สำเร็จ · {result.error}</p>}
      {result && !result.error && result.jobs.length === 0 && <p role="status" className="text-muted">ไม่พบงานที่ตรงกับ "{term}"</p>}
      {result && result.jobs.length > 0 && (
        <ul className="grid gap-2">
          {result.jobs.map(j => (
            <li key={j.id}>
              <a href={`#/expenses?id=${j.id}`} className="grid min-h-12 rounded-xl border border-line bg-card px-4 py-2 hover:bg-brand-soft">
                <span className="font-semibold">{j.no}{PHASE_NOTE[j.phase] && <span className="font-normal text-muted"> · {PHASE_NOTE[j.phase]}</span>}</span>
                <span className="text-muted [overflow-wrap:anywhere]">{j.customer} · {j.jobName}</span>
              </a>
            </li>
          ))}
        </ul>
      )}
      {result?.jobs.length === EXPENSE_SEARCH_LIMIT && <p className="text-muted">แสดง {EXPENSE_SEARCH_LIMIT} งานล่าสุด · พิมพ์เพิ่มเพื่อให้แคบลง</p>}
    </>
  )
}

function JobExpenses({ jobId, role }: { jobId: string; role: EmployeeRole }) {
  const [load, setLoad] = useState<Load>({ status: 'loading' })
  const [nonce, setNonce] = useState(0)
  const [notice, setNotice] = useState<Notice>(null)
  const [busy, setBusy] = useState(false)
  const [editing, setEditing] = useState<Editing>(null)
  const [slot] = useState(() => requestSlot())
  const reload = useCallback(() => setNonce(n => n + 1), [])
  const canAdd = canAddExpense(role)
  const seesCost = canSeeJobCosts(role)

  useEffect(() => {
    let live = true
    void (async () => {
      try {
        const [job, gaps, expenses, names, cost] = await Promise.all([
          loadExpenseJob(jobId), loadGaps(jobId), loadExpenses(jobId), staffNames.get().catch(() => new Map<string, string>()),
          seesCost ? loadJobCosts({ job: jobId }).then(list => list[0] ?? null).catch(() => 'failed' as const) : null,
        ])
        if (live) setLoad(job ? { status: 'ready', data: { job, gaps, expenses, names, cost }, refreshError: null } : { status: 'missing' })
      } catch (e) {
        const message = e instanceof Error ? e.message : 'โหลดไม่สำเร็จ'
        if (live) setLoad(prev => prev.status === 'ready' ? { ...prev, refreshError: message } : { status: 'error', message })
      }
    })()
    return () => { live = false }
  }, [jobId, nonce, seesCost])

  const [today, setToday] = useState(() => bangkokDate(new Date()))
  useEffect(() => {
    const onFocus = () => { if (document.visibilityState === 'visible') { setToday(bangkokDate(new Date())); reload() } }
    document.addEventListener('visibilitychange', onFocus)
    return () => document.removeEventListener('visibilitychange', onFocus)
  }, [reload])

  useEffect(() => {
    const timer = window.setInterval(() => setToday(bangkokDate(new Date())), 30_000)
    return () => window.clearInterval(timer)
  }, [])

  async function run(task: () => Promise<RpcResult<unknown>>, ok: string) {
    setBusy(true)
    setNotice(null)
    const r = await task()
    setBusy(false)
    setNotice(r.ok ? { ok: true, text: ok } : { ok: false, text: r.reason })
    if (r.ok || r.unsure) reload()
    return r
  }

  // กดยืนยัน "ไม่ซ้ำ" หลังรอบแรกไม่ได้คำตอบ ต้องใช้เลขคำขอเดิม ไม่อย่างนั้นบันทึกเป็น 2 รายการ
  async function save(draft: ExpenseDraft, text: string): Promise<SaveResult> {
    const r = await run(async () => addExpense(jobId, draft, slot.idFor(JSON.stringify({ ...draft, receiptShared: false }))), text)
    if (r.ok) { slot.clear(); setEditing(null) }
    return r.ok ? 'saved' : r.unsure ? 'unsure' : 'refused'
  }

  if (load.status === 'loading') return <><Title>ค่าใช้จ่ายของงาน</Title><p role="status" className="text-muted">กำลังโหลด…</p></>
  if (load.status === 'missing') return <PickJob missing />
  if (load.status === 'error') {
    return (
      <>
        <Title>ค่าใช้จ่ายของงาน</Title>
        <p role="alert" className="text-danger">โหลดค่าใช้จ่ายไม่สำเร็จ · {load.message}</p>
        <button type="button" className={`${secondaryBtn} justify-self-start`} onClick={() => { setLoad({ status: 'loading' }); reload() }}>ลองอีกครั้ง</button>
      </>
    )
  }

  const { job, gaps, expenses, names, cost } = load.data
  const active = expenses.filter(e => !e.voidedAt)
  const voided = expenses.filter(e => e.voidedAt)
  const open = (next: NonNullable<Editing>) => { setNotice(null); setEditing(next) }
  const form = editing && (
    <ExpenseForm key={editing.key} title={editing.title} initial={editing.draft} gaps={gaps} jobId={job.id} today={today} busy={busy}
      onCancel={() => setEditing(null)} onSave={d => save(d, `บันทึก${d.category === 'other' ? d.item.trim() : d.category ? EXPENSE_LABEL[d.category] : ''} ${d.amount} บาท${d.vat === 'included' ? ' (รวม VAT) ' : ''}แล้ว`)} />
  )
  // คนอื่นใส่ราคารายการนี้ระหว่างที่ฟอร์มเปิดอยู่ ฟอร์มต้องไม่ย้ายที่ เพราะที่พิมพ์ไว้จะหาย
  const kept = editing?.gap && !gaps.some(g => gapKey(g) === editing.key) ? editing.gap : null
  const shownGaps = kept ? [...gaps, kept] : gaps
  return (
    <>
      <div className="grid gap-1">
        <Title>ค่าใช้จ่าย · {job.no}</Title>
        <p className="text-muted [overflow-wrap:anywhere]">{job.customer} · {job.jobName} · {qtyText(job.qty)} {job.unit}{PHASE_NOTE[job.phase] ? ` · ${PHASE_NOTE[job.phase]}` : ''}</p>
      </div>
      {load.refreshError && (
        <div role="alert" className="flex flex-wrap items-center gap-2 rounded-xl bg-warn-soft p-3 text-warn">
          <span className="min-w-0 flex-1 font-semibold">อัปเดตข้อมูลล่าสุดไม่สำเร็จ · ที่เห็นอาจไม่ใช่ล่าสุด ({load.refreshError})</span>
          <button type="button" className={secondaryBtn} onClick={reload}>ลองอีกครั้ง</button>
        </div>
      )}
      {notice && <p role={notice.ok ? 'status' : 'alert'} className={`sticky top-2 z-10 rounded-xl p-3 font-semibold shadow-sm ${notice.ok ? 'bg-ok-soft text-ok' : 'bg-danger-soft text-danger'}`}>{notice.text}</p>}

      {cost === 'failed' && <p role="alert" className="text-danger">โหลดต้นทุนรวมของงานไม่สำเร็จ · บันทึกค่าใช้จ่ายได้ตามปกติ</p>}
      {cost && cost !== 'failed' && (
        <Card className="grid gap-1.5 p-4 sm:px-5" data-cost-total>
          <div className="flex flex-wrap items-baseline justify-between gap-x-3">
            <h2 className="text-lg font-bold">ต้นทุนรวมของงาน</h2>
            <p className="text-lg font-bold tabular-nums">{costText(cost)}{cost.perPiece !== null && <span className="font-normal text-muted"> · {pieceText(cost.perPiece)} บาท / {job.unit}</span>}</p>
          </div>
          {cost.job.qty_pending && <p className="text-muted">รอนับหลังตัด จึงยังไม่คิดต่อชิ้น</p>}
          <CostGroups cost={cost} />
          <CostPills cost={cost} />
        </Card>
      )}

      {shownGaps.length > 0 ? (
        <Card className="pb-4">
          <CardHeader icon={IconAlertCircle} tone="warn" title={gaps.length ? `ยังขาดราคา ${gaps.length} รายการ` : 'รายการที่ระบบรู้มีราคาครบแล้ว'} sub="ใส่ครบแล้วต้นทุนของงานจึงถูกต้อง" />
          <ul className="grid gap-2 px-4 sm:px-5">
            {shownGaps.map(g => (
              <li key={gapKey(g)} data-gap={g.source} className="grid gap-2 rounded-xl border border-line p-3">
                <GapText gap={g} />
                {g === kept && <p role="status" className="font-semibold text-warn">รายการนี้ไม่ขาดราคาแล้ว อาจมีคนใส่ไปก่อน · ดูค่าใช้จ่ายที่บันทึกแล้วด้านล่างก่อนบันทึก</p>}
                {editing?.key === gapKey(g) ? form : canAdd && (
                  <GapActions gap={g} jobId={job.id} role={role} today={today} busy={busy}
                    onPrice={draft => open({ key: gapKey(g), title: `ใส่ราคา ${gapName(g)}`, draft, gap: g })}
                    onFree={draft => void save({ ...draft, amount: '0', note: 'ไม่มีค่าใช้จ่าย' }, `บันทึก "${gapName(g)}" ว่าไม่มีค่าใช้จ่ายแล้ว`)} />
                )}
              </li>
            ))}
          </ul>
        </Card>
      ) : <p className="flex items-center gap-2 rounded-xl bg-ok-soft p-3 font-semibold text-ok"><IconCheck className="size-5 shrink-0" />รายการที่ระบบรู้มีราคาครบแล้ว</p>}

      {canAdd && (editing?.key === 'new' ? <Card className="p-4">{form}</Card> : (
        <button type="button" className={`${primaryBtn} w-full sm:w-auto sm:justify-self-start`} disabled={busy}
          onClick={() => open({ key: 'new', title: 'บันทึกค่าใช้จ่าย', draft: emptyDraft(today), gap: null })}>
          <IconPlus className="size-5" />บันทึกค่าใช้จ่าย
        </button>
      ))}

      <Card className="pb-4">
        <CardHeader title="ค่าใช้จ่ายที่บันทึกแล้ว" sub="ไม่รวมของจากสต็อกและใบจัดซื้อ ซึ่งระบบคิดให้เอง" />
        <div className="grid gap-2 px-4 sm:px-5">
          {active.length === 0 && <p className="text-muted">ยังไม่มีค่าใช้จ่ายที่บันทึก</p>}
          <ul className="grid gap-2">
            {active.map(e => (
              <ExpenseRow key={e.id} expense={e} names={names} canVoid={canAdd} busy={busy}
                onVoid={async reason => {
                  const { ok } = await run(async () => voidExpense(e.id, reason), `ยกเลิก${EXPENSE_LABEL[e.category]} ${baht(e.amount)} บาทแล้ว`)
                  if (ok) slot.clear()
                  return ok
                }} />
            ))}
          </ul>
          {active.length > 0 && <p className="text-right text-lg font-bold tabular-nums">รวม {baht(expenseTotal(active))} บาท</p>}
          {voided.length > 0 && (
            <details className="group">
              <summary className="flex min-h-12 cursor-pointer items-center font-semibold text-brand underline">รายการที่ยกเลิก ({voided.length})</summary>
              <ul className="hidden gap-2 group-open:grid">
                {voided.map(e => (
                  <li key={e.id} className="rounded-xl bg-paper px-3 py-2 text-muted [overflow-wrap:anywhere]">
                    <span className="line-through">{EXPENSE_LABEL[e.category]}{e.category === 'other' && e.item ? ` · ${e.item}` : ''} {baht(e.amount)} บาท</span> · {e.voidReason}
                    {e.voidedAt && ` · ${thaiDateTime(e.voidedAt)} น.`}{e.voidedBy && names.get(e.voidedBy) ? ` · ${names.get(e.voidedBy)}` : ''}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
      </Card>
      <div className="flex flex-wrap gap-2">
        <a href={`#/purchase?id=${job.id}`} className={secondaryBtn}><IconCart className="size-5" />ใบจัดซื้อของงานนี้</a>
        <a href="#/expenses" className={secondaryBtn}><IconSearch className="size-5" />ค้นงานอื่น</a>
      </div>
    </>
  )
}

function GapText({ gap: g }: { gap: CostGap }) {
  const when = g.source === 'outsource' ? 'ส่งเมื่อ' : g.source === 'po' ? 'สั่งเมื่อ' : 'ได้รับ'
  const more = [g.detail, g.at ? `${when} ${thaiDateTime(g.at)} น.` : null].filter(Boolean).join(' · ')
  return (
    <div className="min-w-0 [overflow-wrap:anywhere]">
      <p className="flex flex-wrap items-baseline justify-between gap-x-3">
        <span className="font-semibold">{gapName(g)}</span>
        {g.qty !== null && <span className="tabular-nums">{qtyText(g.qty)} {g.unit}</span>}
      </p>
      {more && <p className="text-muted">{more}</p>}
    </div>
  )
}

function GapActions({ gap, jobId, role, today, busy, onPrice, onFree }: {
  gap: CostGap; jobId: string; role: EmployeeRole; today: string; busy: boolean; onPrice: (d: ExpenseDraft) => void; onFree: (d: ExpenseDraft) => void
}) {
  if (gap.source === 'po') return <a href={`#/purchase?id=${jobId}`} className={`${secondaryBtn} justify-self-start`}>ใส่ราคาที่ใบจัดซื้อ</a>
  if (gap.source === 'stock') {
    return canPriceStock(role)
      ? <a href="#/stock" className={`${secondaryBtn} justify-self-start`}>ใส่ราคาที่หน้าสต็อก</a>
      : <p className="text-muted">แอดมินหรือผู้บริหารใส่ราคาที่หน้าสต็อก</p>
  }
  const draft = draftForGap(gap, today)
  if (!draft) return null
  return (
    <div className="flex flex-wrap gap-2">
      <button type="button" className={secondaryBtn} disabled={busy} onClick={() => onPrice(draft)}>ใส่ราคา</button>
      <button type="button" className="min-h-12 rounded-xl px-3 font-semibold text-brand underline disabled:opacity-60" disabled={busy} onClick={() => onFree(draft)}>ไม่มีค่าใช้จ่าย</button>
    </div>
  )
}

function ExpenseForm({ title, initial, gaps, jobId, today, busy, onSave, onCancel }: {
  title: string; initial: ExpenseDraft; gaps: CostGap[]; jobId: string; today: string; busy: boolean; onSave: (d: ExpenseDraft) => Promise<SaveResult>; onCancel: () => void
}) {
  const [{ draft, slip }, setForm] = useState<{ draft: ExpenseDraft; slip: SlipState | null }>({ draft: initial, slip: null })
  const [defaultDate, setDefaultDate] = useState(initial.spentOn)
  if (today !== defaultDate) {
    setDefaultDate(today)
    if (draft.spentOn === defaultDate && slip?.filled.spentOn === undefined) setForm(f => ({ ...f, draft: { ...f.draft, spentOn: today } }))
  }
  const setDraft = (change: (d: ExpenseDraft) => ExpenseDraft) => setForm(f => ({ ...f, draft: change(f.draft) }))
  const [touched, setTouched] = useState(false)
  const [answered, setAnswered] = useState(false)
  const [past, setPast] = useState<PastNames>({ payees: [], payers: [], items: [] })
  const [uses, setUses] = useState<ReceiptUse[]>([])
  const [checking, setChecking] = useState(false)
  const [photoBusy, setPhotoBusy] = useState(false)
  const [failed, setFailed] = useState<string | null>(null)
  const sending = useRef(false)
  const unanswered = useRef('')
  useEffect(() => {
    let live = true
    loadPastNames().then(names => { if (live) setPast(names) }).catch(() => undefined)
    return () => { live = false }
  }, [])
  const reader = useRef<AbortController | null>(null)
  const gone = useRef(false)
  useEffect(() => {
    gone.current = false
    return () => { gone.current = true; reader.current?.abort(); closeSlipReader() }
  }, [])
  const photo = slip?.photo
  useEffect(() => photo ? () => URL.revokeObjectURL(photo) : undefined, [photo])
  const reading = !!slip && !slip.result
  const choices = initial.category ? [] : gapChoices(gaps, draft.category)
  const elsewhere = initial.category ? [] : pricedElsewhere(gaps, draft.category)
  const problem = expenseProblem(draft) ?? (choices.length && !answered ? 'เลือกว่าเป็นค่าของรายการไหน' : null) ?? slipProblem(slip, draft)
  const amountId = useId(), dateId = useId(), payeeList = useId(), payerList = useId(), itemList = useId()
  const set = (p: Partial<ExpenseDraft>) => setDraft(d => ({ ...d, ...p }))
  const setReceipt = (p: Partial<ExpenseDraft>) => { setUses([]); setFailed(null); set(p) }
  const typed = parseAmount(draft.amount)
  const locked = busy || checking || photoBusy || reading
  async function startReading(file: File) {
    reader.current?.abort()
    const mine = new AbortController()
    reader.current = mine
    const result = await readSlip(file, today, past, mine.signal)
    if (mine.signal.aborted) return
    setForm(f => f.slip ? applyRead(f.draft, f.slip, result, defaultDate) : f)
  }
  function changePhoto(picked: { path: string; file: File } | null) {
    if (gone.current) return
    reader.current?.abort()
    setUses([])
    setFailed(null)
    const url = picked && URL.createObjectURL(picked.file)
    setForm(f => ({
      draft: { ...(f.slip ? clearFilled(f.draft, f.slip.filled, defaultDate) : f.draft), receiptPath: picked?.path ?? null },
      slip: picked && url ? { photo: url, file: picked.file, result: null, filled: {}, checkedAs: null } : null,
    }))
    if (picked) void startReading(picked.file)
  }
  function submit(e: FormEvent) {
    e.preventDefault()
    setTouched(true)
    if (problem || locked || sending.current) return
    void send(draft)
  }
  async function send(d: ExpenseDraft) {
    sending.current = true
    setFailed(null)
    try {
      const key = JSON.stringify(d)
      if (hasReceipt(d) && !d.receiptShared && unanswered.current !== key) {
        setChecking(true)
        const r = await receiptUses(d)
        setChecking(false)
        if (!r.ok) { setFailed(`ตรวจใบเสร็จซ้ำไม่สำเร็จ · ${r.reason}`); return }
        if (r.data?.length) { setUses(r.data); return }
      }
      unanswered.current = await onSave(d) === 'unsure' ? key : ''
    } finally {
      sending.current = false
    }
  }
  return (
    <form onSubmit={submit} className="grid gap-3" data-expense-form data-unsaved>
      <h2 className="text-lg font-bold [overflow-wrap:anywhere]">{title}</h2>
      {!initial.category && (
        <div role="group" aria-label="หมวด" className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {EXPENSE_CATEGORIES.map(c => (
            <button key={c} type="button" aria-pressed={draft.category === c} onClick={() => { setAnswered(false); setDraft(d => linkGap({ ...d, category: c }, null)) }}
              className={`min-h-12 rounded-xl border px-2 font-semibold ${draft.category === c ? 'border-brand bg-brand text-white' : 'border-line bg-card hover:bg-brand-soft'}`}>{EXPENSE_LABEL[c]}</button>
          ))}
        </div>
      )}
      {draft.category === 'other' && (
        <label className="grid content-start gap-1">
          <span className="font-medium">ชื่อรายการ</span>
          <input value={draft.item} maxLength={80} list={itemList} autoComplete="off" onChange={e => set({ item: e.target.value })} placeholder="เช่น ค่าที่จอดรถ" className={fieldClass} data-item />
          <datalist id={itemList}>{past.items.map(n => <option key={n} value={n} />)}</datalist>
        </label>
      )}
      {choices.length > 0 && (
        <div role="group" aria-label="เป็นค่าของรายการไหน" className="grid gap-2">
          <p className="font-medium">เป็นค่าของรายการไหน</p>
          {[...choices, null].map(g => {
            const on = answered && (g ? (g.source === 'outsource' ? draft.run : draft.material) === g.ref : draft.run === null && draft.material === null)
            return (
              <button key={g ? gapKey(g) : 'none'} type="button" aria-pressed={on} onClick={() => { setAnswered(true); setDraft(d => linkGap(d, g)) }}
                className={`min-h-12 rounded-xl border px-3 py-2 text-left font-semibold [overflow-wrap:anywhere] ${on ? 'border-brand bg-brand text-white' : 'border-line bg-card hover:bg-brand-soft'}`}>
                {g ? [gapName(g), g.source === 'outsource' && g.detail].filter(Boolean).join(' · ') : 'รายการอื่น ไม่อยู่ในนี้'}
              </button>
            )
          })}
        </div>
      )}
      {elsewhere.length > 0 && (
        <p className="rounded-xl bg-warn-soft p-3 text-warn [overflow-wrap:anywhere]">
          ถ้าเป็นค่าของ <span className="font-semibold">{elsewhere.map(g => g.item ?? GAP_LABEL[g.source]).join(', ')}</span> อย่าใส่ที่นี่ จะนับเงินซ้ำ ·{' '}
          {elsewhere.some(g => g.source === 'po') ? <a href={`#/purchase?id=${jobId}`} className="font-semibold underline">ใส่ราคาที่ใบจัดซื้อ</a> : 'ให้แอดมินหรือผู้บริหารใส่ราคาที่หน้าสต็อก'}
        </p>
      )}
      <ReceiptPhoto path={draft.receiptPath} disabled={busy || checking} onBusy={setPhotoBusy} onChange={changePhoto} />
      {slip && (
        <SlipReview slip={slip} draft={draft} past={past} disabled={locked}
          onUse={(field, value) => { setReceipt({}); setForm(f => f.slip ? takeSlipValue(f.draft, f.slip, field, value) : f) }}
          onConfirm={() => setForm(f => ({ ...f, slip: f.slip && confirmSlip(f.slip, f.draft) }))}
          onRetry={() => { setForm(f => ({ ...f, slip: f.slip && { ...f.slip, result: null, checkedAs: null } })); void startReading(slip.file) }}
          onSkip={() => { reader.current?.abort(); setForm(f => ({ ...f, slip: f.slip && { ...f.slip, result: { kind: 'skipped' } } })) }} />
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="grid content-start gap-1">
          <label htmlFor={amountId} className="font-medium">จำนวนเงิน (บาท)</label>
          <input id={amountId} inputMode="decimal" autoComplete="off" value={draft.amount} placeholder="เช่น 1,250"
            onChange={e => set({ amount: asciiDigits(e.target.value).replace(/[^\d.,]/g, '').slice(0, 14) })} className={`${fieldClass} tabular-nums`} />
          <div role="group" aria-label="ยอดนี้รวม VAT หรือไม่" className="mt-1 grid grid-cols-2 gap-2">
            {VAT_CHOICES.map(([v, label]) => (
              <button key={v} type="button" aria-pressed={draft.vat === v} onClick={() => set({ vat: v })}
                className={`min-h-12 rounded-xl border px-2 font-semibold ${draft.vat === v ? 'border-brand bg-brand text-white' : 'border-line bg-card hover:bg-brand-soft'}`}>{label}</button>
            ))}
          </div>
          {draft.vat && typed !== null && typed > 0
            ? <p role="status" className="text-muted">นับเป็นต้นทุน <span className="font-semibold text-ink tabular-nums">{baht(costBeforeVat(typed, draft.vat))} บาท</span>{draft.vat === 'included' && ' (ถอด VAT 7% แล้ว)'}</p>
            : <p className="text-muted">ร้านที่ไม่มี VAT เลือก ไม่รวม VAT</p>}
        </div>
        <div className="grid content-start gap-1">
          <label htmlFor={dateId} className="font-medium">วันที่จ่าย</label>
          <DateInput id={dateId} label="วันที่จ่าย" value={draft.spentOn} max={today} onChange={v => set({ spentOn: v })} />
        </div>
        <label className="grid content-start gap-1">
          <span className="font-medium">ผู้รับเงิน / ร้าน <span className="font-normal text-muted">(ไม่ใส่ก็ได้)</span></span>
          <input value={draft.payee} maxLength={80} list={payeeList} autoComplete="off" onChange={e => setReceipt({ payee: e.target.value })} placeholder="เช่น บริษัทขนส่ง" className={fieldClass} data-payee />
          <datalist id={payeeList}>{past.payees.map(p => <option key={p} value={p} />)}</datalist>
        </label>
        <label className="grid content-start gap-1">
          <span className="font-medium">ผู้โอน <span className="font-normal text-muted">(ไม่ใส่ก็ได้)</span></span>
          <input value={draft.payer} maxLength={80} list={payerList} autoComplete="off" onChange={e => set({ payer: e.target.value })} placeholder="ชื่อคนที่โอนเงิน" className={fieldClass} data-payer />
          <datalist id={payerList}>{past.payers.map(p => <option key={p} value={p} />)}</datalist>
        </label>
        <label className="grid content-start gap-1">
          <span className="font-medium">เลขที่ใบเสร็จ / เลขอ้างอิงสลิป <span className="font-normal text-muted">(ไม่ใส่ก็ได้)</span></span>
          <input value={draft.receiptNo} maxLength={40} autoComplete="off" onChange={e => setReceipt({ receiptNo: e.target.value })} placeholder="เช่น IV-69001" className={fieldClass} data-receipt-no />
        </label>
        <label className="grid content-start gap-1">
          <span className="font-medium">หมายเหตุ <span className="font-normal text-muted">(ไม่ใส่ก็ได้)</span></span>
          <input value={draft.note} maxLength={200} onChange={e => set({ note: e.target.value })} placeholder="เช่น ส่งด่วน" className={fieldClass} />
        </label>
      </div>
      {touched && problem && <p role="alert" className="text-danger">{problem}</p>}
      {failed && <p role="alert" className="text-danger">{failed}</p>}
      {uses.length > 0 && (
        <div role="alert" className="grid gap-2 rounded-xl bg-warn-soft p-3 text-warn" data-receipt-uses>
          <p className="font-semibold">ใบเสร็จนี้อาจบันทึกไปแล้ว</p>
          <ul className="[overflow-wrap:anywhere]">
            {uses.map((u, i) => <li key={i}>งาน {u.job} · {[u.payee, `${baht(u.amount)} บาท`, `จ่าย ${thaiDay(u.spentOn)}`].filter(Boolean).join(' · ')}</li>)}
          </ul>
          <p>ถ้าใบเดียวจ่ายหลายงาน ให้ใส่เฉพาะยอดของงานนี้</p>
          <button type="button" disabled={locked} className={`${secondaryBtn} justify-self-start`} onClick={() => { if (!problem && !sending.current) void send({ ...draft, receiptShared: true }) }}>ไม่ซ้ำ บันทึกรายการนี้</button>
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={locked} className={primaryBtn}>{busy ? 'กำลังบันทึก…' : checking ? 'กำลังตรวจใบซ้ำ…' : photoBusy ? 'รอรูปอัปโหลด…' : reading ? 'กำลังอ่านสลิป…' : 'บันทึก'}</button>
        <button type="button" disabled={busy} className={secondaryBtn} onClick={onCancel}>ยกเลิก</button>
      </div>
    </form>
  )
}

function ReceiptPhoto({ path, disabled, onBusy, onChange }: { path: string | null; disabled: boolean; onBusy: (busy: boolean) => void; onChange: (picked: { path: string; file: File } | null) => void }) {
  const inputId = useId()
  const [uploading, setUploading] = useState(false)
  const [problem, setProblem] = useState('')
  const off = disabled || uploading
  async function pick(file: File) {
    setProblem('')
    setUploading(true); onBusy(true)
    const up = await uploadReceipt(file)
    setUploading(false); onBusy(false)
    if (up.ok) onChange({ path: up.path, file })
    else setProblem(up.reason)
  }
  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-center gap-3">
        {path && <ReceiptThumb path={path} />}
        <input id={inputId} type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" disabled={off} data-receipt-file
          onChange={e => { const file = e.target.files?.[0]; e.target.value = ''; if (file) void pick(file) }} />
        <label htmlFor={inputId} aria-disabled={off} className={`${secondaryBtn} ${off ? 'pointer-events-none opacity-60' : 'cursor-pointer'}`}>
          <IconCamera className="size-5 shrink-0" />{uploading ? 'กำลังอัปโหลดรูป…' : path ? 'เปลี่ยนรูป' : 'ถ่าย / เลือกรูปสลิปหรือใบเสร็จ'}
        </label>
        {path && <button type="button" disabled={off} className="min-h-12 rounded-xl px-2 font-semibold text-danger underline disabled:opacity-60" onClick={() => onChange(null)}>เอารูปออก</button>}
      </div>
      {!path && <p className="text-muted">สลิปโอนเงินกรุงไทย ระบบอ่านและกรอกให้ · รูปอื่นเก็บไว้เป็นหลักฐาน</p>}
      {problem && <p role="alert" className="text-danger">{problem}</p>}
    </div>
  )
}

function ReceiptThumb({ path }: { path: string }) {
  const [url, setUrl] = useState<string | null | undefined>(undefined)
  useEffect(() => {
    let live = true
    signMockups([path]).then(u => { if (live) setUrl(u.get(path) ?? null) }).catch(() => { if (live) setUrl(null) })
    return () => { live = false }
  }, [path])
  return url
    ? <a href={url} target="_blank" rel="noreferrer" className="shrink-0 justify-self-start" data-receipt-photo><img src={mockupThumbUrl(url)} alt="รูปใบเสร็จ" className="size-20 rounded-lg border border-line object-cover" /></a>
    : <span className="grid size-20 shrink-0 place-items-center rounded-lg border border-line bg-paper p-1 text-center text-sm text-muted">{url === null ? 'เปิดรูปไม่ได้' : 'กำลังโหลด'}</span>
}

function ExpenseRow({ expense: e, names, canVoid, busy, onVoid }: {
  expense: Expense; names: Map<string, string>; canVoid: boolean; busy: boolean; onVoid: (reason: string) => Promise<boolean>
}) {
  const [asking, setAsking] = useState(false)
  const [reason, setReason] = useState('')
  const who = e.by ? names.get(e.by) : undefined
  return (
    <li className="grid gap-1 rounded-xl border border-line p-3" data-expense={e.id}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 [overflow-wrap:anywhere]">
          <p className="font-semibold">{EXPENSE_LABEL[e.category]}{e.item ? ` · ${e.item}` : ''}</p>
          <p className="text-muted">{[e.payee, e.payer ? `ผู้โอน ${e.payer}` : null, e.receiptNo ? `ใบเสร็จ ${e.receiptNo}` : null, e.vatIncluded && e.receiptAmount !== null ? `ในใบ ${baht(e.receiptAmount)} บาท รวม VAT` : null, e.note, `จ่าย ${thaiDay(e.spentOn)}`, who ? `บันทึกโดย ${who}` : null].filter(Boolean).join(' · ')}</p>
        </div>
        <p className="shrink-0 text-lg font-bold tabular-nums">{baht(e.amount)} บาท</p>
      </div>
      {e.receiptPath && <ReceiptThumb path={e.receiptPath} />}
      {canVoid && !asking && (
        <button type="button" disabled={busy} onClick={() => setAsking(true)}
          className="min-h-12 justify-self-start rounded-xl pr-3 font-semibold text-danger underline disabled:opacity-60">ยกเลิกรายการนี้</button>
      )}
      {asking && (
        <form className="grid gap-2 rounded-xl bg-danger-soft/40 p-3" onSubmit={ev => { ev.preventDefault(); if (reason.trim()) void onVoid(reason) }}>
          <label className="grid gap-1">
            <span className="font-semibold">เหตุผลที่ยกเลิก</span>
            <input value={reason} maxLength={200} onChange={ev => setReason(ev.target.value)} placeholder="เช่น ใส่จำนวนเงินผิด" className={fieldClass} />
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <button type="submit" disabled={busy || !reason.trim()} className={dangerBtn}>ยืนยันยกเลิก</button>
            <button type="button" disabled={busy} className={secondaryBtn} onClick={() => setAsking(false)}>ไม่ยกเลิก</button>
            {!reason.trim() && <span className="text-muted">ใส่เหตุผลก่อน</span>}
          </div>
        </form>
      )}
    </li>
  )
}
