import { SYMPTOMS, type ClaimDecision, type ClaimStatus, type ClaimSymptom } from './claims'
import { summarizeJob, type JobCost, type JobCostSummary } from './jobCosts'
import { rpc } from './useFactoryData'
import type { StationCode } from '../proto/model'

type Row = {
  id: number; no: string; status: ClaimStatus; decision: ClaimDecision | null; reported_on: string; qty: number; unit: string
  symptoms: ClaimSymptom[]; source_station: StationCode | null; customer: string; job: string; jobs: JobCost[]
}
export type DeliveredDay = { day: string; qty: number; claimed: number }
export type ClaimOutcome = 'accepted' | 'rejected' | 'pending' | 'cancelled'
export type ReportClaim = Omit<Row, 'jobs' | 'source_station' | 'reported_on'> & {
  source: StationCode | null; reportedOn: string; jobs: JobCostSummary[]
  outcome: ClaimOutcome; pieces: number; cost: number; gaps: number; recorded: boolean
}
export type ClaimReport = { claims: ReportClaim[]; delivered: DeliveredDay[] }

const sumBaht = (list: readonly number[]) => list.reduce((n, baht) => n + Math.round(baht * 100), 0) / 100
const sumBy = <T>(list: readonly T[], of: (item: T) => number) => list.reduce((n, item) => n + of(item), 0)

export function toReportClaim({ jobs: made, source_station, reported_on, ...c }: Row): ReportClaim {
  const jobs = made.map(summarizeJob)
  const outcome: ClaimOutcome = c.status === 'cancelled' ? 'cancelled' : c.decision === null ? 'pending' : c.decision === 'reject' ? 'rejected' : 'accepted'
  return {
    ...c, jobs, outcome, source: source_station, reportedOn: reported_on,
    pieces: outcome === 'accepted' ? sumBy(jobs.filter(j => j.job.phase !== 'cancelled'), j => j.job.qty) : 0,
    cost: sumBaht(jobs.map(j => j.total)), gaps: sumBy(jobs, j => j.gaps.length), recorded: jobs.some(j => j.gaps.length < j.job.lines.length),
  }
}

export type ClaimGroup<K> = { key: K; claims: number; pieces: number; cost: number; gaps: boolean }
export type ClaimSummary = {
  total: number; accepted: number; rejected: number; pending: number; cancelled: number
  pieces: number; fixed: number; remade: number; cost: number; gapClaims: number; blankClaims: number
  delivered: number; claimed: number; rate: number | null
  byStation: ClaimGroup<StationCode | null>[]; bySymptom: ClaimGroup<ClaimSymptom>[]; list: ReportClaim[]
}

const between = (day: string, from: string, to: string) => day >= from && day <= to
const rateOf = (days: readonly DeliveredDay[]) => {
  const delivered = sumBy(days, d => d.qty), claimed = sumBy(days, d => d.claimed)
  return { delivered, claimed, rate: delivered ? 100 * claimed / delivered : null }
}

function group<K>(claims: readonly ReportClaim[], keys: readonly K[], has: (c: ReportClaim, key: K) => boolean): ClaimGroup<K>[] {
  return keys.map(key => {
    const own = claims.filter(c => has(c, key))
    return { key, claims: own.length, pieces: sumBy(own, c => c.pieces), cost: sumBaht(own.map(c => c.cost)), gaps: own.some(c => c.gaps > 0) }
  }).filter(g => g.claims > 0).sort((a, b) => b.pieces - a.pieces || b.cost - a.cost || b.claims - a.claims)
}

export function summarizeClaims({ claims, delivered }: ClaimReport, from: string, to: string): ClaimSummary {
  const found = claims.filter(c => between(c.reportedOn, from, to))
  const of = (outcome: ClaimOutcome) => found.filter(c => c.outcome === outcome)
  const accepted = of('accepted')
  const cancelled = of('cancelled')
  const pieces = (decision: ClaimDecision) => sumBy(accepted.filter(c => c.decision === decision), c => c.pieces)
  return {
    total: found.length - cancelled.length, accepted: accepted.length, rejected: of('rejected').length, pending: of('pending').length, cancelled: cancelled.length,
    pieces: sumBy(accepted, c => c.pieces), fixed: pieces('fix'), remade: pieces('remake'),
    // เงินของใบที่ยกเลิกจ่ายไปแล้วเช่นกัน
    cost: sumBaht(found.map(c => c.cost)), gapClaims: found.filter(c => c.gaps > 0).length, blankClaims: accepted.filter(c => !c.recorded && !c.gaps).length,
    ...rateOf(delivered.filter(d => between(d.day, from, to))),
    byStation: group(accepted, [...new Set(accepted.map(c => c.source))], (c, station) => c.source === station),
    bySymptom: group(accepted, SYMPTOMS, (c, symptom) => c.symptoms.includes(symptom)),
    list: found.filter(c => c.outcome !== 'cancelled' || c.cost > 0 || c.gaps > 0),
  }
}

export type ClaimMonth = { month: string; claims: number; pieces: number; cost: number; gaps: boolean; delivered: number; claimed: number; rate: number | null }

export function claimMonths({ claims, delivered }: ClaimReport): ClaimMonth[] {
  const months = new Set([...claims.map(c => c.reportedOn), ...delivered.map(d => d.day)].map(day => day.slice(0, 7)))
  return [...months].sort().reverse().map(month => {
    const own = claims.filter(c => c.reportedOn.startsWith(month))
    return {
      month, claims: own.filter(c => c.outcome !== 'cancelled').length, pieces: sumBy(own, c => c.pieces), cost: sumBaht(own.map(c => c.cost)),
      gaps: own.some(c => c.gaps > 0), ...rateOf(delivered.filter(d => d.day.startsWith(month))),
    }
  })
}

// วันแรกของเดือนที่ย้อนไป 11 เดือน = ครบ 12 เดือนปฏิทินรวมเดือนนี้
export function yearStart(today: string): string {
  const [year, month] = today.split('-').map(Number)
  return new Date(Date.UTC(year, month - 12, 1)).toISOString().slice(0, 10)
}
export function periodStart(period: '30' | '90' | '12m', today: string): string {
  if (period === '12m') return yearStart(today)
  return new Date(Date.parse(today) - (Number(period) - 1) * 86_400_000).toISOString().slice(0, 10)
}

export async function loadClaimReport(today: string): Promise<ClaimReport> {
  const r = await rpc<{ claims: Row[]; delivered: DeliveredDay[] }>('claim_report', { p_from: yearStart(today), p_to: today }, { read: true })
  if (!r.ok) throw new Error(r.reason)
  return { claims: (r.data?.claims ?? []).map(toReportClaim), delivered: r.data?.delivered ?? [] }
}
