import { useCallback, useEffect, useRef, useState } from 'react'
import { supabase } from '../../lib/supabase'
import { boardStatics, staffNames } from '../../data/lookups'
import { doneJobFilter } from '../../data/doneJobs'
import { mockupProblem, shrinkImage, uploadMockup } from '../../data/mockups'
import { CLAIM_FOLDER, claimBase, joinClaims, toClaimJob, toClaimRow, type Claim, type ClaimJob, type ClaimRow } from '../../data/claims'
import type { EventRow } from '../../data/history'
import type { Word } from '../../i18n/word'

type Row = Record<string, unknown>
const JOB_FIELDS = 'id, confirmation_no, customer_name, job_name, product_type_code, qty, unit, route_code, phase, current_station, delivered_at, claim_id'
export const CLOSED_LIMIT = 100
const ID_CHUNK = 100
const RELOAD_DELAY_MS = 250
const OPEN_STATUS = ['received', 'inspected', 'decided']

const db = () => { if (!supabase) throw new Error('ยังไม่ได้ตั้งค่า Supabase'); return supabase }
const productNames = async () => new Map(((await boardStatics.get().catch(() => null))?.products ?? []).map(p => [p.code, p.name]))

async function jobsBy(column: 'id' | 'claim_id', ids: readonly (string | number)[], products: ReadonlyMap<string, string>): Promise<ClaimJob[]> {
  const parts: (string | number)[][] = []
  for (let i = 0; i < ids.length; i += ID_CHUNK) parts.push(ids.slice(i, i + ID_CHUNK))
  const replies = await Promise.all(parts.map(part => db().from('job_live').select(JOB_FIELDS).in(column, part)))
  const failed = replies.find(r => r.error)
  if (failed?.error) throw new Error(failed.error.message)
  return replies.flatMap(r => ((r.data ?? []) as Row[]).map(j => toClaimJob(j, products)))
}

async function withJobs(rows: readonly ClaimRow[]): Promise<Claim[]> {
  if (!rows.length) return []
  const products = await productNames()
  const [originals, made] = await Promise.all([
    jobsBy('id', [...new Set(rows.map(c => c.jobId))], products),
    jobsBy('claim_id', rows.map(c => c.id), products),
  ])
  const known = new Map([...originals, ...made].map(j => [j.id, j]))
  return joinClaims(rows, [...known.values()])
}

async function loadClaims(openId: number | null): Promise<Claim[]> {
  const table = () => db().from('job_claims').select('*')
  const [open, closed, one] = await Promise.all([
    table().in('status', OPEN_STATUS).order('id', { ascending: false }),
    table().in('status', ['closed', 'cancelled']).order('id', { ascending: false }).limit(CLOSED_LIMIT),
    openId === null ? null : table().eq('id', openId),
  ])
  const failed = [open, closed, one].find(r => r?.error)
  if (failed?.error) throw new Error(failed.error.message)
  const rows = new Map([open, closed, one].flatMap(r => ((r?.data ?? []) as Row[]).map(toClaimRow)).map(c => [c.id, c]))
  return withJobs([...rows.values()])
}

export type ClaimsState = { status: 'loading' } | { status: 'error'; message: Word } | { status: 'ready'; claims: Claim[]; names: Map<string, string>; at: Date; stale: boolean }

let channelSeq = 0

export function useClaims(openId: number | null) {
  const [state, setState] = useState<ClaimsState>({ status: 'loading' })
  const seq = useRef(0)
  const refresh = useCallback(async () => {
    const mine = ++seq.current
    try {
      const [claims, names] = await Promise.all([loadClaims(openId), staffNames.get().catch(() => new Map<string, string>())])
      if (mine === seq.current) setState({ status: 'ready', claims, names, at: new Date(), stale: false })
    } catch (e) {
      if (mine !== seq.current) return
      const offline = e instanceof Error && /fetch|network/i.test(e.message)
      setState(prev => prev.status === 'ready' ? { ...prev, stale: true }
        : { status: 'error', message: offline ? { th: 'เชื่อมต่อระบบไม่ได้ ตรวจอินเทอร์เน็ตแล้วลองอีกครั้ง' } : { th: 'โหลดงานเคลมไม่สำเร็จ กดลองอีกครั้ง' } })
    }
  }, [openId])

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined = setTimeout(() => void refresh(), 0)
    if (!supabase) return () => clearTimeout(timer)
    const client = supabase
    const soon = () => { clearTimeout(timer); timer = setTimeout(() => void refresh(), RELOAD_DELAY_MS) }
    const channel = client.channel(`claims-live-${++channelSeq}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'job_claims' }, soon)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'jobs', filter: 'claim_id=gt.0' }, soon)
      .subscribe(status => { if (status === 'SUBSCRIBED') soon() })
    const onVisible = () => { if (document.visibilityState === 'visible') soon() }
    window.addEventListener('online', soon)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('online', soon)
      document.removeEventListener('visibilitychange', onVisible)
      void client.removeChannel(channel)
    }
  }, [refresh])

  return { state, refresh }
}

export type ClaimExtra = { customer: string[]; qc: string[]; siblings: ClaimRow[]; events: EventRow[] }

export async function loadClaimExtra(c: Pick<Claim, 'id' | 'no' | 'jobId' | 'madeIds'>): Promise<ClaimExtra> {
  const events = 'id, type, phase, station_code, payload, by, at'
  const [photos, siblings, own, made] = await Promise.all([
    db().from('job_claim_photos').select('id, kind, path').eq('claim_id', c.id).order('id'),
    db().from('job_claims').select('*').eq('job_id', c.jobId).order('id'),
    db().from('events').select(events).eq('job_id', c.jobId).like('type', 'claim_%').order('id'),
    c.madeIds.length ? db().from('events').select(events).in('job_id', c.madeIds).order('id') : null,
  ])
  const failed = [photos, siblings, own, made].find(r => r?.error)
  if (failed?.error) throw new Error(failed.error.message)
  const list = (photos.data ?? []) as { kind: string; path: string }[]
  const mine = ((own.data ?? []) as EventRow[]).filter(e => e.payload?.claim === c.no)
  return {
    customer: list.filter(p => p.kind === 'customer').map(p => p.path), qc: list.filter(p => p.kind === 'qc').map(p => p.path),
    siblings: ((siblings.data ?? []) as Row[]).map(toClaimRow),
    events: [...mine, ...((made?.data ?? []) as EventRow[]).filter(e => e.type !== 'claim_date_changed')].sort((a, b) => a.id - b.id),
  }
}

export type DeliveredJob = ClaimJob & { mockup: string }

// งานตัวอย่าง / R&D รับเคลมไม่ได้ จึงไม่ขึ้นให้เลือก
export async function searchDelivered(query: string, jobId: string | null, signal: AbortSignal): Promise<DeliveredJob[]> {
  const filter = doneJobFilter(query)
  if (query.trim() && !filter && !jobId) return []
  const products = await productNames()
  let q = db().from('job_live').select(`${JOB_FIELDS}, mockup_path`).eq('phase', 'done').eq('develop', false)
    .not('delivered_at', 'is', null).is('develop_order_id', null)
  if (jobId) q = q.eq('id', jobId)
  else if (filter) q = q.or(filter)
  const { data, error } = await q.order('delivered_at', { ascending: false }).limit(8).abortSignal(signal)
  if (error) throw new Error(error.message)
  return ((data ?? []) as Row[]).map(r => ({ ...toClaimJob(r, products), mockup: typeof r.mockup_path === 'string' ? r.mockup_path : '' }))
}

export async function loadJobClaims(job: Pick<ClaimJob, 'id' | 'no'>): Promise<{ claims: Claim[]; numbers: string[] }> {
  const [own, taken] = await Promise.all([
    db().from('job_claims').select('*').eq('job_id', job.id).order('id'),
    db().from('job_claims').select('claim_no').like('claim_no', `${claimBase(job.no)}-C%`),
  ])
  const failed = [own, taken].find(r => r.error)
  if (failed?.error) throw new Error(failed.error.message)
  return { claims: await withJobs(((own.data ?? []) as Row[]).map(toClaimRow)), numbers: ((taken.data ?? []) as { claim_no: string }[]).map(r => r.claim_no) }
}

export async function loadWaitingDecision(): Promise<Claim[]> {
  const { data, error } = await db().from('job_claims').select('*').eq('status', 'inspected').order('reported_on')
  if (error) throw new Error(error.message)
  return withJobs(((data ?? []) as Row[]).map(toClaimRow))
}

export async function uploadClaimPhotos(files: readonly File[]): Promise<{ ok: true; paths: string[] } | { ok: false; index: number; reason: string }> {
  const paths: string[] = []
  for (const [i, file] of files.entries()) {
    const bad = mockupProblem(file)
    if (bad) return { ok: false, index: i + 1, reason: bad }
    const up = await uploadMockup(CLAIM_FOLDER, await shrinkImage(file, 1600))
    if (!up.ok) return { ok: false, index: i + 1, reason: up.reason }
    if (!paths.includes(up.path)) paths.push(up.path)
  }
  return { ok: true, paths }
}
