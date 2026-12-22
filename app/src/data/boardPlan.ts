import { changedJob, type Change } from './jobKey'

// ส่วนของบอร์ดที่โหลดแยกกันได้ · PER_JOB ถามเป็นรายงาน จึงโหลดเฉพาะงานที่เปลี่ยนได้
export const PER_JOB = ['reworks', 'sewEvents', 'specs', 'materials', 'notes', 'plans', 'etas'] as const
export const WHOLE = ['sla', 'photos', 'revisions', 'holds', 'requests', 'machines', 'assignments', 'bookings', 'outRuns'] as const
export type PerJobPart = typeof PER_JOB[number]
export type Part = 'jobs' | PerJobPart | typeof WHOLE[number]
export type Scope = 'all' | ReadonlySet<string>
export type Plan = 'full' | ReadonlyMap<Part, Scope>

export const NOTHING: Plan = new Map()
export const isNothing = (plan: Plan) => plan !== 'full' && plan.size === 0

export function plan(parts: readonly Part[], scope: Scope = 'all'): Plan {
  return new Map(parts.map(p => [p, scope]))
}

function joinScope(a: Scope | undefined, b: Scope): Scope {
  if (a === undefined) return b
  return a === 'all' || b === 'all' ? 'all' : new Set([...a, ...b])
}

export function mergePlans(a: Plan, b: Plan): Plan {
  if (a === 'full' || b === 'full') return 'full'
  const out = new Map(a)
  for (const [part, scope] of b) out.set(part, joinScope(out.get(part), scope))
  return out
}

// สถานะงาน เวลาผลิต และรูปบังคับ เปลี่ยนได้จากเกือบทุกการกด
export const CORE: readonly Part[] = ['jobs', 'sla', 'photos']

const TABLE_PARTS: Record<string, readonly Part[]> = {
  jobs: CORE,
  issues: ['jobs', 'holds'],
  job_materials: ['jobs', 'materials'],
  job_material_photos: [],
  job_plans: ['plans'],
  qc_results: ['reworks'],
  outsource_runs: ['outRuns'],
  outsource_requests: ['requests'],
  sewing_machines: ['machines'],
  machine_assignments: ['assignments'],
  machine_bookings: ['bookings'],
}
export const WATCH: readonly string[] = [...Object.keys(TABLE_PARTS), 'events']

const EVENT_PARTS: Record<string, readonly Part[]> = {
  station_note: ['notes'],
  station_eta: ['etas'],
  goods_moved: ['materials'],
  sewing_issue_reported: ['sewEvents', 'sla', 'photos'],
  hold: ['sewEvents', 'sla', 'photos'],
}

// ม็อคอัพ ใบยืนยันฉบับแก้ และการแบ่งงานไม่อยู่ใน Realtime · รู้ได้จาก events เท่านั้น
function eventParts(type: string): readonly Part[] {
  if (EVENT_PARTS[type]) return EVENT_PARTS[type]
  if (type.startsWith('mockup_')) return ['specs', 'sla', 'photos']
  if (type === 'spec_revised' || type === 'confirmation_ack' || type.startsWith('job_split')) return ['revisions', 'sla', 'photos']
  return ['sla', 'photos']
}

export function planFor(table: string, change: Change): Plan {
  let parts = TABLE_PARTS[table]
  if (table === 'events') {
    const type = (change.new as { type?: unknown } | null | undefined)?.type
    if (typeof type !== 'string' || !type) return 'full'
    parts = eventParts(type)
  }
  if (!parts) return 'full'
  const job = changedJob(table, change)
  // งานที่แบ่งใช้ม็อคอัพฉบับเดียวกับงานที่แบ่งมา ฉบับใหม่จึงกระทบหลายงาน
  const sheetApproved = table === 'events' && (change.new as { type?: unknown }).type === 'mockup_approved'
  const scope: Scope = sheetApproved || job === null || job === 'all' ? 'all' : new Set([job])
  return new Map(parts.map(p => [p, p === 'jobs' || (PER_JOB as readonly string[]).includes(p) ? scope : 'all']))
}

const MINUTE = 60_000
// เวลาผลิตเดินเองโดยไม่มีใครกด และสัญญาณอาจหายได้ · Realtime หลุดอยู่ = ไม่มีสัญญาณเลย ต้องโหลดทั้งบอร์ด
export const tickPlan = (live: boolean): Plan => live ? plan(['jobs', 'sla']) : 'full'

export const FULL_MAX_AGE_MS = 60 * MINUTE
// การรับทราบม็อคอัพของสถานีอื่นไม่มีสัญญาณบอก จึงโหลดใหม่ตามอายุ
export const UNSIGNALLED_MAX_AGE_MS = 10 * MINUTE
export const SHORT_AWAY_MS = 5 * MINUTE

export function agedPlan(wanted: Plan, loaded: { fullAt: number; specsAt: number } | null, now: number): Plan {
  if (wanted === 'full' || !loaded || now - loaded.fullAt >= FULL_MAX_AGE_MS) return 'full'
  return now - loaded.specsAt >= UNSIGNALLED_MAX_AGE_MS ? mergePlans(wanted, plan(['specs', 'revisions'])) : wanted
}

// กลับมาที่แท็บ: Realtime ไม่หลุดและไปไม่นาน = การเปลี่ยนที่ได้รับระหว่างนั้นครบแล้ว ตรวจซ้ำแค่สถานะงานและม็อคอัพ (รับทราบในอีกแท็บไม่มีสัญญาณบอก)
export function returnPlan({ awayMs, live, loadOk }: { awayMs: number; live: boolean; loadOk: boolean }): Plan {
  return live && loadOk && awayMs < SHORT_AWAY_MS ? plan([...CORE, 'specs']) : 'full'
}
