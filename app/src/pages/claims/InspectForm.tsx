import { useState } from 'react'
import { useUnsaved } from '../../components/unsaved'
import { Card } from '../../components/ui'
import { fieldClass, primaryBtn } from '../../components/Dialog'
import { ROUTES, STATION_NAME, type StationCode } from '../../proto/model'
import { rpc } from '../../data/useFactoryData'
import { requestSlot } from '../../data/requestId'
import { ADVICE, inspectProblem, MAX_CLAIM_PHOTOS, type Claim, type ClaimAdvice } from '../../data/claims'
import { Choice, PhotoInput, StationPick, Stepper } from './ClaimParts'
import { uploadClaimPhotos } from './useClaims'
import { Tr } from '../../i18n/Tr'
import { useT, type Word } from '../../i18n/lang'

export function InspectForm({ claim: c, photos, onDone }: { claim: Claim; photos: readonly string[]; onDone: (text: Word) => void }) {
  const t = useT()
  const none = c.goods === 'none'
  const [received, setReceived] = useState(none ? 0 : c.received ?? c.qty)
  const [defective, setDefective] = useState(c.defective ?? c.qty)
  const [advice, setAdvice] = useState<ClaimAdvice | null>(c.advice)
  const [station, setStation] = useState<StationCode | null>(c.source)
  const [finding, setFinding] = useState(c.finding)
  const [kept, setKept] = useState<readonly string[]>(photos)
  const [files, setFiles] = useState<File[]>([])
  const [request] = useState(requestSlot)
  const [busy, setBusy] = useState<'photos' | 'save' | null>(null)
  const [error, setError] = useState<Word | null>(null)
  const unsaved = useUnsaved()
  const problem = inspectProblem({ received, defective, advice, station, finding }, c)
  const top = none ? c.qty : received
  const fine = Math.max(0, received - defective)
  const unit = { th: c.unit }
  const stations = c.job ? ROUTES[c.job.route].stations : []

  const changeReceived = (n: number) => { setReceived(n); if (defective > n) setDefective(n) }
  const changeDefective = (n: number) => {
    setDefective(n)
    if (n === 0) setAdvice('not_fault')
  }

  async function save() {
    if (problem || busy) return
    setError(null)
    setBusy('photos')
    const up = await uploadClaimPhotos(files)
    if (!up.ok) { setBusy(null); setError({ th: 'รูปที่ {n}: {reason}', vars: { n: up.index, reason: { th: up.reason } } }); return }
    setBusy('save')
    const args = {
      p_claim: c.id, p_received: received, p_defective: defective, p_station: advice === 'not_fault' ? null : station,
      p_finding: finding.trim(), p_advice: advice, p_photos: [...new Set([...kept, ...up.paths])],
    }
    const r = await rpc('inspect_claim', { ...args, p_request: request.idFor(JSON.stringify(args)) })
    setBusy(null)
    if (!r.ok) { setError({ th: r.reason }); return }
    request.clear()
    onDone({ th: 'ส่งผลตรวจ {no} ให้ผู้บริหารแล้ว', vars: { no: c.no } })
  }

  return (
    <div {...unsaved} className="grid gap-4">
      <div className="grid items-start gap-4 md:grid-cols-2">
        <Card className="grid gap-3 p-4 sm:p-5">
          <h2 className="text-lg font-bold"><Tr inline th="นับและตรวจ" /></h2>
          <p className="flex items-baseline justify-between gap-3 border-b border-line pb-2"><span className="text-muted"><Tr th="ลูกค้าแจ้งเคลม" /></span><b><Tr th="{n} {unit}" vars={{ n: c.qty, unit }} /></b></p>
          {none ? <p className="rounded-xl bg-paper p-3"><Tr th="ลูกค้าไม่ส่งของคืน · ตรวจจากรูป" /></p> : (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold"><Tr th="ได้รับของจริง" /></span>
              <Stepper label="ได้รับของจริง" value={received} max={c.qty} disabled={busy !== null} onChange={changeReceived} />
            </div>
          )}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold"><Tr th="เสียจริง" /></span>
            <Stepper label="เสียจริง" value={defective} max={top} disabled={busy !== null} onChange={changeDefective} />
          </div>
          {fine > 0 && <p className="rounded-xl bg-paper p-3"><Tr th="ไม่พบปัญหา {n} {unit} · คืนลูกค้าพร้อมกัน" vars={{ n: fine, unit }} /></p>}
        </Card>
        <Card className="grid gap-3 p-4 sm:p-5">
          <div>
            <h2 className="text-lg font-bold"><Tr inline th="แก้ได้ไหม" /></h2>
            <p className="text-muted"><Tr th="ความเห็นของ QC ให้ผู้บริหารใช้ตัดสิน" /></p>
          </div>
          <div className="grid gap-2">
            {ADVICE.map(([code, name]) => (
              <Choice key={code} on={advice === code} title={name} disabled={busy !== null} onClick={() => setAdvice(code)}
                why={code !== 'not_fault' && defective === 0 ? 'ไม่พบของเสีย' : code === 'fix' && none ? 'ไม่มีของให้แก้' : null} />
            ))}
          </div>
        </Card>
      </div>
      <Card className="grid gap-3 p-4 sm:p-5">
        {advice !== 'not_fault' && (
          <>
            <h2 className="text-lg font-bold"><Tr inline th="สถานีต้นเหตุ" /></h2>
            <StationPick label="สถานีต้นเหตุ" stations={stations} value={station} disabled={busy !== null} onPick={setStation} />
            {station && <p aria-live="polite"><Tr th="เลือกแล้ว {station}" vars={{ station: { th: STATION_NAME[station] } }} /></p>}
          </>
        )}
        <label className="grid gap-1 font-semibold"><Tr th="สิ่งที่ตรวจพบ" />
          <input value={finding} maxLength={500} disabled={busy !== null} onChange={e => setFinding(e.target.value)} placeholder={t('เช่น ฝีเข็มห่าง ด้ายขาดช่วงใต้วงแขน')} className={`${fieldClass} font-normal`} />
        </label>
        <div className="grid gap-1">
          <span className="font-semibold"><Tr th="รูปจาก QC (ไม่บังคับ)" /></span>
          <PhotoInput label="รูปจาก QC" files={files} onFiles={setFiles} kept={kept} onKept={setKept} max={MAX_CLAIM_PHOTOS} disabled={busy !== null} />
        </div>
      </Card>
      {error && <p role="alert" className="rounded-xl bg-danger-soft p-3 font-semibold text-danger"><Tr th={error.th} vars={error.vars} /></p>}
      <div className="flex flex-wrap items-center justify-between gap-3">
        {problem ? <p id="inspect-problem" className="font-medium text-warn"><Tr th={problem} /></p> : <p className="text-muted"><Tr th="ส่งแล้วผู้บริหารได้แจ้งเตือนทันที" /></p>}
        <button type="button" className={`${primaryBtn} w-full sm:w-auto`} disabled={!!problem || busy !== null} aria-describedby={problem ? 'inspect-problem' : undefined} onClick={() => void save()}>
          <Tr th={busy === 'photos' ? 'กำลังส่งรูป…' : busy === 'save' ? 'กำลังบันทึก…' : 'ส่งผลตรวจให้ผู้บริหาร'} />
        </button>
      </div>
    </div>
  )
}
