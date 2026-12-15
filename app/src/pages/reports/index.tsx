import { lazy, Suspense } from 'react'
import type { EmployeeRole } from '../../auth/access'

const ReportPage = lazy(() => import('./ReportPage'))

export default function ReportsPage({ role }: { role: EmployeeRole }) {
  return (
    <Suspense fallback={<p role="status" className="p-5 text-muted">กำลังโหลดหน้ารายงาน…</p>}>
      <ReportPage role={role} />
    </Suspense>
  )
}
