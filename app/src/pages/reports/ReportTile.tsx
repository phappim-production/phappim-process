import type { ComponentType } from 'react'
import { Card } from '../../components/ui'
import { TONE, type Tone } from '../../components/tone'

export function ReportTile({ icon: Icon, label, value, note, tone }: {
  icon: ComponentType<{ className?: string }>; label: string; value: string; note: string; tone: Tone
}) {
  return (
    <Card className="min-w-0 p-3 sm:p-4">
      <div className="flex min-w-0 items-center gap-2">
        <span className={`grid size-9 shrink-0 place-items-center rounded-lg ${TONE[tone].soft}`}><Icon className="size-5" /></span>
        <span className="min-w-0 text-sm font-semibold leading-tight text-muted">{label}</span>
      </div>
      <p className={`mt-1.5 break-words text-3xl font-bold leading-tight tabular-nums ${TONE[tone].text}`}>{value}</p>
      <p className="mt-1 text-sm leading-snug text-muted">{note}</p>
    </Card>
  )
}
