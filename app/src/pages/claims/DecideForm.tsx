import { useState } from 'react'
import { Card } from '../../components/ui'
import { useUnsaved } from '../../components/unsaved'
import { DateInput } from '../../components/DateTimeInput'
import { primaryBtn } from '../../components/Dialog'
import { ROUTES, STATION_NAME, type StationCode } from '../../proto/model'
import { rpc } from '../../data/useFactoryData'
import { requestSlot } from '../../data/requestId'
import { decideProblem, decisionBlock, todayBangkok, type Claim, type ClaimDecision } from '../../data/claims'
import { Choice, StationPick } from './ClaimParts'

const CHOICES: readonly (readonly [ClaimDecision, string, string])[] = [
  ['fix', 'แก้ของเดิม', 'ส่งตัวที่เสียเข้าสถานีที่เลือก แล้วกลับไป QC'],
  ['remake', 'ผลิตใหม่', 'เช็ควัตถุดิบก่อน แล้วผลิตครบทุกสถานี'],
  ['reject', 'ไม่รับเคลม', 'ต้องใส่เหตุผล แอดมินใช้แจ้งลูกค้า'],
]
const BUTTON: Record<ClaimDecision, string> = { fix: 'ยืนยัน ส่งเข้าแก้', remake: 'ยืนยัน ส่งเข้าผลิตใหม่', reject: 'ยืนยัน ไม่รับเคลม' }

export function DecideForm({ claim: c, now, onDone }: { claim: Claim; now: Date; onDone: (text: string) => void }) {
  const today = todayBangkok(now)
  const stations = (c.job ? ROUTES[c.job.route].stations : []).slice(0, -1)
  const changing = c.decision === 'reject'
  const suggested: ClaimDecision | null = changing ? null : c.defective === 0 || c.advice === 'not_fault' ? 'reject' : c.advice
  const [decision, setDecision] = useState<ClaimDecision | null>(suggested)
  const [station, setStation] = useState<StationCode | null>(c.source && stations.includes(c.source) ? c.source : null)
  const [promisedOn, setPromisedOn] = useState('')
  const [reason, setReason] = useState('')
  const [request] = useState(requestSlot)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const unsaved = useUnsaved()
  const problem = decideProblem({ decision, station, promisedOn, reason }, c, today)
  const defective = (c.defective ?? 0).toLocaleString('th-TH')
  const fine = Math.max(0, (c.received ?? 0) - (c.defective ?? 0))
  const taking = decision === 'fix' || decision === 'remake'

  async function save() {
    if (problem || busy || !decision) return
    setError(null)
    setBusy(true)
    const args = {
      p_claim: c.id, p_decision: decision, p_station: decision === 'fix' ? station : null,
      p_promised: taking ? promisedOn : null, p_reason: reason.trim() || null,
    }
    const r = await rpc('decide_claim', { ...args, p_request: request.idFor(JSON.stringify(args)) })
    setBusy(false)
    if (!r.ok) { setError(r.reason); return }
    request.clear()
    onDone(decision === 'reject' ? `บันทึกไม่รับเคลม ${c.no} แล้ว · แจ้งแอดมินแล้ว`
      : decision === 'fix' ? `ส่ง ${c.no} เข้าคิวสถานี${STATION_NAME[station!]}แล้ว` : `เปิดงาน ${c.no} แล้ว · รอเช็ควัตถุดิบ`)
  }

  return (
    <Card {...unsaved} className="grid gap-4 p-4 sm:p-5">
      <h2 className="text-lg font-bold">{changing ? 'เปลี่ยนเป็นรับเคลม' : c.defective ? `จะทำอย่างไรกับ ${defective} ${c.unit}นี้` : 'QC ไม่พบของเสีย'}</h2>
      <div className="grid gap-2">
        {CHOICES.filter(([code]) => !changing || code !== 'reject').map(([code, title, sub]) => (
          <Choice key={code} on={decision === code} title={title} sub={sub} disabled={busy} why={decisionBlock(code, c)} onClick={() => setDecision(code)} />
        ))}
      </div>
      {decision === 'fix' && (
        <div className="grid gap-1">
          <span className="font-semibold">เริ่มแก้ที่สถานี</span>
          <StationPick label="เริ่มแก้ที่สถานี" stations={stations} value={station} disabled={busy} onPick={setStation} />
          <span className="text-sm text-muted">{c.source && stations.includes(c.source) ? 'ตั้งให้ตามสถานีต้นเหตุที่ QC เลือก · ' : ''}แก้เสร็จแล้วไป QC + Packing</span>
        </div>
      )}
      {taking && (
        <div className="grid gap-1">
          <span className="font-semibold">วันที่รับปากส่งคืนลูกค้า</span>
          <DateInput label="วันที่รับปากส่งคืนลูกค้า" value={promisedOn} min={today} disabled={busy} onChange={setPromisedOn} />
        </div>
      )}
      {(decision === 'reject' || (taking && c.late)) && (
        <label className="grid gap-1 font-semibold">{decision === 'reject' ? 'เหตุผลที่ไม่รับเคลม' : 'เหตุผลที่รับเคลม (ลูกค้าแจ้งเกิน 7 วัน)'}
          <textarea rows={2} maxLength={500} value={reason} disabled={busy} onChange={e => setReason(e.target.value)}
            placeholder={decision === 'reject' ? 'เช่น รอยขาดเกิดจากการซักที่อุณหภูมิสูง ไม่ใช่ตะเข็บ' : 'เช่น ลูกค้าประจำ และ QC พบว่าเย็บผิดจริง'}
            className="w-full rounded-xl border border-line bg-card px-3 py-2 text-base font-normal" />
        </label>
      )}
      {taking && (
        <div className="grid gap-0.5 rounded-xl bg-paper p-3">
          <b>เปิดงาน {c.no} · {decision === 'fix' ? `แก้ ${defective} ${c.unit}${station ? ` เริ่มที่สถานี${STATION_NAME[station]}` : ''}` : `ผลิตใหม่ ${defective} ${c.unit}`}</b>
          {fine > 0 && <span className="text-muted">อีก {fine.toLocaleString('th-TH')} {c.unit}ที่ไม่พบปัญหา เก็บไว้ส่งคืนพร้อมกัน</span>}
        </div>
      )}
      {decision === 'reject' && <p className="rounded-xl bg-paper p-3">ไม่เปิดงานผลิต · {c.received ? 'แอดมินส่งของคืนลูกค้าแล้วกดปิดใบ' : 'ไม่มีของต้องส่งคืน ใบเคลมปิดทันที'}</p>}
      {error && <p role="alert" className="rounded-xl bg-danger-soft p-3 font-semibold text-danger">{error}</p>}
      {problem && <p id="decide-problem" className="font-medium text-warn">{problem}</p>}
      <button type="button" className={primaryBtn} disabled={!!problem || busy} aria-describedby={problem ? 'decide-problem' : undefined} onClick={() => void save()}>
        {busy ? 'กำลังบันทึก…' : BUTTON[decision ?? 'fix']}
      </button>
    </Card>
  )
}
