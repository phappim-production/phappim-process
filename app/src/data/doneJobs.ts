import { supabase } from '../lib/supabase'
import { boardStatics } from './lookups'
import { signMockups } from './mockups'
import type { Word } from '../i18n/lang'

export type DoneJobHit = {
  id: string; no: string; customer: string; jobName: string; product: string
  qty: number; unit: string; finishedAt: Date | null; deliveredAt: Date | null; mockupUrl?: string
}
export type DoneJobRow = {
  id: string; confirmation_no: string; customer_name: string | null; job_name: string | null; product_type_code: string | null
  qty: number | null; unit: string | null; finished_at: string | null; delivered_at: string | null; mockup_path: string | null
}

export const DONE_SEARCH_MIN = 2
export const DONE_SEARCH_LIMIT = 8

// ตัวคั่นของตัวกรอง or ของ PostgREST (, . ( ) :) และตัวแทนอักษร (% * _ \) ในคำค้นทำให้คำค้นเพี้ยน → ตัดทิ้ง · ช่องว่าง = อะไรก็ได้ระหว่างคำ
export function doneJobFilter(query: string): string | null {
  const words = query.replace(/[,.():%*_\\"']/g, ' ').trim().split(/\s+/).filter(Boolean)
  const joined = words.join('')
  if (joined.length < DONE_SEARCH_MIN) return null
  const pattern = `*${words.join('*')}*`
  return ['confirmation_no', 'customer_name', 'job_name'].map(col => `${col}.ilike.${pattern}`).join(',')
}

const toDate = (v: string | null) => (v ? new Date(v) : null)

export function toDoneHits(rows: DoneJobRow[], products: ReadonlyMap<string, string>, skip: ReadonlySet<string>): DoneJobHit[] {
  return rows.filter(r => !skip.has(r.id)).map(r => ({
    id: r.id, no: r.confirmation_no, customer: r.customer_name ?? '', jobName: r.job_name ?? '',
    product: (r.product_type_code && products.get(r.product_type_code)) || '',
    qty: r.qty ?? 0, unit: r.unit ?? '', finishedAt: toDate(r.finished_at), deliveredAt: toDate(r.delivered_at),
  }))
}

export function doneDate(d: Date): string {
  return d.toLocaleDateString('th-TH', { timeZone: 'Asia/Bangkok', day: 'numeric', month: 'short', year: '2-digit' })
}

export function doneLabel(hit: Pick<DoneJobHit, 'finishedAt' | 'deliveredAt'>): string {
  if (hit.deliveredAt) return `จัดส่งแล้ว ${doneDate(hit.deliveredAt)}`
  if (hit.finishedAt) return `เสร็จ ${doneDate(hit.finishedAt)} · ยังไม่บันทึกส่ง`
  return 'เสร็จแล้ว'
}

export function doneWord(hit: Pick<DoneJobHit, 'finishedAt' | 'deliveredAt'>): Word {
  if (hit.deliveredAt) return { th: 'จัดส่งแล้ว {at}', vars: { at: { at: hit.deliveredAt } } }
  if (hit.finishedAt) return { th: 'เสร็จ {at} · ยังไม่บันทึกส่ง', vars: { at: { at: hit.finishedAt } } }
  return { th: 'เสร็จแล้ว' }
}

export async function searchDoneJobs(query: string, skip: ReadonlySet<string>, signal: AbortSignal): Promise<DoneJobHit[]> {
  const filter = doneJobFilter(query)
  if (!filter) return []
  if (!supabase) throw new Error('ยังไม่ได้ตั้งค่า Supabase')
  const [result, statics] = await Promise.all([
    supabase.from('job_live')
      .select('id, confirmation_no, customer_name, job_name, product_type_code, qty, unit, finished_at, delivered_at, mockup_path')
      .eq('phase', 'done').or(filter)
      .order('finished_at', { ascending: false, nullsFirst: false })
      .limit(DONE_SEARCH_LIMIT + skip.size).abortSignal(signal),
    boardStatics.get().catch(() => null),
  ])
  if (result.error) throw new Error('ค้นงานที่เสร็จแล้วไม่สำเร็จ ตรวจอินเทอร์เน็ตแล้วพิมพ์ใหม่')
  const rows = (result.data ?? []) as DoneJobRow[]
  const products = new Map((statics?.products ?? []).map(p => [p.code, p.name]))
  const hits = toDoneHits(rows, products, skip).slice(0, DONE_SEARCH_LIMIT)
  const paths = rows.flatMap(r => (r.mockup_path && hits.some(h => h.id === r.id) ? [r.mockup_path] : []))
  // ขอลิงก์รูปไม่ได้ = แสดงกรอบว่าง ไม่ทำให้ผลค้นหาไม่ขึ้น
  const urls = paths.length ? await signMockups(paths).catch(() => new Map<string, string>()) : new Map<string, string>()
  const pathOf = new Map(rows.map(r => [r.id, r.mockup_path]))
  return hits.map(h => {
    const url = urls.get(pathOf.get(h.id) ?? '')
    return url ? { ...h, mockupUrl: url } : h
  })
}
