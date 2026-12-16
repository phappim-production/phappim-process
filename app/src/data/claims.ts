import type { Tone } from '../components/tone.ts'
import { word, type Word } from '../i18n/word.ts'
import { isStationCode, STATION_NAME, thaiDay, type Job, type RouteCode, type StationCode } from '../proto/model.ts'

export type ClaimSymptom = 'seam' | 'peel' | 'color' | 'size' | 'print' | 'short' | 'stain' | 'other'
export type ClaimGoods = 'here' | 'coming' | 'none'
export type ClaimAdvice = 'fix' | 'remake' | 'not_fault'
export type ClaimDecision = 'fix' | 'remake' | 'reject'
export type ClaimStatus = 'received' | 'inspected' | 'decided' | 'closed' | 'cancelled'
export type ClaimStage = 'inspect' | 'decide' | 'making' | 'return' | 'closed' | 'cancelled'

export type ClaimRow = {
  id: number; no: string; jobId: string; status: ClaimStatus
  reportedOn: string; deliveredOn: string; late: boolean
  qty: number; unit: string; sizes: string; symptoms: ClaimSymptom[]; detail: string; goods: ClaimGoods
  openedBy: string | null; openedAt: string
  received: number | null; defective: number | null; source: StationCode | null; finding: string; advice: ClaimAdvice | null
  inspectedBy: string | null; inspectedAt: string | null
  decision: ClaimDecision | null; start: StationCode | null; reason: string; promisedOn: string | null
  decidedBy: string | null; decidedAt: string | null
  returnNote: string; returnedBy: string | null; returnedAt: string | null
  cancelReason: string; cancelledBy: string | null; cancelledAt: string | null
}
export type ClaimJob = {
  id: string; no: string; customer: string; jobName: string; product: string; qty: number; unit: string
  route: RouteCode; phase: string; station: StationCode | null; deliveredAt: string | null; claimId: number | null
}
// made = งานผลิตที่ยังไม่ถูกยกเลิก · madeIds = ทุกงานที่เคยเปิด ใช้อ่านประวัติ
export type Claim = ClaimRow & { job: ClaimJob | null; made: ClaimJob[]; madeIds: string[] }

// ใช้ในป้ายและการ์ดที่สถานี · sheetId = งานแรกสุดที่มีม็อคอัพกำกับสเปก (เคลมซ้ำของงานเคลมก็ย้อนถึงใบแรก)
export type JobClaim = {
  id: number; no: string; jobId: string; jobNo: string; sheetId: string; decision: ClaimDecision | null; start: StationCode | null
  symptoms: ClaimSymptom[]; detail: string; finding: string; sizes: string; photos: string[]
}

export const CLAIM_FOLDER = 'claim-photos'
export const MAX_CLAIM_PHOTOS = 6
export const CLAIM_DAYS = 7
export const SYMPTOMS: readonly ClaimSymptom[] = ['seam', 'peel', 'color', 'size', 'print', 'short', 'stain', 'other']
export const SYMPTOM_NAME: Record<ClaimSymptom, string> = {
  seam: 'ตะเข็บหลุด', peel: 'ลายลอก', color: 'สีเพี้ยน', size: 'ไซซ์ผิด', print: 'พิมพ์ผิด', short: 'ของขาดจำนวน', stain: 'เปื้อน / ขาด', other: 'อื่นๆ',
}
export const GOODS: readonly (readonly [ClaimGoods, string])[] = [
  ['here', 'ถึงโรงงานแล้ว'], ['coming', 'ลูกค้ากำลังส่งมา'], ['none', 'ไม่ส่งคืน ดูจากรูปอย่างเดียว'],
]
export const GOODS_NAME: Record<ClaimGoods, string> = { here: 'ของคืนถึงโรงงานแล้ว', coming: 'ลูกค้ากำลังส่งของมา', none: 'ไม่ส่งของคืน ดูจากรูป' }
export const ADVICE: readonly (readonly [ClaimAdvice, string])[] = [
  ['fix', 'แก้ของเดิมได้'], ['remake', 'แก้ไม่ได้ ต้องผลิตใหม่'], ['not_fault', 'ไม่ใช่ความผิดจากการผลิต'],
]
export const ADVICE_NAME: Record<ClaimAdvice, string> = { fix: ADVICE[0][1], remake: ADVICE[1][1], not_fault: ADVICE[2][1] }
export const DECISION_NAME: Record<ClaimDecision, string> = { fix: 'แก้ของเดิม', remake: 'ผลิตใหม่', reject: 'ไม่รับเคลม' }
export const STEPS: readonly string[] = ['รับเคลม', 'QC ตรวจ', 'ตัดสิน', 'ผลิต', 'ส่งคืน']

const str = (v: unknown) => (typeof v === 'string' ? v : '')
const strOrNull = (v: unknown) => (typeof v === 'string' && v ? v : null)
const numOrNull = (v: unknown) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v))
const pick = <T extends string>(v: unknown, all: readonly T[]): T | null => all.find(x => x === v) ?? null
const stationOrNull = (v: unknown): StationCode | null => (isStationCode(v) ? v : null)
const symptomsOf = (v: unknown): ClaimSymptom[] => (Array.isArray(v) ? SYMPTOMS.filter(s => v.includes(s)) : [])
const DECISIONS = ['fix', 'remake', 'reject'] as const

export function toClaimRow(r: Record<string, unknown>): ClaimRow {
  return {
    id: Number(r.id), no: str(r.claim_no), jobId: str(r.job_id),
    status: pick(r.status, ['received', 'inspected', 'decided', 'closed', 'cancelled'] as const) ?? 'received',
    reportedOn: str(r.reported_on), deliveredOn: str(r.delivered_on), late: r.late === true,
    qty: Number(r.qty ?? 0), unit: str(r.unit), sizes: str(r.sizes), symptoms: symptomsOf(r.symptoms), detail: str(r.detail),
    goods: pick(r.goods, ['here', 'coming', 'none'] as const) ?? 'here',
    openedBy: strOrNull(r.opened_by), openedAt: str(r.opened_at),
    received: numOrNull(r.received_qty), defective: numOrNull(r.defective_qty), source: stationOrNull(r.source_station), finding: str(r.finding),
    advice: pick(r.advice, ['fix', 'remake', 'not_fault'] as const), inspectedBy: strOrNull(r.inspected_by), inspectedAt: strOrNull(r.inspected_at),
    decision: pick(r.decision, DECISIONS), start: stationOrNull(r.start_station), reason: str(r.decision_reason), promisedOn: strOrNull(r.promised_on),
    decidedBy: strOrNull(r.decided_by), decidedAt: strOrNull(r.decided_at),
    returnNote: str(r.return_note), returnedBy: strOrNull(r.returned_by), returnedAt: strOrNull(r.returned_at),
    cancelReason: str(r.cancel_reason), cancelledBy: strOrNull(r.cancelled_by), cancelledAt: strOrNull(r.cancelled_at),
  }
}

export function toClaimJob(r: Record<string, unknown>, products: ReadonlyMap<string, string>): ClaimJob {
  const code = str(r.product_type_code)
  return {
    id: str(r.id), no: str(r.confirmation_no), customer: str(r.customer_name), jobName: str(r.job_name), product: products.get(code) ?? '',
    qty: Number(r.qty ?? 0), unit: str(r.unit), route: str(r.route_code) as RouteCode, phase: str(r.phase), station: stationOrNull(r.current_station),
    deliveredAt: strOrNull(r.delivered_at), claimId: numOrNull(r.claim_id),
  }
}

export function toJobClaim(v: unknown): JobClaim | null {
  if (typeof v !== 'object' || v === null) return null
  const r = v as Record<string, unknown>
  return {
    id: Number(r.id), no: str(r.no), jobId: str(r.job_id), jobNo: str(r.job_no), sheetId: str(r.sheet_id) || str(r.job_id), decision: pick(r.decision, DECISIONS), start: stationOrNull(r.station),
    symptoms: symptomsOf(r.symptoms), detail: str(r.detail), finding: str(r.finding), sizes: str(r.sizes),
    photos: Array.isArray(r.photos) ? r.photos.filter((p): p is string => typeof p === 'string') : [],
  }
}

export function joinClaims(rows: readonly ClaimRow[], jobs: readonly ClaimJob[]): Claim[] {
  const byId = new Map(jobs.map(j => [j.id, j]))
  return rows.map(c => {
    const own = jobs.filter(j => j.claimId === c.id)
    return { ...c, job: byId.get(c.jobId) ?? null, made: own.filter(j => j.phase !== 'cancelled'), madeIds: own.map(j => j.id) }
  })
}

const DAY = 86_400_000
export const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / DAY)

export function claimStage(c: Pick<Claim, 'status' | 'decision' | 'made'>): ClaimStage {
  if (c.status === 'closed' || c.status === 'cancelled') return c.status
  if (c.status === 'received') return 'inspect'
  if (c.status === 'inspected') return 'decide'
  if (c.decision === 'reject') return 'return'
  return c.made.length > 0 && c.made.every(j => j.phase === 'done') ? 'return' : 'making'
}

export type StepState = 'done' | 'wait' | 'doing' | 'skip' | 'todo'

export function claimSteps(c: Pick<Claim, 'status' | 'decision' | 'made' | 'inspectedAt' | 'returnedAt'>): StepState[] {
  const stage = claimStage(c)
  if (stage === 'cancelled') return ['done', c.inspectedAt ? 'done' : 'skip', c.decision ? 'done' : 'skip', 'skip', 'skip']
  if (stage === 'closed') return ['done', 'done', 'done', c.decision === 'reject' ? 'skip' : 'done', c.returnedAt ? 'done' : 'skip']
  const at = { inspect: 1, decide: 2, making: 3, return: 4 }[stage]
  return STEPS.map((_, i) => {
    if (i < at) return i === 3 && c.decision === 'reject' ? 'skip' : 'done'
    return i > at ? 'todo' : stage === 'making' ? 'doing' : 'wait'
  })
}

export function stageWord(c: Pick<Claim, 'status' | 'decision' | 'made' | 'goods'>): { text: Word; tone: Tone } {
  switch (claimStage(c)) {
    case 'inspect': return { text: word(c.goods === 'coming' ? 'รอของจากลูกค้า' : 'รอ QC ตรวจของคืน'), tone: 'warn' }
    case 'decide': return { text: word('รอผู้บริหารตัดสิน'), tone: 'warn' }
    case 'return': return { text: word('รอส่งคืนลูกค้า'), tone: 'warn' }
    case 'closed': return { text: word(c.decision === 'reject' ? 'ไม่รับเคลม · ปิดแล้ว' : 'ส่งคืนแล้ว'), tone: c.decision === 'reject' ? 'neutral' : 'ok' }
    case 'cancelled': return { text: word('ยกเลิกแล้ว'), tone: 'neutral' }
    case 'making': {
      const station = c.made.find(j => j.station && j.phase !== 'done')?.station
      const doing = c.decision === 'fix' ? word('กำลังแก้') : word('กำลังผลิตใหม่')
      return { text: station ? { th: '{doing} · {station}', vars: { doing, station: { th: STATION_NAME[station] } } } : doing, tone: 'info' }
    }
  }
}

export function daysLate(c: Pick<Claim, 'status' | 'promisedOn'>, today: string): number {
  if (c.status !== 'decided' || !c.promisedOn) return 0
  return Math.max(0, daysBetween(c.promisedOn, today))
}

const at = (day: string) => new Date(`${day}T12:00:00+07:00`)

export function whenWord(c: Pick<Claim, 'status' | 'decision' | 'promisedOn' | 'reportedOn' | 'returnedAt' | 'cancelledAt'>, today: string): { text: Word; tone: Tone } {
  const late = daysLate(c, today)
  if (late > 0) return { text: word('เลยกำหนด {n} วัน', { n: late }), tone: 'danger' }
  if (c.status === 'decided' && c.promisedOn) return { text: word('ส่งคืน {at}', { at: { at: at(c.promisedOn) } }), tone: daysBetween(today, c.promisedOn) <= 1 ? 'warn' : 'neutral' }
  if (c.status === 'closed' && c.returnedAt) return { text: word('ส่งคืนแล้ว {at}', { at: { at: new Date(c.returnedAt) } }), tone: 'neutral' }
  const days = Math.max(0, daysBetween(c.reportedOn, today))
  return { text: days === 0 ? word('แจ้งวันนี้') : word('แจ้งมา {n} วัน', { n: days }), tone: 'neutral' }
}

export const todayBangkok = (now: Date) => thaiDay(now)

export type ClaimTab = 'open' | 'inspect' | 'decide' | 'making' | 'return' | 'closed'
export const inTab = (c: Claim, tab: ClaimTab): boolean => {
  const stage = claimStage(c)
  const over = stage === 'closed' || stage === 'cancelled'
  return tab === 'open' ? !over : tab === 'closed' ? over : stage === tab
}

export function claimMatches(c: Claim, query: string): boolean {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const text = [c.no, c.job?.no, c.job?.customer, c.job?.jobName, c.job?.product].filter(Boolean).join(' ').toLowerCase()
  return words.every(w => text.includes(w))
}

export function sortClaims(list: readonly Claim[], today: string): Claim[] {
  const closedAt = (c: Claim) => c.returnedAt ?? c.cancelledAt ?? c.decidedAt ?? ''
  return [...list].sort((a, b) => {
    const overA = inTab(a, 'closed'), overB = inTab(b, 'closed')
    if (overA !== overB) return overA ? 1 : -1
    if (overA) return closedAt(b).localeCompare(closedAt(a)) || b.id - a.id
    return daysLate(b, today) - daysLate(a, today)
      || (a.promisedOn ?? '9999').localeCompare(b.promisedOn ?? '9999')
      || a.reportedOn.localeCompare(b.reportedOn) || a.id - b.id
  })
}

const madeQty = (c: Pick<Claim, 'made'>) => c.made.reduce((sum, j) => sum + j.qty, 0)
// ตัวที่เสียจริงแต่ถูกลดออกหรือยกเลิกส่วนนั้น รับเคลมใหม่จากงานเดิมได้
export const leftOut = (c: Pick<Claim, 'decision' | 'defective' | 'made' | 'status'>) =>
  c.decision && c.decision !== 'reject' && c.status !== 'cancelled' && c.made.length ? Math.max(0, (c.defective ?? 0) - madeQty(c)) : 0

// ตรงกับ private.claimed_qty
export function claimedQty(claims: readonly Pick<Claim, 'status' | 'decision' | 'qty' | 'made'>[]): number {
  return claims.reduce((sum, c) => {
    if (c.status === 'cancelled' || c.decision === 'reject') return sum
    return sum + (c.decision ? madeQty(c) : c.qty)
  }, 0)
}

export const isClaimNo = (no: string) => /-C\d+(-\d+)*$/i.test(no.trim())
// งานเคลมที่แก้ของเดิมเข้าสถานีเป็นงานแก้ตั้งแต่แรก · มีเหตุผลเมื่อ QC ส่งกลับอีกรอบ
export const sentBackByQc = (j: Pick<Job, 'rework' | 'claim'>) => !!j.rework && !(j.claim && !j.rework.reason)
// งานแก้ของเดิมทำที่สถานีเดียวแล้วไป QC จึงไม่แสดงสถานีอื่นว่าต้องทำหรือทำแล้ว
export const claimStations = <T extends string>(claim: Pick<JobClaim, 'decision' | 'start'> | null | undefined, stations: readonly T[], now?: StationCode | null): T[] =>
  stations.filter((s, i) => claim?.decision !== 'fix' || !claim.start || s === claim.start || s === now || i === stations.length - 1)
export const claimBase = (no: string) => no.replace(/-C\d+(-\d+)*$/, '')

// ตรงกับ private.next_claim_no · เลขจริงออกตอนบันทึก
export function nextClaimNo(no: string, taken: readonly string[]): string {
  const base = claimBase(no)
  for (let n = 1; ; n++) if (!taken.includes(`${base}-C${n}`)) return `${base}-C${n}`
}

export type ClaimDraft = {
  reportedOn: string; qty: string; sizes: string; symptoms: ClaimSymptom[]; detail: string; goods: ClaimGoods | null; photos: number
}

export const toggleSymptom = (d: ClaimDraft, s: ClaimSymptom): ClaimDraft => {
  if (s === 'short') return d.symptoms.includes(s) ? { ...d, symptoms: [], goods: null } : { ...d, symptoms: ['short'], goods: 'none' }
  const kept: readonly ClaimSymptom[] = d.symptoms.filter(x => x !== 'short')
  return {
    ...d, goods: d.symptoms.includes('short') ? null : d.goods,
    symptoms: kept.includes(s) ? kept.filter(x => x !== s) : SYMPTOMS.filter(x => x === s || kept.includes(x)),
  }
}

export function draftProblem(d: ClaimDraft, opts: { deliveredOn: string; today: string; left: number; unit: string }): string | null {
  if (opts.left <= 0) return 'งานนี้เคลมครบทุกชิ้นแล้ว · ถ้าเคลมซ้ำตัวที่แก้แล้ว ให้เลือกใบเคลมเดิม (เลขลงท้าย -C)'
  if (!d.reportedOn) return 'ใส่วันที่ลูกค้าแจ้ง'
  if (d.reportedOn > opts.today) return 'วันที่ลูกค้าแจ้งเกินวันนี้ไม่ได้'
  if (d.reportedOn < opts.deliveredOn) return 'วันที่ลูกค้าแจ้งต้องไม่ก่อนวันจัดส่ง'
  const qty = Number(d.qty)
  if (!d.qty || qty < 1) return 'ใส่จำนวนที่เคลม'
  if (qty > opts.left) return `เคลมได้ไม่เกิน ${opts.left.toLocaleString('th-TH')} ${opts.unit}`
  if (!d.symptoms.length) return 'เลือกอาการที่ลูกค้าแจ้งอย่างน้อย 1 ข้อ'
  if (d.symptoms.includes('other') && !d.detail.trim()) return 'เลือก "อื่นๆ" ต้องเขียนรายละเอียดอาการ'
  if (!d.goods) return 'เลือกว่าของที่เคลมอยู่ที่ไหน'
  if (d.photos < 1) return 'แนบรูปจากลูกค้าอย่างน้อย 1 รูป'
  return null
}

export type InspectDraft = { received: number; defective: number; advice: ClaimAdvice | null; station: StationCode | null; finding: string }

export function inspectProblem(d: InspectDraft, c: Pick<ClaimRow, 'goods' | 'qty'>): string | null {
  if (c.goods !== 'none' && d.received < 1) return 'ยังไม่ได้รับของจากลูกค้า · รอของถึงโรงงานก่อน'
  if (d.received > c.qty) return 'ได้รับจริงมากกว่าที่แจ้งเคลมไม่ได้'
  if (d.defective > (c.goods === 'none' ? c.qty : d.received)) return 'จำนวนที่เสียต้องไม่เกินจำนวนที่ได้รับ'
  if (!d.advice) return 'เลือกว่าแก้ได้ไหม'
  if (d.defective === 0 && d.advice !== 'not_fault') return 'ไม่พบของเสีย เลือก "ไม่ใช่ความผิดจากการผลิต"'
  if (c.goods === 'none' && d.advice === 'fix') return 'ไม่มีของให้แก้ เลือกผลิตใหม่ หรือไม่ใช่ความผิดจากการผลิต'
  if (d.advice !== 'not_fault' && !d.station) return 'เลือกสถานีต้นเหตุ'
  if (!d.finding.trim()) return 'เขียนสิ่งที่ตรวจพบ'
  return null
}

export type DecideDraft = { decision: ClaimDecision | null; station: StationCode | null; promisedOn: string; reason: string }

export function decisionBlock(decision: ClaimDecision, c: Pick<ClaimRow, 'goods' | 'defective'>): string | null {
  if (decision === 'reject') return null
  if (!c.defective) return 'QC ไม่พบของเสีย จึงรับเคลมไม่ได้'
  if (decision === 'fix' && c.goods === 'none') return 'ไม่มีของให้แก้ เพราะลูกค้าไม่ได้ส่งของคืน'
  return null
}

export function decideProblem(d: DecideDraft, c: Pick<ClaimRow, 'goods' | 'defective' | 'late'>, today: string): string | null {
  if (!d.decision) return 'เลือกว่าจะทำอย่างไร'
  const blocked = decisionBlock(d.decision, c)
  if (blocked) return blocked
  if (d.decision === 'reject') return d.reason.trim() ? null : 'ใส่เหตุผลที่ไม่รับเคลม แอดมินใช้แจ้งลูกค้า'
  if (d.decision === 'fix' && !d.station) return 'เลือกสถานีที่เริ่มแก้'
  if (!d.promisedOn) return 'ใส่วันที่รับปากส่งคืนลูกค้า'
  if (d.promisedOn < today) return 'วันที่รับปากส่งคืนต้องไม่ก่อนวันนี้'
  if (c.late && !d.reason.trim()) return 'ลูกค้าแจ้งเกิน 7 วัน ใส่เหตุผลที่รับเคลม'
  return null
}

export function returnCounts(c: Pick<Claim, 'decision' | 'received' | 'defective' | 'made'>): { made: number; fine: number; total: number } {
  const made = madeQty(c)
  const fine = c.decision === 'reject' ? c.received ?? 0 : Math.max(0, (c.received ?? 0) - (c.defective ?? 0))
  return { made: c.decision === 'reject' ? 0 : made, fine, total: (c.decision === 'reject' ? 0 : made) + fine }
}
