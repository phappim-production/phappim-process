import { useEffect, useState } from 'react'
import { Card, Pill } from '../../components/ui'
import { secondaryBtn } from '../../components/Dialog'
import { IconChevronRight, IconReturn } from '../../components/icons'
import { canOpenPage, canReceiveClaim, type EmployeeRole } from '../../auth/access'
import type { Job, StationCode } from '../../proto/model'
import { claimedQty, DECISION_NAME, todayBangkok, type Claim, type ClaimRow } from '../../data/claims'
import { thaiError } from '../../data/live'
import { ClaimNote, ClaimPill } from '../../components/ClaimTag'
import { Tr } from '../../i18n/Tr'
import { ViewConfirmation } from '../Revision'
import { ClaimCard } from './ClaimCard'
import { loadJobClaims, loadWaitingDecision } from './useClaims'

const STATUS: Record<ClaimRow['status'], string> = {
  received: 'รอ QC ตรวจของคืน', inspected: 'รอผู้บริหารตัดสิน', decided: 'ตัดสินแล้ว', closed: 'ปิดแล้ว', cancelled: 'ยกเลิกแล้ว',
}
const PANEL = 'grid gap-3 rounded-2xl border border-line bg-card p-4 shadow-card'

export function ClaimJobPanel({ job: j, role, myStations }: { job: Job; role: EmployeeRole; myStations: readonly StationCode[] }) {
  const c = j.claim
  if (!c) return null
  return (
    <section className={PANEL}>
      <p className="flex flex-wrap items-center gap-2"><ClaimPill big />{c.decision && <b><Tr inline th={DECISION_NAME[c.decision]} /></b>}</p>
      <ClaimNote job={j} big />
      <p><Tr th="งานเดิม {no} · ใช้ใบยืนยันและม็อคอัพเดิม" vars={{ no: c.jobNo }} /></p>
      <ViewConfirmation job={{ ...j, id: c.jobId, no: c.jobNo }} />
      <div className="flex flex-wrap gap-2">
        {canOpenPage(role, 'claims', myStations) && <a href={`#/claims?id=${c.id}`} className={secondaryBtn}><Tr th="เปิดใบเคลม" /></a>}
        <a href={`#/mockup?id=${encodeURIComponent(c.sheetId)}`} className={secondaryBtn}><Tr th="ม็อคอัพของงานเดิม" /></a>
      </div>
    </section>
  )
}

export function ClaimReturnState({ job: j, canOpen }: { job: Job; canOpen: boolean }) {
  if (!j.claim) return null
  return (
    <section className={PANEL}>
      <h3 className="font-semibold"><Tr inline th={j.delivered ? 'ส่งคืนลูกค้าแล้ว' : 'รอส่งคืนลูกค้า'} /></h3>
      <p className="text-muted"><Tr th={j.delivered ? 'ปิดใบเคลมแล้ว' : 'แอดมินบันทึกส่งคืนที่ใบเคลม'} /></p>
      {canOpen && <a href={`#/claims?id=${j.claim.id}`} className={`${secondaryBtn} justify-self-start`}><Tr th="เปิดใบเคลม" /></a>}
    </section>
  )
}

export function OriginalClaims({ job: j, role, myStations, version }: { job: Job; role: EmployeeRole; myStations: readonly StationCode[]; version: string | number }) {
  const [claims, setClaims] = useState<ClaimRow[] | 'error' | null>(null)
  const open = canOpenPage(role, 'claims', myStations)
  const { id, no } = j
  useEffect(() => {
    if (!open) return
    let alive = true
    loadJobClaims({ id, no }).then(r => { if (alive) setClaims(r.claims) }, () => { if (alive) setClaims(prev => prev && prev !== 'error' ? prev : 'error') })
    return () => { alive = false }
  }, [id, no, open, version])
  if (!open || claims === null) return null
  const list = claims === 'error' ? [] : claims
  const receive = canReceiveClaim(role) && claims !== 'error' && claimedQty(list) < j.qty
  if (claims !== 'error' && !list.length && !receive) return null
  return (
    <section className={PANEL}>
      <h3 className="flex items-center gap-2 font-semibold"><IconReturn className="size-5" /><Tr inline th="งานเคลม" /></h3>
      {claims === 'error' && <p role="alert" className="text-danger"><Tr th="โหลดงานเคลมไม่สำเร็จ ปิดแล้วเปิดงานนี้ใหม่" /></p>}
      {list.map(c => (
        <a key={c.id} href={`#/claims?id=${c.id}`} className="flex min-h-12 flex-wrap items-center gap-2 rounded-xl border border-line px-4 py-2 hover:border-brand">
          <b>{c.no}</b><Pill tone={c.status === 'received' || c.status === 'inspected' ? 'warn' : 'neutral'} wrap><Tr th={STATUS[c.status]} /></Pill><IconChevronRight className="ml-auto size-5 text-muted" />
        </a>
      ))}
      {receive && <a href={`#/claims?new=${encodeURIComponent(j.id)}`} className={`${secondaryBtn} justify-self-start`}><IconReturn className="size-5" /><Tr th="รับเคลม" /></a>}
    </section>
  )
}

export function ClaimsToDecide({ now }: { now: Date }) {
  const [state, setState] = useState<{ claims: Claim[] } | { error: string } | null>(null)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let alive = true
    loadWaitingDecision().then(
      claims => { if (alive) setState({ claims }) },
      (e: unknown) => { if (alive) setState({ error: thaiError(e instanceof Error ? e.message : undefined) }) },
    )
    return () => { alive = false }
  }, [attempt])
  const claims = state && 'claims' in state ? state.claims : null
  if (claims?.length === 0) return null
  return (
    <Card className="grid gap-3 p-4 sm:p-5">
      <h2 className="flex items-center gap-2 text-lg font-bold"><IconReturn className="size-5" /><Tr inline th="งานเคลมรอตัดสิน" />{claims && ` · ${claims.length}`}</h2>
      {!state && <p role="status" className="text-muted"><Tr th="กำลังโหลดงานเคลม…" /></p>}
      {state && 'error' in state && (
        <div className="grid justify-items-start gap-2">
          <p role="alert" className="text-danger">{state.error}</p>
          <button type="button" className={secondaryBtn} onClick={() => { setState(null); setAttempt(n => n + 1) }}><Tr th="ลองอีกครั้ง" /></button>
        </div>
      )}
      {claims && <ul className="grid grid-cols-[minmax(0,1fr)] gap-3">{claims.map(c => <li key={c.id}><ClaimCard claim={c} today={todayBangkok(now)} /></li>)}</ul>}
    </Card>
  )
}
