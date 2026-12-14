import { useEffect, useState } from 'react'
import { supabase } from '../../lib/supabase'
import { IconCart } from '../../components/icons'
import { canIssuePurchase, canSeePurchase, type EmployeeRole } from '../../auth/access'

const linkClass = 'inline-flex min-h-12 items-center gap-2 rounded-xl px-3 font-semibold'

export function PurchaseLink({ jobId, role, phase, version }: { jobId: string; role: EmployeeRole; phase: string; version: string }) {
  const [count, setCount] = useState<number | null>(null)
  const visible = canSeePurchase(role)
  useEffect(() => {
    if (!supabase || !visible) return
    let live = true
    void supabase.from('purchase_orders').select('id').eq('job_id', jobId).neq('status', 'cancelled')
      .then(({ data, error }) => { if (live) setCount(error ? -1 : (data ?? []).length) })
    return () => { live = false }
  }, [jobId, version, visible])

  const href = '#/purchase?id=' + encodeURIComponent(jobId)
  if (!visible || count === null) return null
  if (count < 0) {
    return <a href={href} className={`${linkClass} border border-line text-brand hover:bg-brand-soft`}><IconCart className="size-5 shrink-0" />ใบจัดซื้อ</a>
  }
  if (count > 0) {
    return <a href={href} className={`${linkClass} border border-line text-brand hover:bg-brand-soft`}><IconCart className="size-5 shrink-0" />ใบจัดซื้อ · {count} ใบ</a>
  }
  if (!canIssuePurchase(role) || phase === 'done' || phase === 'cancelled') return null
  return <a href={href} className={`${linkClass} border border-line text-brand hover:bg-brand-soft`}><IconCart className="size-5 shrink-0" />ออกใบจัดซื้อ</a>
}
