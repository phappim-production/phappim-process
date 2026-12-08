import { serviceLabel } from '../data/service'
import { specDueTime } from '../data/confirmation'
import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../lib/supabase'
import { Card, CardHeader, Pill, StatTile, ViewSwitch } from '../components/ui'
import type { Tone } from '../components/tone'
import { IconAlert, IconCalendar, IconCheck, IconClock, IconPrinter, IconTruck } from '../components/icons'
import { byDueTime, deliverySchedule, type DeliveryDay, type DeliveryItem, type DeliveryState } from '../proto/deliveries'
import { thaiDayDiff, type Job } from '../proto/model'
import { shortDate, stageText } from '../proto/format'
import { qtyText } from '../data/cutCount'

type Ship = { delivery?: string; address?: string; time?: string }
type Filter = 'all' | 'notDone' | 'ready'

const longDay = (d: Date) => d.toLocaleDateString('th-TH', { timeZone: 'Asia/Bangkok', weekday: 'long', day: 'numeric', month: 'short' })
const clock = (d: Date) => d.toLocaleTimeString('th-TH', { timeZone: 'Asia/Bangkok', hour: '2-digit', minute: '2-digit' })

function stateLabel(item: DeliveryItem): { tone: Tone; text: string } {
  const j = item.job
  const s: Record<DeliveryState, () => { tone: Tone; text: string }> = {
    late: () => ({ tone: 'danger', text: `ยังไม่เสร็จ · ${stageText(j)}` }),
    risk: () => ({ tone: 'danger', text: `คาดว่าเสร็จ ${shortDate(item.finish!)} · ไม่ทัน ${thaiDayDiff(item.finish!, j.due)} วัน` }),
    hold: () => ({ tone: 'danger', text: stageText(j) }),
    sample: () => ({ tone: 'warn', text: stageText(j) }),
    waiting: () => ({ tone: 'warn', text: stageText(j) }),
    doing: () => ({ tone: 'info', text: stageText(j) }),
    out: () => ({ tone: 'info', text: stageText(j) }),
    ready: () => ({ tone: 'ok', text: 'เสร็จแล้ว · รอส่ง' }),
    delivered: () => ({ tone: 'ok', text: `ส่งแล้ว ${j.delivered ? clock(j.delivered.at) : ''} น.` }),
  }
  return s[item.state]()
}

function dayTitle(d: DeliveryDay): string {
  if (d.kind === 'overdue') return 'เลยกำหนดส่ง · ยังไม่ได้ส่ง'
  if (d.kind === 'later') return 'หลังจากนั้น'
  const name = longDay(d.date!)
  return d.kind === 'today' ? `วันนี้ · ${name}` : d.kind === 'tomorrow' ? `พรุ่งนี้ · ${name}` : name
}

const dayTone = (d: DeliveryDay): Tone => (d.kind === 'overdue' ? 'danger' : d.kind === 'today' ? 'warn' : 'brand')

// แก้ใบ (เปลี่ยนที่อยู่) แล้วเลขครั้งที่แก้เปลี่ยน จึงโหลดใหม่ตามเลขนั้นด้วย
function useShipping(keys: string[]): { ship: Map<string, Ship>; failed: boolean } {
  const [state, setState] = useState<{ ship: Map<string, Ship>; failed: boolean }>({ ship: new Map(), failed: false })
  const key = keys.join(',')
  useEffect(() => {
    const db = supabase
    if (!db || !key) return
    let alive = true
    const list = key.split(',').map(k => k.split(':')[0])
    void (async () => {
      const out = new Map<string, Ship>()
      for (let i = 0; i < list.length; i += 100) {
        const { data, error } = await db.from('jobs').select('id, spec').in('id', list.slice(i, i + 100))
        if (error) { if (alive) setState(s => ({ ship: s.ship, failed: true })); return }
        for (const row of (data ?? []) as { id: string; spec: unknown }[]) {
          const h = row.spec && typeof row.spec === 'object' ? (row.spec as { h?: Record<string, unknown> }).h : undefined
          const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined)
          out.set(row.id, { delivery: text(h?.delivery), address: text(h?.address), time: specDueTime(row.spec) })
        }
      }
      if (alive) setState({ ship: out, failed: false })
    })()
    return () => { alive = false }
  }, [key])
  return state
}

const wrapOnPrint = 'print:overflow-visible print:whitespace-normal'

function Row({ item, ship, now, showDate, onOpen }: { item: DeliveryItem; ship?: Ship; now: Date; showDate?: boolean; onOpen: (id: string) => void }) {
  const j = item.job
  const label = stateLabel(item)
  const late = item.state !== 'delivered' && thaiDayDiff(j.due, now) < 0
  return (
    <li>
      <button type="button" onClick={() => onOpen(j.id)}
        className="grid min-h-12 w-full grid-cols-[minmax(0,1fr)] gap-1 rounded-xl px-3 py-2 text-left hover:bg-paper sm:grid-cols-[9rem_minmax(0,1fr)_auto] sm:items-center sm:gap-3 print:grid-cols-[8rem_minmax(0,1fr)_auto] print:py-1">
        <span className="flex flex-wrap items-baseline gap-x-2">
          <b className="text-base">{j.no}</b>
          {(late || showDate) && <span className={`text-sm font-semibold whitespace-nowrap ${late ? 'text-danger' : 'text-muted'}`}>ส่ง {shortDate(j.due)}</span>}
          {ship?.time && <span className="inline-flex items-center gap-1 text-sm font-semibold whitespace-nowrap text-ink"><IconClock className="size-4" />{ship.time} น.</span>}
        </span>
        <span className="grid min-w-0 gap-0.5">
          <span className={`truncate font-medium ${wrapOnPrint}`}>{j.customer}</span>
          <span className={`truncate text-sm text-muted ${wrapOnPrint}`}>{[serviceLabel(j).service, serviceLabel(j).product].filter(Boolean).join(' · ')} · {qtyText(j)}</span>
          {ship?.delivery && (
            <span className="flex min-w-0 items-center gap-1 text-sm text-muted">
              <IconTruck className="size-4 shrink-0" />
              <span className={`truncate ${wrapOnPrint}`}>{ship.delivery}{ship.address ? ` · ${ship.address.replace(/\s+/g, ' ')}` : ''}</span>
            </span>
          )}
        </span>
        <span className="flex flex-wrap items-center gap-1 sm:justify-end">
          <Pill tone={label.tone} wrap>{label.text}</Pill>
          {item.finish && (item.state === 'waiting' || item.state === 'doing' || item.state === 'hold' || item.state === 'out') && (
            <span className="text-xs text-muted">คาดว่าเสร็จ {shortDate(item.finish)}</span>
          )}
        </span>
      </button>
    </li>
  )
}

export function DeliveriesView({ jobs, now, finishOf, canDeliver, onOpen }: {
  jobs: Job[]; now: Date; finishOf: (j: Job) => Date | undefined; canDeliver: boolean; onOpen: (id: string) => void
}) {
  const [filter, setFilter] = useState<Filter>('all')
  const plan = useMemo(() => deliverySchedule(jobs, now, finishOf), [jobs, now, finishOf])
  const keys = useMemo(() => [...plan.days.flatMap(d => d.items), ...plan.deliveredToday].map(i => `${i.job.id}:${i.job.revision?.rev ?? 0}`).sort(), [plan])
  const { ship, failed } = useShipping(keys)
  const keep = (i: DeliveryItem) => filter === 'all' || (filter === 'ready' ? i.state === 'ready' : i.state !== 'ready')
  const days = plan.days.map(d => ({ ...d, items: byDueTime(d.items.filter(keep), i => i.job.due.getTime(), i => ship.get(i.job.id)?.time) })).filter(d => d.items.length > 0)
  const { summary: s } = plan

  return (
    <div className="print-flow grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-muted print:hidden">เรียงตามกำหนดส่งลูกค้า · {canDeliver ? 'กดงานเพื่อดูรายละเอียดหรือบันทึกจัดส่ง' : 'กดงานเพื่อดูรายละเอียด'}</p>
        <p className="hidden font-semibold print:block">พิมพ์เมื่อ {now.toLocaleString('th-TH', { timeZone: 'Asia/Bangkok', dateStyle: 'full', timeStyle: 'short' })} น. · ภาพพิมพ์ 142</p>
        <button type="button" onClick={() => window.print()}
          className="inline-flex min-h-12 items-center gap-2 rounded-xl border border-line bg-card px-4 font-semibold text-brand hover:border-brand print:hidden">
          <IconPrinter className="size-5" />พิมพ์รายการ
        </button>
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 print:hidden">
        <StatTile icon={IconAlert} label="เลยกำหนด ยังไม่ส่ง" value={s.overdue} tone="danger" note="ต้องตามด่วน" noteOnPhone />
        <StatTile icon={IconTruck} label="ต้องส่งวันนี้" value={s.today} tone="warn" note={`พร้อมส่ง ${s.todayReady} งาน`} noteOnPhone />
        <StatTile icon={IconCalendar} label="ส่งพรุ่งนี้" value={s.tomorrow} tone="brand" note={`7 วันข้างหน้า ${s.week} งาน`} noteOnPhone />
        <StatTile icon={IconClock} label="คาดว่าเสร็จไม่ทันส่ง" value={s.risk} tone="danger" note="จากคิวและกำลังผลิตตอนนี้" noteOnPhone />
      </div>

      <div className="print:hidden">
        <ViewSwitch label="แสดงงาน" value={filter} onChange={setFilter}
          options={[['all', 'ทั้งหมด'], ['notDone', 'ยังไม่เสร็จ'], ['ready', 'พร้อมส่ง']]} />
      </div>

      {failed && <p role="status" className="rounded-xl bg-warn-soft px-3 py-2 text-sm text-warn print:hidden">โหลดวิธีรับสินค้า / ที่อยู่ไม่สำเร็จ · รายการส่งยังถูกต้อง ลองโหลดหน้าใหม่</p>}

      {days.length === 0 && (
        <Card className="p-5"><p className="text-muted">{filter === 'all' ? 'ไม่มีงานรอส่งลูกค้า' : 'ไม่มีงานตามที่เลือก'}</p></Card>
      )}

      {days.map(d => (
        <Card key={d.key} className="print:break-inside-avoid print:shadow-none">
          <CardHeader icon={d.kind === 'overdue' ? IconAlert : IconCalendar} tone={dayTone(d)} title={dayTitle(d)}
            sub={`${d.items.length} งาน${d.items.some(i => i.state === 'ready') ? ` · พร้อมส่ง ${d.items.filter(i => i.state === 'ready').length}` : ''}${d.items.some(i => i.state !== 'ready') ? ` · ยังไม่เสร็จ ${d.items.filter(i => i.state !== 'ready').length}` : ''}`} />
          <ul className="grid grid-cols-[minmax(0,1fr)] gap-1 px-2 pb-3 sm:px-3">
            {d.items.map(i => <Row key={i.job.id} item={i} ship={ship.get(i.job.id)} now={now} showDate={d.kind === 'overdue' || d.kind === 'later'} onOpen={onOpen} />)}
          </ul>
        </Card>
      ))}

      {filter !== 'notDone' && plan.deliveredToday.length > 0 && (
        <Card className="print:hidden">
          <CardHeader icon={IconCheck} tone="ok" title="ส่งแล้ววันนี้" sub={`${plan.deliveredToday.length} งาน`} />
          <ul className="grid grid-cols-[minmax(0,1fr)] gap-1 px-2 pb-3 sm:px-3">
            {plan.deliveredToday.map(i => <Row key={i.job.id} item={i} ship={ship.get(i.job.id)} now={now} onOpen={onOpen} />)}
          </ul>
        </Card>
      )}
    </div>
  )
}
