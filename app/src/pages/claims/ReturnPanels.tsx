import { useState, type ReactNode } from 'react'
import { Card } from '../../components/ui'
import { dangerBtn, fieldClass, primaryBtn, secondaryBtn } from '../../components/Dialog'
import { rpc } from '../../data/useFactoryData'
import { requestSlot } from '../../data/requestId'
import { returnCounts, todayBangkok, type Claim, type ClaimJob } from '../../data/claims'
import { DateInput } from '../../components/DateTimeInput'
import { Fact, Stepper } from './ClaimParts'

export function ReturnForm({ claim: c, onDone }: { claim: Claim; onDone: (text: string) => void }) {
  const [note, setNote] = useState('')
  const [request] = useState(requestSlot)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const n = returnCounts(c)
  const qty = (v: number) => `${v.toLocaleString('th-TH')} ${c.unit}`
  async function save() {
    if (busy) return
    setBusy(true)
    setError(null)
    const args = { p_claim: c.id, p_note: note.trim() || null }
    const r = await rpc('return_claim', { ...args, p_request: request.idFor(JSON.stringify(args)) })
    setBusy(false)
    if (!r.ok) { setError(r.reason); return }
    request.clear()
    onDone(`ส่งคืน ${c.no} แล้ว · ปิดงานเคลมแล้ว`)
  }
  return (
    <Card data-unsaved={!!note.trim() || undefined} className="grid gap-3 p-4 sm:p-5">
      <h2 className="text-lg font-bold">ส่งคืนลูกค้า</h2>
      <dl>
        {c.decision !== 'reject' && <Fact label={c.decision === 'fix' ? 'แก้เสร็จ QC ผ่าน' : 'ผลิตใหม่ QC ผ่าน'}>{qty(n.made)}</Fact>}
        {n.fine > 0 && <Fact label={c.decision === 'reject' ? 'ของลูกค้าที่ไม่รับเคลม' : 'ไม่พบปัญหา'}>{qty(n.fine)}</Fact>}
        <Fact label="ต้องส่งคืนทั้งหมด"><span className="text-xl">{qty(n.total)}</span></Fact>
      </dl>
      <label className="grid gap-1 font-semibold">วิธีส่ง / เลขพัสดุ (ไม่บังคับ)
        <input value={note} maxLength={200} disabled={busy} onChange={e => setNote(e.target.value)} placeholder="เช่น ลูกค้ามารับเอง · Kerry KEX123456" className={`${fieldClass} font-normal`} />
      </label>
      {error && <p role="alert" className="rounded-xl bg-danger-soft p-3 font-semibold text-danger">{error}</p>}
      <button type="button" className={primaryBtn} disabled={busy} onClick={() => void save()}>{busy ? 'กำลังบันทึก…' : 'ส่งคืนลูกค้าแล้ว ปิดงานเคลม'}</button>
    </Card>
  )
}

type Panel = { open: string; hint: string; placeholder: string; confirm: string; tone?: 'danger' | 'plain'; problem?: string | null; children?: ReactNode; run: (reason: string) => Promise<string | null> }

function ReasonPanel({ open: openLabel, hint, placeholder, confirm, tone = 'plain', problem = null, children, run }: Panel) {
  const [open, setOpen] = useState(false)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  if (!open) return <button type="button" className={`${secondaryBtn} justify-self-start`} onClick={() => setOpen(true)}>{openLabel}</button>
  const missing = problem ?? (reason.trim() ? null : 'ใส่เหตุผลก่อนกดยืนยัน')
  async function save() {
    if (busy || missing) return
    setBusy(true)
    setError(null)
    const failed = await run(reason.trim())
    setBusy(false)
    if (failed) setError(failed)
  }
  return (
    <Card data-unsaved className={`grid gap-3 p-4 sm:p-5 ${tone === 'danger' ? 'border-danger/40' : ''}`}>
      <p className="font-semibold">{hint}</p>
      <fieldset disabled={busy} className="grid gap-3">{children}</fieldset>
      <label className="grid gap-1 font-semibold">เหตุผล
        <input value={reason} maxLength={500} disabled={busy} onChange={e => setReason(e.target.value)} placeholder={placeholder} className={`${fieldClass} font-normal`} />
      </label>
      {error && <p role="alert" className="rounded-xl bg-danger-soft p-3 font-semibold text-danger">{error}</p>}
      {missing && <p className="text-warn">{missing}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" className={tone === 'danger' ? dangerBtn : primaryBtn} disabled={busy || !!missing} onClick={() => void save()}>{busy ? 'กำลังบันทึก…' : confirm}</button>
        <button type="button" className={secondaryBtn} disabled={busy} onClick={() => { setOpen(false); setReason(''); setError(null) }}>ไม่ทำ กลับ</button>
      </div>
    </Card>
  )
}

export function ReasonAction({ claim: c, fn, done, onDone, ...text }: {
  claim: Claim; fn: 'cancel_claim' | 'undo_claim_return'; open: string; hint: string; placeholder: string; confirm: string; done: string; onDone: (text: string) => void
}) {
  return (
    <ReasonPanel {...text} tone="danger" run={async reason => {
      const r = await rpc(fn, { p_claim: c.id, p_reason: reason })
      if (!r.ok) return r.reason
      onDone(done)
      return null
    }} />
  )
}

export function ChangeDate({ claim: c, now, onDone }: { claim: Claim; now: Date; onDone: (text: string) => void }) {
  const today = todayBangkok(now)
  const [day, setDay] = useState('')
  const problem = !day ? 'เลือกวันใหม่' : day < today ? 'วันที่รับปากส่งคืนต้องไม่ก่อนวันนี้' : day === c.promisedOn ? 'เป็นวันเดิม เลือกวันใหม่' : null
  return (
    <ReasonPanel open="เปลี่ยนวันรับปากส่งคืน" hint="กำหนดส่งของงานผลิตเปลี่ยนตาม และแจ้งแอดมินกับฝ่ายผลิต" placeholder="เช่น ลูกค้าตกลงเลื่อนเป็นวันศุกร์"
      confirm="ยืนยันวันใหม่" problem={problem} run={async reason => {
        const r = await rpc('change_claim_date', { p_claim: c.id, p_promised: day, p_reason: reason })
        if (!r.ok) return r.reason
        onDone(`เปลี่ยนวันรับปากส่งคืน ${c.no} แล้ว`)
        return null
      }}>
      <div className="grid gap-1">
        <span className="font-semibold">วันที่รับปากส่งคืนลูกค้า</span>
        <DateInput label="วันที่รับปากส่งคืนลูกค้า" value={day} min={today} onChange={setDay} />
      </div>
    </ReasonPanel>
  )
}

export function ReduceQty({ job: j, onDone }: { job: ClaimJob; onDone: (text: string) => void }) {
  const [qty, setQty] = useState(j.qty - 1)
  return (
    <ReasonPanel open={`ลดจำนวน ${j.no} (มีตัวที่แก้ไม่ได้)`} hint={`ตัวที่ลดออกจะไม่อยู่ใน ${j.no} · รับเคลมใหม่จากงานเดิมได้ เช่น ให้ผลิตใหม่`} placeholder="เช่น ผ้าขาดใต้วงแขน ซ่อมไม่ได้"
      confirm="ยืนยันลดจำนวน" run={async reason => {
        const r = await rpc('reduce_claim_job', { p_job: j.id, p_qty: qty, p_reason: reason })
        if (!r.ok) return r.reason
        onDone(`ลดจำนวน ${j.no} เหลือ ${qty.toLocaleString('th-TH')} ${j.unit} แล้ว`)
        return null
      }}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-semibold">ทำต่อกี่{j.unit} <span className="font-normal text-muted">จาก {j.qty.toLocaleString('th-TH')}</span></span>
        <Stepper label="ทำต่อ" value={qty} min={1} max={j.qty - 1} onChange={setQty} />
      </div>
    </ReasonPanel>
  )
}
