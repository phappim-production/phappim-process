import type { CostQuery, CostScope } from '../../data/jobCosts'
import { bangkokDate } from '../../data/stock'
import { reportWindow, type Period } from './metrics'

export type CostView = { scope: CostScope; days: Period; job: string }
const SCOPES: readonly CostScope[] = ['done', 'active', 'cancelled']
const DAYS: readonly Period[] = ['7', '30', '90']

const params = (hash: string) => new URLSearchParams(hash.split('?')[1] ?? '')
export const isCostTab = (hash: string) => hash.split('?')[0] === '#/reports' && params(hash).get('tab') === 'costs'

export function readCostView(hash: string): CostView {
  const q = params(hash)
  return {
    scope: SCOPES.find(s => s === q.get('scope')) ?? 'done', days: DAYS.find(d => d === q.get('days')) ?? '30', job: q.get('job') ?? '',
  }
}

export function costHash({ scope, days, job }: CostView): string {
  const q = new URLSearchParams({ tab: 'costs', scope, days })
  if (job) q.set('job', job)
  return `#/reports?${q}`
}

export function costQuery({ scope, days }: Pick<CostView, 'scope' | 'days'>, now: Date): Extract<CostQuery, { scope: CostScope }> {
  if (scope === 'active') return { scope, from: null, to: null }
  const range = reportWindow(days, now)
  return { scope, from: bangkokDate(new Date(range.start)), to: bangkokDate(new Date(range.end - 1)) }
}
