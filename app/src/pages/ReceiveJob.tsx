import { Fragment, useEffect, useState, type ReactNode } from 'react'
import { seedFromConfirmation } from '../data/mockupSheets'
import { supabase } from '../lib/supabase'
import { rpc } from '../data/useFactoryData'
import { thaiError } from '../data/live'
import { uploadFile } from '../data/files'
import { contentKey, signedUrls } from '../data/mockups'
import { confirmationPath, draftFromConfirmation, FORM_LOCK_REASON, isFormDraft, SIGNED_ACCEPT, SIGNED_TYPES, signedExt, signedFileProblem, sewRecipeProblem, specDueTime, specYearProblem, syncConfirmationSpec, type ReceiveDraft } from '../data/confirmation'
import { draftLabel, formDataFromDraft, INBOX_KEY, type DraftRow } from '../data/confirmationDrafts'
import { formInSameWindow, openFormWindow } from '../lib/install'
import { specMockups } from '../data/jobMockups'
import { CUSTOMER_FABRIC_HINT, CUT_ALL_HINT, SERVICE_GROUP, SERVICE_ROUTES, SERVICE_ROUTE_HINT, pickProduct, pickRoute, picksGarment, routeOptionLabel, customerFabric, cutAllFabric, serviceChoiceMissing, serviceRoute, serviceUnit, specProduct, suppliedChecklist } from '../data/service'
import { ROUTES, STATION_NAME, flatPair, routeFitsCategory, type RouteCode } from '../proto/model'
import type { SewFloor } from '../proto/capacity'
import { dueDateWarning, shortDate, thaiFullDate, yearOutOfRange } from '../proto/format'
import { leadDueDate, leadTimeFor } from '../proto/leadTime'
import { COUNT_PENDING } from '../data/cutCount'
import { Dialog, fieldClass, primaryBtn, secondaryBtn } from '../components/Dialog'
import { digitsOnly, numericText } from '../components/numericInput'
import { IconCheck, IconInbox, IconLock } from '../components/icons'
import { StationIcon } from '../components/StationNav'
import { STATION_THEME } from '../components/stationTheme'
import { FilePick } from '../components/FilePick'
import { DateInput } from '../components/DateTimeInput'

type Product = { code: string; name: string; unit: string; category?: string | null }
// vite.config.ts คัดลอกฟอร์มขึ้นเว็บนี้ · Cloudflare เสิร์ฟโดยไม่มี .html
const CONFIRMATION_FORM = '/confirmation'
const NEW_CONFIRMATION_FORM = '/confirmation?new=1'

const EMPTY: ReceiveDraft = { no: '', rev: 0, customer: '', jobName: '', product: '', qty: 0, spare: 0, due: '', route: null, needsSample: null, develop: false, spec: {} }

type ReceiveField = 'form' | 'no' | 'customer' | 'product' | 'qty' | 'due' | 'route' | 'sample' | 'signed'
type Missing = { field: ReceiveField; text: string }

// ช่องที่ล็อกจากใบยืนยันแก้ที่หน้านี้ไม่ได้ จึงพาไปปุ่มเปิดฟอร์มในข้อ 1 แทน
function goToField(field: ReceiveField) {
  const control = (f: ReceiveField) => document.querySelector<HTMLElement>(
    `[data-receive-field="${f}"]:is(a, button), [data-receive-field="${f}"] :is(input, select):not(:disabled)`)
  const el = control(field) ?? control('form')
  el?.scrollIntoView({ block: 'center' })
  el?.focus({ preventScroll: true })
}

// PDF ที่ลูกค้าเซ็นไม่บังคับ แนบทีหลังได้ที่รายละเอียดงาน
export function ReceiveJob({ onClose, onDone, now, floor, draftId }: {
  onClose: () => void; onDone: (no: string) => void
  now: Date; floor: SewFloor
  draftId?: string                          // เปิดมาจาก "ส่งงานเข้าโรงงานเลย" หลังบันทึกใบจากฟอร์ม
}) {
  const [products, setProducts] = useState<Product[] | null>(null)
  const [draft, setDraft] = useState<ReceiveDraft>(EMPTY)
  const [pdf, setPdf] = useState<File | null>(null)
  const [jsonNote, setJsonNote] = useState<{ ok: boolean; text: string } | null>(null)
  const [jsonName, setJsonName] = useState('')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState<string | null>(null)
  const [drafts, setDrafts] = useState<DraftRow[] | null>(null)
  const [draftsFailed, setDraftsFailed] = useState(false)
  const [picked, setPicked] = useState('')
  const [openingForm, setOpeningForm] = useState(false)
  const [seedWarning, setSeedWarning] = useState<{ no: string; reason: string } | null>(null)

  useEffect(() => {
    let alive = true
    void supabase?.from('product_types').select('code, name, unit, category').eq('active', true).order('sort').then(({ data, error: e }) => {
      if (!alive) return
      if (e) setError(thaiError(e.message))
      else setProducts((data ?? []) as Product[])
    })
    return () => { alive = false }
  }, [])

  function pickDraft(row: DraftRow | undefined) {
    setPicked(row?.id ?? '')
    if (!row) return
    const d = draftFromConfirmation(row.data)
    if (!d) { setJsonNote({ ok: false, text: `อ่านใบ ${row.confirmation_no} ไม่ได้ ให้เปิดในฟอร์มแล้วบันทึกเข้าระบบอีกครั้ง` }); return }
    setDraft(d)
    setJsonName('')
    setJsonNote({ ok: true, text: `ดึงข้อมูลจากใบ ${row.confirmation_no} แล้ว · ตรวจอีกครั้งก่อนรับงาน` })
  }

  useEffect(() => {
    let alive = true
    void supabase?.from('confirmation_drafts').select('id, confirmation_no, customer_name, data, updated_at')
      .eq('status', 'draft').order('updated_at', { ascending: false }).limit(100)
      .then(({ data, error: e }) => {
        if (!alive) return
        if (e) { setDrafts([]); setDraftsFailed(true); return }
        const rows = (data ?? []) as DraftRow[]
        setDrafts(rows)
        const first = draftId ? rows.find(r => r.id === draftId) : undefined
        if (first) pickDraft(first)
      })
    return () => { alive = false }
  }, [draftId])   // หน้าต่างเปิดใหม่ทุกครั้ง draftId จึงไม่เปลี่ยนระหว่างเปิด

  // แก้ใบที่บันทึกไว้: ส่งข้อมูลให้ฟอร์มผ่าน localStorage แล้วเปิดฟอร์มแท็บใหม่
  async function openInForm() {
    const row = drafts?.find(r => r.id === picked)
    if (!row || openingForm) return
    // เปิดหน้าต่างก่อนรอลิงก์รูป ไม่อย่างนั้นเบราว์เซอร์บนมือถือจะบล็อกป๊อปอัป
    const win = openFormWindow()
    setOpeningForm(true)
    const path = typeof (row.data as { mockup_path?: unknown } | null)?.mockup_path === 'string' ? (row.data as { mockup_path: string }).mockup_path : null
    const data = formDataFromDraft(row.data, await signedUrls(specMockups(row.data, path).map(m => m.path)))
    setOpeningForm(false)
    try { window.localStorage.setItem(INBOX_KEY, JSON.stringify(data ?? row.data)) } catch { win?.close(); setError('เปิดในฟอร์มไม่ได้ (พื้นที่เบราว์เซอร์เต็ม)'); return }
    if (win) win.location.href = CONFIRMATION_FORM
    else window.location.href = CONFIRMATION_FORM
  }

  const set = <K extends keyof ReceiveDraft>(k: K, v: ReceiveDraft[K]) => { setDraft(d => ({ ...d, [k]: v })); setError('') }
  const product = products?.find(p => p.code === draft.product)
  const unit = product ? serviceUnit(draft.spec, product.unit) : ''
  const fromForm = isFormDraft(draft)
  const dueTime = specDueTime(draft.spec)
  // สินค้าในใบที่ไม่อยู่ในรายการ (ปิดใช้แล้ว) ต้องเลือกเองได้ ไม่อย่างนั้นรับงานไม่ได้เลย
  const productLocked = fromForm && (!products || !!product)
  const fixedRoute = serviceRoute(draft.spec)
  const routeChoices = (Object.keys(ROUTES) as RouteCode[]).filter(r => routeFitsCategory(r, product?.category))
  // ใบจากฟอร์มที่เป็นสินค้าผลิตทั้งตัว เปลี่ยนเป็นงานบริการที่หน้านี้ไม่ได้
  const serviceBlocked = productLocked && draft.product !== 'service'
  // เลือก DTF ไว้แล้วเปลี่ยนสินค้า (เสื้อ ↔ ผ้าผืน) หรือสั่งซ้ำจากงานเก่า ใช้ DTF แบบที่สินค้านี้ใช้ได้ ไม่ส่งค่าที่ฐานข้อมูลจะปฏิเสธ
  const route: RouteCode | null = draft.route && !routeChoices.includes(draft.route) ? flatPair(draft.route) ?? draft.route : draft.route
  // เตือนอย่างเดียว ไม่บล็อกการส่งงานเข้า
  const pdfIssue = signedFileProblem(pdf)
  const dueWarning = dueDateWarning(draft.due, now)
  const cutAll = cutAllFabric(draft.spec)
  const lead = (draft.qty > 0 || cutAll) && !draft.develop ? leadTimeFor(now, draft.qty) : null
  const dueBeforeLead = !!lead && /^\d{4}-\d{2}-\d{2}$/.test(draft.due) && draft.due < lead.due
  const recipeIssue = product ? sewRecipeProblem(route, floor.needsOf(product.code)) : null
  // ใบที่เลือกจากรายการ ระบบจับคู่ใบกับงานด้วยเลขที่ใบ · เปลี่ยนเลขแล้วใบเดิมค้างในรายการและรับซ้ำได้
  const noLocked = !!picked && fromForm
  const yearProblem = specYearProblem(draft)
  const choiceMissing = serviceChoiceMissing(draft.spec)
  const need = (when: boolean, field: ReceiveField, text: string): Missing[] => (when ? [{ field, text }] : [])
  const missingJob = [
    ...need(!draft.no.trim(), 'no', 'เลขที่ใบยืนยัน'), ...need(!draft.customer.trim(), 'customer', 'ชื่อลูกค้า'),
    ...need(!product, 'product', 'ประเภทสินค้า'), ...need(draft.qty <= 0 && !cutAll, 'qty', 'จำนวน'),
    ...need(!!yearProblem, 'form', `ปีของ${yearProblem}ในใบยืนยัน (${FORM_LOCK_REASON})`),
    ...need(picksGarment(draft.spec) && !specProduct(draft.spec), 'form', 'สินค้าที่จะเย็บ (เลือกในฟอร์มใบยืนยัน)'),
    ...need(!!choiceMissing, 'form', `${choiceMissing} (เลือกในฟอร์มใบยืนยัน)`),
  ]
  const missingDue = [...need(!draft.due, 'due', 'กำหนดส่ง'), ...need(yearOutOfRange(draft.due), 'due', 'ปีของกำหนดส่ง (ใช้ ค.ศ.)')]
  const missing = [
    ...missingJob, ...missingDue, ...need(!route, 'route', 'เส้นทางผลิต'), ...need(draft.needsSample === null, 'sample', 'ขึ้นตัวอย่างหรือไม่'),
    ...need(!!pdf && !!pdfIssue, 'signed', 'ไฟล์ใบยืนยันที่ลูกค้าเซ็น'),
  ]
  const noDrafts = drafts?.length === 0 && !fromForm

  async function readJson(file: File | undefined) {
    if (!file) return
    try {
      const d = draftFromConfirmation(JSON.parse(await file.text()))
      if (!d) throw new Error()
      setDraft(d)
      setPicked('')
      setJsonNote({ ok: true, text: `ดึงข้อมูลจาก ${file.name} แล้ว · ตรวจอีกครั้งก่อนรับงาน` })
    } catch {
      setJsonNote({ ok: false, text: 'ไฟล์นี้ไม่ใช่ไฟล์ที่บันทึกจากฟอร์มใบยืนยันการผลิต กรอกเองได้' })
    }
  }

  async function submit() {
    if (missing.length || !product || !supabase || !route || draft.needsSample === null) return
    if (dueWarning && !window.confirm(`${dueWarning}

กำหนดส่ง ${thaiFullDate(draft.due)}${dueTime ? ` เวลา ${dueTime} น.` : ''} ถูกต้อง รับงานต่อ?`)) return
    setError('')
    let path: string | null = null
    const ext = pdf && signedExt(pdf)
    if (pdf && ext) {
      setSaving('กำลังอัปโหลดใบยืนยันที่ลูกค้าเซ็น…')
      path = confirmationPath(draft.no, await contentKey(pdf), ext)
      const up = await uploadFile('confirmations', path, pdf, SIGNED_TYPES[ext])
      if (!up.ok) {
        setSaving(null)
        setError(up.reason)
        return
      }
    }
    setSaving('กำลังรับงาน…')
    const spec = syncConfirmationSpec(draft, product.name)
    const r = await rpc<string>('receive_job', {
      p_confirmation_no: draft.no.trim(), p_customer_name: draft.customer.trim(), p_job_name: draft.jobName.trim() || product.name,
      p_product_type_code: product.code, p_qty: draft.qty, p_unit: unit, p_due_date: draft.due, p_route_code: route,
      p_confirmation_pdf_path: path, p_spare_qty: draft.spare, p_confirmation_rev: draft.rev, p_spec: spec,
      p_needs_sample: draft.needsSample, p_develop: draft.develop,
    })
    if (!r.ok) { setSaving(null); setError(r.reason); return }
    // ใส่ไม่สำเร็จ (เช่น ปิดขั้นรอผลิตอยู่ งานเข้าไลน์แล้ว · ใบเก่าไม่มีวันที่ของถึง) ไม่ใช่เหตุให้รับงานซ้ำ · แอดมินเพิ่มเองได้
    for (const item of suppliedChecklist(spec).filter(i => i.eta)) {
      if (!(await rpc('add_job_material', { p_job: r.data, p_name: item.name, p_eta: item.eta?.toISOString() })).ok) break
    }
    setSaving('กำลังสร้างร่างม็อคอัพจากจุดในใบยืนยัน…')
    const seeded = await seedFromConfirmation(r.data)
    setSaving(null)
    // งานรับเข้าแล้ว · ร่างม็อคอัพสร้างไม่ได้ไม่ใช่เหตุให้รับงานซ้ำ แค่บอกให้ไปทำเอง
    if (!seeded.ok) { setSeedWarning({ no: draft.no.trim(), reason: seeded.reason }); return }
    onDone(draft.no.trim())
  }

  const label = 'grid gap-1 font-medium'
  const hint = 'text-sm font-normal text-muted'
  if (seedWarning) return (
    <Dialog title="รับงานเข้าโรงงาน" icon={IconInbox} onClose={() => onDone(seedWarning.no)} wide>
      <div className="mt-3 grid gap-3">
        <p role="status" className="rounded-xl bg-ok-soft px-3 py-2 font-medium text-ok">ส่งงาน {seedWarning.no} เข้าโรงงานแล้ว</p>
        <p role="alert" className="rounded-xl bg-warn-soft px-3 py-2 font-medium text-warn">
          สร้างร่างม็อคอัพจากจุดในใบยืนยันไม่สำเร็จ ({seedWarning.reason}) · เปิดงานแล้วกด "ม็อคอัพกำกับสเปก" เพื่อสร้างเอง
        </p>
        <button type="button" className={primaryBtn} onClick={() => onDone(seedWarning.no)}>รับทราบ</button>
      </div>
    </Dialog>
  )
  return (
    <Dialog title="รับงานเข้าโรงงาน" icon={IconInbox} busy={!!saving} onClose={onClose} wider>
      <div className="mt-4 grid grid-cols-[minmax(0,1fr)] gap-4">
        <Step n={1} title="เลือกใบยืนยัน" done={fromForm} note={fromForm || noDrafts ? undefined : 'หรือกรอกเองในข้อ 2'}>
          {noDrafts && <p role={draftsFailed ? 'alert' : undefined} className={draftsFailed ? 'font-medium text-danger' : 'text-muted'}>{draftsFailed ? 'โหลดรายการใบยืนยันไม่สำเร็จ ตรวจอินเทอร์เน็ตแล้วเปิดหน้านี้ใหม่' : 'ยังไม่มีใบที่บันทึกเข้าระบบ · เลือกวิธีรับงาน'}</p>}
          {!noDrafts && <label className={label}><span className="sr-only">ใบยืนยันที่บันทึกเข้าระบบแล้ว</span>
            <select value={picked} onChange={e => {
              pickDraft(drafts?.find(r => r.id === e.target.value))
              if (!e.target.value) { setDraft(EMPTY); setJsonNote(null); setError('') }
            }} className={fieldClass} disabled={!drafts}>
              <option value="">{!drafts ? 'กำลังโหลดใบยืนยัน…' : drafts.length ? `เลือกใบยืนยัน (${drafts.length} ใบรอรับเข้า)` : 'ยังไม่มีใบที่บันทึกเข้าระบบ'}</option>
              {drafts?.map(d => <option key={d.id} value={d.id}>{draftLabel(d)}</option>)}
            </select>
          </label>}
          {jsonNote && <p role={jsonNote.ok ? 'status' : 'alert'} className={`rounded-xl px-3 py-2 text-sm font-medium ${jsonNote.ok ? 'bg-ok-soft text-ok' : 'bg-warn-soft text-warn'}`}>{jsonNote.text}</p>}
          <div className="grid gap-2 sm:grid-cols-2">
            <a data-receive-field={picked ? undefined : 'form'} href={NEW_CONFIRMATION_FORM} target={formInSameWindow() ? undefined : "_blank"} rel="noopener" className={`${secondaryBtn} text-center`}>เปิดฟอร์มใบยืนยัน (ใบใหม่)</a>
            {noDrafts ? <button type="button" className={secondaryBtn} onClick={() => goToField('no')}>กรอกเองที่นี่ (ข้อ 2)</button>
              : <button type="button" data-receive-field={picked ? 'form' : undefined} className={secondaryBtn} disabled={!picked || openingForm} onClick={() => void openInForm()}
                title={picked ? undefined : 'เลือกใบยืนยันก่อน'}>{openingForm ? 'กำลังเปิดใบยืนยัน…' : picked ? 'แก้ใบนี้ในฟอร์ม' : 'แก้ใบในฟอร์ม (เลือกใบก่อน)'}</button>}
          </div>
          <details className="text-sm text-muted">
            <summary className="flex min-h-12 cursor-pointer items-center font-medium text-brand">มีไฟล์ .json ที่บันทึกจากฟอร์ม? แนบแทนได้</summary>
            <div className="grid gap-1 pb-1">
              <span>ไฟล์จากปุ่ม &quot;บันทึกไฟล์&quot; ในฟอร์มใบยืนยัน</span>
              <FilePick accept=".json,application/json" chosen={jsonName} onPick={f => { setJsonName(f?.name ?? ''); void readJson(f) }} />
            </div>
          </details>
        </Step>

        <Step n={2} title="ข้อมูลงาน" done={missingJob.length === 0} note={fromForm ? 'ช่องที่มีกุญแจมาจากใบยืนยัน แก้ได้ที่ฟอร์ม' : undefined} noteId="form-locked">
          <div className="grid gap-3 sm:grid-cols-3">
            <label data-receive-field="no" className={`${label} sm:col-span-2`}><LockLabel locked={noLocked}>เลขที่ใบยืนยัน</LockLabel>
              <input value={draft.no} onChange={e => set('no', e.target.value)} placeholder="เช่น SC691451" className={fieldClass} disabled={noLocked} aria-describedby={noLocked ? 'form-locked' : undefined} />
            </label>
            <label className={label}>แก้ไขครั้งที่
              <input {...numericText} value={draft.rev || ''} placeholder="ใบแรกเว้นว่าง" onChange={e => set('rev', Number(digitsOnly(e.target.value)) || 0)} className={fieldClass} />
            </label>
            <label data-receive-field="customer" className={`${label} sm:col-span-3`}>ชื่อลูกค้า / บริษัท
              <input value={draft.customer} onChange={e => set('customer', e.target.value)} className={fieldClass} />
            </label>
            <label className={`${label} sm:col-span-3`}>ชื่องาน
              <input value={draft.jobName} onChange={e => set('jobName', e.target.value)} placeholder="ไม่ใส่ = ใช้ชื่อสินค้า" className={fieldClass} />
            </label>
            <label data-receive-field="product" className={`${label} sm:col-span-3`}><LockLabel locked={productLocked}>ประเภทสินค้า</LockLabel>
              <select value={draft.product} onChange={e => { const v = e.target.value; setDraft(d => ({ ...d, ...pickProduct(d, v) })); setError('') }} className={fieldClass} disabled={!products || productLocked} aria-describedby={productLocked ? 'form-locked' : undefined}>
                <option value="">{products ? 'เลือกสินค้า' : 'กำลังโหลดรายการสินค้า…'}</option>
                {products?.map(p => <option key={p.code} value={p.code}>{p.name}</option>)}
              </select>
            </label>
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <label data-receive-field="qty" className={label}><LockLabel locked={fromForm}>จำนวน{unit ? ` (${unit})` : ''}</LockLabel>
              <input {...numericText} value={draft.qty || ''} placeholder={cutAll ? COUNT_PENDING : undefined} onChange={e => set('qty', Number(digitsOnly(e.target.value)) || 0)} className={fieldClass} disabled={fromForm} aria-describedby={fromForm ? 'form-locked' : undefined} />
            </label>
            <label className={label}>ผลิตเผื่อเสีย
              <input type="number" min={0} inputMode="numeric" value={draft.spare || ''} placeholder="0" onChange={e => set('spare', Math.max(0, Math.floor(Number(e.target.value) || 0)))} className={fieldClass} />
            </label>
          </div>
          {cutAll && <p className="rounded-xl bg-warn-soft px-3 py-2 font-medium text-warn">{CUT_ALL_HINT}</p>}
          {customerFabric(draft.spec) && <p className="rounded-xl bg-info-soft px-3 py-2 font-medium text-info">{CUSTOMER_FABRIC_HINT}</p>}
        </Step>

        <Step n={3} title="กำหนดส่ง" done={missingDue.length === 0}>
          <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] sm:items-start">
            <div data-receive-field="due" className={label}>
              <DateInput label="กำหนดส่ง" value={draft.due} onChange={v => set('due', v)} />
              {dueTime && <span className={hint}>เวลานัดส่ง {dueTime} น. (จากใบยืนยัน)</span>}
            </div>
            {lead && <div className="grid gap-0.5 rounded-xl bg-paper px-3 py-2">
              <span className="text-sm text-muted">เวลาผลิตมาตรฐาน</span>
              <span className="font-semibold">{lead.days} วันทำงาน · ปล่อยวันนี้ เสร็จภายใน {shortDate(leadDueDate(lead.due))}</span>
              <span className="text-sm text-muted">นับจากวันที่ปล่อยเข้าไลน์การผลิต (วันที่ปล่อย = วันที่ 1) · ไม่นับวันอาทิตย์</span>
            </div>}
          </div>
          {dueWarning && <p id="due-warning" role="alert" className="rounded-xl bg-warn-soft px-3 py-2 text-sm font-medium text-warn">{dueWarning}</p>}
          {lead && dueBeforeLead && <p role="alert" className="rounded-xl bg-warn-soft px-3 py-2 text-sm font-medium text-warn">กำหนดส่งเร็วกว่าเวลาผลิตมาตรฐาน · ตกลงวันส่งกับลูกค้าหรือวางแผนเร่งงาน (ยังรับงานได้)</p>}
        </Step>

        <Step n={4} title="เส้นทางผลิต" done={!!route} note={fixedRoute ? undefined : 'แอดมินเลือกเองทุกงาน'}>
          <label data-receive-field="route" className={label}><span className="sr-only">เส้นทางผลิต</span>
            <select value={route ?? ''} onChange={e => { const v = (e.target.value || null) as RouteCode | null; setDraft(d => ({ ...d, ...pickRoute(d, v, productLocked) })); setError('') }} className={fieldClass}
              disabled={!!fixedRoute} aria-describedby={fixedRoute ? 'route-fixed' : serviceBlocked ? 'route-service-hint' : undefined}>
              <option value="">เลือกเส้นทางผลิตของงานนี้</option>
              <optgroup label="ผลิตทั้งตัว">
                {routeChoices.filter(r => !SERVICE_GROUP.includes(r)).map(r => <option key={r} value={r}>{ROUTES[r].name}</option>)}
              </optgroup>
              <optgroup label="งานบริการ · ลูกค้าส่งของมา (จบที่ QC + Packing)">
                {SERVICE_GROUP.filter(r => routeChoices.includes(r)).map(r => <option key={r} value={r} disabled={serviceBlocked && SERVICE_ROUTES.includes(r)}>{routeOptionLabel(r)}</option>)}
              </optgroup>
            </select>
            {fixedRoute && <span id="route-fixed" className={hint}>ใบงานบริการกำหนดเส้นทางเอง · {FORM_LOCK_REASON}</span>}
            {!fixedRoute && serviceBlocked && <span id="route-service-hint" className={hint}>{SERVICE_ROUTE_HINT}</span>}
          </label>
          {route ? <RouteChain route={route} /> : <p className={hint}>เลือกแล้วจะเห็นลำดับสถานีที่งานจะเดิน</p>}
          {recipeIssue && <p role="alert" className="rounded-xl bg-warn-soft px-3 py-2 font-medium text-warn">{recipeIssue}</p>}
        </Step>

        {/* ขึ้นตัวอย่างเฉพาะงานที่ลูกค้าจ่ายค่าตัวอย่าง · ไม่มีค่าตั้งต้น ต้องเลือกเอง */}
        <Step n={5} title="ขึ้นตัวอย่าง" done={draft.needsSample !== null} note="ตามที่ตกลงกับลูกค้าในใบยืนยัน">
          <fieldset data-receive-field="sample" className="grid gap-2 sm:grid-cols-3">
            <legend className="sr-only">ขึ้นตัวอย่าง (ตามที่ตกลงกับลูกค้าในใบยืนยัน)</legend>
            {([[true, false, 'ขึ้นตัวอย่าง', 'ลูกค้าจ่ายค่าตัวอย่าง · ขึ้นตัวอย่างก่อนผลิตจริง'], [true, true, 'ขึ้นตัวอย่าง (งาน Develop)', 'ทำตัวอย่างอย่างเดียว · ลูกค้ายืนยันผ่าน = งานเสร็จ ไม่ผลิตจริง'], [false, false, 'ไม่ขึ้นตัวอย่าง', 'เข้าสถานีแรกผลิตจริงทันที']] as const).map(([v, dev, title, text]) => {
              const on = draft.needsSample === v && draft.develop === dev
              return (
              <label key={title} className={`flex min-h-12 cursor-pointer items-start gap-3 rounded-xl border p-3 ${on ? 'border-brand bg-brand-soft' : 'border-line'}`}>
                <input type="radio" name="needs-sample" className="mt-1 size-5 shrink-0" checked={on} onChange={() => { setDraft(d => ({ ...d, needsSample: v, develop: dev })); setError('') }} />
                <span className="grid"><span className="font-medium">{title}</span><span className="text-sm text-muted">{text}</span></span>
              </label>
              )
            })}
          </fieldset>
        </Step>

        <Step n={6} title="ใบยืนยันที่ลูกค้าเซ็นครบ" done={!!pdf && !pdfIssue} note="ไม่บังคับ · ยังไม่เซ็น แนบทีหลังได้ที่รายละเอียดงาน">
          <label data-receive-field="signed" className={label}><span className={hint}>PDF หรือรูปถ่าย/สแกน ไม่เกิน 20 MB</span>
            <FilePick accept={SIGNED_ACCEPT} chosen={pdf?.name ?? ''} onPick={f => { setPdf(f ?? null); setError('') }} />
            {pdf && pdfIssue && <span role="alert" className="text-sm text-danger">{pdfIssue}</span>}
          </label>
        </Step>

        {/* sticky ยึดขอบในของ padding กล่อง จึงต้องเลื่อนลงเท่า p-5 ไม่อย่างนั้นเนื้อหาลอดใต้แถบปุ่ม */}
        <div className="sticky -bottom-5 -mx-5 -mb-5 grid grid-cols-[minmax(0,1fr)] gap-2 border-t border-line bg-card px-5 pt-3 pb-5">
          {error && <p role="alert" className="rounded-xl bg-danger-soft px-3 py-2 font-medium text-danger">{error}</p>}
          {missing.length > 0 && !saving && (
            <div id="receive-missing" className="flex items-center gap-2 font-medium text-warn">
              <span className="shrink-0 text-sm">ยังขาด {missing.length} อย่าง: </span>
              <span className="scroll-thin -mr-5 flex min-w-0 flex-1 gap-2 overflow-x-auto pr-5 sm:mr-0 sm:flex-wrap sm:pr-0">
                {missing.map((m, i) => (
                  <Fragment key={m.text}>
                    {i > 0 && <span className="sr-only"> · </span>}
                    <button type="button" onClick={() => goToField(m.field)} className="min-h-12 shrink-0 rounded-xl border border-warn/40 bg-warn-soft px-3 text-left sm:shrink">{m.text}</button>
                  </Fragment>
                ))}
              </span>
            </div>
          )}
          <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,2fr)] gap-2">
            <button type="button" className={secondaryBtn} disabled={!!saving} onClick={onClose}>ยกเลิก</button>
            <button type="button" className={primaryBtn} disabled={missing.length > 0 || !!saving} onClick={() => void submit()}
              aria-describedby={missing.length ? 'receive-missing' : undefined}>{saving ?? 'รับงาน'}</button>
          </div>
        </div>
      </div>
    </Dialog>
  )
}

function Step({ n, title, done, note, noteId, children }: { n: number; title: string; done: boolean; note?: string; noteId?: string; children: ReactNode }) {
  return (
    <section className="grid gap-3 rounded-2xl border border-line p-3 sm:p-4" aria-label={title}>
      <h4 className="flex flex-wrap items-center gap-x-2 gap-y-1 text-lg font-semibold">
        {done
          ? <span role="img" aria-label="ครบแล้ว" className="shrink-0 text-ok"><IconCheck className="size-7" /></span>
          : <span className="grid size-7 shrink-0 place-items-center rounded-full bg-brand-soft text-base text-brand">{n}</span>}
        {title}
        {note && <span id={noteId} className="text-sm font-normal text-muted">· {note}</span>}
      </h4>
      {children}
    </section>
  )
}

function LockLabel({ locked, children }: { locked: boolean; children: ReactNode }) {
  return <span className="flex items-center gap-1">{children}{locked && <span role="img" aria-label="มาจากใบยืนยัน" className="text-muted"><IconLock className="size-4" /></span>}</span>
}

function RouteChain({ route }: { route: RouteCode }) {
  const stations = ROUTES[route].stations
  return (
    <div className="flex flex-wrap items-center gap-1.5" aria-label="ลำดับสถานี">
      <span className="text-sm text-muted">ลำดับสถานี:</span>
      {stations.map((s, i) => (
        <span key={s} className="flex items-center gap-1.5">
          <span className={`inline-flex min-h-8 items-center gap-1 rounded-full border px-2.5 text-sm font-medium ${STATION_THEME[s].soft} ${STATION_THEME[s].text} ${STATION_THEME[s].border}`}>
            <StationIcon station={s} className="size-4" />{STATION_NAME[s]}
          </span>
          {i < stations.length - 1 && <span className="text-muted" aria-hidden="true">→</span>}
        </span>
      ))}
    </div>
  )
}
