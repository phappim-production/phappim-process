import { useEffect, useMemo, useRef, useState } from 'react'
import { fieldClass, secondaryBtn } from '../../components/Dialog'
import { IconAlertCircle, IconCalculator, IconChart, IconChevronRight, IconDownload, IconSearch } from '../../components/icons'
import { CostGroups, CostPills, JobCostDetail } from '../../components/JobCostDetail'
import { Card, CardHeader, ViewSwitch } from '../../components/ui'
import { baht } from '../../data/expenses'
import { costText, costTotals, findCosts, jobsCsv, linesCsv, loadJobCosts, pieceText, sortCosts, type CostScope, type CostSort, type JobCostSummary } from '../../data/jobCosts'
import { qtyText } from '../../data/purchase'
import { costHash, costQuery, readCostView, type CostView } from './costView'
import { formatReportDate } from './format'
import type { Period } from './metrics'
import { ReportTile } from './ReportTile'

const scopes: readonly (readonly [CostScope, string])[] = [['done', 'เสร็จแล้ว'], ['active', 'กำลังผลิต'], ['cancelled', 'ยกเลิก']]
const periods: readonly (readonly [Period, string])[] = [['7', '7 วัน'], ['30', '30 วัน'], ['90', '90 วัน']]
const sorts: readonly (readonly [CostSort, string])[] = [['total', 'ยอดสูงสุดก่อน'], ['piece', 'ต่อชิ้นสูงสุดก่อน'], ['gaps', 'ราคายังไม่ครบก่อน']]
const EMPTY: Record<CostScope, string> = { done: 'ไม่มีงานที่เสร็จในช่วงนี้', active: 'ไม่มีงานที่กำลังผลิต', cancelled: 'ไม่มีงานที่ยกเลิกในช่วงนี้' }
const PAGE = 50

type Load = { key: string; nonce: number } & ({ status: 'ready'; list: JobCostSummary[]; refreshError: string | null } | { status: 'error'; message: string })

function saveCsv(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  // Safari ยังอ่านไฟล์อยู่หลัง click() จบ
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

export function JobCostReport() {
  const [view, setView] = useState<CostView>(() => readCostView(window.location.hash))
  const [load, setLoad] = useState<Load | null>(null)
  const [nonce, setNonce] = useState(0)
  const { scope, days } = view
  const [now, setNow] = useState(() => new Date())
  const query = useMemo(() => costQuery({ scope, days }, now), [scope, days, now])
  const key = `${query.scope}:${query.from}:${query.to}`

  useEffect(() => { window.history.replaceState(window.history.state, '', costHash(view)) }, [view])
  useEffect(() => {
    let live = true
    loadJobCosts(query)
      .then(list => { if (live) setLoad({ key, nonce, status: 'ready', list, refreshError: null }) })
      .catch((e: unknown) => {
        const message = e instanceof Error ? e.message : 'โหลดรายงานไม่สำเร็จ'
        if (live) setLoad(prev => prev?.status === 'ready' && prev.key === key ? { ...prev, nonce, refreshError: message } : { key, nonce, status: 'error', message })
      })
    return () => { live = false }
  }, [query, key, nonce])
  useEffect(() => {
    const onReturn = () => { if (document.visibilityState === 'visible') setNow(new Date()) }
    document.addEventListener('visibilitychange', onReturn)
    return () => document.removeEventListener('visibilitychange', onReturn)
  }, [])

  const current = load?.key === key && load.nonce === nonce ? load : null
  const show = (next: Partial<CostView>) => { setNow(new Date()); setView(v => ({ ...v, job: '', ...next })) }
  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        <ViewSwitch label="กลุ่มงาน" value={scope} options={scopes} onChange={s => show({ scope: s })} />
        {scope !== 'active' && <ViewSwitch label="ช่วงวัน" value={days} options={periods} onChange={d => show({ days: d })} />}
      </div>
      {query.from && query.to && (
        <p className="text-muted">งานที่{scope === 'done' ? 'เสร็จ' : 'ยกเลิก'} {formatReportDate(query.from)} – {formatReportDate(query.to)} · นับทุกบาทของงาน ไม่ว่าจ่ายวันไหน</p>
      )}
      {!current && <Card className="p-5"><p role="status" className="text-muted">กำลังโหลดค่าใช้จ่าย…</p></Card>}
      {current?.status === 'error' && (
        <Card className="grid justify-items-start gap-3 p-5">
          <p role="alert" className="break-words font-medium text-danger">โหลดค่าใช้จ่ายไม่สำเร็จ · {current.message}</p>
          <button type="button" className={secondaryBtn} onClick={() => setNonce(n => n + 1)}>ลองอีกครั้ง</button>
        </Card>
      )}
      {current?.status === 'ready' && current.refreshError && (
        <div role="alert" className="flex flex-wrap items-center gap-2 rounded-xl bg-warn-soft p-3 text-warn">
          <span className="min-w-0 flex-1 font-semibold">อัปเดตข้อมูลล่าสุดไม่สำเร็จ · ที่เห็นอาจไม่ใช่ล่าสุด ({current.refreshError})</span>
          <button type="button" className={secondaryBtn} onClick={() => setNow(new Date())}>ลองอีกครั้ง</button>
        </div>
      )}
      {current?.status === 'ready' && (current.list.length === 0
        ? <Card><CardHeader icon={IconCalculator} title={EMPTY[scope]} sub={scope === 'active' ? undefined : 'ลองเลือกช่วงที่ยาวขึ้น'} /></Card>
        : <CostList key={key} list={current.list} view={view} fileKey={[query.scope, query.from, query.to].filter(Boolean).join('_')} onOpen={job => setView(v => ({ ...v, job }))} />)}
    </>
  )
}

function CostList({ list, view, fileKey, onOpen }: {
  list: JobCostSummary[]; view: CostView; fileKey: string; onOpen: (job: string) => void
}) {
  const [search, setSearch] = useState('')
  const [sort, setSort] = useState<CostSort>('total')
  const [limit, setLimit] = useState(PAGE)
  const [first] = useState(view.job)
  const totals = useMemo(() => costTotals(list), [list])
  const found = useMemo(() => sortCosts(findCosts(list, search), sort), [list, search, sort])
  const reach = Math.max(limit, first ? found.findIndex(s => s.job.id === first) + 1 : 0)
  const rows = useRef<HTMLUListElement>(null)
  useEffect(() => { if (first) rows.current?.querySelector(`[data-cost-job="${CSS.escape(first)}"]`)?.scrollIntoView({ block: 'start' }) }, [first])
  const incomplete = totals.partial + totals.none
  return (
    <>
      <section aria-label="สรุปค่าใช้จ่าย" className="grid min-w-0 grid-cols-2 gap-2 sm:grid-cols-3 sm:gap-3">
        <div className="col-span-2 grid sm:col-span-1"><ReportTile icon={IconCalculator} tone="brand" label="ค่าใช้จ่ายรวม (บาท)" value={baht(totals.total)}
          note={`${incomplete ? `อย่างน้อยเท่านี้ · ${incomplete} งานยังไม่มีราคาครบ` : `จาก ${totals.jobs} งาน`}${totals.claims ? ` · เป็นงานเคลม ${baht(totals.claims)} บาท` : ''}`} /></div>
        <ReportTile icon={IconChart} tone="brand" label="เฉลี่ยต่อชิ้น (บาท)" value={totals.average === null ? '—' : pieceText(totals.average)}
          note={totals.averageJobs ? `จาก ${totals.averageJobs} งานที่ราคาครบ · ไม่รวมงาน Develop งานเคลม งานที่แบ่งใบ งานยกเลิก และงานที่รอนับหลังตัด` : 'ยังไม่มีงานที่ราคาครบ'} />
        <ReportTile icon={IconAlertCircle} tone={incomplete ? 'warn' : 'ok'} label="งานที่ราคายังไม่ครบ" value={`${incomplete} จาก ${totals.jobs}`}
          note={[totals.partial && `ขาดบางราคา ${totals.partial}`, totals.none && `ยังไม่มีข้อมูล ${totals.none}`, totals.repeated && `อาจนับซ้ำ ${totals.repeated}`].filter(Boolean).join(' · ') || 'ครบทุกงาน'} />
      </section>

      <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto]">
        <label className="relative block">
          <span className="sr-only">ค้นหางานในรายงาน</span>
          <IconSearch className="pointer-events-none absolute top-1/2 left-3 size-5 -translate-y-1/2 text-muted" />
          <input value={search} onChange={e => { setSearch(e.target.value); setLimit(PAGE) }} autoComplete="off" placeholder="ค้นเลขงาน · ลูกค้า · ชื่องาน" className={`${fieldClass} pl-10 text-ellipsis`} />
        </label>
        <label>
          <span className="sr-only">เรียงตาม</span>
          <select value={sort} onChange={e => setSort(e.target.value as CostSort)} className={fieldClass}>
            {sorts.map(([value, text]) => <option key={value} value={value}>{text}</option>)}
          </select>
        </label>
      </div>

      {found.length === 0 ? <p role="status" className="text-muted">ไม่พบงานที่ตรงกับ "{search.trim()}"</p> : (
        <>
          <ul ref={rows} className="grid gap-2">
            {found.slice(0, reach).map(cost => (
              <CostRow key={cost.job.id} cost={cost} open={view.job === cost.job.id}
                onToggle={() => onOpen(view.job === cost.job.id ? '' : cost.job.id)} />
            ))}
          </ul>
          {found.length > reach && (
            <button type="button" className={`${secondaryBtn} justify-self-center`} onClick={() => setLimit(reach + PAGE)}>แสดงเพิ่ม (เหลือ {found.length - reach} งาน)</button>
          )}
          <Card className="grid gap-3 p-4 sm:p-5">
            <div>
              <h2 className="text-lg font-bold">ดาวน์โหลดไปเปิดใน Excel</h2>
              <p className="text-muted">{found.length} งาน{search.trim() ? `ที่ตรงกับ "${search.trim()}"` : 'ทั้งหมดที่เลือกไว้'} · ไฟล์ CSV</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button type="button" className={`${secondaryBtn} w-full sm:w-auto`} onClick={() => saveCsv(`ค่าใช้จ่ายต่องาน_${fileKey}.csv`, jobsCsv(found))}><IconDownload className="size-5" />สรุป 1 งานต่อแถว</button>
              <button type="button" className={`${secondaryBtn} w-full sm:w-auto`} onClick={() => saveCsv(`รายการค่าใช้จ่าย_${fileKey}.csv`, linesCsv(found))}><IconDownload className="size-5" />ทุกรายการแยกแถว</button>
            </div>
          </Card>
        </>
      )}
    </>
  )
}

function CostRow({ cost, open, onToggle }: { cost: JobCostSummary; open: boolean; onToggle: () => void }) {
  const { job } = cost
  return (
    <li data-cost-job={job.id} className="scroll-mt-4 rounded-2xl border border-line bg-card shadow-card">
      <button type="button" aria-expanded={open} onClick={onToggle} className="grid w-full gap-1.5 rounded-2xl p-4 text-left hover:bg-brand-soft/40">
        <span className="flex w-full items-start gap-3">
          <span className="min-w-0 flex-1 font-bold [overflow-wrap:anywhere]">{job.no}</span>
          <span className={`text-right font-bold tabular-nums ${cost.status === 'none' ? 'text-muted' : ''}`}>{costText(cost)}</span>
          <IconChevronRight className={`mt-0.5 size-5 shrink-0 text-muted transition-transform ${open ? 'rotate-90' : ''}`} />
        </span>
        <span className="text-muted [overflow-wrap:anywhere]">{job.customer} · {job.job} · {job.qty_pending && 'ประมาณ '}{qtyText(job.qty)} {job.unit}</span>
        {cost.perPiece !== null && <span className="tabular-nums">{pieceText(cost.perPiece)} บาท / {job.unit}</span>}
        {job.qty_pending && <span className="text-muted">รอนับหลังตัด จึงยังไม่คิดต่อชิ้น</span>}
        {!open && <CostGroups cost={cost} />}
        <CostPills cost={cost} />
      </button>
      {open && (
        <div className="grid gap-4 border-t border-line p-4">
          <JobCostDetail cost={cost} />
          <div className="flex flex-wrap gap-2">
            <a href={`#/board?job=${encodeURIComponent(job.id)}`} className={secondaryBtn}>รายละเอียดงาน</a>
            <a href={`#/expenses?id=${encodeURIComponent(job.id)}`} className={secondaryBtn}>ค่าใช้จ่ายที่บันทึก</a>
          </div>
        </div>
      )}
    </li>
  )
}
