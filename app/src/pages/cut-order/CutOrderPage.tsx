import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Card } from '../../components/ui'
import { fieldClass, primaryBtn, secondaryBtn } from '../../components/Dialog'
import { IconAlert, IconPrinter, IconScissors } from '../../components/icons'
import { numericText, digitsOnly } from '../../components/numericInput'
import { canIssueCutOrder, type EmployeeRole } from '../../auth/access'
import { Tr } from '../../i18n/Tr'
import { printWhenFontsReady } from '../../lib/printFonts'
import { isJobId } from '../../data/useFactoryData'
import { thaiError } from '../../data/live'
import { staffNames } from '../../data/lookups'
import { requestSlot } from '../../data/requestId'
import { useUnsaved } from '../../components/unsaved'
import { issueCutOrder, loadCutOrderPage, loadPatterns, type CutJob, type CutOrder } from '../../data/patterns'
import { cleanQty, patternSizes, qtyFromJob, qtyTotal, sizeRange, sortForJob, usedFabrics, type PatternRow } from '../../proto/cutOrder'
import { FABRIC_LABEL, type Fabric } from '../../proto/patternImport'
import { CutSheet } from './CutSheet'

type Ready = { job: CutJob | null; orders: CutOrder[]; patterns: PatternRow[]; names: Map<string, string> }
type Load = { status: 'loading' } | { status: 'error'; message: string } | { status: 'ready'; data: Ready }

const SHEET_PX = 297 * 96 / 25.4

// ใบ A4 แนวนอนกว้างกว่าจอมือถือ · ย่อทั้งใบให้พอดีจอ (ตอนพิมพ์ใช้ขนาดจริง)
function FitWidth({ children }: { children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null)
  const [zoom, setZoom] = useState(1)
  useEffect(() => {
    const el = box.current
    if (!el) return
    const fit = () => setZoom(Math.min(1, el.clientWidth / SHEET_PX))
    fit()
    const ro = new ResizeObserver(fit)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return <div ref={box} className="overflow-hidden"><div style={{ zoom }}>{children}</div></div>
}

const thaiDateTime = (iso: string) => new Date(iso).toLocaleString('th-TH', { timeZone: 'Asia/Bangkok', day: 'numeric', month: 'short', year: '2-digit', hour: '2-digit', minute: '2-digit' })

export default function CutOrderPage({ jobId, role }: { jobId: string; role: EmployeeRole }) {
  const valid = isJobId(jobId)
  const canIssue = canIssueCutOrder(role)
  const [load, setLoad] = useState<Load>({ status: 'loading' })
  const [nonce, setNonce] = useState(0)
  const [notice, setNotice] = useState<string | null>(null)
  const reload = useCallback(() => setNonce(n => n + 1), [])
  useEffect(() => {
    if (!valid) return
    let live = true
    void (async () => {
      try {
        const [page, patterns, names] = await Promise.all([
          loadCutOrderPage(jobId.toLowerCase()),
          canIssue ? loadPatterns() : Promise.resolve([]),
          staffNames.get().catch(() => new Map<string, string>()),
        ])
        if (live) setLoad({ status: 'ready', data: { ...page, patterns, names } })
      } catch (e) {
        if (live) setLoad({ status: 'error', message: e instanceof Error ? e.message : thaiError(undefined) })
      }
    })()
    return () => { live = false }
  }, [valid, jobId, canIssue, nonce])

  if (!valid || (load.status === 'ready' && !load.data.job)) {
    return <Shell><p role="alert" className="text-danger"><Tr th="ไม่พบงานนี้ · เปิดจากรายละเอียดงานอีกครั้ง" /></p></Shell>
  }
  if (load.status === 'loading') return <Shell><p role="status" className="text-muted"><Tr th="กำลังโหลด…" /></p></Shell>
  if (load.status === 'error') {
    return (
      <Shell>
        <p role="alert" className="text-danger"><Tr th="โหลดไม่สำเร็จ · {reason}" vars={{ reason: load.message }} /></p>
        <button type="button" className={secondaryBtn} onClick={() => { setLoad({ status: 'loading' }); reload() }}><Tr th="ลองอีกครั้ง" /></button>
      </Shell>
    )
  }
  const { data } = load
  return <CutOrderView key={data.orders[0]?.seq ?? 0} data={data} job={data.job as CutJob} canIssue={canIssue} notice={notice} setNotice={setNotice} onReload={reload} />
}

function Shell({ children }: { children: ReactNode }) {
  return (
    <div className="mx-auto max-w-xl p-4 sm:p-6">
      <Card className="grid gap-3 p-5">
        <h1 className="text-xl font-bold"><Tr th="ใบสั่งตัด" /></h1>
        {children}
      </Card>
    </div>
  )
}

function CutOrderView({ data, job, canIssue, notice, setNotice, onReload }: {
  data: Ready; job: CutJob; canIssue: boolean; notice: string | null; setNotice: (text: string | null) => void; onReload: () => void
}) {
  const [seq, setSeq] = useState(data.orders[0]?.seq ?? 0)
  const closed = job.phase === 'cancelled' || job.phase === 'done'
  const [issuing, setIssuing] = useState(canIssue && !closed && data.orders.length === 0)
  const order = data.orders.find(o => o.seq === seq) ?? null
  const print = async () => {
    // ใบเป็นตัวพม่า · ฟอนต์พม่าโหลดเมื่อมีตัวอักษรบนจอ ถ้าพิมพ์ก่อนโหลดเสร็จจะออกเป็นสี่เหลี่ยม
    await Promise.race([document.fonts.load('700 16px "Noto Sans Myanmar"', 'ညှပ်').catch(() => undefined), new Promise(r => setTimeout(r, 4000))])
    requestAnimationFrame(() => void printWhenFontsReady())
  }

  return (
    <div className="mx-auto grid max-w-[1240px] grid-cols-[minmax(0,1fr)] gap-3 p-3 sm:p-5">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="mr-auto text-xl font-bold"><Tr th="ใบสั่งตัด" /> · {job.no}</h1>
        {order && !issuing && (
          <button type="button" className={primaryBtn} onClick={() => void print()}><IconPrinter className="size-5" /><Tr th="พิมพ์ใบสั่งตัด" /></button>
        )}
        {canIssue && !closed && !issuing && (
          <button type="button" className={secondaryBtn} onClick={() => { setIssuing(true); setNotice(null) }}>
            <IconScissors className="size-5" />{data.orders.length ? 'ออกใบสั่งตัดใหม่' : 'ออกใบสั่งตัด'}
          </button>
        )}
      </div>
      <p className="text-muted">{job.jobName} · {job.customer} · {job.qty.toLocaleString('th-TH')} {job.unit}</p>
      {notice && <p role="status" className="rounded-xl bg-ok-soft p-3 font-semibold text-ok">{notice}</p>}

      {issuing && (
        <IssueForm job={job} patterns={data.patterns} nextSeq={(data.orders[0]?.seq ?? 0) + 1}
          onCancel={data.orders.length ? () => setIssuing(false) : undefined}
          onDone={n => { setNotice(`ออกใบสั่งตัดฉบับที่ ${n} แล้ว · กด "พิมพ์ใบสั่งตัด"`); onReload() }} />
      )}

      {!issuing && !order && (
        <Card className="grid gap-2 p-5">
          <p className="font-semibold"><Tr th="ยังไม่ได้ออกใบสั่งตัด" /></p>
          {!canIssue && <p className="text-muted">ฝ่ายผลิตเป็นคนออกใบสั่งตัด</p>}
          {canIssue && closed && <p className="text-muted">งานนี้{job.phase === 'cancelled' ? 'ถูกยกเลิก' : 'เสร็จ'}แล้ว ออกใบสั่งตัดไม่ได้</p>}
        </Card>
      )}

      {!issuing && order && (
        <>
          <div className="flex flex-wrap items-center gap-2 text-muted">
            {data.orders.length > 1 && (
              <label className="flex items-center gap-2">
                <span>ดูฉบับ</span>
                <select value={seq} onChange={e => setSeq(Number(e.target.value))} className={`${fieldClass} w-auto`}>
                  {data.orders.map(o => <option key={o.seq} value={o.seq}>ฉบับที่ {o.seq}{o.seq === data.orders[0].seq ? ' (ล่าสุด)' : ''} · {thaiDateTime(o.issuedAt)}</option>)}
                </select>
              </label>
            )}
            <span>ฉบับที่ {order.seq} · ออก {thaiDateTime(order.issuedAt)}{order.issuedBy && data.names.get(order.issuedBy) ? ` โดย ${data.names.get(order.issuedBy)}` : ''} · แพทเทิร์น {order.patternName}</span>
            {order.seq !== data.orders[0].seq && <span className="font-semibold text-warn">ฉบับเก่า · ใช้ฉบับที่ {data.orders[0].seq}</span>}
          </div>
          <div className="rounded-2xl bg-paper p-2 sm:p-4">
            <FitWidth><CutSheet job={job} order={order} /></FitWidth>
          </div>
          <style>{'@page { size: A4 landscape; margin: 0; }'}</style>
          {createPortal(<div className="cut-print"><CutSheet job={job} order={order} /></div>, document.body)}
        </>
      )}
    </div>
  )
}

function IssueForm({ job, patterns, nextSeq, onCancel, onDone }: {
  job: CutJob; patterns: PatternRow[]; nextSeq: number; onCancel?: () => void; onDone: (seq: number) => void
}) {
  const sorted = useMemo(() => sortForJob(patterns, job.product), [patterns, job.product])
  const [patternId, setPatternId] = useState(sorted[0]?.id ?? '')
  const pattern = sorted.find(p => p.id === patternId) ?? null
  const prefill = useCallback((p: PatternRow | null) => {
    if (!p) return {}
    const { qty } = qtyFromJob(job.sizeQty, p.data)
    return Object.fromEntries(Object.entries(qty).map(([k, v]) => [k, String(v)]))
  }, [job.sizeQty])
  const [inputs, setInputs] = useState<Record<string, string>>(() => prefill(pattern))
  const [fabrics, setFabrics] = useState<Partial<Record<Fabric, string>>>({ main: job.fabric })
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const sending = useRef(false)
  const [error, setError] = useState<string | null>(null)
  const [openedAt] = useState(() => new Date().toISOString())
  const [request] = useState(requestSlot)
  const unsaved = useUnsaved()

  if (!sorted.length) {
    return (
      <Card className="grid gap-2 p-5">
        <p className="font-semibold">ยังไม่มีแพทเทิร์นในคลัง</p>
        <p className="text-muted">นำเข้าไฟล์ .ai ของแพทเทิร์นก่อน แล้วกลับมาออกใบสั่งตัด</p>
        <a href="#/patterns" className={`${primaryBtn} justify-self-start`}>ไปที่คลังแพทเทิร์น</a>
      </Card>
    )
  }
  const qty = pattern ? cleanQty(inputs, pattern.data) : {}
  const total = qtyTotal(qty)
  const missing = pattern ? qtyFromJob(job.sizeQty, pattern.data).missing : []
  const jobTotal = Object.values(job.sizeQty).reduce<number>((a, n) => a + (n ?? 0), 0)
  const reason = !pattern ? 'เลือกแพทเทิร์น' : total === 0 ? 'ใส่จำนวนที่ต้องตัดอย่างน้อย 1 ไซซ์' : null
  const draft: CutOrder | null = pattern && total > 0 ? {
    seq: nextSeq, patternName: pattern.name, patternVersion: pattern.version, qty, fabrics, note: note.trim() || null,
    data: { pieces: pattern.data.pieces, sizes: pattern.data.sizes.filter(s => (qty[s.id] ?? 0) > 0) }, issuedBy: null, issuedAt: openedAt,
  } : null

  const submit = async () => {
    if (!pattern || reason || sending.current) return
    sending.current = true
    setBusy(true)
    setError(null)
    const res = await issueCutOrder(job.id, pattern, qty, Object.fromEntries(Object.entries(fabrics).filter(([, v]) => v?.trim())), note, request)
    // ออกสำเร็จแล้วคงปุ่มไว้จนหน้าโหลดใบใหม่ ไม่ให้กดซ้ำได้ใบที่ 2
    if (res.ok) { onDone(res.data); return }
    sending.current = false
    setBusy(false)
    setError(res.reason)
  }

  return (
    <div {...unsaved} className="grid gap-3">
      <Card className="grid gap-4 p-4 sm:p-5">
        <h2 className="text-lg font-bold">ออกใบสั่งตัด ฉบับที่ {nextSeq}</h2>
        <label className="grid gap-1">
          <span className="font-semibold">แพทเทิร์น</span>
          <select value={patternId} className={fieldClass} onChange={e => {
            const p = sorted.find(x => x.id === e.target.value) ?? null
            setPatternId(e.target.value)
            setInputs(prefill(p))
          }}>
            {sorted.map(p => <option key={p.id} value={p.id}>{p.name} · {sizeRange(p.data)} · {p.data.pieces.length} ชิ้น{p.product && p.product === job.product ? ' · ตรงกับสินค้างานนี้' : ''}</option>)}
          </select>
        </label>
        {pattern && (
          <div className="grid gap-2">
            <span className="font-semibold">จำนวนที่ต้องตัด (ตัว) · ดึงจากใบยืนยัน {jobTotal > 0 ? `${jobTotal.toLocaleString('th-TH')} ตัว` : '(ใบยืนยันไม่มีจำนวนแยกไซซ์)'}</span>
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-6 lg:grid-cols-8">
              {patternSizes(pattern.data).map(id => (
                <label key={id} className="grid gap-1">
                  <span className="text-center font-bold">{id}</span>
                  <input {...numericText} aria-label={`จำนวนไซซ์ ${id}`} value={inputs[id] ?? ''} placeholder="0"
                    onChange={e => setInputs(v => ({ ...v, [id]: digitsOnly(e.target.value).slice(0, 6) }))} className={`${fieldClass} text-center`} />
                </label>
              ))}
            </div>
            <p className="font-semibold">รวม {total.toLocaleString('th-TH')} ตัว{jobTotal > 0 && total !== jobTotal ? ` · ใบยืนยัน ${jobTotal.toLocaleString('th-TH')} ตัว` : ''}</p>
            {missing.length > 0 && (
              <p role="alert" className="flex items-start gap-2 rounded-xl bg-warn-soft p-3 text-warn">
                <IconAlert className="mt-0.5 size-5 shrink-0" />
                <span>แพทเทิร์นนี้ไม่มีไซซ์ {missing.map(m => `${m.size} (${m.qty} ตัว)`).join(', ')} · ใบนี้จะไม่มีไซซ์เหล่านี้ เลือกแพทเทิร์นอื่นหรือนำเข้าไฟล์ที่มีไซซ์นี้</span>
              </p>
            )}
          </div>
        )}
        {pattern && (
          <div className="grid gap-3 sm:grid-cols-2">
            {usedFabrics(pattern.data).map(f => (
              <label key={f} className="grid gap-1">
                <span className="font-semibold">{FABRIC_LABEL[f]} <span className="font-normal text-muted">({pattern.data.pieces.filter(p => p.fabric === f).map(p => p.th).join(', ')})</span></span>
                <input value={fabrics[f] ?? ''} maxLength={120} placeholder="ชนิดผ้า · สี" className={fieldClass}
                  onChange={e => setFabrics(v => ({ ...v, [f]: e.target.value }))} />
              </label>
            ))}
          </div>
        )}
        <label className="grid gap-1">
          <span className="font-semibold">หมายเหตุถึงคนตัด <span className="font-normal text-muted">(ไม่ใส่ก็ได้)</span></span>
          <input value={note} maxLength={300} onChange={e => setNote(e.target.value)} placeholder="เช่น ตัดผ้าสีดำก่อน" className={fieldClass} />
        </label>
        {error && <p role="alert" className="text-danger">{error}</p>}
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className={primaryBtn} disabled={busy || !!reason} onClick={() => void submit()}>
            <IconScissors className="size-5" />{busy ? 'กำลังออกใบ…' : `ออกใบสั่งตัด ${total > 0 ? `· ${total.toLocaleString('th-TH')} ตัว` : ''}`}
          </button>
          {onCancel && <button type="button" className={secondaryBtn} onClick={onCancel} disabled={busy}>ยกเลิก</button>}
          {reason && <span className="text-muted">{reason}</span>}
        </div>
      </Card>
      {draft && pattern && (
        <Card className="grid gap-2 p-3 sm:p-4">
          <h2 className="font-bold">ตัวอย่างใบที่จะออก <span className="font-normal text-muted">· {pattern.data.pieces.length} ชิ้น × {draft.data.sizes.length} ไซซ์ · ยังไม่ได้บันทึก</span></h2>
          <div className="rounded-xl bg-paper p-2">
            <FitWidth><CutSheet job={job} order={draft} /></FitWidth>
          </div>
        </Card>
      )}
    </div>
  )
}
