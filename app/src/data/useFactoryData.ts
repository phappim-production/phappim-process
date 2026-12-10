import { toStationMachines, type StationMachine } from '../proto/machines'
import { createSettler } from './settle'
import { useCallback, useEffect, useRef, useState } from 'react'
import { supabase } from '../lib/supabase'
import { withMockups } from './mockups'
import { boardStatics, stationMachineRows } from './lookups'
import { invalidateStatic } from './staticCache'
import { changedJob, touchJob } from './jobKey'
import { attachPhotoGates, type PhotoFlagRow } from './stationPhotos'
import { attachRevisions, type RevisionFlagRow } from './revisions'
import { onUserChange } from './userScope'
import type { Job, Vendor } from '../proto/model'
import type { Booking, Machine, MachineType, Need } from '../proto/sewing'
import {
  RPC_TIMEOUT_MS, SLOW_REPLY, withTimeout,
  attachHolds, attachMaterials, attachPlans, attachOutRequests, attachOutRuns, attachSla, attachSpecSheets, attachStationEtas, attachStationNotes, sharedTypes, thaiError, toBookings, toJobs, toMachines, toNeeds, toVendors, type MaterialRow, type SpecAckRow, type SpecSheetRow, type OutRunRow, type OutRequestRow,
  type AssignmentRow, type BookingRow, type HoldRow, type JobRow, type MachineRow, type ProductRow, type ReworkRow, type SewEventRow, type SlaFlagRow, type StationNoteRow, type StationEtaRow, type PlanRow,
} from './live'

export type FactoryData = { stationMachines: StationMachine[]; vendors: Vendor[]; jobs: Job[]; machines: Machine[]; bookings: Booking[]; needs: Record<string, Need[]>; products: ProductRow[]; shared: MachineType[] }
export type LoadState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; data: FactoryData; loadedAt: Date }

const DAY = 86_400_000
// ตารางที่เปลี่ยนแล้วต้องโหลดใหม่ · ทุกการกดงานบันทึก events จึงครอบทุกขั้นของงาน
const WATCH = ['jobs', 'outsource_runs', 'events', 'job_materials', 'job_plans', 'job_material_photos', 'issues', 'sewing_machines', 'machine_assignments', 'machine_bookings'] as const
// เฉพาะคอลัมน์ที่หน้าจอใช้ · ไม่ดึง spec (คำตอบทั้งใบยืนยัน) เพราะโหลดใหม่ทุกครั้งที่มีคนกด
const PLAN_COLUMNS = 'job_id, start_at, finish_at, reason, set_at'
const ETA_COLUMNS = 'job_id, station_code, phase, payload, at'
const JOB_COLUMNS = 'id, confirmation_no, customer_name, job_name, product_type_code, qty, count_after_cut, cut_counted_at, unit, due_date, route_code, phase, current_station, station_status, stage_entered_at, visit, sample_round, needs_sample, spec->h->>sample, spec->h->>sample_qty, spec->h->>sample_order, spec->h->>sample_note, develop, develop_order_id, materials_waiting_depts, dtf_film_eta, dtf_film_received_at, sew_count, is_rework, rework_qty, hold_reason, finished_at, queue_seq, mockup_path, delivered_at, delivery_note'

// งานเสร็จที่จัดส่งแล้วเก่ากว่า 14 วันไม่ต้องแสดง · งานเสร็จที่ยังไม่จัดส่งต้องอยู่จนกว่าแอดมินจะบันทึกส่ง · ส่งใน 24 ชม. ยังอยู่ (หน้ากำหนดส่ง "ส่งแล้ววันนี้")
export function boardJobsFilter(now: Date): string {
  return `phase.neq.done,finished_at.gte.${new Date(now.getTime() - 14 * DAY).toISOString()},delivered_at.is.null,delivered_at.gte.${new Date(now.getTime() - DAY).toISOString()}`
}

export function isJobId(id: string) {
  return /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id)
}

export function decideBoardJob(id: string, jobs: readonly Job[]):
  | { status: 'found'; job: Job }
  | { status: 'fetch'; id: string }
  | { status: 'missing' } {
  if (!isJobId(id)) return { status: 'missing' }
  const key = id.toLowerCase()
  const job = jobs.find(row => row.id === key)
  return job ? { status: 'found', job } : { status: 'fetch', id: key }
}

export function cancelledJobNotice(no: string): string {
  return `งาน ${no} ถูกผู้บริหารยกเลิกแล้ว · ไม่ต้องทำต่อ ดูเหตุผลในข้อความยกเลิกงานที่กล่องจดหมาย`
}

export async function fetchBoardJob(id: string, signal: AbortSignal): Promise<Job | null> {
  if (!supabase) throw new Error('ยังไม่ได้ตั้งค่า Supabase')
  const result = await supabase.from('job_live').select(JOB_COLUMNS)
    .eq('id', id).neq('phase', 'cancelled').abortSignal(signal).maybeSingle()
  if (result.error) throw new Error(result.error.message)
  if (!result.data) {
    const gone = await supabase.from('jobs').select('confirmation_no').eq('id', id).eq('phase', 'cancelled').abortSignal(signal).maybeSingle()
    const no = (gone.data as { confirmation_no: string } | null)?.confirmation_no
    if (no) throw new Error(cancelledJobNotice(no))
    return null
  }
  const row = result.data as JobRow
  const [products, reworks, sewEvents, notes, plan, etas] = await Promise.all([
    supabase.from('product_types').select('code, name').eq('code', row.product_type_code).abortSignal(signal),
    supabase.from('qc_results').select('job_id, failed, reasons, at').eq('job_id', id).gt('failed', 0).abortSignal(signal),
    supabase.from('events').select('job_id, type, payload, at').eq('job_id', id).eq('station_code', 'sew')
      .in('type', ['sewing_issue_reported', 'hold']).abortSignal(signal),
    supabase.from('events').select('job_id, station_code, payload, at').eq('job_id', id).eq('type', 'station_note').abortSignal(signal),
    supabase.from('job_plans').select(PLAN_COLUMNS).eq('job_id', id).abortSignal(signal),
    supabase.from('events').select(ETA_COLUMNS).eq('job_id', id).eq('type', 'station_eta').abortSignal(signal),
  ])
  const failed = [products, reworks, sewEvents].find(response => response.error)
  if (failed?.error) throw new Error(failed.error.message)
  const jobs = toJobs([row], products.data as ProductRow[], reworks.data as ReworkRow[], sewEvents.data as SewEventRow[])
  const withNotes = attachStationNotes(jobs, notes.error ? [] : (notes.data ?? []) as StationNoteRow[])
  const [job] = await withMockups(attachStationEtas(attachPlans(withNotes, plan.error ? [] : (plan.data ?? []) as PlanRow[]), etas.error ? [] : (etas.data ?? []) as StationEtaRow[]))
  return job ?? null
}

type Reply = { data: unknown; error: { message: string } | null }
const JOB_CHUNK = 100

// ประวัติโตทุกวัน · ถามเฉพาะงานที่อยู่บนบอร์ด ทีละ 100 งาน (รายการยาวเกิน URL ไม่ได้ และ API ตัดที่ 1,000 แถว)
async function forJobs(ids: string[], query: (part: string[]) => PromiseLike<Reply>): Promise<Reply> {
  const parts: string[][] = []
  for (let i = 0; i < ids.length; i += JOB_CHUNK) parts.push(ids.slice(i, i + JOB_CHUNK))
  const replies = await Promise.all(parts.map(query))
  return replies.find(r => r.error) ?? { data: replies.flatMap(r => (r.data ?? []) as unknown[]), error: null }
}

async function load(): Promise<FactoryData> {
  if (!supabase) throw new Error('ยังไม่ได้ตั้งค่า Supabase')
  const client = supabase
  const slaCall = supabase.rpc('job_sla_flags')
  const photoCall = supabase.rpc('station_photo_flags')
  const revisionCall = supabase.rpc('confirmation_revision_flags')
  // ฐานข้อมูลที่ยังไม่มีคอลัมน์ machines (migration ยังไม่ลง) = ไม่จำกัดเครื่อง ไม่ทำให้หน้าโหลดไม่ขึ้น
  const stationCall = stationMachineRows.get().catch(() => [])
  const holdCall = supabase.from('issues').select('job_id, opened_at').is('closed_at', null)
  const requestCall = supabase.from('outsource_requests').select('id, job_id, station_code, stations, vendor_id, last_station, arrive_at, lead_days, back_at, note, requested_by, requested_at').eq('status', 'pending')
  const [statics, jobs, machines, assignments, bookings, outRuns] = await Promise.all([
    boardStatics.get(),
    supabase.from('job_live').select(JOB_COLUMNS).neq('phase', 'cancelled').or(boardJobsFilter(new Date())),
    supabase.from('sewing_machines').select('id, code, type_code, status, note, repair_eta, sort'),
    supabase.from('machine_assignments').select('machine_id, job_id').is('released_at', null),
    supabase.from('machine_bookings').select('id, machine_id, job_id, starts_at, ends_at').is('cancelled_at', null).gte('ends_at', new Date(Date.now() - 7 * DAY).toISOString()),
    supabase.from('outsource_runs').select('id, job_id, vendor_id, stations, qty, is_rework, sent_at, arrive_at, lead_days, back_at, note').is('closed_at', null),
  ])
  const failed = [jobs, machines, assignments, bookings, outRuns].find(r => r.error)
  if (failed?.error) throw new Error(failed.error.message)
  const ids = (jobs.data as JobRow[]).map(r => r.id)
  const stationIds = (jobs.data as JobRow[]).filter(r => r.current_station).map(r => r.id)
  const [reworks, sewEvents, specSheets, specAcks, materialRows, noteRows, planRows, etaRows] = await Promise.all([
    forJobs(ids, part => client.from('qc_results').select('job_id, failed, reasons, at').in('job_id', part).gt('failed', 0)),
    forJobs(ids, part => client.from('events').select('job_id, type, payload, at').in('job_id', part).eq('station_code', 'sew').in('type', ['sewing_issue_reported', 'hold'])),
    forJobs(ids, part => client.from('mockup_sheets').select('id, job_id, rev').in('job_id', part).eq('status', 'approved')),
    forJobs(ids, part => client.from('mockup_acks').select('sheet_id, station_code').in('job_id', part)),
    forJobs(ids, part => client.from('job_materials').select('job_id, name, eta, checked_at').in('job_id', part).order('id')),
    forJobs(stationIds, part => client.from('events').select('job_id, station_code, payload, at').in('job_id', part).eq('type', 'station_note')),
    forJobs(ids, part => client.from('job_plans').select(PLAN_COLUMNS).in('job_id', part)),
    forJobs(stationIds, part => client.from('events').select(ETA_COLUMNS).in('job_id', part).eq('type', 'station_eta')),
  ])
  const late = [reworks, sewEvents].find(r => r.error)
  if (late?.error) throw new Error(late.error.message)
  // อ่านเวลาผลิตไม่ได้ (เน็ตสะดุด) ให้การ์ดสีปกติ ไม่ทำให้ทั้งหน้าโหลดไม่ขึ้น
  const sla = await slaCall
  // ฐานข้อมูลที่ยังไม่มีฟังก์ชันรูป (migration ยังไม่ลง) = ไม่บังคับรูป · ฐานข้อมูลยังตรวจตอนกดเสร็จ
  const photoFlags = await photoCall
  const revisions = await revisionCall
  const stationRows = await stationCall
  const holds = await holdCall
  // ฐานที่ยังไม่มีตารางคำขอส่งออก (migration ยังไม่ลง) = ไม่มีคำขอ ไม่ทำให้บอร์ดโหลดไม่ขึ้น
  const requests = await requestCall
  // อ่านสเปกกำกับไม่ได้ = การ์ดไม่มีป้ายรับทราบ ไม่ทำให้บอร์ดโหลดไม่ขึ้น
  const specs = specSheets.error || specAcks.error ? { sheets: [], acks: [] } : { sheets: specSheets.data as SpecSheetRow[], acks: specAcks.data as SpecAckRow[] }
  const vendors = toVendors(statics.vendors)
  const shared = sharedTypes(statics.types)
  // อ่านรายการวัตถุดิบไม่ได้ = การ์ดขึ้นแค่ "รอเช็ควัตถุดิบ" ไม่ทำให้บอร์ดโหลดไม่ขึ้น
  const materials = materialRows.error ? [] : (materialRows.data ?? []) as MaterialRow[]
  // อ่านคอมเมนต์สถานีไม่ได้ = การ์ดไม่แสดงคอมเมนต์ ไม่ทำให้บอร์ดโหลดไม่ขึ้น
  const notes = noteRows.error ? [] : (noteRows.data ?? []) as StationNoteRow[]
  // ฐานที่ยังไม่มีตารางวันนัด (migration ยังไม่ลง) = การ์ดขึ้นว่ายังไม่นัด ไม่ทำให้บอร์ดโหลดไม่ขึ้น
  const plans = planRows.error ? [] : (planRows.data ?? []) as PlanRow[]
  const etas = etaRows.error ? [] : (etaRows.data ?? []) as StationEtaRow[]
  const held = attachStationEtas(attachPlans(attachStationNotes(attachMaterials(attachHolds(toJobs(jobs.data as JobRow[], statics.products, reworks.data as ReworkRow[], sewEvents.data as SewEventRow[]), holds.error ? [] : (holds.data ?? []) as HoldRow[]), materials), notes), plans), etas)
  return {
    stationMachines: toStationMachines(stationRows),
    vendors,
    jobs: await withMockups(attachRevisions(attachPhotoGates(attachSpecSheets(attachSla(attachOutRequests(attachOutRuns(held, outRuns.data as OutRunRow[], vendors), requests.error ? [] : (requests.data ?? []) as OutRequestRow[], vendors),
      sla.error ? [] : (sla.data ?? []) as SlaFlagRow[]), specs.sheets, specs.acks), photoFlags.error ? [] : (photoFlags.data ?? []) as PhotoFlagRow[]),
      revisions.error ? [] : (revisions.data ?? []) as RevisionFlagRow[])),
    machines: toMachines(machines.data as MachineRow[], assignments.data as AssignmentRow[]),
    bookings: toBookings(bookings.data as BookingRow[]),
    needs: toNeeds(statics.needs, new Set(shared)),
    products: statics.products,
    shared,
  }
}

type Ready = Extract<LoadState, { status: 'ready' }>
// ออกจากบอร์ดไปหน้าอื่นแล้วกลับมา = แสดงข้อมูลรอบล่าสุดทันที แล้วโหลดใหม่ตามหลัง
let lastGood: Ready | null = null
onUserChange(() => { lastGood = null })

export function useFactoryData() {
  const [state, setState] = useState<LoadState>(() => lastGood ?? { status: 'loading' })
  // ขาดการเชื่อมต่อ = โหลดล่าสุดไม่สำเร็จ หรือ Realtime หลุด · แยกกันเพื่อให้แถบเตือนหายเองเมื่อกลับมาครบทั้งคู่
  const [fetchOk, setFetchOk] = useState(true)
  const [channelOk, setChannelOk] = useState(true)
  const running = useRef<Promise<void> | null>(null)
  const again = useRef(false)
  const channelLive = useRef(false)
  const settler = useRef(createSettler())

  useEffect(() => { if (state.status === 'ready') lastGood = state }, [state])

  // โหลดทีละรอบ · มีการเปลี่ยนระหว่างโหลด = โหลดต่ออีก 1 รอบ ไม่ยิงซ้อนกันจนจอค้างตอนเน็ตช้า
  const refresh = useCallback((): Promise<void> => {
    if (running.current) { again.current = true; return running.current }
    const once = async () => {
      const index = settler.current.loadStarted()
      try {
        // ปุ่มรอโหลดใหม่หลังบันทึก → โหลดค้างต้องไม่ทำให้ปุ่มหมุนตลอดไป
        const reply = await withTimeout(() => load(), RPC_TIMEOUT_MS)
        if (reply.timedOut) throw new Error('timeout')
        // Realtime หลุด = ไม่รู้ว่างานไหนเปลี่ยน ให้รายละเอียดงานที่เปิดอยู่โหลดใหม่ทุกรอบเหมือนเดิม
        if (!channelLive.current) touchJob('all')
        setState({ status: 'ready', data: reply.value, loadedAt: new Date() })
        setFetchOk(true)
      } catch (e) {
        const message = thaiError(e instanceof Error ? e.message : undefined)
        // โหลดได้แล้วครั้งหนึ่ง = เก็บข้อมูลเดิมไว้ แล้วขึ้นแถบเตือนแทน ไม่ล้างจอ
        setState(s => (s.status === 'ready' ? s : { status: 'error', message }))
        setFetchOk(false)
      } finally {
        settler.current.loadFinished(index)
      }
    }
    const run = (async () => {
      do { again.current = false; await once() } while (again.current)
    })().finally(() => { running.current = null })
    running.current = run
    return run
  }, [])

  useEffect(() => {
    // โหลดครั้งแรกนอกรอบ render (setState เกิดหลังได้ข้อมูลเท่านั้น)
    let timer: ReturnType<typeof setTimeout> | undefined = setTimeout(() => void refresh(), 0)
    touchJob('all')
    const client = supabase
    if (!client) return () => clearTimeout(timer)
    // หลายตารางเปลี่ยนพร้อมกันในการกดครั้งเดียว → รวมเป็นการโหลดครั้งเดียว
    const soon = () => { clearTimeout(timer); timer = setTimeout(() => void refresh(), 250) }
    let channel = client.channel('factory-live')
    for (const table of WATCH) {
      channel = channel.on('postgres_changes', { event: '*', schema: 'public', table }, change => { touchJob(changedJob(table, change)); soon() })
    }
    // ต่อกลับ / กลับมาที่แท็บ = อาจพลาดการเปลี่ยนระหว่างนั้น โหลดใหม่ทั้งบอร์ดและรายละเอียดงานที่เปิดอยู่
    const catchUp = () => { touchJob('all'); soon() }
    channel.subscribe(status => {
      channelLive.current = status === 'SUBSCRIBED'
      setChannelOk(status === 'SUBSCRIBED')
      if (status === 'SUBSCRIBED') catchUp()
    })
    const online = () => catchUp()
    const offline = () => setFetchOk(false)
    const visible = () => { if (document.visibilityState === 'visible') { invalidateStatic(); catchUp() } }
    // เวลาผลิตเดินเองโดยไม่มีใครกด → โหลดเฉพาะสถานะเวลาทุก 5 นาที
    const tick = setInterval(() => {
      if (document.visibilityState !== 'visible') return
      void client.rpc('job_sla_flags').then(({ data, error }) => {
        if (error) return
        setState(s => s.status === 'ready' ? { ...s, data: { ...s.data, jobs: attachSla(s.data.jobs, (data ?? []) as SlaFlagRow[]) } } : s)
      })
    }, 5 * 60 * 1000)
    window.addEventListener('online', online)
    window.addEventListener('offline', offline)
    document.addEventListener('visibilitychange', visible)
    return () => {
      clearTimeout(timer)
      clearInterval(tick)
      window.removeEventListener('online', online)
      window.removeEventListener('offline', offline)
      document.removeEventListener('visibilitychange', visible)
      void client.removeChannel(channel)
    }
  }, [refresh])

  // หลังกดบันทึก: Realtime ต่ออยู่ = รอรอบที่ Realtime สั่ง (โหลดครั้งเดียว) · ไม่มาภายในเวลาที่กำหนดหรือหลุดอยู่ = โหลดเอง
  const settle = useCallback((): Promise<void> => {
    const { done } = settler.current.wait()
    if (!channelLive.current) { void refresh(); return done }
    const fallback = setTimeout(() => void refresh(), SETTLE_FALLBACK_MS)
    return done.finally(() => clearTimeout(fallback))
  }, [refresh])

  return { state, live: fetchOk && channelOk, refresh, settle }
}

const SETTLE_FALLBACK_MS = 1200

export type RpcResult<T> = { ok: true; data: T } | { ok: false; reason: string }

// คำสั่งอ่านอย่างเดียวไม่ต้องสั่งโหลดรายละเอียดงานใหม่ (touchJob)
export async function rpc<T = unknown>(name: string, args: Record<string, unknown>, { read = false }: { read?: boolean } = {}): Promise<RpcResult<T>> {
  if (!supabase) return { ok: false, reason: 'ยังไม่ได้ตั้งค่า Supabase' }
  if (typeof navigator !== 'undefined' && !navigator.onLine) return { ok: false, reason: 'ไม่มีอินเทอร์เน็ต ต่อเน็ตแล้วกดอีกครั้ง' }
  const client = supabase
  try {
    const reply = await withTimeout(signal => client.rpc(name, args).abortSignal(signal), RPC_TIMEOUT_MS)
    if (reply.timedOut) return { ok: false, reason: SLOW_REPLY }
    const { data, error } = reply.value
    if (error) return { ok: false, reason: thaiError(error.message) }
    if (!read && typeof args.p_job === 'string') touchJob(args.p_job)
    return { ok: true, data: data as T }
  } catch (e) {
    return { ok: false, reason: thaiError(e instanceof Error ? e.message : undefined) }
  }
}
