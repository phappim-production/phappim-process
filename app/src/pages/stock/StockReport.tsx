import { useCallback, useEffect, useRef, useState } from 'react'
import { Card } from '../../components/ui'
import { fieldClass, primaryBtn } from '../../components/Dialog'
import { rpc } from '../../data/useFactoryData'
import { bangkokDate, fmtBaht, fmtQty, groupUsage, toUsageRow, type UsageJob, type UsageRow } from '../../data/stock'

type State = { status: 'loading' } | { status: 'error'; message: string } | { status: 'ready'; jobs: UsageJob[] }

function monthStart(today: string): string {
  return `${today.slice(0, 8)}01`
}

export function StockReport() {
  const [today] = useState(() => bangkokDate(new Date()))
  const [from, setFrom] = useState(() => monthStart(today))
  const [to, setTo] = useState(today)
  const [state, setState] = useState<State>({ status: 'loading' })
  const seq = useRef(0)
  const bad = !from || !to ? 'เลือกวันเริ่มและวันสิ้นสุด' : to < from ? 'วันสิ้นสุดต้องไม่ก่อนวันเริ่ม' : null

  const load = useCallback(async () => {
    const mine = ++seq.current
    setState({ status: 'loading' })
    const r = await rpc<Record<string, unknown>[]>('stock_usage', { p_from: from, p_to: to }, { read: true })
    if (mine !== seq.current) return
    if (!r.ok) { setState({ status: 'error', message: r.reason }); return }
    setState({ status: 'ready', jobs: groupUsage((r.data ?? []).map(toUsageRow)) })
  }, [from, to])

  useEffect(() => {
    if (bad) return
    const t = setTimeout(() => void load(), 0)
    return () => clearTimeout(t)
  }, [load, bad])

  const total = state.status === 'ready' ? Math.round(state.jobs.reduce((sum, j) => sum + j.cost, 0) * 100) / 100 : 0
  const missing = state.status === 'ready' && state.jobs.some(j => j.missingCost)

  return (
    <div className="grid gap-3">
      <Card className="grid gap-3 p-4">
        <div className="grid grid-cols-2 gap-2 sm:flex sm:items-end">
          <label className="grid gap-1">
            <span className="font-medium">ตั้งแต่วันที่</span>
            <input type="date" value={from} max={today} onChange={e => setFrom(e.target.value)} className={fieldClass} />
          </label>
          <label className="grid gap-1">
            <span className="font-medium">ถึงวันที่</span>
            <input type="date" value={to} max={today} onChange={e => setTo(e.target.value)} className={fieldClass} />
          </label>
        </div>
        {bad && <p role="alert" className="font-medium text-danger">{bad}</p>}
        <p className="text-sm text-muted">ยอดใช้ = เบิกให้งาน − คืน − ยกเลิก (นับตามวันที่ทำรายการ) · ต้นทุน = ราคารับเข้าเฉลี่ยของรายการนั้น (ไม่นับรับเข้าที่ยกเลิก)</p>
      </Card>

      {bad ? null : state.status === 'loading' ? (
        <p role="status" className="text-muted">กำลังโหลดรายงาน…</p>
      ) : state.status === 'error' ? (
        <Card className="grid justify-items-start gap-3 p-4">
          <p role="alert" className="font-medium text-danger">โหลดรายงานไม่สำเร็จ: {state.message}</p>
          <button type="button" className={primaryBtn} onClick={() => void load()}>ลองอีกครั้ง</button>
        </Card>
      ) : state.jobs.length === 0 ? (
        <Card className="p-5"><p className="text-muted">ช่วงวันที่นี้ไม่มีการเบิกของให้งาน</p></Card>
      ) : (
        <>
          <Card className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 p-4">
            <p className="font-semibold">{state.jobs.length} งาน · ต้นทุนวัตถุดิบรวม</p>
            <p className="text-2xl font-bold tabular-nums">{fmtBaht(total)} บาท</p>
            {missing && <p className="w-full text-sm text-warn">บางรายการยังไม่มีราคารับเข้า จึงไม่ได้รวมต้นทุน (ขึ้น "ไม่มีราคา")</p>}
          </Card>
          <ul className="grid gap-3">
            {state.jobs.map(j => <JobUsage key={j.job_id} job={j} />)}
          </ul>
        </>
      )}
    </div>
  )
}

function JobUsage({ job }: { job: UsageJob }) {
  return (
    <li>
      <Card className="grid gap-2 p-4">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3">
          <a className="font-bold text-brand underline" href={`#/board?job=${encodeURIComponent(job.job_id)}`}>{job.no}</a>
          <span className="font-bold tabular-nums">{fmtBaht(job.cost)} บาท</span>
          <span className="w-full text-sm break-words text-muted">{job.customer} · {job.job}</span>
        </div>
        <ul className="grid gap-1">
          {job.rows.map(r => <UsageLine key={r.item_id} row={r} />)}
        </ul>
      </Card>
    </li>
  )
}

function UsageLine({ row }: { row: UsageRow }) {
  return (
    <li className="grid grid-cols-[1fr_auto] gap-x-3 rounded-xl bg-paper px-3 py-2">
      <span className="min-w-0 break-words">{row.item}</span>
      <span className="text-right font-semibold tabular-nums">{fmtQty(row.qty)} {row.unit}</span>
      <span className="text-sm text-muted">{row.unit_cost === null ? 'ไม่มีราคา' : `เฉลี่ย ${row.unit_cost.toLocaleString('th-TH', { maximumFractionDigits: 4 })} บาท/${row.unit}`}</span>
      <span className="text-right text-sm tabular-nums">{row.cost === null ? '–' : `${fmtBaht(row.cost)} บาท`}</span>
    </li>
  )
}
