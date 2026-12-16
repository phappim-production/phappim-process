import { supabase } from '../lib/supabase'
import { toStationMachines, type StationMachine } from '../proto/machines'
import type { Job, Vendor } from '../proto/model'
import type { Booking, Machine, MachineType, Need } from '../proto/sewing'
import { agedPlan, NOTHING, mergePlans, plan as planOf, type Part, type PerJobPart, type Plan, type Scope } from './boardPlan'
import {
  attachHolds, attachMaterials, attachOutRequests, attachOutRuns, attachPlans, attachSla, attachSpecSheets, attachStationEtas, attachStationNotes,
  sharedTypes, toBookings, toJobs, toMachines, toNeeds, toVendors,
  type AssignmentRow, type BookingRow, type HoldRow, type JobRow, type MachineRow, type MaterialRow, type OutRequestRow, type OutRunRow, type PlanRow,
  type ProductRow, type ReworkRow, type SewEventRow, type SlaFlagRow, type SpecAckRow, type SpecSheetRow, type StationEtaRow, type StationNoteRow,
} from './live'
import { boardStatics, stationMachineRows } from './lookups'
import { withMockups } from './mockups'
import { attachRevisions, type RevisionFlagRow } from './revisions'
import { attachPhotoGates, type PhotoFlagRow } from './stationPhotos'

export type FactoryData = { stationMachines: StationMachine[]; vendors: Vendor[]; jobs: Job[]; machines: Machine[]; bookings: Booking[]; needs: Record<string, Need[]>; products: ProductRow[]; shared: MachineType[] }

const DAY = 86_400_000
// เฉพาะคอลัมน์ที่หน้าจอใช้ · ไม่ดึง spec (คำตอบทั้งใบยืนยัน) เพราะโหลดใหม่ทุกครั้งที่มีคนกด
export const PLAN_COLUMNS = 'job_id, start_at, finish_at, reason, set_at'
export const ETA_COLUMNS = 'job_id, station_code, phase, payload, at'
export const JOB_COLUMNS = 'id, confirmation_no, customer_name, job_name, product_type_code, qty, count_after_cut, cut_counted_at, unit, due_date, route_code, phase, current_station, station_status, stage_entered_at, visit, sample_round, needs_sample, spec->h->>sample, spec->h->>sample_qty, spec->h->>sample_order, spec->h->>sample_note, develop, develop_order_id, materials_waiting_depts, dtf_film_eta, dtf_film_received_at, sew_count, is_rework, rework_qty, hold_reason, finished_at, queue_seq, mockup_path, delivered_at, delivery_note, claim'

// งานเสร็จที่จัดส่งแล้วเก่ากว่า 14 วันไม่ต้องแสดง · งานเสร็จที่ยังไม่จัดส่งต้องอยู่จนกว่าแอดมินจะบันทึกส่ง · ส่งใน 24 ชม. ยังอยู่ (หน้ากำหนดส่ง "ส่งแล้ววันนี้")
export function boardJobsFilter(now: Date): string {
  return `phase.neq.done,finished_at.gte.${new Date(now.getTime() - 14 * DAY).toISOString()},delivered_at.is.null,delivered_at.gte.${new Date(now.getTime() - DAY).toISOString()}`
}

type Reply = { data: unknown; error: { message: string } | null }
type SpecRows = { sheets: SpecSheetRow[]; acks: (SpecAckRow & { job_id: string })[] }
type PerJobRows = {
  reworks: ReworkRow[]; sewEvents: SewEventRow[]; materials: MaterialRow[]; notes: StationNoteRow[]; plans: PlanRow[]; etas: StationEtaRow[]
}
type WholeRows = {
  sla: SlaFlagRow[]; photos: PhotoFlagRow[]; revisions: RevisionFlagRow[]; holds: HoldRow[]; requests: OutRequestRow[]
  machines: MachineRow[]; assignments: AssignmentRow[]; bookings: BookingRow[]; outRuns: OutRunRow[]
}
export type BoardRows = { jobs: JobRow[]; specs: SpecRows; covered: Record<PerJobPart, ReadonlySet<string>>; fullAt: number; specsAt: number } & PerJobRows & WholeRows

const NO_JOBS: ReadonlySet<string> = new Set()
const EMPTY: BoardRows = {
  jobs: [], specs: { sheets: [], acks: [] }, reworks: [], sewEvents: [], materials: [], notes: [], plans: [], etas: [],
  sla: [], photos: [], revisions: [], holds: [], requests: [], machines: [], assignments: [], bookings: [], outRuns: [],
  covered: { reworks: NO_JOBS, sewEvents: NO_JOBS, specs: NO_JOBS, materials: NO_JOBS, notes: NO_JOBS, plans: NO_JOBS, etas: NO_JOBS },
  fullAt: 0, specsAt: 0,
}

const JOB_CHUNK = 100
const MAX_ROWS = 1000
// ประวัติโตทุกวัน · ถามเฉพาะงานที่อยู่บนบอร์ด ทีละ 100 งาน (รายการยาวเกิน URL ไม่ได้) · API ตัดที่ 1,000 แถวโดยไม่แจ้ง ได้เต็มเพดานจึงแบ่งครึ่งแล้วถามใหม่
export async function forJobs(ids: string[], query: (part: string[]) => PromiseLike<Reply>): Promise<Reply> {
  const whole = async (part: string[]): Promise<Reply[]> => {
    const reply = await query(part)
    if (reply.error || ((reply.data ?? []) as unknown[]).length < MAX_ROWS || part.length === 1) return [reply]
    const half = Math.ceil(part.length / 2)
    return (await Promise.all([whole(part.slice(0, half)), whole(part.slice(half))])).flat()
  }
  const parts: string[][] = []
  for (let i = 0; i < ids.length; i += JOB_CHUNK) parts.push(ids.slice(i, i + JOB_CHUNK))
  const replies = (await Promise.all(parts.map(whole))).flat()
  return replies.find(r => r.error) ?? { data: replies.flatMap(r => (r.data ?? []) as unknown[]), error: null }
}

// งานที่ต้องถามใหม่ = งานที่เปลี่ยน + งานที่เพิ่งขึ้นบอร์ดและยังไม่เคยถาม
export function jobsToAsk(wanted: Scope | undefined, covered: ReadonlySet<string>, ids: readonly string[]): string[] {
  if (wanted === 'all') return [...ids]
  return ids.filter(id => !covered.has(id) || wanted?.has(id))
}

// งานที่เปลี่ยนแต่รอบนี้ไม่ได้ถาม (ไม่ได้อยู่ที่สถานีแล้ว) ต้องถามใหม่เมื่อกลับมา
export function coveredAfter(wanted: Scope | undefined, covered: ReadonlySet<string>, asked: readonly string[], onBoard: ReadonlySet<string>): Set<string> {
  const still = [...covered].filter(id => onBoard.has(id) && wanted !== 'all' && !wanted?.has(id))
  return new Set([...still, ...asked])
}

export function replaceJobs<T extends { job_id: string }>(old: readonly T[], fresh: readonly T[], asked: readonly string[], onBoard: ReadonlySet<string>): T[] {
  const gone = new Set(asked)
  return [...old.filter(r => !gone.has(r.job_id) && onBoard.has(r.job_id)), ...fresh]
}

// อ่านส่วนเสริมไม่ได้ (เน็ตสะดุด หรือ migration ยังไม่ลง) = ใช้ค่าเดิม ไม่ทำให้บอร์ดโหลดไม่ขึ้น · งานหลักอ่านไม่ได้ = ทั้งรอบไม่สำเร็จ
const REQUIRED: ReadonlySet<Part> = new Set<Part>(['jobs', 'machines', 'assignments', 'bookings', 'outRuns', 'reworks', 'sewEvents'])

export async function loadRows(wanted: Plan, before: BoardRows | null): Promise<{ rows: BoardRows; retry: Plan }> {
  if (!supabase) throw new Error('ยังไม่ได้ตั้งค่า Supabase')
  const client = supabase
  const startedAt = Date.now()
  const plan = agedPlan(wanted, before, startedAt)
  const old = before ?? EMPTY
  const scopeOf = (part: Part): Scope | undefined => plan === 'full' ? 'all' : plan.get(part)
  let retry: Plan = NOTHING

  async function read<T>(part: Part, reply: PromiseLike<Reply>, previous: T): Promise<T> {
    const { data, error } = await reply
    if (!error) return (data ?? []) as T
    if (REQUIRED.has(part)) throw new Error(error.message)
    retry = mergePlans(retry, planOf([part]))
    return previous
  }
  const whole = <T,>(part: Part, ask: () => PromiseLike<Reply>, previous: T): Promise<T> => scopeOf(part) ? read(part, ask(), previous) : Promise.resolve(previous)

  async function readJobs(): Promise<JobRow[]> {
    const scope = scopeOf('jobs')
    if (!scope) return old.jobs
    const query = client.from('job_live').select(JOB_COLUMNS).neq('phase', 'cancelled').or(boardJobsFilter(new Date(startedAt)))
    if (scope === 'all' || scope.size > JOB_CHUNK) return read('jobs', query, old.jobs)
    const fresh = await read<JobRow[]>('jobs', query.in('id', [...scope]), [])
    return [...old.jobs.filter(j => !scope.has(j.id)), ...fresh]
  }

  const [jobs, sla, photos, revisions, holds, requests, machines, assignments, bookings, outRuns] = await Promise.all([
    readJobs(),
    whole('sla', () => client.rpc('job_sla_flags'), old.sla),
    whole('photos', () => client.rpc('station_photo_flags'), old.photos),
    whole('revisions', () => client.rpc('confirmation_revision_flags'), old.revisions),
    whole('holds', () => client.from('issues').select('job_id, opened_at').is('closed_at', null), old.holds),
    whole('requests', () => client.from('outsource_requests').select('id, job_id, station_code, stations, vendor_id, last_station, arrive_at, lead_days, back_at, note, requested_by, requested_at').eq('status', 'pending'), old.requests),
    whole('machines', () => client.from('sewing_machines').select('id, code, type_code, status, note, repair_eta, sort'), old.machines),
    whole('assignments', () => client.from('machine_assignments').select('machine_id, job_id').is('released_at', null), old.assignments),
    whole('bookings', () => client.from('machine_bookings').select('id, machine_id, job_id, starts_at, ends_at').is('cancelled_at', null).gte('ends_at', new Date(startedAt - 7 * DAY).toISOString()), old.bookings),
    whole('outRuns', () => client.from('outsource_runs').select('id, job_id, vendor_id, stations, qty, is_rework, sent_at, arrive_at, lead_days, back_at, note').is('closed_at', null), old.outRuns),
  ])

  const ids = jobs.map(r => r.id)
  const atStation = jobs.filter(r => r.current_station).map(r => r.id)
  const onBoard = new Set(ids)
  const covered = { ...old.covered }

  async function perJob<T extends { job_id: string }>(part: PerJobPart, previous: T[], among: string[], query: (part: string[]) => PromiseLike<Reply>): Promise<T[]> {
    const ask = jobsToAsk(scopeOf(part), old.covered[part], among)
    const reply = ask.length ? await forJobs(ask, query) : { data: [], error: null }
    const failed = !!reply.error
    const fresh = await read<T[]>(part, Promise.resolve(reply), [])
    if (failed) return previous.filter(r => onBoard.has(r.job_id))
    covered[part] = coveredAfter(scopeOf(part), old.covered[part], ask, onBoard)
    return replaceJobs(previous, fresh, ask, onBoard)
  }

  const [reworks, sewEvents, sheets, acks, materials, notes, plans, etas] = await Promise.all([
    perJob<ReworkRow>('reworks', old.reworks, ids, part => client.from('qc_results').select('job_id, failed, reasons, at').in('job_id', part).gt('failed', 0)),
    perJob<SewEventRow>('sewEvents', old.sewEvents, ids, part => client.from('events').select('job_id, type, payload, at').in('job_id', part).eq('station_code', 'sew').in('type', ['sewing_issue_reported', 'hold'])),
    perJob<SpecSheetRow>('specs', old.specs.sheets, ids, part => client.from('mockup_sheets').select('id, job_id, rev').in('job_id', part).eq('status', 'approved')),
    perJob<SpecAckRow & { job_id: string }>('specs', old.specs.acks, ids, part => client.from('mockup_acks').select('job_id, sheet_id, station_code').in('job_id', part)),
    perJob<MaterialRow>('materials', old.materials, ids, part => client.from('job_materials').select('job_id, name, eta, checked_at').in('job_id', part).order('id')),
    perJob<StationNoteRow>('notes', old.notes, atStation, part => client.from('events').select('job_id, station_code, payload, at').in('job_id', part).eq('type', 'station_note')),
    perJob<PlanRow>('plans', old.plans, ids, part => client.from('job_plans').select(PLAN_COLUMNS).in('job_id', part)),
    perJob<StationEtaRow>('etas', old.etas, atStation, part => client.from('events').select(ETA_COLUMNS).in('job_id', part).eq('type', 'station_eta')),
  ])

  return {
    retry,
    rows: {
      jobs, sla, photos, revisions, holds, requests, machines, assignments, bookings, outRuns,
      reworks, sewEvents, specs: { sheets, acks }, materials, notes, plans, etas, covered,
      fullAt: plan === 'full' ? startedAt : old.fullAt, specsAt: scopeOf('specs') === 'all' ? startedAt : old.specsAt,
    },
  }
}

// ร้านที่เพิ่มจากเครื่องอื่นไม่มีสัญญาณมาบอก · เจอรหัสร้านที่ไม่รู้จักจึงโหลดรายชื่อใหม่ ครั้งเดียวต่อรหัส
const askedVendors = new Set<number>()
type Statics = Awaited<ReturnType<typeof boardStatics.get>>
async function withNewVendors(statics: Statics, used: readonly (number | null | undefined)[]): Promise<Statics> {
  const known = new Set(statics.vendors.map(v => v.id))
  const missing = used.filter((id): id is number => typeof id === 'number' && !known.has(id) && !askedVendors.has(id))
  if (!missing.length) return statics
  boardStatics.invalidate()
  const fresh = await boardStatics.get().catch(() => null)
  if (!fresh) return statics
  for (const id of missing) askedVendors.add(id)
  return fresh
}

export async function toFactoryData(rows: BoardRows): Promise<FactoryData> {
  // ฐานข้อมูลที่ยังไม่มีคอลัมน์ machines (migration ยังไม่ลง) = ไม่จำกัดเครื่อง ไม่ทำให้หน้าโหลดไม่ขึ้น
  const [cached, stationRows] = await Promise.all([boardStatics.get(), stationMachineRows.get().catch(() => [])])
  const statics = await withNewVendors(cached, [...rows.outRuns, ...rows.requests].map(r => r.vendor_id))
  const vendors = toVendors(statics.vendors)
  const shared = sharedTypes(statics.types)
  let jobs = toJobs(rows.jobs, statics.products, rows.reworks, rows.sewEvents)
  jobs = attachMaterials(attachHolds(jobs, rows.holds), rows.materials)
  jobs = attachStationEtas(attachPlans(attachStationNotes(jobs, rows.notes), rows.plans), rows.etas)
  jobs = attachOutRequests(attachOutRuns(jobs, rows.outRuns, vendors), rows.requests, vendors)
  jobs = attachSpecSheets(attachSla(jobs, rows.sla), rows.specs.sheets, rows.specs.acks)
  jobs = attachRevisions(attachPhotoGates(jobs, rows.photos), rows.revisions)
  return {
    stationMachines: toStationMachines(stationRows), vendors, jobs: await withMockups(jobs),
    machines: toMachines(rows.machines, rows.assignments), bookings: toBookings(rows.bookings),
    needs: toNeeds(statics.needs, new Set(shared)), products: statics.products, shared,
  }
}
