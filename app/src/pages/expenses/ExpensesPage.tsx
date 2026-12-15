import { useCallback, useEffect, useId, useState, type FormEvent, type ReactNode } from 'react'
import { canAddExpense, canManageStock, canSeeJobCosts, type EmployeeRole } from '../../auth/access'
import { DateInput } from '../../components/DateTimeInput'
import { dangerBtn, fieldClass, primaryBtn, secondaryBtn } from '../../components/Dialog'
import { IconAlertCircle, IconCalculator, IconCart, IconCheck, IconPlus, IconSearch } from '../../components/icons'
import { CostGroups, CostPills } from '../../components/JobCostDetail'
import { Card, CardHeader } from '../../components/ui'
import {
  addExpense, baht, draftForGap, emptyDraft, EXPENSE_CATEGORIES, EXPENSE_LABEL, EXPENSE_SEARCH_LIMIT, expenseProblem, expenseTotal, GAP_LABEL, gapChoices, linkGap,
  loadExpenseJob, loadExpenses, loadGaps, pricedElsewhere, searchExpenseJobs, thaiDay, voidExpense,
  type CostGap, type Expense, type ExpenseDraft, type ExpenseJob,
} from '../../data/expenses'
import { costText, loadJobCosts, pieceText, type JobCostSummary } from '../../data/jobCosts'
import { staffNames } from '../../data/lookups'
import { asciiDigits, qtyText, thaiDateTime } from '../../data/purchase'
import { requestSlot } from '../../data/requestId'
import { bangkokDate } from '../../data/stock'
import { isJobId } from '../../data/useFactoryData'

type Ready = { today: string; job: ExpenseJob; gaps: CostGap[]; expenses: Expense[]; names: Map<string, string>; cost: JobCostSummary | 'failed' | null }
type Load = { status: 'loading' } | { status: 'missing' } | { status: 'error'; message: string } | { status: 'ready'; data: Ready; refreshError: string | null }
type Notice = { ok: boolean; text: string } | null
type Editing = { key: string; title: string; draft: ExpenseDraft } | null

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
        if (live) setLoad(job ? { status: 'ready', data: { today: bangkokDate(new Date()), job, gaps, expenses, names, cost }, refreshError: null } : { status: 'missing' })
      } catch (e) {
        const message = e instanceof Error ? e.message : 'โหลดไม่สำเร็จ'
        if (live) setLoad(prev => prev.status === 'ready' ? { ...prev, refreshError: message } : { status: 'error', message })
      }
    })()
    return () => { live = false }
  }, [jobId, nonce, seesCost])

  useEffect(() => {
    const onFocus = () => { if (document.visibilityState === 'visible') reload() }
    document.addEventListener('visibilitychange', onFocus)
    return () => document.removeEventListener('visibilitychange', onFocus)
  }, [reload])

  async function run(task: () => Promise<{ ok: true } | { ok: false; reason: string }>, ok: string) {
    setBusy(true)
    setNotice(null)
    const r = await task()
    setBusy(false)
    setNotice(r.ok ? { ok: true, text: ok } : { ok: false, text: r.reason })
    if (r.ok) reload()
    return r.ok
  }

  async function save(draft: ExpenseDraft, text: string) {
    const ok = await run(async () => addExpense(jobId, draft, slot.idFor(JSON.stringify(draft))), text)
    if (ok) { slot.clear(); setEditing(null) }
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

  const { today, job, gaps, expenses, names, cost } = load.data
  const active = expenses.filter(e => !e.voidedAt)
  const voided = expenses.filter(e => e.voidedAt)
  const open = (next: NonNullable<Editing>) => { setNotice(null); setEditing(next) }
  const form = editing && (
    <ExpenseForm key={editing.key} title={editing.title} initial={editing.draft} gaps={gaps} jobId={job.id} today={today} busy={busy}
      onCancel={() => setEditing(null)} onSave={d => save(d, `บันทึก${d.category ? EXPENSE_LABEL[d.category] : ''} ${d.amount} บาทแล้ว`)} />
  )
  const formPlaced = editing?.key === 'new' || gaps.some(g => gapKey(g) === editing?.key)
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
          <CostGroups cost={cost} />
          <CostPills cost={cost} />
        </Card>
      )}

      {gaps.length > 0 ? (
        <Card className="pb-4">
          <CardHeader icon={IconAlertCircle} tone="warn" title={`ยังขาดราคา ${gaps.length} รายการ`} sub="ใส่ครบแล้วต้นทุนของงานจึงถูกต้อง" />
          <ul className="grid gap-2 px-4 sm:px-5">
            {gaps.map(g => (
              <li key={gapKey(g)} data-gap={g.source} className="grid gap-2 rounded-xl border border-line p-3">
                <GapText gap={g} />
                {editing?.key === gapKey(g) ? form : canAdd && (
                  <GapActions gap={g} jobId={job.id} role={role} today={today} busy={busy}
                    onPrice={draft => open({ key: gapKey(g), title: `ใส่ราคา ${gapName(g)}`, draft })}
                    onFree={draft => void save({ ...draft, amount: '0', note: 'ไม่มีค่าใช้จ่าย' }, `บันทึก "${gapName(g)}" ว่าไม่มีค่าใช้จ่ายแล้ว`)} />
                )}
              </li>
            ))}
          </ul>
        </Card>
      ) : <p className="flex items-center gap-2 rounded-xl bg-ok-soft p-3 font-semibold text-ok"><IconCheck className="size-5 shrink-0" />รายการที่ระบบรู้มีราคาครบแล้ว</p>}

      {canAdd && (editing?.key === 'new' || (editing && !formPlaced) ? <Card className="p-4">{form}</Card> : (
        <button type="button" className={`${primaryBtn} w-full sm:w-auto sm:justify-self-start`} disabled={busy}
          onClick={() => open({ key: 'new', title: 'บันทึกค่าใช้จ่าย', draft: emptyDraft(today) })}>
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
                  const ok = await run(async () => voidExpense(e.id, reason), `ยกเลิก${EXPENSE_LABEL[e.category]} ${baht(e.amount)} บาทแล้ว`)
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
                    <span className="line-through">{EXPENSE_LABEL[e.category]} {baht(e.amount)} บาท</span> · {e.voidReason}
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
    return canManageStock(role)
      ? <a href="#/stock" className={`${secondaryBtn} justify-self-start`}>ใส่ราคาที่หน้าสต็อก</a>
      : <p className="text-muted">แอดมินใส่ราคาที่หน้าสต็อก</p>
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
  title: string; initial: ExpenseDraft; gaps: CostGap[]; jobId: string; today: string; busy: boolean; onSave: (d: ExpenseDraft) => Promise<void>; onCancel: () => void
}) {
  const [draft, setDraft] = useState(initial)
  const [touched, setTouched] = useState(false)
  const [answered, setAnswered] = useState(false)
  const choices = initial.category ? [] : gapChoices(gaps, draft.category)
  const elsewhere = initial.category ? [] : pricedElsewhere(gaps, draft.category)
  const problem = expenseProblem(draft) ?? (choices.length && !answered ? 'เลือกว่าเป็นค่าของรายการไหน' : null)
  const amountId = useId(), dateId = useId()
  const set = (p: Partial<ExpenseDraft>) => setDraft(d => ({ ...d, ...p }))
  function submit(e: FormEvent) {
    e.preventDefault()
    setTouched(true)
    if (problem || busy) return
    void onSave(draft)
  }
  return (
    <form onSubmit={submit} className="grid gap-3" data-expense-form>
      <h2 className="text-lg font-bold [overflow-wrap:anywhere]">{title}</h2>
      {!initial.category && (
        <div role="group" aria-label="หมวด" className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {EXPENSE_CATEGORIES.map(c => (
            <button key={c} type="button" aria-pressed={draft.category === c} onClick={() => { setAnswered(false); setDraft(d => linkGap({ ...d, category: c }, null)) }}
              className={`min-h-12 rounded-xl border px-2 font-semibold ${draft.category === c ? 'border-brand bg-brand text-white' : 'border-line bg-card hover:bg-brand-soft'}`}>{EXPENSE_LABEL[c]}</button>
          ))}
        </div>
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
          {elsewhere.some(g => g.source === 'po') ? <a href={`#/purchase?id=${jobId}`} className="font-semibold underline">ใส่ราคาที่ใบจัดซื้อ</a> : 'ให้แอดมินใส่ราคาที่หน้าสต็อก'}
        </p>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="grid content-start gap-1">
          <label htmlFor={amountId} className="font-medium">จำนวนเงินก่อน VAT (บาท)</label>
          <input id={amountId} inputMode="decimal" autoComplete="off" value={draft.amount} placeholder="เช่น 1,250"
            onChange={e => set({ amount: asciiDigits(e.target.value).replace(/[^\d.,]/g, '').slice(0, 14) })} className={`${fieldClass} tabular-nums`} />
        </div>
        <div className="grid content-start gap-1">
          <label htmlFor={dateId} className="font-medium">วันที่จ่าย</label>
          <DateInput id={dateId} label="วันที่จ่าย" value={draft.spentOn} max={today} onChange={v => set({ spentOn: v })} />
        </div>
        <label className="grid content-start gap-1">
          <span className="font-medium">จ่ายให้ใคร <span className="font-normal text-muted">(ไม่ใส่ก็ได้)</span></span>
          <input value={draft.payee} maxLength={80} onChange={e => set({ payee: e.target.value })} placeholder="เช่น บริษัทขนส่ง" className={fieldClass} />
        </label>
        <label className="grid content-start gap-1">
          <span className="font-medium">หมายเหตุ <span className="font-normal text-muted">{draft.category === 'other' ? '(บอกว่าเป็นค่าอะไร)' : '(ไม่ใส่ก็ได้)'}</span></span>
          <input value={draft.note} maxLength={200} onChange={e => set({ note: e.target.value })} placeholder="เช่น เลขที่บิล" className={fieldClass} />
        </label>
      </div>
      {touched && problem && <p role="alert" className="text-danger">{problem}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={busy} className={primaryBtn}>{busy ? 'กำลังบันทึก…' : 'บันทึก'}</button>
        <button type="button" disabled={busy} className={secondaryBtn} onClick={onCancel}>ยกเลิก</button>
      </div>
    </form>
  )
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
          <p className="text-muted">{[e.payee, e.note, `จ่าย ${thaiDay(e.spentOn)}`, who ? `บันทึกโดย ${who}` : null].filter(Boolean).join(' · ')}</p>
        </div>
        <p className="shrink-0 text-lg font-bold tabular-nums">{baht(e.amount)} บาท</p>
      </div>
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
