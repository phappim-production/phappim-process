import { JobStockUse } from './stock/JobStockUse'
import { productionAfterSample } from '../proto/sampleSpec.ts'
import { STOCK_ITEM_COLUMNS, loadStockKinds, useStockPulse } from './stock/useStock'
import { specFabric, toStockItem, toStockMove, usedByItem, type SpecFabric, type StockItem } from '../data/stock'
import { DELAY_REPORT_ID, QC_RECORD_ID } from './delayReport'
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { supabase } from '../lib/supabase'
import { rpc } from '../data/useFactoryData'
import { thaiError } from '../data/live'
import { confirmationPath, isSignedImage, SIGNED_ACCEPT, SIGNED_TYPES, signedExt, signedFileProblem } from '../data/confirmation'
import { INBOX_KEY, reorderOf } from '../data/confirmationDrafts'
import { openFormWindow } from '../lib/install'
import { contentKey, mockupProblem, shrinkImage, uploadMockup } from '../data/mockups'
import { signFiles, uploadFile } from '../data/files'
import { etaFromDay, missingSteps, type Substep } from '../data/stationSteps'
import { OUTSIDE_START_BLOCK, ROUTES, STATION_NAME, filmLabel, needsFilm, stationNo, thaiDay, thaiDayDiff, WORK_END, WORK_START, type Job, type StationCode, type Vendor } from '../proto/model'
import { checkPlanForm, firstStartInput, planInput, planPill } from '../proto/jobPlan'
import { Pill } from '../components/ui'
import { OutsourcePanel } from './OutsourcePanel'
import { FilePick } from '../components/FilePick'
import { relDayWord, spaced, thaiFullDate, wholeCount } from '../proto/format'
import { leadDueDate } from '../proto/leadTime'
import { requestSlot } from '../data/requestId'
import { reasonCodes, stationInfo } from '../data/lookups'
import { touchJob } from '../data/jobKey'
import { bookingDay } from '../proto/sewing'
import { canCancelJob, canCloseIssue, canOpenPage, canReportDelay, canSeeStockPrice, type EmployeeRole } from '../auth/access'
import { dangerBtn, fieldClass, okBtn, primaryBtn, secondaryBtn } from '../components/Dialog'
import { digitsOnly, numericText } from '../components/numericInput'
import { TONE } from '../components/tone'
import { IconAlert, IconAlertCircle, IconCalendar, IconCheck, IconFilm, IconFlag, IconPackage, IconPause, IconPlay, IconTruck } from '../components/icons'
import { Tr } from '../i18n/Tr'
import { useT, type Word } from '../i18n/lang'
import { QueueReasonPrompt } from './QueueReason'
import { SKIP_QUEUE_PLACEHOLDER, skipQueueHead } from './queueSkip'
import { StationPhotoPanel } from './StationPhotos'
import { photoBlock } from '../data/stationPhotos'
import { loadFormData, loadReorderData } from '../data/jobForm'
import { needsRevisionAck } from '../data/revisions'
import { LineSummaryButton, RevisionBanner, ViewConfirmation } from './Revision'
import { MaterialsCheck } from './MaterialsCheck'
import { StationEtaForm, StationEtaLine } from './StationEta'
import { CustomerSignaturePanel } from './CustomerSignature'
import { StationMaterials } from './StationMaterials'
import { fromBangkokInput, toMaterialItem, type MaterialItem, type MaterialPhoto } from '../data/materialsCheck'
import { DateInput, TimeInput } from '../components/DateTimeInput'
import { CUT_COUNT_BLOCK, canRecordCutCount, cutCountBlocks } from '../data/cutCount'
import { ClaimJobPanel, ClaimReturnState, OriginalClaims } from './claims/JobClaims'

type Reason = { code: string; grp: string; name: string }
type Lead = {
  lead_qty?: number; lead_days?: number; lead_start?: string; lead_due?: string; lead_used?: number
  lead_warn?: boolean; lead_over?: boolean; lead_reported?: boolean
}
type Detail = {
  qcPassed: number; sla: Lead; filmOrdered: boolean; pdfPath: string | null
  materials: MaterialItem[]; photos: MaterialPhoto[]; stock: StockItem[]; issued: Map<number, number>; checkOn: boolean; fabric: SpecFabric | null; steps: Substep[]; done: Map<string, unknown>; reasons: Reason[]
  developSource: { doc: string; note: string } | null
  shared: SharedMaterial[]
}
type SharedMaterial = { no: string; name: string; eta: string | null; checked_at: string | null }
type Notice = { ok: boolean; text: Word } | null
const CONFIRMATION_FORM = '/confirmation'

function SharedMaterials({ job, list, now }: { job: Job; list: SharedMaterial[]; now: Date }) {
  return [...new Set(list.map(m => m.no))].map(no => (
    <div key={no} className="grid gap-1">
      <StationMaterials now={now} job={{ ...job, materialLines: list.filter(m => m.no === no).map(m => ({ name: m.name, eta: m.eta ? new Date(m.eta) : null, checked: !!m.checked_at })) }} />
      <p className="text-muted"><Tr th="รายการนี้อยู่ในงาน {no} ที่แบ่งมาจากใบเดียวกัน" vars={{ no }} /></p>
    </div>
  ))
}

async function loadDetail(id: string, station: StationCode | undefined, phase: Job['phase'], fromDevelop: boolean): Promise<Detail> {
  if (!supabase) throw new Error('ยังไม่ได้ตั้งค่า Supabase')
  const none = Promise.resolve({ data: [], error: null })
  const listed = phase === 'materials' || phase === 'sample' || phase === 'sample_review' || phase === 'production'
  const [live, materials, photos, stock, moves, settings, spec, stations, reasons] = await Promise.all([
    supabase.from('job_live').select('visit, qc_passed, sla, dtf_film_ordered_at, confirmation_pdf_path').eq('id', id).single(),
    listed ? supabase.from('job_materials').select('id, name, checked_at, eta, stock_item_id, stock_qty, from_stock, key').eq('job_id', id).order('id') : none,
    listed ? supabase.from('job_material_photos').select('id, path').eq('job_id', id).order('id') : none,
    // พนักงานสถานี/QC ไม่เห็นงานรอผลิตอยู่แล้ว · RLS ของ stock_items กรองอีกชั้น
    phase === 'materials' ? supabase.from('stock_items').select(STOCK_ITEM_COLUMNS) : none,
    phase === 'materials' ? supabase.from('stock_moves').select('item_id, type, qty').eq('job_id', id) : none,
    phase === 'materials' ? supabase.from('production_settings').select('materials_check') : none,
    phase === 'materials' || fromDevelop ? supabase.from('jobs').select('spec').eq('id', id) : none,
    station ? stationInfo.get() : Promise.resolve([]),
    reasonCodes.get(),
    phase === 'materials' ? loadStockKinds().catch(() => []) : null,
  ])
  const failed = [live, materials, photos, stock, moves, settings, spec].find(r => r.error)
  if (failed?.error) throw new Error(failed.error.message)
  const row = live.data as { visit: number; qc_passed: number; sla: Lead | null; dtf_film_ordered_at: string | null; confirmation_pdf_path: string | null }
  // งานส่วนที่แบ่งไม่มีรายการของตัวเอง · อ่านไม่ได้ก็เปิดงานต่อได้
  const own = (materials.data ?? []) as { key: string | null }[]
  const shared = listed && phase !== 'materials' && !own.some(m => !m.key) ? await supabase.rpc('split_materials', { p_job: id }) : null
  const linked = phase !== 'materials' && (materials.data ?? []).some(m => (m as { stock_item_id: number | null }).stock_item_id !== null)
  const taken = linked ? await supabase.from('stock_moves').select('item_id, type, qty').eq('job_id', id) : moves
  if (taken.error) throw new Error(taken.error.message)
  const subs = await supabase.from('job_substeps').select('substep_key, value').eq('job_id', id).eq('visit', row.visit)
  if (subs.error) throw new Error(subs.error.message)
  return {
    qcPassed: row.qc_passed, sla: row.sla ?? {}, filmOrdered: !!row.dtf_film_ordered_at, pdfPath: row.confirmation_pdf_path,
    materials: ((materials.data ?? []) as Record<string, unknown>[]).map(toMaterialItem),
    photos: photos.data as MaterialPhoto[],
    stock: ((stock.data ?? []) as Record<string, unknown>[]).map(toStockItem),
    issued: usedByItem(((taken.data ?? []) as Record<string, unknown>[]).map(toStockMove)),
    // ไม่มีแถว = ค่าตั้งต้นของ release_job (เปิด)
    checkOn: ((settings.data ?? []) as { materials_check?: boolean }[])[0]?.materials_check !== false,
    fabric: phase === 'materials' ? specFabric(((spec.data ?? []) as { spec?: unknown }[])[0]?.spec) : null,
    developSource: fromDevelop ? developSourceOf(((spec.data ?? []) as { spec?: unknown }[])[0]?.spec) : null,
    steps: stations.find(s => s.code === station)?.substeps ?? [],
    done: new Map((subs.data as { substep_key: string; value: unknown }[]).map(s => [s.substep_key, s.value])),
    reasons: reasons.filter(r => r.active),
    shared: (shared?.data ?? []) as SharedMaterial[],
  }
}

function developSourceOf(spec: unknown): { doc: string; note: string } {
  const src = typeof spec === 'object' && spec !== null ? (spec as { develop_order?: unknown }).develop_order : null
  const rec = typeof src === 'object' && src !== null ? src as Record<string, unknown> : {}
  return { doc: typeof rec.doc_no === 'string' ? rec.doc_no : '', note: typeof rec.note === 'string' ? rec.note : '' }
}

function DevelopSource({ orderId, source, review, canOpen }: { orderId: number; source: { doc: string; note: string } | null; review: boolean; canOpen: boolean }) {
  return (
    <Section title="ตัวอย่างจากใบ R&D">
      <div className="grid gap-2">
        <p><Tr th="งานตัวอย่างภายใน ไม่มีใบยืนยันลูกค้า · ใบ R&D {doc}" vars={{ doc: source?.doc || '—' }} /></p>
        {source?.note && <p className="whitespace-pre-line rounded-xl bg-paper px-3 py-2 [overflow-wrap:anywhere]">{source.note}</p>}
        {review && <p className="font-semibold text-ok"><Tr th="ตัวอย่างเดินไลน์ครบแล้ว · ฝ่ายผลิตบันทึกผลที่ใบ R&D" /></p>}
        {canOpen && <a href={`#/develop?id=${orderId}`} className={`${secondaryBtn} justify-self-start`}><Tr th="เปิดใบ R&D" /></a>}
      </div>
    </Section>
  )
}

export function JobActions({ job: j, queueHead, role, myStations = [], version, now, refresh: reloadBoard, vendors = [], onCancelled }: {
  job: Job; queueHead?: Job; role: EmployeeRole; myStations?: StationCode[]; version: string | number; now: Date; refresh: (job?: string) => Promise<void>; vendors?: Vendor[]
  onCancelled?: (text: string) => void
}) {
  const [detail, setDetail] = useState<{ shape: string; data?: Detail; error?: string } | null>(null)
  const [notice, setNotice] = useState<Notice>(null)
  const [busy, setBusy] = useState(false)
  // ย้ายขั้น/สถานี/สถานะ = ขั้นย่อยเดิมใช้ไม่ได้ ต้องรอโหลดใหม่ · แค่ version เปลี่ยน = แสดงของเดิมไปก่อน ไม่กระพริบ
  const shape = `${j.id}/${j.phase}/${j.station ?? ''}/${j.status ?? ''}/${j.rework ? 'r' : ''}/${j.sampleRound}`

  const { id, station, phase } = j
  const fromDevelop = j.developOrderId !== undefined
  const stockPulse = useStockPulse(phase === 'materials' && canOpenPage(role, 'stock', myStations))

  useEffect(() => {
    let alive = true
    loadDetail(id, station, phase, fromDevelop).then(
      data => { if (alive) setDetail({ shape, data }) },
      // โหลดซ้ำเบื้องหลังพลาด (เน็ตกระตุก) = แสดงข้อมูลเดิมต่อ ไม่ซ่อนปุ่มทั้งแผง · รอบถัดไปโหลดใหม่เอง
      (e: unknown) => { if (alive) setDetail(prev => prev?.shape === shape && prev.data ? prev : { shape, error: thaiError(e instanceof Error ? e.message : undefined) }) },
    )
    return () => { alive = false }
  }, [shape, version, id, station, phase, stockPulse, fromDevelop])

  // คำสั่งที่ไม่ได้ส่ง p_job (รับของกลับ แนบไฟล์) ก็ต้องทำให้รายละเอียดงานนี้โหลดใหม่
  const refresh = async () => { touchJob(id); await reloadBoard(id) }

  // ฟังก์ชันส่วนใหญ่รับ p_job · check_material รับ id ของรายการวัตถุดิบแทน
  async function send(name: string, args: Record<string, unknown>, ok: Word | string, withJob = true): Promise<Sent> {
    setBusy(true)
    setNotice(null)
    const r = await rpc(name, withJob ? { p_job: j.id, ...args } : args)
    if (r.ok) await refresh()
    setBusy(false)
    setNotice(r.ok ? { ok: true, text: typeof ok === 'string' ? { th: ok } : ok } : { ok: false, text: { th: r.reason } })
    return r.ok ? 'saved' : r.unsure ? 'unsure' : 'refused'
  }
  const act = async (name: string, args: Record<string, unknown>, ok: Word | string, withJob = true) => await send(name, args, ok, withJob) === 'saved'

  const current = detail?.shape === shape ? detail : null
  const d = current?.data
  if (current?.error && !d) return <Section title="สิ่งที่ต้องทำ"><p role="alert" className="text-danger"><Tr th={current.error} /></p></Section>
  if (!d) return <Section title="สิ่งที่ต้องทำ"><p role="status" className="text-muted"><Tr th="กำลังโหลด…" /></p></Section>

  const owner = role === 'owner'
  const floor = role === 'production' || role === 'supervisor' || owner
  const admin = role === 'admin' || owner
  const materialsEditor = admin || role === 'production'
  const planEditor = role === 'production' || owner
  const st = j.station
  const canStation = !!st && (floor || (role === 'qc' && st === 'qc_pack') || (role === 'staff' && myStations.includes(st)))
  const inStation = (j.phase === 'sample' || j.phase === 'production') && !!st && j.status !== 'out'

  return (
    // แผงนี้อยู่ในรายละเอียดงานที่ตั้งตัวอักษรเล็ก แต่ข้อความหลักต้อง ≥ 16 px
    <div className="grid gap-4 text-base">
      {j.claim ? (<>
        <ClaimJobPanel job={j} role={role} myStations={myStations} />
        {d.pdfPath && <OpenPdf path={d.pdfPath} />}
      </>) : j.developOrderId !== undefined ? (
        <DevelopSource orderId={j.developOrderId} source={d.developSource} review={j.phase === 'sample_review'} canOpen={canOpenPage(role, 'develop', myStations)} />
      ) : (<>
        <ReorderLinksLine job={j} version={version} />
        {admin && j.develop && j.phase === 'done' && <ReorderJob job={j} fromSample version={version} />}
        {j.revision ? <RevisionBanner job={j} canAck={canStation && inStation} busy={busy} act={act} /> : <ViewConfirmation job={j} />}
        {(admin || floor) && <LineSummaryButton job={j} />}
        {d.pdfPath ? <OpenPdf path={d.pdfPath} /> : admin && <AttachPdf job={j} refresh={refresh} />}
        {admin && <CustomerSignaturePanel key={`signature-${j.id}`} job={j} attached={d.pdfPath} />}
        {admin && <SetMockup job={j} refresh={refresh} />}
        {admin && <ReviseConfirmation job={j} hasPdf={!!d.pdfPath} refresh={refresh} />}
        {admin && !j.develop && <ReorderJob job={j} />}
      </>)}
      {notice && <NoticeBox notice={notice} />}
      <OutsourcePanel job={j} vendors={vendors} role={role} now={now} refresh={refresh} onDone={text => setNotice({ ok: true, text: { th: text } })} />
      {j.phase === 'done' && j.claim && <ClaimReturnState job={j} canOpen={canOpenPage(role, 'claims', myStations)} />}
      {j.delivered && !j.develop && <OriginalClaims job={j} role={role} myStations={myStations} version={version} />}
      {j.phase === 'done' && j.developOrderId === undefined && canOpenPage(role, 'deliveryNote', myStations) && (
        <a href={`#/delivery-note?id=${encodeURIComponent(j.id)}`} className={`${secondaryBtn} justify-self-start`}><IconTruck className="size-5" /><Tr th="พิมพ์ใบจัดส่ง" /></a>
      )}
      {j.phase === 'done' && !j.claim && <Delivery job={j} admin={admin} busy={busy} now={now} act={act} />}
      {j.phase === 'materials' && <MaterialsCheck job={j} items={d.materials} photos={d.photos} stock={d.stock} issued={d.issued} checkOn={d.checkOn} fabric={d.fabric} admin={admin} busy={busy} now={now} act={act} />}
      <PlanPanel key={`plan-${j.id}`} job={j} canEdit={planEditor} busy={busy} now={now} act={act} />
      {(j.phase === 'sample' || j.phase === 'sample_review' || j.phase === 'production') && (
        <MaterialsCheck job={j} items={d.materials} photos={d.photos} stock={[]} issued={d.issued} checkOn={d.checkOn} admin={materialsEditor} busy={busy} now={now} act={act} />
      )}
      <SharedMaterials job={j} list={d.shared} now={now} />
      {canOpenPage(role, 'stock', myStations) && <JobStockUse jobId={j.id} version={version} prices={canSeeStockPrice(role)} />}
      {needsFilm(j) && (
        <Film job={j} ordered={d.filmOrdered} admin={admin} busy={busy} now={now}
          onOrder={eta => act('order_film', { p_eta: eta }, `บันทึกสั่ง${filmLabel(j.route)} · คาดว่าได้รับ ${thaiFullDate(eta)}`)}
          onReceive={() => act('receive_film', {}, `บันทึกได้รับ${spaced(filmLabel(j.route))}แล้ว · เริ่มรีดฟิล์มได้`)} />
      )}
      {j.phase === 'sample_review' && j.developOrderId === undefined && (
        <SampleResult job={j} admin={admin} busy={busy}
          onSave={(pass, note, day) => act('record_sample_result', { p_pass: pass, p_note: note || null, p_customer_confirmed_at: day || null },
            pass ? (j.develop ? 'ตัวอย่างผ่าน · งาน Develop เสร็จแล้ว (ไม่ผลิตจริง) · บันทึกจัดส่งเมื่อส่งตัวอย่างให้ลูกค้า' : j.sample?.inOrder ? `ตัวอย่างผ่าน · นับตัวอย่าง ${Math.min(j.sample.qty, j.qty)} ${j.unit} เป็นผ่าน QC · ผลิตจริงอีก ${productionAfterSample(j.qty, j.sample).toLocaleString('th-TH')} ${j.unit}` : 'ตัวอย่างผ่าน · งานไปผลิตจริงที่สถานีแรก') : `ตัวอย่างไม่ผ่าน · ขึ้นตัวอย่างรอบ ${j.sampleRound + 1}`)} />
      )}
      {j.countAfterCut && <CutCount key={`count-${j.id}`} job={j} canRecord={canRecordCutCount(j, role, myStations)} busy={busy} act={act} />}
      {j.phase !== 'done' && <LeadPanel lead={d.sla} canReport={canReportDelay(role, canStation && inStation)} reasons={d.reasons} busy={busy} now={now} act={act} />}
      {inStation && st === 'sew' && (<>
        <Section title="เย็บงาน"><p className="text-muted"><Tr th="เริ่มเย็บ จัดการจักร และเย็บเสร็จ กดที่แท็บ จักรเย็บ" /></p>
          {j.status === 'doing' && j.photos && (
            <div className="mt-3">
              <StationPhotoPanel job={j} gate={j.photos} canSend={canStation} now={now}
                send={async (fn, args) => (await act(fn, args, fn === 'submit_first_piece' ? 'ส่งรูปชิ้นแรกแล้ว · รอแอดมินอนุมัติ' : 'ส่งรูปงานเสร็จแล้ว'))
                  ? { ok: true } : { ok: false, reason: '' }} />
            </div>
          )}
        </Section>
      </>)}
      {inStation && st !== 'sew' && (
        <Station key={`station-${j.id}`} job={j} queueHead={queueHead} detail={d} canPress={canStation} canResume={canCloseIssue(role, st)} role={role} busy={busy} now={now} act={act} send={send} />
      )}
      {canCancelJob(role) && j.phase !== 'done' && <CancelJob job={j} busy={busy} act={act} onCancelled={onCancelled} />}
      {!d.pdfPath && !admin && !j.claim && <p className="text-muted"><Tr th="ยังไม่มีใบยืนยันที่ลูกค้าเซ็น (แอดมินแนบทีหลัง)" /></p>}
    </div>
  )
}

// ข้อความอยู่บนสุดของแผง ปุ่มที่กดอาจอยู่ล่างจอ · error ต้องเลื่อนให้เห็นทั้งกล่อง (ลิ้นชักเว้นที่ให้หัวที่ติดด้านบนแล้ว)
function NoticeBox({ notice }: { notice: NonNullable<Notice> }) {
  const box = useRef<HTMLParagraphElement>(null)
  useEffect(() => { if (!notice.ok) box.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }) }, [notice])
  return (
    <p ref={box} role={notice.ok ? 'status' : 'alert'}
      className={`rounded-xl px-3 py-2 font-medium ${notice.ok ? 'bg-ok-soft text-ok' : 'bg-danger-soft text-danger'}`}>
      <Tr th={notice.text.th} vars={notice.text.vars} />
    </p>
  )
}

// ส่งงานเข้าได้ก่อนลูกค้าเซ็น แล้วแนบใบที่เซ็น (PDF หรือรูป) ทีหลัง
function AttachPdf({ job, refresh, replace = false }: { job: Job; refresh: () => Promise<void>; replace?: boolean }) {
  const [file, setFile] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [replaced, setReplaced] = useState(false)
  const problem = signedFileProblem(file)
  async function attach() {
    const ext = file && signedExt(file)
    if (!file || problem || !ext) return
    setBusy(true)
    setError('')
    setReplaced(false)
    const path = confirmationPath(job.no, await contentKey(file), ext)
    const up = await uploadFile('confirmations', path, file, SIGNED_TYPES[ext])
    if (!up.ok) { setBusy(false); setError(up.reason); return }
    const r = await rpc('attach_confirmation_pdf', { p_job: job.id, p_path: path })
    setBusy(false)
    if (!r.ok) { setError(r.reason); return }
    setFile(null)
    if (replace) setReplaced(true)
    await refresh()
  }
  const verb = replace ? 'เปลี่ยนเป็นใบใหม่' : 'แนบใบยืนยันที่ลูกค้าเซ็น'
  const pick = (
    <>
      <FilePick accept={SIGNED_ACCEPT} label={replace ? 'เลือกใบแก้ไขที่ลูกค้าเซ็นแล้ว (PDF หรือรูป)' : 'เลือกใบยืนยันที่ลูกค้าเซ็น (PDF หรือรูป)'} chosen={file?.name ?? ''}
        onPick={f => { setFile(f ?? null); setError('') }} />
      {file && problem && <p role="alert" className="text-danger">{problem}</p>}
      <button type="button" className={replace ? secondaryBtn : primaryBtn} disabled={!file || !!problem || busy} onClick={() => void attach()}>
        {busy ? 'กำลังแนบใบยืนยัน…' : file ? verb : `${verb} (เลือกไฟล์ก่อน)`}
      </button>
    </>
  )
  if (replace) return (
    <div className="grid gap-2">
      {pick}
      {replaced && <p role="status" className="rounded-xl bg-ok-soft px-3 py-2 font-medium text-ok">เปลี่ยนใบยืนยันที่ลูกค้าเซ็นแล้ว · ปุ่มเปิดใบด้านบนเปิดใบใหม่</p>}
      {error && <p role="alert" className="text-danger">{error}</p>}
    </div>
  )
  return (
    <div className="grid gap-2 rounded-xl border border-warn/30 bg-warn-soft p-3">
      <p className="font-medium text-warn">ยังไม่มีใบยืนยันที่ลูกค้าเซ็น · แนบ PDF หรือรูปถ่าย/สแกนใบที่เซ็นได้</p>
      {pick}
      {error && <p role="alert" className="text-danger">{error}</p>}
    </div>
  )
}

function SetMockup({ job, refresh }: { job: Job; refresh: () => Promise<void> }) {
  const [file, setFile] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const problem = file ? mockupProblem(file) : null
  const has = !!job.mockup
  async function save() {
    if (!file || problem) return
    setBusy(true)
    setMsg(null)
    const up = await uploadMockup(job.no, await shrinkImage(file))
    if (!up.ok) { setBusy(false); setMsg({ ok: false, text: up.reason }); return }
    const r = await rpc('set_job_mockup', { p_job: job.id, p_path: up.path })
    setBusy(false)
    if (!r.ok) { setMsg({ ok: false, text: r.reason }); return }
    setFile(null)
    setMsg({ ok: true, text: has ? 'เปลี่ยนรูปม็อคอัพแล้ว' : 'เพิ่มรูปม็อคอัพแล้ว' })
    await refresh()
  }
  return (
    <div className={`grid gap-2 rounded-xl border p-3 ${has ? 'border-line' : 'border-warn/30 bg-warn-soft'}`}>
      {!has && <p className="font-medium text-warn">งานนี้ยังไม่มีรูปม็อคอัพ · คนหน้างานจำงานจากรูป ให้เพิ่มรูป</p>}
      <FilePick accept="image/jpeg,image/png,image/webp" label={has ? 'เลือกรูปม็อคอัพใหม่' : 'เลือกรูปม็อคอัพ'} chosen={file?.name ?? ''}
        onPick={f => { setFile(f ?? null); setMsg(null) }} />
      {problem && <p role="alert" className="text-danger">{problem}</p>}
      {file && !problem && (
        <button type="button" className={has ? secondaryBtn : primaryBtn} disabled={busy} onClick={() => void save()}>
          {busy ? 'กำลังบันทึกรูป…' : has ? 'เปลี่ยนเป็นรูปนี้' : 'บันทึกรูปม็อคอัพ'}
        </button>
      )}
      {msg && <p role={msg.ok ? 'status' : 'alert'} className={msg.ok ? 'font-medium text-ok' : 'text-danger'}>{msg.text}</p>}
    </div>
  )
}

function ReviseConfirmation({ job, hasPdf, refresh }: { job: Job; hasPdf: boolean; refresh: () => Promise<void> }) {
  return (
    <details className="rounded-xl border border-line p-3">
      <summary className="min-h-12 cursor-pointer content-center font-medium">ส่งออก PDF ใบยืนยันอีกครั้ง / แก้ใบ (เช่น เปลี่ยนที่อยู่จัดส่ง)</summary>
      <ol className="mt-2 grid list-decimal gap-3 pl-5">
        <li className="grid gap-1">
          <span>พิมพ์ซ้ำ: เปิดใบในฟอร์มแล้วกด "ส่งออก PDF" · ลูกค้าขอแก้: แก้ในฟอร์ม ใส่ "แก้ไขครั้งที่" กด "บันทึกการแก้เข้างาน" (สเปกในระบบเปลี่ยนตาม + แจ้งทุกฝ่าย) แล้ว "ส่งออก PDF" ให้ลูกค้าเซ็น</span>
          <OpenInForm job={job} />
        </li>
        {hasPdf && (
          <li className="grid gap-1">
            <span>ได้ใบที่ลูกค้าเซ็นแล้ว แนบแทนใบเดิม เป็น PDF หรือรูป (ประวัติงานบันทึกว่าเปลี่ยนใบ)</span>
            <AttachPdf job={job} refresh={refresh} replace />
          </li>
        )}
      </ol>
    </details>
  )
}

// งาน Develop จบที่ตัวอย่าง · ลูกค้าจะผลิตจริงต้องเป็นงานใหม่ (ชิ้นตัวอย่างไม่นับในจำนวนผลิต)
function ReorderJob({ job, fromSample = false, version = 0 }: { job: Job; fromSample?: boolean; version?: string | number }) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const opened = useOpenedFromSample(fromSample ? job.id : null, version)
  const already = opened ? opened.jobs.length + opened.drafts.length > 0 : false
  async function open() {
    setError('')
    // เปิดหน้าต่างก่อนรอข้อมูล ไม่อย่างนั้นเบราว์เซอร์บนมือถือจะบล็อกป๊อปอัป
    const win = openFormWindow()
    setBusy(true)
    const r = await loadReorderData(job.id)
    setBusy(false)
    if (!r.ok) { win?.close(); setError(r.reason); return }
    try { window.localStorage.setItem(INBOX_KEY, JSON.stringify(r.data)) } catch {
      win?.close()
      setError(`เปิดในฟอร์มไม่ได้ (พื้นที่เบราว์เซอร์เต็มเพราะรูปม็อคอัพ) · เปิดฟอร์มใบยืนยัน กด "ล้างฟอร์ม" (ใบที่บันทึกเข้าระบบแล้วไม่หาย) แล้วกด "${fromSample ? 'เปิดใบยืนยันผลิตจริงจากตัวอย่างนี้' : 'สั่งซ้ำจากใบนี้'}" อีกครั้ง`)
      return
    }
    if (win) win.location.href = CONFIRMATION_FORM
    else window.location.href = CONFIRMATION_FORM
  }
  if (fromSample) return (
    <div className="grid gap-2 rounded-xl border border-ok/30 bg-ok-soft p-3">
      <p className="font-semibold text-ok">ตัวอย่างผ่านแล้ว · ลูกค้าจะผลิตจริงต่อ?</p>
      {opened?.error && <p role="alert" className="text-danger">ตรวจไม่ได้ว่าเปิดใบยืนยันผลิตจริงจากตัวอย่างนี้ไปแล้วหรือยัง · ดูรายการใบยืนยันในหน้ารับงานก่อนเปิดใบใหม่</p>}
      {already && (
        <p role="status" className="rounded-xl bg-paper px-3 py-2 font-medium">
          เปิดใบยืนยันผลิตจริงจากตัวอย่างนี้แล้ว · ไม่ต้องเปิดซ้ำ{opened?.drafts.length ? ` · ใบที่ยังไม่ส่งงานเข้า: ${opened.drafts.join(', ')} (อยู่ในรายการใบยืนยันของหน้ารับงาน)` : ''}
        </p>
      )}
      <p>เปิดใบยืนยันผลิตจริงในฟอร์มจากสเปกและรูปม็อคอัพของตัวอย่างนี้ (ไม่ขึ้นตัวอย่างอีก) · ใส่เลขที่ใบใหม่ จำนวนผลิตจริง และกำหนดส่ง แล้วกด &quot;บันทึกเข้าระบบ&quot; → รับงานใหม่ (เลือกเส้นทางเดิมไว้ให้ เปลี่ยนได้)</p>
      <button type="button" className={secondaryBtn} disabled={busy} onClick={() => void open()}>
        {busy ? 'กำลังเตรียมใบยืนยันผลิตจริง…' : already ? 'เปิดใบยืนยันผลิตจริงอีกใบ (ลูกค้าสั่งเพิ่ม)' : 'เปิดใบยืนยันผลิตจริงจากตัวอย่างนี้'}
      </button>
      <p className="text-sm text-muted">ชิ้นตัวอย่างไม่นับในจำนวนผลิตจริง · งานใหม่เริ่มจากรอผลิต · เวลาผลิตนับใหม่ · งานตัวอย่างนี้ไม่เปลี่ยน</p>
      {error && <p role="alert" className="text-danger">{error}</p>}
    </div>
  )
  return (
    <details className="rounded-xl border border-line p-3">
      <summary className="min-h-12 cursor-pointer content-center font-medium">สั่งซ้ำ (ลูกค้าสั่งงานเดิมอีกครั้ง)</summary>
      <div className="mt-2 grid gap-2">
        <p>เปิดใบใหม่ในฟอร์มโดยใช้สเปกและรูปม็อคอัพของงานนี้ · ใส่เลขที่ใบใหม่ จำนวน และกำหนดส่ง แล้วกด &quot;บันทึกเข้าระบบ&quot; → รับงานใหม่ (เลือกเส้นทางเดิมไว้ให้ เปลี่ยนได้)</p>
        <button type="button" className={secondaryBtn} disabled={busy} onClick={() => void open()}>
          {busy ? 'กำลังเตรียมใบสั่งซ้ำ…' : 'สั่งซ้ำจากใบนี้'}
        </button>
        <p className="text-sm text-muted">งานใหม่เริ่มจากรอผลิตและเดินทุกสถานีตามเส้นทางที่เลือก · เวลาผลิตนับใหม่ · งานนี้ไม่เปลี่ยน</p>
        {error && <p role="alert" className="text-danger">{error}</p>}
      </div>
    </details>
  )
}

// กลับมาจากแท็บฟอร์มแล้วต้องเห็นใบที่เพิ่งบันทึก · ข้อมูลนี้ไม่มี realtime จึงโหลดใหม่เมื่อหน้ากลับมาแสดง
function useShownAgainTick(): number {
  const [tick, setTick] = useState(0)
  useEffect(() => {
    const again = () => { if (document.visibilityState === 'visible') setTick(n => n + 1) }
    window.addEventListener('focus', again)
    document.addEventListener('visibilitychange', again)
    return () => { window.removeEventListener('focus', again); document.removeEventListener('visibilitychange', again) }
  }, [])
  return tick
}

type Opened = { jobs: string[]; drafts: string[]; error: boolean }

// ใบยืนยันผลิตจริงที่เปิดจากตัวอย่างนี้แล้ว ทั้งที่รับงานแล้วและที่ยังเป็นใบร่าง · กันแอดมิน 2 คนเปิดใบซ้ำ
function useOpenedFromSample(jobId: string | null, version: string | number): Opened | null {
  const [state, setState] = useState<{ jobId: string; opened: Opened } | null>(null)
  const tick = useShownAgainTick()
  useEffect(() => {
    let alive = true
    if (!jobId || !supabase) return
    void Promise.all([
      supabase.from('jobs').select('confirmation_no').eq('spec->reorder->>id', jobId).neq('phase', 'cancelled').limit(20),
      supabase.from('confirmation_drafts').select('confirmation_no').eq('status', 'draft').eq('data->reorder->>id', jobId).limit(20),
    ]).then(([jobs, drafts]) => {
      const nos = (r: { data: unknown }) => [...new Set(((r.data ?? []) as { confirmation_no: string }[]).map(x => x.confirmation_no))]
      if (alive) setState({ jobId, opened: { jobs: nos(jobs), drafts: nos(drafts), error: !!(jobs.error || drafts.error) } })
    })
    return () => { alive = false }
  }, [jobId, version, tick])
  return state && state.jobId === jobId ? state.opened : null
}

type ReorderLinks = { from: { no: string; id: string | null; develop: boolean } | null; again: { no: string; id: string }[] }

// งานสั่งซ้ำอ้างงานเดิมด้วยเลขที่ใบในสเปก · ให้หน้างานเปิดดูรูปจากสถานีและปัญหาของรอบก่อนได้
function ReorderLinksLine({ job, version }: { job: Job; version: string | number }) {
  const [state, setState] = useState<{ jobId: string; links: ReorderLinks } | null>(null)
  const tick = useShownAgainTick()
  useEffect(() => {
    let alive = true
    void (async () => {
      if (!supabase) return
      const [self, again] = await Promise.all([
        supabase.from('jobs').select('spec->reorder').eq('id', job.id).maybeSingle(),
        supabase.from('jobs').select('id, confirmation_no').eq('spec->reorder->>id', job.id).neq('phase', 'cancelled').order('created_at').limit(20),
      ])
      const from = reorderOf({ reorder: (self.data as { reorder?: unknown } | null)?.reorder })
      // อ้างด้วย id ไม่ใช่เลขที่ใบ เพราะเลขของงานที่ยกเลิกถูกนำไปใช้กับงานอื่นได้ (งานเดิมเปลี่ยนเป็น "(ยกเลิก)")
      let fromLink: ReorderLinks['from'] = null
      if (from?.id) {
        const r = await supabase.from('jobs').select('id, confirmation_no').eq('id', from.id).maybeSingle()
        const row = r.data as { id: string; confirmation_no: string } | null
        fromLink = row ? { no: row.confirmation_no, id: row.id, develop: from.develop } : { no: from.no, id: null, develop: from.develop }
      } else if (from) fromLink = { no: from.no, id: null, develop: from.develop }
      const rows = (again.data ?? []) as { id: string; confirmation_no: string }[]
      if (alive) setState({ jobId: job.id, links: { from: fromLink, again: rows.map(r => ({ no: r.confirmation_no, id: r.id })) } })
    })()
    return () => { alive = false }
  }, [job.id, version, tick])
  const links = state && state.jobId === job.id ? state.links : null
  if (!links || (!links.from && !links.again.length)) return null
  const link = (no: string, id: string | null) => id
    ? <a key={id} href={`#/board?job=${encodeURIComponent(id)}`} className="font-bold text-brand underline">{no}</a>
    : <b key={no}>{no}</b>
  return (
    <p className="rounded-xl bg-info-soft px-3 py-2 text-info">
      {links.from && <span><Tr th={links.from.develop && !job.develop ? 'ผลิตจริงจากตัวอย่าง' : 'สั่งซ้ำจากงาน'} /> {link(links.from.no, links.from.id)}</span>}
      {links.from && links.again.length > 0 && ' · '}
      {links.again.length > 0 && <span><Tr th={job.develop && job.phase === 'done' ? 'เปิดใบยืนยันผลิตจริงแล้ว' : 'ลูกค้าสั่งซ้ำแล้ว'} /> {links.again.map((a, i) => <span key={a.id}>{i ? ', ' : ''}{link(a.no, a.id)}</span>)}</span>}
    </p>
  )
}

function OpenInForm({ job }: { job: Job }) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function open() {
    setError('')
    // เปิดหน้าต่างก่อนรอข้อมูล ไม่อย่างนั้นเบราว์เซอร์บนมือถือจะบล็อกป๊อปอัป
    const win = openFormWindow()
    setBusy(true)
    const r = await loadFormData(job.id)
    setBusy(false)
    if (!r.ok) { win?.close(); setError(r.reason); return }
    try { window.localStorage.setItem(INBOX_KEY, JSON.stringify(r.data)) } catch { win?.close(); setError('เปิดในฟอร์มไม่ได้ (พื้นที่เบราว์เซอร์เต็ม)'); return }
    if (win) win.location.href = CONFIRMATION_FORM
    else window.location.href = CONFIRMATION_FORM
  }
  return (
    <div className="grid gap-1">
      <button type="button" className={secondaryBtn} disabled={busy} onClick={() => void open()}>
        {busy ? 'กำลังเปิดใบยืนยัน…' : 'เปิดใบยืนยันในฟอร์ม'}
      </button>
      <p className="text-sm text-muted">เปลี่ยนสินค้าหรือการขึ้นตัวอย่างในใบแก้ไม่ได้ (ให้ผู้บริหารยกเลิกงาน แล้วรับใบใหม่)</p>
      {error && <p role="alert" className="text-danger">{error}</p>}
    </div>
  )
}

// ลิงก์มีอายุ 5 นาที เพราะไฟล์ไม่เปิดสาธารณะ
function OpenPdf({ path }: { path: string }) {
  const image = isSignedImage(path)
  const [error, setError] = useState('')
  const [link, setLink] = useState('')
  async function open() {
    setError('')
    setLink('')
    // เปิดหน้าต่างก่อนรอลิงก์ ไม่อย่างนั้นเบราว์เซอร์บนมือถือจะบล็อกป๊อปอัป
    const win = window.open('', '_blank')
    const r = await signFiles('confirmations', [path], 300)
    const url = r.ok ? r.urls.get(path) : undefined
    if (!url) {
      win?.close()
      setError(r.ok ? (image ? 'เปิดรูปใบยืนยันนี้ไม่ได้ (ไม่มีสิทธิ์ หรือไฟล์หาย) แจ้งแอดมินให้แนบใหม่' : 'เปิด PDF นี้ไม่ได้ (ไม่มีสิทธิ์ หรือไฟล์หาย) แจ้งแอดมินให้แนบใหม่') : r.reason)
      return
    }
    if (win) win.location.href = url
    // บางเครื่อง (แอปที่ติดตั้ง / เบราว์เซอร์ในแอปอื่น) เปิดแท็บใหม่ไม่ขึ้นเงียบๆ จึงแสดงลิงก์ให้กดเองเสมอ
    setLink(url)
  }
  return (
    <div className="grid gap-1">
      <button type="button" className={secondaryBtn} onClick={() => void open()}><Tr th={image ? 'เปิดรูปใบยืนยันที่ลูกค้าเซ็น' : 'เปิด PDF ใบยืนยัน'} /></button>
      {link && (
        <a href={link} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-12 items-center font-medium text-brand underline">
          <Tr th="ถ้าไฟล์ไม่เปิดขึ้นมา กดที่นี่ (ลิงก์ใช้ได้ 5 นาที)" />
        </a>
      )}
      {error && <p role="alert" className="text-danger"><Tr th={error} /></p>}
    </div>
  )
}

function Section({ title, icon, children, tone, id }: { title: string | Word; icon?: ReactNode; children: ReactNode; tone?: 'danger' | 'warn'; id?: string }) {
  const head = typeof title === 'string' ? { th: title } : title
  const border = tone === 'danger' ? 'border-danger/40' : tone === 'warn' ? 'border-warn/40' : 'border-line'
  return (
    <section id={id} className={`scroll-mt-52 rounded-2xl border bg-card p-4 shadow-card ${border}`}>
      <h3 className="mb-3 flex items-center gap-2 font-semibold">{icon}<span><Tr inline th={head.th} vars={head.vars} /></span></h3>
      {children}
    </section>
  )
}

function Film({ job: j, ordered, admin, busy, now, onOrder, onReceive }: {
  job: Job; ordered: boolean; admin: boolean; busy: boolean; now: Date
  onOrder: (eta: string) => Promise<boolean>; onReceive: () => Promise<boolean>
}) {
  const [eta, setEta] = useState(j.film ? bookingDay(j.film.eta) : '')
  const late = j.film && bookingDay(j.film.eta) < bookingDay(now)
  const label = filmLabel(j.route)
  const t = useT()
  return (
    <Section title={label} icon={<IconFilm className="size-5" />} tone={late ? 'danger' : 'warn'}>
      <p className={late ? 'font-medium text-danger' : 'text-muted'}>
        {!ordered ? t('ยังไม่ได้สั่ง{film}', { film: { th: label } })
          : t(late ? 'สั่งแล้ว · คาดว่าได้รับ {at} (เลยกำหนดแล้ว)' : 'สั่งแล้ว · คาดว่าได้รับ {at}', { at: j.film ? { at: j.film.eta } : '-' })}
        {' · '}{t('สถานีรีดฟิล์มเริ่มไม่ได้จนกว่าจะได้รับ{film}', { film: { th: label } })}
      </p>
      {admin ? (
        <div className="mt-3 grid gap-2 sm:grid-cols-[1fr_auto]">
          <label className="grid gap-1 font-medium">วันคาดว่าได้รับ
            <DateInput label="วันคาดว่าได้รับ" value={eta} onChange={setEta} />
          </label>
          <button type="button" disabled={busy || !eta} title={!eta ? 'ใส่วันคาดว่าได้รับก่อน' : undefined} className={`${secondaryBtn} self-end`} onClick={() => void onOrder(eta)}>
            {ordered ? 'เลื่อนวันได้รับ' : `บันทึกสั่ง${label}`}
          </button>
          {ordered && (
            <button type="button" disabled={busy} className={`${okBtn} sm:col-span-2`} onClick={() => void onReceive()}>
              <IconCheck className="size-5" />ได้รับ{spaced(label)}แล้ว
            </button>
          )}
        </div>
      ) : <p className="mt-2 text-sm text-muted">{t('แอดมินเป็นคนบันทึกสั่งและรับ{film}', { film: { th: label } })}</p>}
    </Section>
  )
}

function Delivery({ job: j, admin, busy, now, act }: { job: Job; admin: boolean; busy: boolean; now: Date; act: Act }) {
  const [note, setNote] = useState('')
  const [reason, setReason] = useState('')
  const [confirm, setConfirm] = useState<'send' | 'undo' | null>(null)
  if (j.delivered) {
    const time = j.delivered.at.toLocaleTimeString('th-TH', { timeZone: 'Asia/Bangkok', hour: '2-digit', minute: '2-digit' })
    return (
      <Section title="จัดส่งให้ลูกค้าแล้ว" icon={<IconPackage className="size-5" />}>
        <p className="font-medium text-ok"><Tr th="จัดส่งแล้ว {day} {time} น." vars={{ day: relDayWord(j.delivered.at, now), time }} />{j.delivered.note && ` · ${j.delivered.note}`}</p>
        {admin && (confirm === 'undo' ? (
          <div className="mt-3 grid gap-2">
            <label className="grid gap-1 font-medium">เหตุผลที่ยกเลิก
              <input value={reason} onChange={e => setReason(e.target.value)} className={fieldClass} placeholder="เช่น กดผิดงาน ลูกค้ายังไม่ได้รับ" />
            </label>
            <Confirm text="ยกเลิกการบันทึกจัดส่ง? งานจะกลับเป็นรอจัดส่ง" busy={busy} danger
              onYes={async () => { if (!reason.trim()) return; if (await act('undo_delivery', { p_reason: reason.trim() }, 'ยกเลิกการบันทึกจัดส่งแล้ว · งานกลับเป็นรอจัดส่ง')) { setConfirm(null); setReason('') } }}
              onNo={() => setConfirm(null)} />
            {!reason.trim() && <p className="text-sm text-warn">ใส่เหตุผลก่อนกดยืนยัน</p>}
          </div>
        ) : <button type="button" disabled={busy} className={`${secondaryBtn} mt-3`} onClick={() => setConfirm('undo')}>บันทึกผิด · ยกเลิกการจัดส่ง</button>)}
      </Section>
    )
  }
  if (!admin) return <Section title="รอจัดส่ง" icon={<IconPackage className="size-5" />}><p className="text-muted"><Tr th="งานเสร็จแล้ว · แอดมินเป็นคนบันทึกเมื่อส่งให้ลูกค้า" /></p></Section>
  return (
    <Section title="จัดส่งให้ลูกค้า" icon={<IconPackage className="size-5" />} tone="warn">
      <div className="grid gap-3">
        <label className="grid gap-1 font-medium">เลขพัสดุ / ผู้รับ / วิธีส่ง (ถ้ามี)
          <input value={note} onChange={e => setNote(e.target.value)} className={fieldClass} placeholder="เช่น Kerry KEX123456 · ลูกค้ามารับเอง" />
        </label>
        {confirm === 'send'
          ? <Confirm text={`ยืนยันว่า ${j.no} ส่งให้ลูกค้าแล้ว?`} busy={busy}
              onYes={async () => { if (await act('mark_delivered', { p_note: note.trim() || null }, `บันทึกจัดส่ง ${j.no} แล้ว`)) { setConfirm(null); setNote('') } }}
              onNo={() => setConfirm(null)} />
          : <button type="button" disabled={busy} className={okBtn} onClick={() => setConfirm('send')}><IconCheck className="size-5" />จัดส่งให้ลูกค้าแล้ว</button>}
      </div>
    </Section>
  )
}

function CancelJob({ job: j, busy, act, onCancelled }: { job: Job; busy: boolean; act: Act; onCancelled?: (text: string) => void }) {
  const [open, setOpen] = useState(false)
  const [reason, setReason] = useState('')
  if (j.status === 'out') {
    return (
      <Section title="ยกเลิกงาน">
        <button type="button" disabled className={secondaryBtn}>ยกเลิกงานนี้</button>
        <p className="mt-2 text-sm text-muted">งานอยู่ที่บริษัทภายนอก ให้แอดมินกด "รับของกลับ" ก่อน แล้วค่อยยกเลิก</p>
      </Section>
    )
  }
  return (
    <Section title="ยกเลิกงาน" tone={open ? 'danger' : undefined}>
      {open ? (
        <div className="grid gap-2">
          <label className="grid gap-1 font-medium">เหตุผลที่ยกเลิก
            <input value={reason} onChange={e => setReason(e.target.value)} className={fieldClass} placeholder="เช่น ลูกค้ายกเลิกออเดอร์ ไม่จ่ายมัดจำ" />
          </label>
          <Confirm text={`ยกเลิกงาน ${j.no} (${j.customer})? ทุกสถานีจะหยุดทำ งานหายจากบอร์ด และย้อนกลับไม่ได้`} busy={busy} danger
            yesLabel="ยืนยันยกเลิกงาน" noLabel="ไม่ยกเลิก กลับ"
            onYes={async () => {
              if (!reason.trim()) return
              const done = `ยกเลิกงาน ${j.no} (${j.customer}) แล้ว · แจ้งทุกฝ่ายในกล่องจดหมาย`
              if (await act('cancel_job', { p_reason: reason.trim() }, done)) { setOpen(false); setReason(''); onCancelled?.(done) }
            }}
            onNo={() => { setOpen(false); setReason('') }} />
          {!reason.trim() && <p className="text-sm text-warn">ใส่เหตุผลก่อนกดยืนยัน</p>}
        </div>
      ) : (<>
        <button type="button" disabled={busy} className={secondaryBtn} onClick={() => setOpen(true)}>ยกเลิกงานนี้</button>
        <p className="mt-2 text-sm text-muted">ใช้เมื่อลูกค้ายกเลิกออเดอร์ · เฉพาะผู้บริหาร · คืนจักรและปิดปัญหาที่ค้างให้อัตโนมัติ</p>
      </>)}
    </Section>
  )
}

function SampleResult({ job: j, admin, busy, onSave }: {
  job: Job; admin: boolean; busy: boolean; onSave: (pass: boolean, note: string, day: string) => Promise<boolean>
}) {
  const [note, setNote] = useState('')
  const [day, setDay] = useState('')
  const [confirm, setConfirm] = useState<boolean | null>(null)
  const sample = j.develop ? null : j.sample
  if (!admin) return <Section title={{ th: 'รอผลตัวอย่าง (รอบ {n})', vars: { n: j.sampleRound } }}><p className="text-muted"><Tr th="แอดมินบันทึกผลหลังลูกค้ายืนยัน" /></p></Section>
  return (
    <Section title={`บันทึกผลตัวอย่าง (รอบ ${j.sampleRound})`}>
      <div className="grid gap-3">
        {sample && (
          <div className={`rounded-xl px-3 py-2 ${sample.inOrder ? 'bg-info-soft text-info' : 'bg-paper text-muted'}`}>
            <p className="font-semibold">ตัวอย่าง {sample.qty.toLocaleString('th-TH')} {j.unit} · {sample.inOrder
              ? `หักจากออร์เดอร์ · ผ่านแล้วผลิตจริงอีก ${productionAfterSample(j.qty, sample).toLocaleString('th-TH')} ${j.unit} (QC นับตัวอย่าง ${Math.min(sample.qty, j.qty).toLocaleString('th-TH')} ${j.unit} เป็นผ่านแล้ว)`
              : `แยกจากออร์เดอร์ · ผ่านแล้วผลิตจริงครบ ${j.qty.toLocaleString('th-TH')} ${j.unit}`}</p>
            {sample.note && <p className="mt-1 text-ink">หมายเหตุตัวอย่าง: {sample.note}</p>}
          </div>
        )}
        <label className="grid gap-1 font-medium">วันที่ลูกค้ายืนยัน
          <DateInput label="วันที่ลูกค้ายืนยัน" value={day} onChange={setDay} />
        </label>
        <label className="grid gap-1 font-medium">หมายเหตุ / สิ่งที่ต้องแก้ (ไม่ผ่านต้องกรอก)
          <textarea rows={2} value={note} onChange={e => setNote(e.target.value)} className="w-full rounded-xl border border-line px-3 py-2" />
        </label>
        {confirm === null ? (
          <div className="grid gap-2 sm:grid-cols-2">
            <button type="button" disabled={busy} className={okBtn} onClick={() => setConfirm(true)}><IconCheck className="size-5" />ตัวอย่างผ่าน</button>
            <button type="button" disabled={busy || !note.trim()} title={note.trim() ? undefined : 'กรอกสิ่งที่ต้องแก้ก่อน'} className={dangerBtn} onClick={() => setConfirm(false)}>
              {note.trim() ? 'ไม่ผ่าน · ขึ้นตัวอย่างใหม่' : 'ไม่ผ่าน (กรอกสิ่งที่ต้องแก้ก่อน)'}
            </button>
          </div>
        ) : (
          <Confirm text={confirm ? (j.develop ? 'ยืนยันตัวอย่างผ่าน? งาน Develop จะจบ (เสร็จ · รอส่ง) · ถ้าลูกค้าจะผลิตจริง กด "เปิดใบยืนยันผลิตจริงจากตัวอย่างนี้" ที่ขึ้นหลังบันทึก' : sample?.inOrder ? `ยืนยันตัวอย่างผ่าน? ตัวอย่าง ${sample.qty} ${j.unit} นับเป็นผ่าน QC · งานไปผลิตจริงอีก ${productionAfterSample(j.qty, sample).toLocaleString('th-TH')} ${j.unit}` : 'ยืนยันตัวอย่างผ่าน? งานจะไปผลิตจริงทั้งก้อน') : `ยืนยันไม่ผ่าน? งานจะกลับไปขึ้นตัวอย่างรอบ ${j.sampleRound + 1}`}
            busy={busy} danger={!confirm} onYes={async () => { if (await onSave(confirm, note.trim(), day)) setConfirm(null) }} onNo={() => setConfirm(null)} />
        )}
      </div>
    </Section>
  )
}

function Confirm({ text, busy, danger, yesLabel = 'ยืนยัน', noLabel = 'ยกเลิก', onYes, onNo }: {
  text: string | Word; busy: boolean; danger?: boolean; yesLabel?: string; noLabel?: string; onYes: () => void; onNo: () => void
}) {
  return (
    <div className="grid gap-2 rounded-xl bg-paper p-3">
      <p className="font-semibold">{typeof text === 'string' ? <Tr th={text} /> : <Tr th={text.th} vars={text.vars} />}</p>
      <div className="grid gap-2 sm:grid-cols-2">
        <button type="button" disabled={busy} className={danger ? dangerBtn : okBtn} onClick={onYes}>{busy ? <Tr th="กำลังบันทึก…" /> : <Tr th={yesLabel} />}</button>
        <button type="button" disabled={busy} className={secondaryBtn} onClick={onNo}><Tr th={noLabel} /></button>
      </div>
    </div>
  )
}

type Act = (name: string, args: Record<string, unknown>, ok: Word | string) => Promise<boolean>
type Sent = 'saved' | 'refused' | 'unsure'
type Send = (name: string, args: Record<string, unknown>, ok: Word | string) => Promise<Sent>

function Station({ job: j, queueHead, detail: d, canPress, canResume, role, busy, now, act, send }: {
  job: Job; queueHead?: Job; detail: Detail; canPress: boolean; canResume: boolean; role: EmployeeRole; busy: boolean; now: Date; act: Act; send: Send
}) {
  const st = j.station!
  const t = useT()
  const [confirmFinish, setConfirmFinish] = useState(false)
  const [finishNote, setFinishNote] = useState('')
  const [holdText, setHoldText] = useState<string | null>(null)
  const [skipping, setSkipping] = useState(false)
  const [starting, setStarting] = useState<{ reason: string | null } | null>(null)
  const ctx = {
    station: st, phase: j.phase, rework: !!j.rework, done: new Set(d.done.keys()),
    filmReceived: !!j.film?.received, qcPassed: d.qcPassed, qty: j.qty,
  }
  const missing = missingSteps(d.steps, ctx)
  const sample = j.phase === 'sample'
  const needReport = st === 'qc_pack' && !sample && !!d.sla.lead_over && !d.sla.lead_reported
  const name = STATION_NAME[st]
  const before: Word = { th: spaced(name).trimEnd() }
  const after: Word = { th: spaced(name).trimStart() }
  const film: Word = { th: filmLabel(j.route) }
  // ข้อความเดียวกับฐานข้อมูล (finish_station) · บอกสิ่งที่ต้องทำจริง ไม่ใช่ชื่อขั้นย่อย
  const missingText = (m: Substep): Word => m.kind === 'lock' ? { th: 'รอแอดมินบันทึก "{step}"', vars: { step: { th: m.name } } }
    : m.key === 'inspect' ? { th: 'QC ตรวจผ่าน {passed}/{qty} ชิ้น ยังไม่ครบ (ชิ้นไม่ผ่านให้กด "ส่งแก้")', vars: { passed: d.qcPassed, qty: j.qty } } : { th: m.name }
  const photoWait = photoBlock(j.photos)
  const blocks: Word[] = [...missing.map(missingText), ...(cutCountBlocks(j) ? [{ th: CUT_COUNT_BLOCK }] : []),
    ...(needsRevisionAck(j) ? [{ th: 'กด "รับทราบใบแก้" ก่อน' }] : []), ...(photoWait ? [{ th: photoWait }] : [])]
  const finishBlock: Word | null = blocks.length ? { th: 'ยังกดเสร็จไม่ได้: {list}', vars: { list: blocks } }
    : needReport ? { th: 'เกินเวลาผลิต ต้องส่งรายงานสาเหตุก่อน' } : null
  const noFilm = st === 'dtf_press' && !j.film?.received
  const noCount = st === 'qc_pack' && j.phase === 'production' && !!j.countPending
  const no = stationNo(st)

  return (
    <>
      <Section title={{ th: '{sample}{station}{rework}', vars: { sample: sample ? { th: 'ขึ้นตัวอย่าง · ' } : '', station: { th: name }, rework: j.rework ? { th: ' · งานแก้' } : '' } }}>
        {!canPress && !(canResume && j.status === 'hold') && <p className="mb-3 text-sm text-muted">{t(role === 'qc' ? 'ฝ่าย QC กดได้เฉพาะสถานี QC + Packing' : role === 'staff' ? 'งานนี้ไม่ได้อยู่สถานีของคุณ กดได้เฉพาะสถานีที่จับคู่ไว้' : 'บทบาทนี้ดูได้อย่างเดียว')}</p>}

        {j.status === 'queued' && canPress && st === 'outside' && <p className="rounded-xl bg-warn-soft px-3 py-2 font-medium text-warn"><Tr th={OUTSIDE_START_BLOCK} /></p>}
        {j.status === 'queued' && canPress && st !== 'outside' && (noCount ? (
          <button type="button" disabled className={`${primaryBtn} w-full`} title={t('ยังไม่ได้นับจำนวนหลังตัด')}>
            <Tr th="เริ่ม QC ไม่ได้ · ยังไม่ได้นับจำนวนหลังตัด" />
          </button>
        ) : noFilm ? (
          <button type="button" disabled className={`${primaryBtn} w-full`} title={t('ยังไม่ได้รับ{film}', { film })}>
            <Tr th="เริ่มไม่ได้ · ยังไม่ได้รับ{film} (แอดมินบันทึกเมื่อได้รับ)" vars={{ film }} />
          </button>
        ) : starting ? (
          <StationEtaForm job={j} now={now} busy={busy} starting
            head={{ th: 'เริ่ม{station} · คาดว่าจะเสร็จเมื่อไร', vars: { station: before } }}
            confirm={{ th: 'เริ่ม{station}', vars: { station: before } }}
            onCancel={() => setStarting(null)}
            onSave={async (finish, reason, unchanged) => {
              const started = await act('start_in_queue', { p_reason: starting.reason },
                starting.reason ? { th: 'เริ่ม {no} ก่อนคิวแล้ว · บันทึกเหตุผลในประวัติงาน', vars: { no: j.no } } : { th: 'เริ่ม{station}แล้ว', vars: { station: before } })
              if (!started) return false
              setStarting(null)
              if (unchanged) return true
              return act('set_station_eta', { p_station: st, p_finish: finish, p_reason: reason }, { th: 'เริ่ม{station}แล้ว · บันทึกเวลาคาดว่าเสร็จแล้ว', vars: { station: before } })
            }} />
        ) : queueHead && skipping ? (
          <QueueReasonPrompt busy={busy} danger head={skipQueueHead(queueHead.no)} placeholder={SKIP_QUEUE_PLACEHOLDER} confirm="ถัดไป: ใส่เวลาคาดว่าเสร็จ"
            onCancel={() => setSkipping(false)}
            onConfirm={reason => { setSkipping(false); setStarting({ reason }) }} />
        ) : queueHead ? (
          <button type="button" disabled={busy} className={`${secondaryBtn} w-full`} onClick={() => setSkipping(true)}>
            <IconPlay className="size-5 shrink-0" /><Tr th="เริ่มก่อนคิว" />
          </button>
        ) : (
          <button type="button" disabled={busy} className={`${primaryBtn} w-full`}
            onClick={() => setStarting({ reason: null })}>
            <IconPlay className="size-5 shrink-0" />
            <Tr th={no ? '{no}. เริ่ม{station}' : 'เริ่ม{station}'} vars={{ no: no ?? '', station: before }} />
          </button>
        ))}

        {(j.status === 'doing' || j.status === 'hold') && st !== 'outside' && (
          <div className="mb-3">
            <StationEtaLine job={j} now={now} canEdit={canPress} busy={busy}
              onSave={(finish, reason) => act('set_station_eta', { p_station: st, p_finish: finish, p_reason: reason },
                reason ? 'เลื่อนเวลาคาดว่าเสร็จแล้ว · แจ้งแอดมินแล้ว' : 'บันทึกเวลาคาดว่าเสร็จแล้ว')} />
          </div>
        )}

        {j.status === 'hold' && (
          <div className="grid gap-2">
            <p className="font-medium text-danger"><Tr th="พักงาน" /> · {j.holdReason}</p>
            {canResume
              ? <button type="button" disabled={busy} className={primaryBtn} onClick={() => void act('close_issue', { p_note: null }, 'แก้แล้ว · กลับมาทำต่อได้')}><IconPlay className="size-5 shrink-0" /><Tr th="แก้แล้ว ทำต่อ" /></button>
              : <p className="text-muted"><Tr th={'รอผู้บริหารหรือฝ่ายผลิตกด "แก้แล้ว ทำต่อ"'} /></p>}
          </div>
        )}

        {j.status === 'doing' && (
          <div className="grid gap-3">
            {/* ไม่มีเช็คลิสต์ขั้นย่อย: คนหน้างานรู้ขั้นตอนเอง */}
            {j.rework && st !== 'qc_pack' && <p className="text-muted"><Tr th="งานแก้ · แก้เสร็จกดเสร็จ งานกลับไป QC" /></p>}
            {st === 'qc_pack' && !sample && canPress && noCount && <p className="rounded-xl bg-warn-soft px-3 py-2 font-medium text-warn"><Tr th="ยังไม่ได้นับจำนวนหลังตัด · ให้สถานีตัดหรือฝ่ายผลิตบันทึกจำนวนที่นับได้ก่อน แล้วค่อยบันทึกผล QC" /></p>}
            {st === 'qc_pack' && !sample && canPress && !noCount && <QcPanel job={j} passed={d.qcPassed} busy={busy} act={act} send={send} />}
            {j.photos && (
              <StationPhotoPanel job={j} gate={j.photos} canSend={canPress} now={now}
                send={async (fn, args) => (await act(fn, args, fn === 'submit_first_piece' ? 'ส่งรูปชิ้นแรกแล้ว · รอแอดมินอนุมัติ' : 'ส่งรูปงานเสร็จแล้ว'))
                  ? { ok: true } : { ok: false, reason: '' }} />
            )}
            {canPress && confirmFinish && st === 'qc_pack' && (
              <label className="grid gap-1 font-medium"><Tr th="หมายเหตุ (ไม่บังคับ)" />
                <textarea rows={2} maxLength={500} disabled={busy} value={finishNote} onChange={e => setFinishNote(e.target.value)} placeholder={t('เช่น แพ็คกี่กล่อง · ของที่ฝากส่งพร้อมกัน · สิ่งที่ต้องบอกแอดมิน')}
                  className="w-full rounded-xl border border-line px-3 py-2 text-base" />
              </label>
            )}
            {canPress && (confirmFinish
              ? <Confirm text={{ th: 'ยืนยัน{station}เสร็จทั้งก้อน? งานจะส่งต่ออัตโนมัติ', vars: { station: { th: spaced(name) } } }} busy={busy}
                  onYes={async () => {
                    const note = st === 'qc_pack' ? finishNote.trim() : ''
                    if (await act('finish_station', note ? { p_station: st, p_note: note } : { p_station: st }, { th: '{station}เสร็จ · ส่งต่อแล้ว', vars: { station: after } })) { setConfirmFinish(false); setFinishNote('') }
                  }} onNo={() => setConfirmFinish(false)} />
              : <button type="button" disabled={busy || !!finishBlock} className={okBtn} onClick={() => setConfirmFinish(true)}>
                  <IconCheck className="size-5 shrink-0" />{finishBlock ? <Tr th="ยังกดเสร็จไม่ได้" /> : <Tr th="{station}เสร็จ" vars={{ station: after }} />}
                </button>)}
            {canPress && finishBlock && <p className="text-sm font-medium text-warn"><Tr th={finishBlock.th} vars={finishBlock.vars} /></p>}
          </div>
        )}

        {canPress && (j.status === 'queued' || j.status === 'doing') && (
          holdText === null
            ? <button type="button" disabled={busy} className={`${secondaryBtn} mt-3 w-full`} onClick={() => setHoldText('')}><IconPause className="size-5 shrink-0" /><Tr th="พักงาน / ติดปัญหา" /></button>
            : (
              <div className="mt-3 grid gap-2 rounded-xl bg-paper p-3">
                <label className="grid gap-1 font-medium"><Tr th="สาเหตุที่พัก (ต้องกรอก)" />
                  <input value={holdText} onChange={e => setHoldText(e.target.value)} placeholder={t('เช่น ผ้าไม่พอ รอของ')} className={fieldClass} />
                </label>
                <div className="grid gap-2 sm:grid-cols-2">
                  <button type="button" disabled={busy || !holdText.trim()} className={dangerBtn}
                    onClick={async () => { if (await act('open_issue', { p_reason: holdText.trim() }, 'พักงานแล้ว · เวลาผลิตทั้งงานยังนับต่อ แก้แล้วรีบทำต่อ')) setHoldText(null) }}>
                    {holdText.trim() ? <><IconPause className="size-5 shrink-0" /><Tr th="บันทึกพักงาน" /></> : <Tr th="กรอกสาเหตุก่อน" />}
                  </button>
                  <button type="button" className={secondaryBtn} onClick={() => setHoldText(null)}><Tr th="ยกเลิก" /></button>
                </div>
              </div>
            )
        )}
      </Section>
    </>
  )
}

function PlanPanel({ job: j, canEdit, busy, now, act }: { job: Job; canEdit: boolean; busy: boolean; now: Date; act: Act }) {
  const t = useT()
  const [editing, setEditing] = useState(false)
  const [start, setStart] = useState('')
  const [finish, setFinish] = useState('')
  const [reason, setReason] = useState('')
  const hintId = useId()
  const pill = planPill(j, now)
  if (!pill) return null
  const plan = j.plan
  const check = checkPlanForm(j, start, finish, reason, now)
  const finishAt = fromBangkokInput(finish)
  const open = () => { setStart(plan ? planInput(plan.start) : firstStartInput(now)); setFinish(plan ? planInput(plan.finish) : ''); setReason(''); setEditing(true) }
  const save = async () => {
    const from = fromBangkokInput(start)
    if (check.error || !from || !finishAt) return
    const ok = await act('set_job_plan', { p_start: from.toISOString(), p_finish: finishAt.toISOString(), p_reason: reason.trim() || null },
      plan ? { th: 'เลื่อนวันแล้ว · แจ้งแอดมินแล้ว' } : { th: 'บันทึกวันนัดแล้ว · แอดมินเห็นวันคาดว่าเสร็จแล้ว' })
    if (ok) setEditing(false)
  }
  const ahead = finishAt ? thaiDayDiff(j.due, finishAt) : 0
  return (
    <Section title="นัดวันผลิต" icon={<IconCalendar className="size-5" />} tone={pill.tone === 'danger' ? 'danger' : pill.tone === 'warn' ? 'warn' : undefined}>
      <p><Pill tone={pill.tone} wrap><Tr inline th={pill.text.th} vars={pill.text.vars} /></Pill></p>
      {!editing && (
        <>
          <dl className="mt-3 grid gap-2">
            {plan && <PlanRow icon={IconPlay} label="เริ่มทำ"><Tr inline th="{at} น." vars={{ at: { at: plan.start, time: true } }} /></PlanRow>}
            {plan && <PlanRow icon={IconFlag} label="คาดว่าเสร็จ" strong><Tr inline th="{at} น." vars={{ at: { at: plan.finish, time: true } }} /></PlanRow>}
            <PlanRow icon={IconTruck} label="ส่งลูกค้า"><Tr inline th="{at}" vars={{ at: { at: j.due } }} /></PlanRow>
          </dl>
          {!plan && <p className="mt-3 text-muted"><Tr th={canEdit ? 'นัดวันเวลาเริ่มและวันเวลาคาดว่าเสร็จ ให้แอดมินแจ้งลูกค้า' : 'ฝ่ายผลิตยังไม่นัดวันเริ่มและวันคาดว่าเสร็จ'} /></p>}
          {plan?.reason && <p className="mt-2 text-sm break-words text-muted"><Tr th="เหตุผลที่เลื่อนล่าสุด: {reason}" vars={{ reason: plan.reason }} /></p>}
          {canEdit && (
            <button type="button" disabled={busy} className={`${plan ? secondaryBtn : okBtn} mt-3 w-full`} onClick={open}>
              <IconCalendar className="size-5 shrink-0" /><Tr th={plan ? 'เลื่อนวัน' : 'นัดวัน'} />
            </button>
          )}
        </>
      )}
      {canEdit && editing && (
        <div className="mt-3 grid gap-3">
          {plan && (
            <p className="text-sm text-muted">
              <Tr inline th="เดิม: เริ่ม {start} น. · เสร็จ {finish} น." vars={{ start: { at: plan.start, time: true }, finish: { at: plan.finish, time: true } }} />
            </p>
          )}
          <PlanWhen step="start" icon={IconPlay} title="เริ่มทำ" value={start} onChange={setStart} defaultTime={WORK_START} />
          <PlanWhen step="finish" icon={IconFlag} title="คาดว่าเสร็จ" value={finish} onChange={setFinish} defaultTime={WORK_END} minDay={thaiDay(now)} />
          <p data-plan="due" className={`flex items-start gap-2 rounded-xl px-3 py-2 font-medium ${!finishAt ? TONE.neutral.soft : check.afterDue ? TONE.danger.soft : TONE.ok.soft}`}>
            {finishAt && check.afterDue ? <IconAlert className="mt-0.5 size-5 shrink-0" /> : finishAt ? <IconCheck className="mt-0.5 size-5 shrink-0" /> : <IconTruck className="mt-0.5 size-5 shrink-0" />}
            <span>
              {!finishAt ? <Tr inline th="วันส่งลูกค้า {at}" vars={{ at: { at: j.due } }} />
                : check.afterDue ? <Tr inline th="เลยวันส่งลูกค้า ({at}) · บันทึกได้ แต่แอดมินจะได้รับแจ้งเตือน" vars={{ at: { at: j.due } }} />
                : ahead > 0 ? <Tr inline th="ทันวันส่งลูกค้า {at} · เสร็จก่อน {n} วัน" vars={{ at: { at: j.due }, n: ahead }} />
                : <Tr inline th="ทันวันส่งลูกค้า {at} · เสร็จวันส่งพอดี" vars={{ at: { at: j.due } }} />}
            </span>
          </p>
          {check.needsReason && (
            <label data-plan="reason" className="grid gap-1 font-semibold"><Tr th="เหตุผลที่เลื่อน" />
              <textarea rows={2} maxLength={300} value={reason} onChange={e => setReason(e.target.value)} placeholder={t('เช่น ผ้ามาช้า 2 วัน · จักรเย็บเสีย 1 ตัว')} className={`${fieldClass} py-2 font-normal`} />
              <span className="text-sm font-normal text-muted"><Tr th="แอดมินเห็นเหตุผลนี้เพื่อแจ้งลูกค้า" /></span>
            </label>
          )}
          {check.error && <p id={hintId} data-plan="hint" className="flex items-start gap-2 text-sm text-muted"><IconAlertCircle className="mt-0.5 size-4 shrink-0" /><Tr inline th={check.error} /></p>}
          <div className="grid grid-cols-[1fr_2fr] gap-2">
            <button type="button" className={secondaryBtn} onClick={() => setEditing(false)}><Tr th="ยกเลิก" /></button>
            <button type="button" disabled={busy || !!check.error} aria-describedby={check.error ? hintId : undefined} className={okBtn} onClick={() => void save()}>
              <IconCheck className="size-5 shrink-0" /><Tr th="บันทึกวันนัด" />
            </button>
          </div>
        </div>
      )}
    </Section>
  )
}

function PlanRow({ icon: Icon, label, strong, children }: { icon: typeof IconPlay; label: string; strong?: boolean; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[auto_6.5rem_1fr] items-center gap-2">
      <span className="grid size-8 place-items-center rounded-full bg-paper text-muted"><Icon className="size-4" /></span>
      <dt className="text-muted"><Tr th={label} /></dt>
      <dd className={strong ? 'font-semibold' : 'font-medium'}>{children}</dd>
    </div>
  )
}

const QUICK_TIMES = [WORK_START, '13:00', WORK_END] as const

// เลือกวันกับเวลาแยกกัน ส่งค่าเมื่อครบทั้งคู่ · เวลาตั้งต้นให้กดแค่วัน
function PlanWhen({ step, icon: Icon, title, value, onChange, defaultTime, minDay }: {
  step: 'start' | 'finish'; icon: typeof IconPlay; title: string; value: string; onChange: (value: string) => void; defaultTime: string; minDay?: string
}) {
  const t = useT()
  const [day = '', time = ''] = value ? value.split('T') : []
  const [draftDay, setDraftDay] = useState(day)
  const [draftTime, setDraftTime] = useState(time || defaultTime)
  const [seen, setSeen] = useState(value)
  if (value !== seen) {
    setSeen(value)
    if (value) { setDraftDay(day); setDraftTime(time) }
  }
  const emit = (d: string, tm: string) => {
    const out = d && tm ? `${d}T${tm}` : ''
    setSeen(out)
    onChange(out)
  }
  return (
    <div role="group" aria-label={t(title)} data-plan={step} className="grid gap-3 rounded-xl border border-line bg-paper p-3">
      <p className="flex items-center gap-2 font-semibold">
        <span className="grid size-8 place-items-center rounded-full bg-brand-soft text-brand"><Icon className="size-4" /></span><Tr th={title} />
      </p>
      <span data-datetime-input data-value={value} className="grid gap-3">
        <span className="grid gap-1">
          <span className="text-sm text-muted"><Tr th="วันที่" /></span>
          <DateInput label={t(title)} value={draftDay} min={minDay} onChange={d => { setDraftDay(d); emit(d, draftTime) }} />
        </span>
        <span className="grid gap-1">
          <span className="text-sm text-muted"><Tr th="เวลา" /></span>
          <TimeInput label={t(title)} value={draftTime} onChange={tm => { setDraftTime(tm); emit(draftDay, tm) }} />
          <span role="group" aria-label={t('เลือกเวลาเร็ว')} className="grid grid-cols-3 gap-2">
            {QUICK_TIMES.map(q => (
              <button key={q} type="button" aria-pressed={draftTime === q} onClick={() => { setDraftTime(q); emit(draftDay, q) }}
                className={`min-h-12 rounded-xl border text-base font-semibold ${draftTime === q ? 'border-brand bg-brand text-white' : 'border-line bg-card text-ink hover:bg-brand-soft'}`}>
                {q} <span className="text-sm font-normal">{t('น.')}</span>
              </button>
            ))}
          </span>
        </span>
      </span>
    </div>
  )
}

function CutCount({ job: j, canRecord, busy, act }: { job: Job; canRecord: boolean; busy: boolean; act: Act }) {
  const t = useT()
  const [value, setValue] = useState('')
  const [editing, setEditing] = useState(false)
  const [request] = useState(requestSlot)
  const count = wholeCount(value) || null
  const pending = !!j.countPending
  const unit: Word = { th: j.unit }
  const qty = j.qty.toLocaleString('th-TH')
  if (j.phase === 'done') return null
  const save = async () => {
    if (!count) return
    if (await act('record_cut_count', { p_qty: count, p_request: request.idFor(String(count)) }, { th: 'บันทึกจำนวนที่นับได้ {qty} {unit} แล้ว', vars: { qty: count.toLocaleString('th-TH'), unit } })) {
      setValue(''); setEditing(false); request.clear()
    }
  }
  return (
    <Section title="จำนวนหลังตัด" tone={pending ? 'warn' : undefined}>
      <p className={pending ? 'font-medium text-warn' : 'font-medium'}>
        {pending
          ? <Tr th={j.qty > 0 ? 'ตัดจนผ้าลูกค้าหมด · ยังไม่ได้นับ (ยอดประมาณ {qty} {unit})' : 'ตัดจนผ้าลูกค้าหมด · ยังไม่ได้นับ'} vars={{ qty, unit }} />
          : <Tr th="นับหลังตัดได้ {qty} {unit}" vars={{ qty, unit }} />}
      </p>
      {pending && <p className="mt-1 text-sm text-muted"><Tr th="ตัดเสร็จแล้วนับชิ้นงาน แล้วบันทึกจำนวนที่นับได้ · ก่อนบันทึก QC เริ่มไม่ได้" /></p>}
      {canRecord && (pending || editing) && (
        <div className="mt-3 grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
          <label className="grid gap-1 font-medium">
            <Tr th="จำนวนที่นับได้" />
            <span className="flex items-center gap-2">
              <input type="number" min={1} inputMode="numeric" aria-label={t('จำนวนที่นับได้')} value={value} onChange={e => setValue(e.target.value)} className={`${fieldClass} flex-1`} />
              <span className="shrink-0 font-normal text-muted">{t(j.unit)}</span>
            </span>
          </label>
          <button type="button" disabled={busy || !count} className={okBtn} onClick={() => void save()}>
            {count ? <><IconCheck className="size-5 shrink-0" /><Tr th="บันทึกจำนวนที่นับได้" /></> : <Tr th={value.trim() ? 'ใส่จำนวนเต็ม' : 'ใส่จำนวนที่นับได้ก่อน'} />}
          </button>
          {editing && <button type="button" className={`${secondaryBtn} sm:col-span-2`} onClick={() => { setEditing(false); setValue('') }}><Tr th="ยกเลิก" /></button>}
        </div>
      )}
      {canRecord && !pending && !editing && (
        <button type="button" disabled={busy} className={`${secondaryBtn} mt-3 w-full`} onClick={() => setEditing(true)}><Tr th="แก้จำนวนที่นับได้" /></button>
      )}
    </Section>
  )
}

function LeadPanel({ lead: s, canReport, reasons, busy, now, act }: { lead: Lead; canReport: boolean; reasons: Reason[]; busy: boolean; now: Date; act: Act }) {
  const [reportRequest] = useState(requestSlot)
  if (!s.lead_warn && !s.lead_over) return null
  return (
    <>
      <LeadBanner lead={s} />
      {canReport && (
        <DelayReport reasons={reasons} busy={busy} now={now} required={!!s.lead_over && !s.lead_reported} reported={!!s.lead_over && !!s.lead_reported}
          onSend={async (codes, detail, eta, help) => {
            const ok = await act('submit_delay_report', {
              p_reasons: codes, p_detail: detail, p_new_eta: eta.toISOString(), p_need_help: help || null, p_request: reportRequest.idFor(JSON.stringify([codes, detail, eta.toISOString(), help])),
            }, 'ส่งรายงานปัญหาแล้ว')
            if (ok) reportRequest.clear()
            return ok
          }} />
      )}
    </>
  )
}

function LeadBanner({ lead: s }: { lead: Lead }) {
  const over = !!s.lead_over
  const due = s.lead_due ? leadDueDate(s.lead_due) : null
  return (
    <p role={over ? 'alert' : 'status'} className={`flex items-start gap-2 rounded-xl px-3 py-2 font-medium ${over ? 'bg-danger-soft text-danger' : 'bg-warn-soft text-warn'}`}>
      <IconAlert className="mt-0.5 size-5 shrink-0" />
      <span className="grid gap-0.5">
        <Tr th={over ? 'เกินเวลาผลิต' : 'ใกล้ครบเวลาผลิต'} />
        {due && <span className="text-sm"><Tr inline th="จำนวน {qty} · เวลาผลิต {days} วันทำงาน · ต้องเสร็จภายใน {due}" vars={{ qty: (s.lead_qty ?? 0).toLocaleString('th-TH'), days: s.lead_days ?? 0, due: { at: due } }} /></span>}
        <span className="text-sm"><Tr inline th="ใช้ไปแล้ว {used} วันทำงาน (นับวันรับงานเป็นวันที่ 1 ไม่นับวันอาทิตย์)" vars={{ used: s.lead_used ?? 0 }} /></span>
      </span>
    </p>
  )
}

function QcPanel({ job: j, passed, busy, act, send }: { job: Job; passed: number; busy: boolean; act: Act; send: Send }) {
  const t = useT()
  const [pass, setPass] = useState('')
  const [request] = useState(requestSlot)
  const [unsure, setUnsure] = useState(false)
  const passQty = wholeCount(pass) || null
  const [rework, setRework] = useState<{ qty: string; reason: string; source: string } | null>(null)
  const reworkQty = rework ? wholeCount(rework.qty) || null : null
  const sources = ROUTES[j.route].stations.filter(s => s !== 'qc_pack')
  const unit: Word = { th: j.unit }
  return (
    <div id={QC_RECORD_ID} className="grid scroll-mt-3 gap-3 rounded-xl bg-paper p-3">
      <p className="font-semibold"><Tr th="ผล QC · ผ่านแล้ว {passed} จาก {qty} {unit}" vars={{ passed: passed.toLocaleString('th-TH'), qty: j.qty.toLocaleString('th-TH'), unit }} /></p>
      <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
        <label className="grid gap-1 font-medium">
          <Tr th="จำนวนที่ผ่าน" />
          <span className="flex items-center gap-2">
            <input type="number" min={1} inputMode="numeric" aria-label={t('จำนวนที่ผ่าน')} value={pass} disabled={unsure} onChange={e => setPass(e.target.value)} className={`${fieldClass} flex-1`} />
            <span className="shrink-0 font-normal text-muted">{t('/ {qty} {unit}', { qty: j.qty.toLocaleString('th-TH'), unit })}</span>
          </span>
        </label>
        <button type="button" disabled={busy || !passQty} className={okBtn} title={!passQty ? t('ใส่จำนวนที่ผ่านก่อน') : undefined}
          onClick={async () => {
            if (!passQty) return
            const sent = await send('record_qc', { p_passed: passQty, p_request: request.idFor(String(passQty)) }, { th: 'บันทึกผ่าน QC {qty} {unit}', vars: { qty: passQty, unit } })
            setUnsure(sent === 'unsure')
            if (sent === 'saved') { setPass(''); request.clear() }
          }}>
          {unsure ? <Tr th="ตรวจผลอีกครั้ง" /> : pass.trim() && !passQty ? <Tr th="ใส่จำนวนเต็ม" /> : <><IconCheck className="size-5 shrink-0" /><Tr th="บันทึกผ่าน" /></>}</button>
      </div>
      {unsure && <p role="status" className="rounded-xl bg-warn-soft px-3 py-2 font-medium text-warn"><Tr th='ยังไม่รู้ว่า {qty} {unit} บันทึกแล้วหรือยัง · กด "ตรวจผลอีกครั้ง" ก่อนกรอกจำนวนถัดไป · กดซ้ำไม่นับเพิ่ม' vars={{ qty: passQty ?? 0, unit }} /></p>}
      {rework === null
        ? <button type="button" disabled={busy} className={dangerBtn} onClick={() => setRework({ qty: '', reason: '', source: sources.includes('sew') ? 'sew' : sources[0] })}><Tr th="ส่งกลับแก้" /></button>
        : (
          <div className="grid gap-2">
            <p className="font-semibold text-danger"><Tr th="ส่งกลับแก้ (ต้องมีจำนวน + สาเหตุ + สถานีต้นเหตุ)" /></p>
            <div className="grid gap-2 sm:grid-cols-2">
              <input {...numericText} value={rework.qty} onChange={e => setRework({ ...rework, qty: digitsOnly(e.target.value) })} placeholder={t('จำนวนที่ไม่ผ่าน')} aria-label={t('จำนวนที่ไม่ผ่าน')} className={fieldClass} />
              <select value={rework.source} onChange={e => setRework({ ...rework, source: e.target.value })} aria-label={t('สถานีต้นเหตุ')} className={fieldClass}>
                {sources.map(s => <option key={s} value={s}>{stationNo(s) ? `${stationNo(s)}. ` : ''}{t(STATION_NAME[s])}</option>)}
              </select>
            </div>
            <input value={rework.reason} onChange={e => setRework({ ...rework, reason: e.target.value })} placeholder={t('สาเหตุ เช่น ตะเข็บหลุด')} aria-label={t('สาเหตุ')} className={fieldClass} />
            {j.claim && <p className="rounded-xl bg-warn-soft p-3 text-warn"><Tr th="ตัวที่แก้ไม่ได้แล้ว ไม่ต้องส่งแก้ · แจ้งผู้บริหารให้ลดจำนวนที่ใบเคลม {no}" vars={{ no: j.claim.no }} /></p>}
            <div className="grid gap-2 sm:grid-cols-2">
              <button type="button" disabled={busy || !reworkQty || !rework.reason.trim()} className={dangerBtn}
                onClick={async () => {
                  if (!reworkQty) return
                  const ok = await act('send_rework', { p_qty: reworkQty, p_reason: rework.reason.trim(), p_source_station: rework.source },
                    { th: 'ส่งกลับแก้ {qty} {unit} ที่{station}แล้ว', vars: { qty: reworkQty, unit, station: { th: STATION_NAME[rework.source as keyof typeof STATION_NAME] } } })
                  if (ok) setRework(null)
                }}>
                <Tr th={rework.qty.trim() && !reworkQty ? 'จำนวนต้องเป็นจำนวนเต็ม' : reworkQty && rework.reason.trim() ? 'ยืนยันส่งกลับแก้' : 'กรอกจำนวนและสาเหตุก่อน'} />
              </button>
              <button type="button" className={secondaryBtn} onClick={() => setRework(null)}><Tr th="ยกเลิก" /></button>
            </div>
          </div>
        )}
    </div>
  )
}

function DelayReport({ reasons, busy, now, required, reported, onSend }: {
  reasons: Reason[]; busy: boolean; now: Date; required: boolean; reported: boolean
  onSend: (codes: string[], detail: string, eta: Date, help: string) => Promise<boolean>
}) {
  const t = useT()
  const [codes, setCodes] = useState<string[]>([])
  const [detail, setDetail] = useState('')
  const [day, setDay] = useState('')
  const [help, setHelp] = useState('')
  const eta = etaFromDay(day, now)
  const block = !codes.length ? 'เลือกรหัสสาเหตุอย่างน้อย 1 ข้อ' : !detail.trim() ? 'อธิบายว่าเกิดอะไรขึ้น' : !eta ? 'เลือกวันที่คาดว่าเสร็จ (วันนี้หรือหลังจากนี้)' : null
  const groups = [...new Set(reasons.map(r => r.grp))]
  return (
    <Section id={DELAY_REPORT_ID} title={required ? 'ต้องส่งรายงานสาเหตุก่อนกด QC + Packing เสร็จ' : reported ? 'ส่งรายงานสาเหตุแล้ว · มีเรื่องใหม่ส่งเพิ่มได้' : 'รายงานปัญหาล่วงหน้า'} icon={<IconAlert className="size-5" />} tone={required ? 'danger' : 'warn'}>
      <div className="grid gap-3">
        {groups.map(g => (
          <fieldset key={g}>
            <legend className="mb-1 text-sm font-semibold text-muted">{t(g)}</legend>
            <div className="flex flex-wrap gap-1.5">
              {reasons.filter(r => r.grp === g).map(r => {
                const on = codes.includes(r.code)
                return (
                  <button key={r.code} type="button" aria-pressed={on} onClick={() => setCodes(on ? codes.filter(c => c !== r.code) : [...codes, r.code])}
                    className={`min-h-12 rounded-xl border px-3 text-left text-sm ${on ? 'border-brand bg-brand-soft font-semibold text-brand' : 'border-line hover:bg-paper'}`}>
                    {r.code} <Tr inline th={r.name} />
                  </button>
                )
              })}
            </div>
          </fieldset>
        ))}
        <label className="grid gap-1 font-medium"><Tr th="อธิบายเพิ่ม (เกิดอะไรขึ้น กระทบกี่ชิ้น)" />
          <textarea rows={2} value={detail} onChange={e => setDetail(e.target.value)} className="w-full rounded-xl border border-line px-3 py-2" />
        </label>
        <label className="grid gap-1 font-medium"><Tr th="คาดว่าเสร็จใหม่ (วันที่)" />
          <DateInput label="คาดว่าเสร็จใหม่" value={day} min={bookingDay(now)} onChange={setDay} />
        </label>
        <label className="grid gap-1 font-medium"><Tr th="ต้องการความช่วยเหลือจากใคร (ถ้ามี)" />
          <input value={help} onChange={e => setHelp(e.target.value)} placeholder={t('เช่น ช่างซ่อม แอดมินตามของ')} className={fieldClass} />
        </label>
        <button type="button" disabled={busy || !!block} className={primaryBtn}
          onClick={async () => { if (eta && await onSend(codes, detail.trim(), eta, help.trim())) { setCodes([]); setDetail(''); setDay(''); setHelp('') } }}>
          <Tr th={block ?? 'ส่งรายงานปัญหา'} />
        </button>
      </div>
    </Section>
  )
}
