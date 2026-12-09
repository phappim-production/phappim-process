import { useEffect, useMemo, useState } from 'react'
import { doneJobFilter, searchDoneJobs, type DoneJobHit } from './doneJobs'
import { thaiError } from './live'

export type DoneJobSearch = { searchable: boolean; loading: boolean; hits: DoneJobHit[]; error?: string }

export function useDoneJobSearch(query: string, skip: readonly string[]): DoneJobSearch {
  const term = query.trim()
  const searchable = doneJobFilter(term) !== null
  const skipKey = useMemo(() => [...skip].sort().join(','), [skip])
  const skipIds = useMemo(() => new Set(skipKey ? skipKey.split(',') : []), [skipKey])
  const [found, setFound] = useState<{ q: string; hits: DoneJobHit[]; error?: string } | null>(null)
  useEffect(() => {
    if (!searchable) return
    const controller = new AbortController()
    const timer = setTimeout(() => {
      searchDoneJobs(term, skipIds, controller.signal)
        .then(hits => { if (!controller.signal.aborted) setFound({ q: term, hits }) })
        .catch((error: unknown) => {
          if (!controller.signal.aborted) setFound({ q: term, hits: [], error: thaiError(error instanceof Error ? error.message : undefined) })
        })
    }, 300)
    return () => { clearTimeout(timer); controller.abort() }
  }, [term, searchable, skipIds])
  const done = searchable && found?.q === term ? found : null
  return { searchable, loading: searchable && !done, hits: done?.hits ?? [], error: done?.error }
}
