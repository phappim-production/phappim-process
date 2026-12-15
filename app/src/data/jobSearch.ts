import type { Job } from '../proto/model'

export const BOARD_SEARCH_LIMIT = 6

const squash = (s: string) => s.toLowerCase().replace(/\s+/g, '')

export function jobMatchesQuery(job: Pick<Job, 'no' | 'customer' | 'product' | 'jobName'>, query: string): boolean {
  const s = squash(query)
  return !s || squash(`${job.no}${job.customer}${job.product}${job.jobName ?? ''}`).includes(s)
}

export function matchBoardJobs(jobs: readonly Job[], query: string): Job[] {
  if (!squash(query)) return []
  return jobs.filter(j => jobMatchesQuery(j, query)).slice(0, BOARD_SEARCH_LIMIT)
}
