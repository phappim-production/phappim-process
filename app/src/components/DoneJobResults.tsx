import { doneWord } from '../data/doneJobs'
import type { DoneJobSearch } from '../data/useDoneJobSearch'
import { Tr } from '../i18n/Tr'
import { Card, MockupThumb, Pill } from './ui'
import { IconCheck, IconChevronRight } from './icons'

// งานที่เสร็จและพ้นบอร์ดแล้วยังเปิดดูรายละเอียดและประวัติได้ · งานยกเลิกไม่แสดง
export function DoneJobResults({ search, onOpen }: { search: DoneJobSearch; onOpen: (id: string) => void }) {
  if (!search.searchable || (!search.loading && !search.error && !search.hits.length)) return null
  return (
    <Card data-done-search className="grid min-w-0 gap-3 p-3 sm:p-4">
      <h2 className="flex items-center gap-2 font-semibold">
        <span className="grid size-8 place-items-center rounded-full bg-ok-soft text-ok"><IconCheck className="size-4" /></span>
        <Tr inline th="งานที่เสร็จแล้ว · พ้นบอร์ดไปแล้ว" />
      </h2>
      {search.loading && <p role="status" className="text-muted"><Tr th="กำลังค้นงานที่เสร็จแล้ว…" /></p>}
      {search.error && <p role="alert" className="font-medium text-danger">{search.error}</p>}
      {search.hits.length > 0 && (
        <ul className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2 sm:grid-cols-2 xl:grid-cols-3">
          {search.hits.map(h => (
            <li key={h.id} className="min-w-0">
              <button type="button" onClick={() => onOpen(h.id)}
                className="flex min-h-12 w-full items-center gap-3 rounded-xl border border-line bg-card p-3 text-left transition hover:border-brand hover:bg-brand-soft/40">
                <MockupThumb job={h} />
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="font-semibold whitespace-nowrap">{h.no}</span>
                    <Pill tone="ok"><Tr inline th={doneWord(h).th} vars={doneWord(h).vars} /></Pill>
                  </span>
                  <span className="block truncate text-sm text-muted">
                    {[h.customer, h.product || h.jobName, h.qty ? `${h.qty.toLocaleString('th-TH')} ${h.unit}` : ''].filter(Boolean).join(' · ')}
                  </span>
                </span>
                <IconChevronRight className="size-5 shrink-0 text-muted" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </Card>
  )
}
