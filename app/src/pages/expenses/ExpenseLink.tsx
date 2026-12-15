import { IconCalculator } from '../../components/icons'
import { canSeeExpenses, type EmployeeRole } from '../../auth/access'

export function ExpenseLink({ jobId, role }: { jobId: string; role: EmployeeRole }) {
  if (!canSeeExpenses(role)) return null
  return (
    <a href={`#/expenses?id=${encodeURIComponent(jobId)}`} className="inline-flex min-h-12 items-center gap-2 rounded-xl border border-line px-3 font-semibold text-brand hover:bg-brand-soft">
      <IconCalculator className="size-5 shrink-0" />ค่าใช้จ่าย
    </a>
  )
}
