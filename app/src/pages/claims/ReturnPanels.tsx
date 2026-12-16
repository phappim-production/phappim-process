import { useState } from 'react'
import { Card } from '../../components/ui'
import { dangerBtn, fieldClass, primaryBtn, secondaryBtn } from '../../components/Dialog'
import { rpc } from '../../data/useFactoryData'
import { requestSlot } from '../../data/requestId'
import { returnCounts, type Claim } from '../../data/claims'
import { Fact } from './ClaimParts'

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
    <Card className="grid gap-3 p-4 sm:p-5">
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

export function ReasonAction({ claim: c, fn, open: openLabel, hint, placeholder, confirm, done, onDone }: {
  claim: Claim; fn: 'cancel_claim' | 'undo_claim_return'; open: string; hint: string; placeholder: string; confirm: string; done: string; onDone: (text: string) => void
}) {
  const [open, setOpen] = useState(false)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  if (!open) return <button type="button" className={`${secondaryBtn} justify-self-start`} onClick={() => setOpen(true)}>{openLabel}</button>
  async function save() {
    if (busy || !reason.trim()) return
    setBusy(true)
    setError(null)
    const r = await rpc(fn, { p_claim: c.id, p_reason: reason.trim() })
    setBusy(false)
    if (r.ok) onDone(done)
    else setError(r.reason)
  }
  return (
    <Card className="grid gap-3 border-danger/40 p-4 sm:p-5">
      <p className="font-semibold">{hint}</p>
      <label className="grid gap-1 font-semibold">เหตุผล
        <input value={reason} maxLength={500} disabled={busy} onChange={e => setReason(e.target.value)} placeholder={placeholder} className={`${fieldClass} font-normal`} />
      </label>
      {error && <p role="alert" className="rounded-xl bg-danger-soft p-3 font-semibold text-danger">{error}</p>}
      {!reason.trim() && <p className="text-warn">ใส่เหตุผลก่อนกดยืนยัน</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" className={dangerBtn} disabled={busy || !reason.trim()} onClick={() => void save()}>{busy ? 'กำลังบันทึก…' : confirm}</button>
        <button type="button" className={secondaryBtn} disabled={busy} onClick={() => { setOpen(false); setReason(''); setError(null) }}>ไม่ทำ กลับ</button>
      </div>
    </Card>
  )
}
