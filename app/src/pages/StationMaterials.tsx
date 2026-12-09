import type { Job } from '../proto/model'
import { arrival, type Arrival } from '../data/materialsCheck'
import { IconAlert, IconCheck, IconClock, IconPackage } from '../components/icons'
import { Tr } from '../i18n/Tr'
import { useT } from '../i18n/lang'

const ROW_STYLE: Record<Exclude<Arrival, 'received'>, string> = {
  late: 'font-semibold text-danger', today: 'font-semibold text-warn', later: 'text-muted', unset: 'font-medium text-warn',
}

export function StationMaterials({ job, now }: { job: Job; now: Date }) {
  const t = useT()
  const lines = job.materialLines ?? []
  if (!lines.length) return null
  const received = lines.filter(l => l.checked)
  const open = lines.filter(l => !l.checked).sort((a, b) => (a.eta?.getTime() ?? Infinity) - (b.eta?.getTime() ?? Infinity))
  const late = open.some(l => arrival(l, now) === 'late')
  return (
    <section aria-label={t('ของที่สั่ง')} className={`grid gap-1 rounded-xl border px-3 py-2 ${late ? 'border-danger/40 bg-danger-soft' : 'border-line bg-paper'}`}>
      <p className="flex items-center gap-2 font-semibold">
        <IconPackage className="size-5 shrink-0 text-brand" />
        <Tr inline th="ของที่สั่ง · ได้รับแล้ว {done}/{n} รายการ" vars={{ done: received.length, n: lines.length }} />
      </p>
      {open.length > 0 && (
        <ul className="grid gap-1">
          {open.map(l => {
            const state = arrival(l, now) as Exclude<Arrival, 'received'>
            const at = { at: l.eta ? { at: l.eta, time: true } : '' }
            return (
              <li key={l.name} className="flex min-w-0 items-start gap-2 text-base">
                {state === 'late' ? <IconAlert className="mt-0.5 size-5 shrink-0 text-danger" /> : <IconClock className="mt-0.5 size-5 shrink-0 text-warn" />}
                <span className="min-w-0 break-words">
                  <b className="font-semibold">{l.name}</b>{' · '}
                  <span className={ROW_STYLE[state]}>
                    {state === 'late' && <Tr inline th="เลยกำหนดรับ {at} น." vars={at} />}
                    {state === 'today' && <Tr inline th="ถึงวันนี้ {at} น." vars={at} />}
                    {state === 'later' && <Tr inline th="คาดว่าได้รับ {at} น." vars={at} />}
                    {state === 'unset' && <Tr inline th="ยังไม่ใส่วันคาดว่าได้รับ" />}
                  </span>
                </span>
              </li>
            )
          })}
        </ul>
      )}
      {received.length > 0 && (
        <p className="flex min-w-0 items-start gap-2 text-base text-ok">
          <IconCheck className="mt-0.5 size-5 shrink-0" />
          <span className="min-w-0 break-words"><Tr inline th="ได้รับแล้ว: {names}" vars={{ names: received.map(l => l.name).join(', ') }} /></span>
        </p>
      )}
    </section>
  )
}
