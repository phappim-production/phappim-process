import { useEffect, useState } from 'react'
import { supabase } from '../../lib/supabase'
import { IconScissors } from '../../components/icons'
import { canIssueCutOrder, type EmployeeRole } from '../../auth/access'
import { Tr } from '../../i18n/Tr'

type Latest = { seq: number; issuedAt: string } | null

const linkClass = 'inline-flex min-h-12 items-center gap-2 rounded-xl px-3 font-semibold'

export function CutOrderLink({ jobId, role, phase, version }: { jobId: string; role: EmployeeRole; phase: string; version: string }) {
  const [latest, setLatest] = useState<Latest | 'loading'>('loading')
  useEffect(() => {
    if (!supabase) return
    let live = true
    void supabase.from('job_cut_orders').select('seq, issued_at').eq('job_id', jobId).order('seq', { ascending: false }).limit(1).maybeSingle()
      .then(({ data, error }) => {
        if (!live) return
        const r = data as { seq: number; issued_at: string } | null
        setLatest(error || !r ? null : { seq: r.seq, issuedAt: r.issued_at })
      })
    return () => { live = false }
  }, [jobId, version])

  const href = '#/cut-order?id=' + encodeURIComponent(jobId)
  if (latest === 'loading') return null
  if (latest) {
    return (
      <a href={href} className={`${linkClass} border border-ok/40 bg-ok-soft text-ok hover:opacity-90`}>
        <IconScissors className="size-5 shrink-0" /><Tr th="ใบสั่งตัด · ออกแล้ว {at}" vars={{ at: { at: new Date(latest.issuedAt) } }} />
      </a>
    )
  }
  if (!canIssueCutOrder(role) || phase === 'done' || phase === 'cancelled') return null
  return (
    <a href={href} className={`${linkClass} bg-brand text-white hover:bg-brand-700`}>
      <IconScissors className="size-5 shrink-0" /><Tr th="ออกใบสั่งตัด" />
    </a>
  )
}
