import { useCallback, useEffect, useRef, useState } from 'react'
import { Card } from '../../components/ui'
import { primaryBtn } from '../../components/Dialog'
import { rpcRows } from '../../data/useFactoryData'
import {
  bangkokDate, fmtBaht, fmtQty, groupDiffs, groupUsage, monthLabel, toDiffRow, toUsageRow,
  type DiffMonth, type DiffRow, type UsageJob, type UsageRow,
} from '../../data/stock'
import { DateInput } from '../../components/DateTimeInput'

type Mode = 'usage' | 'diff'
type State = { status: 'loading' } | { status: 'error'; message: string }
  | { status: 'ready'; mode: 'usage'; jobs: UsageJob[] } | { status: 'ready'; mode: 'diff'; months: DiffMonth[] }

const MODES: [Mode, string][] = [['usage', 'ใช้ต่องาน'], ['diff', 'ส่วนต่างตอนนับ']]

function monthStart(today: string): string {
  return `${today.slice(0, 8)}01`
}

export function StockReport() {
  const [today] = useState(() => bangkokDate(new Date()))
  const [mode, setMode] = useState<Mode>('usage')
  const [from, setFrom] = useState(() => monthStart(today))
  const [to, setTo] = useState(today)
  const [state, setState] = useState<State>({ status: 'loading' })
  const seq = useRef(0)
  const bad = !from || !to ? 'เลือกวันเริ่มและวันสิ้นสุด' : to < from ? 'วันสิ้นสุดต้องไม่ก่อนวันเริ่ม' : null

  const load = useCallback(async () => {
    const mine = ++seq.current
    setState({ status: 'loading' })
    const r = mode === 'usage'
      ? await rpcRows('stock_usage', { p_from: from, p_to: to }, [{ column: 'confirmation_no' }, { column: 'job_id' }, { column: 'item' }, { column: 'item_id' }])
      : await rpcRows('stock_count_diff', { p_from: from, p_to: to },
        [{ column: 'month', ascending: false }, { column: 'lost_cost', ascending: false }, { column: 'lost', ascending: false }, { column: 'item' }, { column: 'item_id' }])
    if (mine !== seq.current) return
    if (!r.ok) { setState({ status: 'error', message: r.reason }); return }
    const rows = r.data
    setState(mode === 'usage'
      ? { status: 'ready', mode, jobs: groupUsage(rows.map(toUsageRow)) }
      : { status: 'ready', mode, months: groupDiffs(rows.map(toDiffRow)) })
  }, [mode, from, to])

  useEffect(() => {
    if (bad) return
    const t = setTimeout(() => void load(), 0)
    return () => clearTimeout(t)
  }, [load, bad])

  return (
    <div className="grid gap-3">
      <div role="group" aria-label="รายงาน" className="grid grid-cols-2 gap-2">
        {MODES.map(([key, label]) => (
          <button key={key} type="button" aria-pressed={mode === key} onClick={() => setMode(key)}
            className={`min-h-12 rounded-xl border px-3 font-semibold ${mode === key ? 'border-brand bg-brand text-white' : 'border-line bg-card hover:bg-paper'}`}>
            {label}
          </button>
        ))}
      </div>
      <Card className="grid gap-3 p-4">
        <div className="grid gap-2 sm:flex sm:items-end">
          <label className="grid gap-1">
            <span className="font-medium">ตั้งแต่วันที่</span>
            <DateInput label="ตั้งแต่วันที่" value={from} max={today} onChange={setFrom} />
          </label>
          <label className="grid gap-1">
            <span className="font-medium">ถึงวันที่</span>
            <DateInput label="ถึงวันที่" value={to} max={today} onChange={setTo} />
          </label>
        </div>
        {bad && <p role="alert" className="font-medium text-danger">{bad}</p>}
        <p className="text-sm text-muted">
          {mode === 'usage'
            ? 'ยอดใช้ = เบิกให้งาน − คืน − ยกเลิก (นับตามวันที่ทำรายการ) · ต้นทุน = ราคาเฉลี่ยของของที่รับเข้าก่อนเบิก (ไม่นับรับเข้าที่ยกเลิกหรือยังไม่มีราคา) · รับของราคาใหม่แล้วงานเก่าไม่เปลี่ยน'
            : 'นับแล้วยอดลด = ของถูกใช้หรือหายโดยไม่ได้เบิก · นับแล้วยอดเพิ่ม = มักเป็นรับเข้าที่ลืมบันทึก · การนับครั้งแรก (ยอดตั้งต้น) ไม่นับ'}
        </p>
      </Card>

      {bad ? null : state.status === 'loading' ? (
        <p role="status" className="text-muted">กำลังโหลดรายงาน…</p>
      ) : state.status === 'error' ? (
        <Card className="grid justify-items-start gap-3 p-4">
          <p role="alert" className="font-medium text-danger">โหลดรายงานไม่สำเร็จ: {state.message}</p>
          <button type="button" className={primaryBtn} onClick={() => void load()}>ลองอีกครั้ง</button>
        </Card>
      ) : state.mode === 'usage' ? <UsageReport jobs={state.jobs} /> : <DiffReport months={state.months} />}
    </div>
  )
}

function UsageReport({ jobs }: { jobs: UsageJob[] }) {
  if (jobs.length === 0) return <Card className="p-5"><p className="text-muted">ช่วงวันที่นี้ไม่มีการเบิกของให้งาน</p></Card>
  const total = Math.round(jobs.reduce((sum, j) => sum + j.cost, 0) * 100) / 100
  return (
    <>
      <Card className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 p-4">
        <p className="font-semibold">{jobs.length} งาน · ต้นทุนวัตถุดิบรวม</p>
        <p className="text-2xl font-bold tabular-nums">{fmtBaht(total)} บาท</p>
        {jobs.some(j => j.missingCost) && <p className="w-full text-sm text-warn">บางรายการยังไม่มีราคารับเข้า จึงไม่ได้รวมต้นทุน (ขึ้น "ไม่มีราคา")</p>}
      </Card>
      <ul className="grid gap-3">
        {jobs.map(j => <JobUsage key={j.job_id} job={j} />)}
      </ul>
    </>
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

function DiffReport({ months }: { months: DiffMonth[] }) {
  if (months.length === 0) return <Card className="p-5"><p className="text-muted">ช่วงวันที่นี้ไม่มีการนับสต็อก (ไม่รวมการนับครั้งแรก)</p></Card>
  return (
    <ul className="grid gap-3">
      {months.map(m => (
        <li key={m.month}>
          <Card className="grid gap-2 p-4">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3">
              <h3 className="font-bold">{monthLabel(m.month)}</h3>
              <span className={`font-bold tabular-nums ${m.lostCost > 0 ? 'text-danger' : 'text-ok'}`}>{m.lostCost > 0 ? `หาย ${fmtBaht(m.lostCost)} บาท` : 'ไม่มีของหาย'}</span>
              {m.missingCost && <span className="w-full text-sm text-warn">บางรายการยังไม่มีราคารับเข้า จึงไม่ได้รวมมูลค่า</span>}
            </div>
            <ul className="grid gap-1">
              {m.rows.map(r => <DiffLine key={r.item_id} row={r} />)}
            </ul>
          </Card>
        </li>
      ))}
    </ul>
  )
}

function DiffLine({ row }: { row: DiffRow }) {
  return (
    <li className="grid grid-cols-[1fr_auto] gap-x-3 rounded-xl bg-paper px-3 py-2">
      <span className="min-w-0 break-words">{row.item}</span>
      <span className={`text-right font-semibold tabular-nums ${row.lost > 0 ? 'text-danger' : 'text-ok'}`}>
        {row.lost > 0 ? `หาย ${fmtQty(row.lost)} ${row.unit}` : 'ตรง'}
      </span>
      <span className="text-sm text-muted">นับ {row.counts} ครั้ง{row.found > 0 ? ` · เจอเพิ่ม ${fmtQty(row.found)} ${row.unit}` : ''}</span>
      <span className="text-right text-sm tabular-nums">{row.lost_cost !== null && row.lost > 0 ? `${fmtBaht(row.lost_cost)} บาท` : row.lost > 0 ? 'ไม่มีราคา' : ''}</span>
    </li>
  )
}
