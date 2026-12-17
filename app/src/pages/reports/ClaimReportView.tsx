import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { secondaryBtn } from '../../components/Dialog'
import { IconAlert, IconCalculator, IconChart, IconClipboard, IconClock, IconReturn } from '../../components/icons'
import { Card, CardHeader, Pill, ViewSwitch } from '../../components/ui'
import { claimMonths, loadClaimReport, periodStart, summarizeClaims, type ClaimGroup, type ClaimMonth, type ClaimReport, type ClaimSummary, type ReportClaim } from '../../data/claimReport'
import { DECISION_NAME, SYMPTOM_NAME, todayBangkok } from '../../data/claims'
import { baht } from '../../data/expenses'
import { StationChip } from '../claims/ClaimParts'
import { CLAIM_PERIODS, readClaimPeriod, type ClaimPeriod } from './costView'
import { formatReportDate } from './format'
import { ReportTile } from './ReportTile'

const integer = new Intl.NumberFormat('th-TH')
const monthName = new Intl.DateTimeFormat('th-TH', { timeZone: 'Asia/Bangkok', month: 'short', year: 'numeric' })
const percentage = new Intl.NumberFormat('th-TH', { maximumFractionDigits: 1 })
const PAGE = 20

const costText = ({ cost, gaps }: { cost: number; gaps: boolean }) => cost ? `${gaps ? 'อย่างน้อย ' : ''}${baht(cost)} บาท` : gaps ? 'ยังไม่มีราคา' : 'ยังไม่มีค่าใช้จ่าย'
const rateText = (rate: number | null) => rate === null ? '—' : rate > 0 && rate < 0.1 ? 'น้อยกว่า 0.1%' : `${percentage.format(rate)}%`

export function ClaimReportView() {
  const [period, setPeriod] = useState<ClaimPeriod>(() => readClaimPeriod(window.location.hash))
  const [now, setNow] = useState(() => new Date())
  const [data, setData] = useState<{ today: string; report: ClaimReport } | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => { window.history.replaceState(window.history.state, '', `#/reports?tab=claims&days=${period}`) }, [period])
  useEffect(() => {
    let live = true
    const today = todayBangkok(now)
    loadClaimReport(today)
      .then(report => { if (live) { setData({ today, report }); setError(null) } })
      .catch((e: unknown) => { if (live) setError(e instanceof Error ? e.message : 'โหลดรายงานไม่สำเร็จ') })
    return () => { live = false }
  }, [now])
  useEffect(() => {
    const onReturn = () => { if (document.visibilityState === 'visible') setNow(new Date()) }
    document.addEventListener('visibilitychange', onReturn)
    return () => document.removeEventListener('visibilitychange', onReturn)
  }, [])

  const retry = <button type="button" className={secondaryBtn} onClick={() => { setError(null); setNow(new Date()) }}>ลองอีกครั้ง</button>
  return (
    <>
      <div className="flex flex-wrap"><ViewSwitch label="ช่วงวัน" value={period} options={CLAIM_PERIODS} onChange={setPeriod} /></div>
      {!data && !error && <Card className="p-5"><p role="status" className="text-muted">กำลังโหลดรายงานงานเคลม…</p></Card>}
      {!data && error && (
        <Card className="grid justify-items-start gap-3 p-5">
          <p role="alert" className="break-words font-medium text-danger">โหลดรายงานงานเคลมไม่สำเร็จ · {error}</p>
          {retry}
        </Card>
      )}
      {data && error && (
        <div role="alert" className="flex flex-wrap items-center gap-2 rounded-xl bg-warn-soft p-3 text-warn">
          <span className="min-w-0 flex-1 font-semibold">อัปเดตข้อมูลล่าสุดไม่สำเร็จ · ที่เห็นอาจไม่ใช่ล่าสุด ({error})</span>
          {retry}
        </div>
      )}
      {data && <Report key={period} report={data.report} from={periodStart(period, data.today)} to={data.today} />}
    </>
  )
}

function Report({ report, from, to }: { report: ClaimReport; from: string; to: string }) {
  const s = useMemo(() => summarizeClaims(report, from, to), [report, from, to])
  const months = useMemo(() => claimMonths(report), [report])
  return (
    <>
      <p className="text-muted">ใบเคลมที่ลูกค้าแจ้ง {formatReportDate(from)} – {formatReportDate(to)}</p>
      <Tiles s={s} />
      {s.total + s.list.length === 0 ? (
        <Card><CardHeader icon={IconClipboard} title="ไม่มีงานเคลมในช่วงนี้" sub="ลองเลือกช่วงที่ยาวขึ้น" /></Card>
      ) : (
        <>
          <div className="grid min-w-0 items-start gap-4 lg:grid-cols-2">
            <Card className="min-w-0">
              <CardHeader icon={IconAlert} title="สถานีต้นเหตุ" sub="ตามผลตรวจของ QC · เฉพาะใบที่รับเคลม" />
              <Groups rows={s.byStation} name={station => station ? <StationChip station={station} /> : <span className="font-semibold">ไม่ได้ระบุสถานี</span>} />
            </Card>
            <Card className="min-w-0">
              <CardHeader icon={IconReturn} title="อาการที่ลูกค้าแจ้ง" sub="เฉพาะใบที่รับเคลม · ใบที่แจ้งหลายอาการนับในทุกอาการ" />
              <Groups rows={s.bySymptom} name={symptom => <span className="font-semibold">{SYMPTOM_NAME[symptom]}</span>} />
            </Card>
          </div>
          <ClaimList list={s.list} />
        </>
      )}
      {months.length > 0 && <Months rows={months} />}
    </>
  )
}

function Tiles({ s }: { s: ClaimSummary }) {
  const outcome = [s.accepted && `รับ ${integer.format(s.accepted)}`, s.rejected && `ไม่รับ ${integer.format(s.rejected)}`, s.pending && `ยังไม่ตัดสิน ${integer.format(s.pending)}`]
  const missing = [s.gapClaims && `อย่างน้อยเท่านี้ · ${s.gapClaims} ใบยังขาดราคา`, s.blankClaims && `${s.blankClaims} ใบยังไม่มีรายการค่าใช้จ่าย`].filter(Boolean)
  return (
    <section aria-label="สรุปงานเคลม" className="grid min-w-0 grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-4">
      <ReportTile icon={IconClipboard} tone="brand" label="ใบเคลม" value={integer.format(s.total)}
        note={[...outcome, s.cancelled && `ไม่รวมที่ยกเลิก ${integer.format(s.cancelled)}`].filter(Boolean).join(' · ') || 'ไม่มีใบเคลม'} />
      <ReportTile icon={IconReturn} tone="brand" label="ชิ้นที่รับเคลม" value={integer.format(s.pieces)}
        note={[s.fixed && `แก้ของเดิม ${integer.format(s.fixed)}`, s.remade && `ผลิตใหม่ ${integer.format(s.remade)}`].filter(Boolean).join(' · ') || 'ยังไม่มี'} />
      <ReportTile icon={IconChart} tone="brand" label="ของที่ส่งแล้วถูกเคลม" value={rateText(s.rate)}
        note={s.delivered ? `${integer.format(s.claimed)} จาก ${integer.format(s.delivered)} ชิ้นที่ส่งในช่วงนี้${s.claimed ? ' · รวมใบที่ยังไม่ตัดสิน' : ''}` : 'ไม่มีของที่ส่งในช่วงนี้'} />
      <ReportTile icon={IconCalculator} tone="brand" label="เงินที่เสียไป (บาท)" value={baht(s.cost)} note={missing.join(' · ') || (s.accepted ? 'ก่อน VAT · ไม่รวมค่าแรงประจำ' : 'ไม่มีค่าใช้จ่าย')} />
    </section>
  )
}

function Groups<K extends string | null>({ rows, name }: { rows: ClaimGroup<K>[]; name: (key: K) => ReactNode }) {
  if (!rows.length) return <p className="px-4 pb-4 text-muted sm:px-5">ยังไม่มีใบที่รับเคลมในช่วงนี้</p>
  const scale = Math.max(1, ...rows.map(r => r.pieces))
  return (
    <ul className="divide-y divide-line border-t border-line">
      {rows.map(r => (
        <li key={r.key ?? '-'} className="grid gap-2 px-4 py-3 sm:px-5">
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
            {name(r.key)}
            <span className="font-bold tabular-nums">{integer.format(r.pieces)} ชิ้น</span>
          </div>
          <div className="h-2 overflow-hidden rounded-full bg-paper" aria-hidden><div className="h-full rounded-full bg-brand" style={{ width: `${100 * r.pieces / scale}%` }} /></div>
          <p className="text-muted tabular-nums">{integer.format(r.claims)} ใบ · {costText(r)}</p>
        </li>
      ))}
    </ul>
  )
}

function Months({ rows }: { rows: ClaimMonth[] }) {
  return (
    <Card className="min-w-0">
      <CardHeader icon={IconClock} title="แต่ละเดือน" sub="ย้อนหลัง 12 เดือน ไม่ขึ้นกับช่วงที่เลือก · ใบเคลมนับเดือนที่ลูกค้าแจ้ง ส่วนของที่ส่งนับเดือนที่ส่ง" />
      <ul className="divide-y divide-line border-t border-line">
        {rows.map(m => (
          <li key={m.month} data-claim-month={m.month} className="grid gap-x-4 gap-y-1 px-4 py-3 tabular-nums sm:grid-cols-[8rem_minmax(0,1fr)_minmax(0,1fr)] sm:px-5">
            <b>{monthName.format(new Date(`${m.month}-15T12:00:00+07:00`))}</b>
            <span>{m.claims || m.cost ? `${integer.format(m.claims)} ใบ · ${integer.format(m.pieces)} ชิ้น · ${costText(m)}` : 'ไม่มีใบเคลม'}</span>
            <span className="text-muted">{m.delivered ? `ส่ง ${integer.format(m.delivered)} ชิ้น ถูกเคลม ${integer.format(m.claimed)} (${rateText(m.rate)})` : 'ไม่มีของที่ส่ง'}</span>
          </li>
        ))}
      </ul>
    </Card>
  )
}

function outcomeText(c: ReportClaim): string {
  if (c.outcome === 'cancelled') return 'ยกเลิกแล้ว'
  if (c.outcome === 'pending') return 'ยังไม่ตัดสิน'
  return c.decision ? DECISION_NAME[c.decision] : ''
}
function moneyText(c: ReportClaim): string {
  if (!c.jobs.length) return '—'
  return c.recorded && !c.cost ? '0 บาท' : costText({ cost: c.cost, gaps: c.gaps > 0 })
}

function ClaimList({ list }: { list: ReportClaim[] }) {
  const [limit, setLimit] = useState(PAGE)
  return (
    <Card className="min-w-0">
      <CardHeader icon={IconClipboard} title="ใบเคลมในช่วงนี้" sub="ที่แจ้งล่าสุดอยู่บนสุด" />
      <ul className="divide-y divide-line border-t border-line">
        {list.slice(0, limit).map(c => (
          <li key={c.id} data-claim-row={c.no} className="grid gap-2 px-4 py-3 sm:px-5">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3">
              <b className="[overflow-wrap:anywhere]">{c.no}</b>
              <span className={`font-bold tabular-nums ${c.recorded ? '' : 'text-muted'}`}>{moneyText(c)}</span>
            </div>
            <p className="text-muted [overflow-wrap:anywhere]">{c.customer} · {c.job}</p>
            <p className="[overflow-wrap:anywhere]">{c.symptoms.map(s => SYMPTOM_NAME[s]).join(' · ')} · {c.outcome === 'accepted' ? integer.format(c.pieces) : `แจ้ง ${integer.format(c.qty)}`} {c.unit}</p>
            <div className="flex flex-wrap items-center gap-2">
              {c.source && c.outcome === 'accepted' && <StationChip station={c.source} />}
              <Pill tone={c.outcome === 'pending' ? 'warn' : 'neutral'}>{outcomeText(c)}</Pill>
              {c.gaps > 0 && <Pill tone="warn">ยังขาดราคา {c.gaps} รายการ</Pill>}
            </div>
            <div className="flex flex-wrap gap-2">
              <a href={`#/claims?id=${c.id}`} className={secondaryBtn}>ดูใบเคลม</a>
              {c.jobs.map(({ job }) => <a key={job.id} href={`#/expenses?id=${encodeURIComponent(job.id)}`} className={secondaryBtn}>ค่าใช้จ่าย{c.jobs.length > 1 ? ` ${job.no}` : ''}</a>)}
            </div>
          </li>
        ))}
      </ul>
      {list.length > limit && (
        <div className="border-t border-line p-4"><button type="button" className={secondaryBtn} onClick={() => setLimit(n => n + PAGE)}>แสดงเพิ่ม (เหลือ {list.length - limit} ใบ)</button></div>
      )}
    </Card>
  )
}
