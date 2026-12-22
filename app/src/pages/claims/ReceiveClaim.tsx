import { useEffect, useRef, useState } from 'react'
import { Card } from '../../components/ui'
import { DateInput } from '../../components/DateTimeInput'
import { fieldClass, primaryBtn, secondaryBtn } from '../../components/Dialog'
import { IconAlert, IconCheck, IconSearch } from '../../components/icons'
import { rpc } from '../../data/useFactoryData'
import { requestSlot } from '../../data/requestId'
import { thaiError } from '../../data/live'
import { doneDate } from '../../data/doneJobs'
import {
  CLAIM_DAYS, claimedQty, daysBetween, draftProblem, GOODS, MAX_CLAIM_PHOTOS, nextClaimNo, SYMPTOM_NAME, SYMPTOMS, todayBangkok, toggleSymptom, type ClaimDraft,
} from '../../data/claims'
import { Choice, PhotoInput, Stepper } from './ClaimParts'
import { loadJobClaims, searchDelivered, uploadClaimPhotos, type DeliveredJob } from './useClaims'

const SEARCH_DELAY_MS = 300
const jobText = (j: DeliveredJob) => `${j.customer} · ${j.jobName || j.product} · ${j.qty.toLocaleString('th-TH')} ${j.unit}`

type Picked = { job: DeliveredJob; left: number; number: string }

export function ReceiveClaim({ jobId, now }: { jobId: string; now: Date }) {
  const [picked, setPicked] = useState<Picked | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState<string | null>(jobId || null)

  const choose = async (job: DeliveredJob) => {
    setLoading(job.id)
    setError(null)
    try {
      const { claims, numbers } = await loadJobClaims(job)
      setPicked({ job, left: job.qty - claimedQty(claims), number: nextClaimNo(job.no, numbers) })
    } catch (e) { setError(`โหลดใบเคลมเดิมของงานนี้ไม่สำเร็จ · ${thaiError(e instanceof Error ? e.message : undefined)}`) }
    setLoading(null)
  }
  const chooseRef = useRef(choose)

  useEffect(() => {
    if (!jobId) return
    const stop = new AbortController()
    searchDelivered('', jobId, stop.signal).then(
      ([job]) => {
        if (stop.signal.aborted) return
        if (job) void chooseRef.current(job)
        else { setLoading(null); setError('งานนี้รับเคลมไม่ได้ · ต้องเป็นงานผลิตจริงที่บันทึกจัดส่งแล้ว เลือกงานอื่นด้านล่าง') }
      },
      (e: unknown) => { if (!stop.signal.aborted) { setLoading(null); setError(thaiError(e instanceof Error ? e.message : undefined)) } },
    )
    return () => stop.abort()
  }, [jobId])

  return (
    <div className="mx-auto grid w-full max-w-5xl grid-cols-[minmax(0,1fr)] gap-4 p-3 sm:p-6">
      <div>
        <h1 className="text-2xl font-bold">รับเคลมใหม่</h1>
        <p className="text-muted">แอดมินบันทึกสิ่งที่ลูกค้าแจ้ง แล้วส่งให้ QC ตรวจ</p>
      </div>
      {error && <p role="alert" className="rounded-xl bg-danger-soft p-3 font-semibold text-danger">{error}</p>}
      {picked
        ? <ClaimForm key={picked.job.id} picked={picked} now={now} onChange={() => setPicked(null)} />
        : loading && loading === jobId ? <p role="status" className="text-muted">กำลังโหลดงานเดิม…</p>
        : <JobSearch busy={loading !== null} onPick={job => void choose(job)} />}
    </div>
  )
}

function JobSearch({ busy, onPick }: { busy: boolean; onPick: (j: DeliveredJob) => void }) {
  const [query, setQuery] = useState('')
  const [state, setState] = useState<{ query: string; jobs: DeliveredJob[]; error: string | null } | null>(null)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    const stop = new AbortController()
    const timer = setTimeout(() => {
      searchDelivered(query, null, stop.signal).then(
        jobs => { if (!stop.signal.aborted) setState({ query, jobs, error: null }) },
        (e: unknown) => { if (!stop.signal.aborted) setState({ query, jobs: [], error: thaiError(e instanceof Error ? e.message : undefined) }) },
      )
    }, query ? SEARCH_DELAY_MS : 0)
    return () => { clearTimeout(timer); stop.abort() }
  }, [query, attempt])
  const short = query.trim().length === 1
  return (
    <Card className="grid gap-3 p-4 sm:p-5">
      <div>
        <h2 className="text-lg font-bold">งานเดิมที่ลูกค้าเคลม</h2>
        <p className="text-muted">ค้นได้เฉพาะงานที่บันทึกจัดส่งแล้ว</p>
      </div>
      <label className="relative block">
        <span className="sr-only">ค้นงานที่จัดส่งแล้ว</span>
        <IconSearch className="pointer-events-none absolute top-1/2 left-3 size-5 -translate-y-1/2 text-muted" />
        <input type="search" value={query} onChange={e => setQuery(e.target.value)} placeholder="ค้นเลขงาน ลูกค้า หรือชื่องาน" className={`${fieldClass} pl-11`} />
      </label>
      {state?.error ? (
        <div className="grid justify-items-start gap-2">
          <p role="alert" className="text-danger">ค้นงานไม่สำเร็จ · {state.error}</p>
          <button type="button" className={secondaryBtn} onClick={() => { setState(null); setAttempt(n => n + 1) }}>ลองอีกครั้ง</button>
        </div>
      ) : state?.query !== query ? <p role="status" className="text-muted">กำลังค้น…</p>
        : short ? <p className="text-muted">พิมพ์อย่างน้อย 2 ตัวอักษร</p>
        : state.jobs.length === 0 ? <p className="text-muted">{query.trim() ? 'ไม่พบงานที่จัดส่งแล้วตามคำค้นนี้' : 'ยังไม่มีงานที่บันทึกจัดส่ง'}</p>
        : (
          <>
            {!query.trim() && <p className="font-semibold">ส่งล่าสุด</p>}
            <ul className="grid gap-2">
              {state.jobs.map(j => (
                <li key={j.id}>
                  <button type="button" disabled={busy} onClick={() => onPick(j)} className="grid min-h-12 w-full gap-0.5 rounded-xl border border-line bg-card px-4 py-2.5 text-left hover:border-brand disabled:opacity-60">
                    <b className="text-lg">{j.no}</b>
                    <span className="break-words">{jobText(j)}</span>
                    {j.deliveredAt && <span className="text-sm text-muted">จัดส่งแล้ว {doneDate(new Date(j.deliveredAt))}</span>}
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
    </Card>
  )
}

function ClaimForm({ picked: { job, left, number }, now, onChange }: { picked: Picked; now: Date; onChange: () => void }) {
  const today = todayBangkok(now)
  const deliveredOn = todayBangkok(new Date(job.deliveredAt ?? now))
  const [draft, setDraft] = useState<ClaimDraft>({ reportedOn: today, qty: '1', sizes: '', symptoms: [], detail: '', goods: null, photos: 0 })
  const [files, setFiles] = useState<File[]>([])
  const [request] = useState(requestSlot)
  const [busy, setBusy] = useState<'photos' | 'save' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const set = (patch: Partial<ClaimDraft>) => setDraft(d => ({ ...d, ...patch }))
  const days = draft.reportedOn ? daysBetween(deliveredOn, draft.reportedOn) : null
  const problem = draftProblem({ ...draft, photos: files.length }, { deliveredOn, today, left, unit: job.unit })
  const short = draft.symptoms.includes('short')

  async function save() {
    if (problem || busy) return
    setError(null)
    setBusy('photos')
    const up = await uploadClaimPhotos(files)
    if (!up.ok) { setBusy(null); setError(`รูปที่ ${up.index}: ${up.reason}`); return }
    setBusy('save')
    const args = {
      p_job: job.id, p_reported_on: draft.reportedOn, p_qty: Number(draft.qty), p_sizes: draft.sizes.trim() || null,
      p_symptoms: draft.symptoms, p_detail: draft.detail.trim() || null, p_goods: draft.goods, p_photos: up.paths,
    }
    const r = await rpc<number>('open_claim', { ...args, p_request: request.idFor(JSON.stringify(args)) })
    setBusy(null)
    if (!r.ok) { setError(r.reason); return }
    request.clear()
    window.location.hash = `#/claims?id=${r.data}`
  }

  return (
    <div data-unsaved className="grid items-start gap-4 lg:grid-cols-2">
      <div className="grid gap-4">
        <Card className="grid gap-3 p-4 sm:p-5">
          <h2 className="text-lg font-bold">งานเดิมที่ลูกค้าเคลม</h2>
          <div className="grid gap-0.5 rounded-xl border-2 border-brand bg-brand-soft px-4 py-3">
            <span className="flex flex-wrap items-center justify-between gap-2">
              <b className="text-lg">{job.no}</b>
              <button type="button" disabled={busy !== null} onClick={onChange} className="min-h-12 px-2 font-semibold text-brand underline">เปลี่ยนงาน</button>
            </span>
            <span className="break-words">{jobText(job)}</span>
            <span>จัดส่งแล้ว {doneDate(new Date(job.deliveredAt ?? now))}{left < job.qty && ` · เคลมไปแล้ว ${(job.qty - left).toLocaleString('th-TH')} ${job.unit}`}</span>
          </div>
          <div className="grid gap-1">
            <span className="font-semibold">วันที่ลูกค้าแจ้ง</span>
            <DateInput label="วันที่ลูกค้าแจ้ง" value={draft.reportedOn} min={deliveredOn} max={today} disabled={busy !== null} onChange={reportedOn => set({ reportedOn })} />
          </div>
          {days !== null && (days <= CLAIM_DAYS ? (
            <p className="flex gap-2 rounded-xl bg-ok-soft p-3 text-ok">
              <IconCheck className="size-6 shrink-0" />
              <span><b className="block">อยู่ในเงื่อนไข 7 วัน</b>แจ้งหลังส่งของ {days} วัน</span>
            </p>
          ) : (
            <p className="flex gap-2 rounded-xl bg-warn-soft p-3 text-warn">
              <IconAlert className="size-6 shrink-0" />
              <span><b className="block">เกิน 7 วัน</b>แจ้งหลังส่งของ {days} วัน · บันทึกได้ ผู้บริหารต้องใส่เหตุผลถ้าจะรับเคลม</span>
            </p>
          ))}
        </Card>
        <Card className="grid gap-3 p-4 sm:p-5">
          <h2 className="text-lg font-bold">จำนวนที่เคลม</h2>
          {left > 0 ? (
            <div className="flex flex-wrap items-center gap-3">
              <Stepper label="จำนวนที่เคลม" value={Number(draft.qty)} min={1} max={left} disabled={busy !== null} onChange={n => set({ qty: String(n) })} />
              <span>{job.unit} จาก {left.toLocaleString('th-TH')} {job.unit}</span>
            </div>
          ) : <p className="text-warn">งานนี้เคลมครบทุกชิ้นแล้ว</p>}
          <label className="grid gap-1 font-semibold">ไซซ์ที่เคลม
            <input value={draft.sizes} maxLength={200} disabled={busy !== null} onChange={e => set({ sizes: e.target.value })} placeholder="เช่น M 3 · L 5" className={`${fieldClass} font-normal`} />
            <span className="text-sm font-normal text-muted">ใช้ตอนผลิตใหม่ ให้ตัดถูกไซซ์</span>
          </label>
        </Card>
        <Card className="grid gap-3 p-4 sm:p-5">
          <h2 className="text-lg font-bold">ของที่เคลมอยู่ที่ไหน</h2>
          <div className="grid gap-2">
            {GOODS.map(([code, name]) => (
              <Choice key={code} on={draft.goods === code} title={name} disabled={busy !== null} why={short && code !== 'none' ? 'ของขาดจำนวนไม่มีของให้ตรวจ' : null} onClick={() => set({ goods: code })} />
            ))}
          </div>
        </Card>
      </div>
      <div className="grid gap-4">
        <Card className="grid gap-3 p-4 sm:p-5">
          <div>
            <h2 className="text-lg font-bold">อาการที่ลูกค้าแจ้ง</h2>
            <p className="text-muted">เลือกได้มากกว่า 1 ข้อ · ของขาดจำนวนต้องเปิดแยกใบ</p>
          </div>
          <div className="flex flex-wrap gap-2">
            {SYMPTOMS.map(s => {
              const on = draft.symptoms.includes(s)
              return (
                <button key={s} type="button" aria-pressed={on} disabled={busy !== null} onClick={() => setDraft(d => toggleSymptom(d, s))}
                  className={`min-h-12 rounded-xl border px-4 text-base font-semibold ${on ? 'border-brand bg-brand text-white' : 'border-line bg-card hover:border-brand'}`}>{SYMPTOM_NAME[s]}</button>
              )
            })}
          </div>
          <label className="grid gap-1 font-semibold">รายละเอียด{draft.symptoms.includes('other') ? '' : ' (ไม่บังคับ)'}
            <textarea rows={2} value={draft.detail} maxLength={500} disabled={busy !== null} onChange={e => set({ detail: e.target.value })} placeholder="เช่น ใส่ครั้งแรกแล้วตะเข็บข้างหลุดราว 10 ซม."
              className="w-full rounded-xl border border-line bg-card px-3 py-2 text-base font-normal" />
          </label>
        </Card>
        <Card className="grid gap-3 p-4 sm:p-5">
          <div>
            <h2 className="text-lg font-bold">รูปจากลูกค้า</h2>
            <p className="text-muted">ต้องมีอย่างน้อย 1 รูป · ไม่เกิน {MAX_CLAIM_PHOTOS} รูป</p>
          </div>
          <PhotoInput label="รูปจากลูกค้า" files={files} onFiles={setFiles} max={MAX_CLAIM_PHOTOS} disabled={busy !== null} />
        </Card>
        <p className="text-muted">จะได้เลข {number} · งานเดิมยังเป็นงานเสร็จเหมือนเดิม</p>
        {error && <p role="alert" className="rounded-xl bg-danger-soft p-3 font-semibold text-danger">{error}</p>}
        {problem && <p id="claim-problem" className="font-medium text-warn">{problem}</p>}
        <button type="button" className={primaryBtn} disabled={!!problem || busy !== null} aria-describedby={problem ? 'claim-problem' : undefined} onClick={() => void save()}>
          {busy === 'photos' ? 'กำลังส่งรูป…' : busy === 'save' ? 'กำลังบันทึก…' : 'บันทึก ส่งให้ QC ตรวจ'}
        </button>
        <a href="#/claims" className={secondaryBtn}>ยกเลิก</a>
      </div>
    </div>
  )
}
