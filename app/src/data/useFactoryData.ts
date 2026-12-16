import { useCallback, useEffect, useRef, useState } from 'react'
import { supabase } from '../lib/supabase'
import { ETA_COLUMNS, JOB_COLUMNS, loadRows, PLAN_COLUMNS, toFactoryData, type BoardRows, type FactoryData } from './boardLoad'
import { isNothing, mergePlans, NOTHING, planFor, returnPlan, tickPlan, WATCH, type Plan } from './boardPlan'
import { createSettler } from './settle'
import { withMockups } from './mockups'
import { invalidateStatic } from './staticCache'
import { changedJob, touchJob } from './jobKey'
import { onUserChange } from './userScope'
import type { Job } from '../proto/model'
import {
  RPC_TIMEOUT_MS, SLOW_REPLY, withTimeout, attachPlans, attachStationEtas, attachStationNotes, thaiError, toJobs,
  type JobRow, type PlanRow, type ProductRow, type ReworkRow, type SewEventRow, type StationEtaRow, type StationNoteRow,
} from './live'

export type { FactoryData } from './boardLoad'
export type LoadState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; data: FactoryData; loadedAt: Date }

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

type Ready = Extract<LoadState, { status: 'ready' }>
// ออกจากบอร์ดไปหน้าอื่นแล้วกลับมา = แสดงข้อมูลรอบล่าสุดทันที แล้วโหลดใหม่ตามหลัง
let lastGood: Ready | null = null
let lastRows: BoardRows | null = null
onUserChange(() => { lastGood = null; lastRows = null })

export function useFactoryData() {
  const [state, setState] = useState<LoadState>(() => lastGood ?? { status: 'loading' })
  // ขาดการเชื่อมต่อ = โหลดล่าสุดไม่สำเร็จ หรือ Realtime หลุด · แยกกันเพื่อให้แถบเตือนหายเองเมื่อกลับมาครบทั้งคู่
  const [fetchOk, setFetchOk] = useState(true)
  const [channelOk, setChannelOk] = useState(true)
  const running = useRef<Promise<void> | null>(null)
  // ส่วนที่รู้ว่าเปลี่ยนแล้วแต่ยังไม่ได้โหลด · รอบโหลดถัดไปไม่ว่ามาจากไหนเอาไปทั้งหมด
  const pending = useRef<Plan>(NOTHING)
  const again = useRef(false)
  const rows = useRef<BoardRows | null>(lastRows)
  const channelLive = useRef(false)
  const loadOk = useRef(true)
  const settler = useRef(createSettler())

  useEffect(() => { if (state.status === 'ready') { lastGood = state; lastRows = rows.current } }, [state])

  // โหลดทีละรอบ · มีการเปลี่ยนระหว่างโหลด = โหลดต่ออีก 1 รอบเฉพาะส่วนที่ค้าง ไม่ยิงซ้อนกันจนจอค้างตอนเน็ตช้า
  const load = useCallback((wanted: Plan = NOTHING): Promise<void> => {
    pending.current = mergePlans(pending.current, wanted)
    if (running.current) { again.current = true; return running.current }
    const once = async () => {
      const asked = pending.current
      if (isNothing(asked)) return
      pending.current = NOTHING
      const index = settler.current.loadStarted(asked === 'full')
      try {
        // ปุ่มรอโหลดใหม่หลังบันทึก → โหลดค้างต้องไม่ทำให้ปุ่มหมุนตลอดไป
        const reply = await withTimeout(async () => {
          const next = await loadRows(asked, rows.current)
          return { ...next, data: await toFactoryData(next.rows) }
        }, RPC_TIMEOUT_MS)
        if (reply.timedOut) throw new Error('timeout')
        const { data, retry } = reply.value
        rows.current = reply.value.rows
        pending.current = mergePlans(pending.current, retry)
        // Realtime หลุด = ไม่รู้ว่างานไหนเปลี่ยน ให้รายละเอียดงานที่เปิดอยู่โหลดใหม่ทุกรอบเหมือนเดิม
        if (!channelLive.current) touchJob('all')
        setState({ status: 'ready', data, loadedAt: new Date() })
        loadOk.current = true
        setFetchOk(true)
      } catch (e) {
        pending.current = mergePlans(pending.current, asked)
        const message = thaiError(e instanceof Error ? e.message : undefined)
        // โหลดได้แล้วครั้งหนึ่ง = เก็บข้อมูลเดิมไว้ แล้วขึ้นแถบเตือนแทน ไม่ล้างจอ
        setState(s => (s.status === 'ready' ? s : { status: 'error', message }))
        loadOk.current = false
        setFetchOk(false)
      } finally {
        settler.current.loadFinished(index)
      }
    }
    const run = (async () => {
      do { again.current = false; await once() } while (again.current)
      running.current = null
    })()
    running.current = run
    return run
  }, [])
  const refresh = useCallback(() => load('full'), [load])

  useEffect(() => {
    const client = supabase
    // กลับเข้าบอร์ด = มีข้อมูลรอบก่อนแสดงอยู่แล้ว รอ Realtime ต่อติดแล้วโหลดครั้งเดียว · เปิดครั้งแรก = โหลดทันที
    let timer: ReturnType<typeof setTimeout> | undefined = setTimeout(() => void refresh(), client && rows.current ? REJOIN_WAIT_MS : 0)
    touchJob('all')
    if (!client) return () => clearTimeout(timer)
    let hiddenAt: number | null = document.visibilityState === 'hidden' ? Date.now() : null
    // หลายตารางเปลี่ยนพร้อมกันในการกดครั้งเดียว → รวมเป็นการโหลดครั้งเดียว
    const soon = (next: Plan) => {
      pending.current = mergePlans(pending.current, next)
      // แท็บที่ไม่มีใครดูไม่ต้องโหลด จำส่วนที่เปลี่ยนไว้โหลดตอนกลับมา
      if (hiddenAt !== null && rows.current) return
      clearTimeout(timer)
      timer = setTimeout(() => void load(), 250)
    }
    let channel = client.channel('factory-live')
    for (const table of WATCH) {
      channel = channel.on('postgres_changes', { event: '*', schema: 'public', table }, change => {
        const job = changedJob(table, change)
        touchJob(job)
        settler.current.changed(job, Date.now())
        const next = planFor(table, change)
        if (isNothing(next)) return
        soon(settler.current.needsFull(job) ? 'full' : next)
      })
    }
    // ต่อกลับ = อาจพลาดการเปลี่ยนระหว่างนั้น โหลดใหม่ทั้งบอร์ดและรายละเอียดงานที่เปิดอยู่
    const catchUp = () => { touchJob('all'); soon('full') }
    const setLive = (live: boolean) => { channelLive.current = live; setChannelOk(live) }
    // SUBSCRIBED มาก่อนที่ฐานข้อมูลเริ่มส่งการเปลี่ยนจริง · โหลดก่อนข้อความยืนยันจะพลาดการเปลี่ยนระหว่างนั้น
    let confirm: ReturnType<typeof setTimeout> | undefined
    channel = channel.on('system', {}, message => {
      if (message.extension !== 'postgres_changes') return
      clearTimeout(confirm)
      // ตั้งค่าไม่สำเร็จ ข้อความนี้มาซ้ำได้เรื่อยๆ · โหลดแทนครั้งเดียวตอนหลุด แล้วให้รอบปกติทำต่อ
      const wasLive = channelLive.current
      setLive(message.status === 'ok')
      if (message.status === 'ok' || wasLive) catchUp()
    })
    channel.subscribe(status => {
      setLive(status === 'SUBSCRIBED')
      clearTimeout(confirm)
      if (status !== 'SUBSCRIBED') return
      if (rows.current) clearTimeout(timer)
      confirm = setTimeout(catchUp, CONFIRM_WAIT_MS)
    })
    const online = () => catchUp()
    const offline = () => { loadOk.current = false; setFetchOk(false) }
    const visible = () => {
      if (document.visibilityState !== 'visible') { hiddenAt ??= Date.now(); return }
      const awayMs = hiddenAt === null ? 0 : Date.now() - hiddenAt
      hiddenAt = null
      const next = returnPlan({ awayMs, live: channelLive.current, loadOk: loadOk.current })
      if (next === 'full') invalidateStatic()
      touchJob('all')
      soon(next)
    }
    const tick = setInterval(() => { if (document.visibilityState === 'visible') void load(tickPlan(channelLive.current)) }, 5 * 60 * 1000)
    const leftover = setInterval(() => { if (document.visibilityState === 'visible' && !running.current && !isNothing(pending.current)) void load() }, LEFTOVER_RETRY_MS)
    window.addEventListener('online', online)
    window.addEventListener('offline', offline)
    document.addEventListener('visibilitychange', visible)
    return () => {
      clearTimeout(timer)
      clearTimeout(confirm)
      clearInterval(tick)
      clearInterval(leftover)
      window.removeEventListener('online', online)
      window.removeEventListener('offline', offline)
      document.removeEventListener('visibilitychange', visible)
      void client.removeChannel(channel)
    }
  }, [load, refresh])

  // หลังกดบันทึก: Realtime ต่ออยู่ = รอรอบที่ Realtime สั่งของงานนั้น · ไม่มาภายในเวลาที่กำหนดหรือหลุดอยู่ = โหลดเองทั้งบอร์ด
  const settle = useCallback((job?: string): Promise<void> => {
    const { done } = settler.current.wait(job, lastWriteAt)
    if (!channelLive.current) { void refresh(); return done }
    const fallback = setTimeout(() => void refresh(), SETTLE_FALLBACK_MS)
    return done.finally(() => clearTimeout(fallback))
  }, [refresh])

  return { state, live: fetchOk && channelOk, refresh, settle }
}

const SETTLE_FALLBACK_MS = 1200
const REJOIN_WAIT_MS = 1500
const CONFIRM_WAIT_MS = 2000
const LEFTOVER_RETRY_MS = 30_000
let lastWriteAt = Infinity

// unsure = คำสั่งบันทึกที่ไม่ได้คำตอบ อาจบันทึกไปแล้ว
export type RpcResult<T> = { ok: true; data: T } | { ok: false; reason: string; unsure?: boolean }

// คำสั่งอ่านอย่างเดียวไม่ต้องสั่งโหลดรายละเอียดงานใหม่ (touchJob)
export async function rpc<T = unknown>(name: string, args: Record<string, unknown>, { read = false }: { read?: boolean } = {}): Promise<RpcResult<T>> {
  if (!supabase) return { ok: false, reason: 'ยังไม่ได้ตั้งค่า Supabase' }
  if (typeof navigator !== 'undefined' && !navigator.onLine) return { ok: false, reason: 'ไม่มีอินเทอร์เน็ต ต่อเน็ตแล้วกดอีกครั้ง' }
  const client = supabase
  if (!read) lastWriteAt = Date.now()
  try {
    const reply = await withTimeout(signal => client.rpc(name, args).abortSignal(signal), RPC_TIMEOUT_MS)
    if (reply.timedOut) return { ok: false, reason: read ? 'ระบบตอบช้าเกินไป ลองอีกครั้ง' : SLOW_REPLY, unsure: !read }
    const { data, error } = reply.value
    if (error) return { ok: false, reason: thaiError(error.message), unsure: !read && !error.code }
    if (!read && typeof args.p_job === 'string') touchJob(args.p_job)
    return { ok: true, data: data as T }
  } catch (e) {
    return { ok: false, reason: thaiError(e instanceof Error ? e.message : undefined), unsure: !read }
  }
}

const RPC_PAGE = 1000
// คำสั่งที่คืนเป็นตารางถูกตัดที่ 1,000 แถวโดยไม่แจ้ง · ต้องเรียงด้วยคอลัมน์ที่ไม่ซ้ำ ไม่งั้นแถวซ้ำหรือหายระหว่างหน้า
export async function rpcRows(name: string, args: Record<string, unknown>, order: readonly { column: string; ascending?: boolean }[]): Promise<RpcResult<Record<string, unknown>[]>> {
  if (!supabase) return { ok: false, reason: 'ยังไม่ได้ตั้งค่า Supabase' }
  if (typeof navigator !== 'undefined' && !navigator.onLine) return { ok: false, reason: 'ไม่มีอินเทอร์เน็ต ต่อเน็ตแล้วกดอีกครั้ง' }
  const client = supabase
  const out: Record<string, unknown>[] = []
  try {
    for (;;) {
      const reply = await withTimeout(signal => order.reduce((q, o) => q.order(o.column, { ascending: o.ascending ?? true, nullsFirst: false }), client.rpc(name, args))
        .range(out.length, out.length + RPC_PAGE - 1).abortSignal(signal), RPC_TIMEOUT_MS)
      if (reply.timedOut) return { ok: false, reason: 'ระบบตอบช้าเกินไป ลองอีกครั้ง' }
      const { data, error } = reply.value
      if (error) return { ok: false, reason: thaiError(error.message) }
      const rows = (data ?? []) as Record<string, unknown>[]
      out.push(...rows)
      if (rows.length < RPC_PAGE) return { ok: true, data: out }
    }
  } catch (e) {
    return { ok: false, reason: thaiError(e instanceof Error ? e.message : undefined) }
  }
}
