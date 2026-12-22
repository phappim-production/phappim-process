import { useLayoutEffect, useEffect, useRef, useState } from 'react'
import { useUnsaved } from '../../components/unsaved'
import { createPortal } from 'react-dom'
import { Card, CardHeader } from '../../components/ui'
import { fieldClass, primaryBtn } from '../../components/Dialog'
import { IconPrinter, IconTruck } from '../../components/icons'
import { digitsOnly, numericText } from '../../components/numericInput'
import { joinClaims, toClaimJob, toClaimRow, toJobClaim } from '../../data/claims'
import { claimDelivery, deliveryInfo, missingRecipient, pickFit, PICKUP, SHEET_FITS, TOTAL_ONLY, type ClaimDelivery, type DeliveryInfo, type Recipient } from '../../data/deliveryNote'
import { specMockups } from '../../data/jobMockups'
import { thaiError, type JobRow } from '../../data/live'
import { signMockups } from '../../data/mockups'
import { isJobId } from '../../data/useFactoryData'
import { Tr } from '../../i18n/Tr'
import { useT } from '../../i18n/lang'
import { printWhenFontsReady } from '../../lib/printFonts'
import { supabase } from '../../lib/supabase'
import { DeliveryPrintPage, DeliverySheet, type DeliveryJob, type SheetData } from './DeliverySheet'
import '../purchase/poSheet.css'
import './deliverySheet.css'

const MAX_PICS = 4
const A4_LIMIT_MM = 269
const MM = 96 / 25.4

type Loaded = { job: DeliveryJob; info: DeliveryInfo; done: boolean; pics: number; claim: ClaimDelivery | null }
type State = { status: 'loading' } | { status: 'missing' } | { status: 'error'; message: string } | { status: 'ready'; data: Loaded }
type Row = Pick<JobRow, 'confirmation_no' | 'customer_name' | 'job_name' | 'product_type_code' | 'qty' | 'unit' | 'phase' | 'mockup_path' | 'claim'>

async function loadClaim(id: number, signal: AbortSignal): Promise<ClaimDelivery> {
  if (!supabase) throw new Error('ยังไม่ได้ตั้งค่า Supabase')
  const [claim, made] = await Promise.all([
    supabase.from('job_claims').select('*').eq('id', id).abortSignal(signal).maybeSingle(),
    supabase.from('job_live').select('id, confirmation_no, qty, unit, phase, claim_id').eq('claim_id', id).order('confirmation_no').abortSignal(signal),
  ])
  const failed = claim.error ?? made.error
  if (failed) throw new Error(failed.message)
  if (!claim.data) throw new Error('ไม่พบใบเคลมของงานนี้ โหลดหน้าใหม่แล้วลองอีกครั้ง')
  const jobs = ((made.data ?? []) as Record<string, unknown>[]).map(j => toClaimJob(j, new Map()))
  return claimDelivery(joinClaims([toClaimRow(claim.data as Record<string, unknown>)], jobs)[0])
}

async function load(jobId: string, signal: AbortSignal): Promise<Loaded | null> {
  if (!supabase) throw new Error('ยังไม่ได้ตั้งค่า Supabase')
  const [live, spec] = await Promise.all([
    supabase.from('job_live').select('confirmation_no, customer_name, job_name, product_type_code, qty, unit, phase, mockup_path, claim').eq('id', jobId).abortSignal(signal).maybeSingle(),
    supabase.from('jobs').select('spec').eq('id', jobId).abortSignal(signal).maybeSingle(),
  ])
  const failed = live.error ?? spec.error
  if (failed) throw new Error(failed.message)
  if (!live.data) return null
  const row = live.data as Row
  const product = await supabase.from('product_types').select('name').eq('code', row.product_type_code).abortSignal(signal).maybeSingle()
  if (product.error) throw new Error(product.error.message)
  const claimId = toJobClaim(row.claim)?.id
  const claim = claimId === undefined ? null : await loadClaim(claimId, signal)
  const answers = (spec.data as { spec?: unknown } | null)?.spec
  const all = specMockups(answers, row.mockup_path ?? null)
  const pics = all.slice(0, MAX_PICS)
  const urls = pics.length ? await signMockups(pics.map(p => p.path)) : new Map<string, string>()
  return {
    job: {
      no: claim?.no ?? row.confirmation_no, customer: row.customer_name, jobName: row.job_name ?? '', product: product.data?.name ?? row.product_type_code,
      qty: claim?.qty ?? row.qty, unit: row.unit,
      mockups: pics.flatMap(p => { const url = urls.get(p.path); return url ? [{ name: p.name, url }] : [] }),
    },
    pics: all.length,
    info: deliveryInfo(answers, row.qty, !!claim),
    done: row.phase === 'done',
    claim,
  }
}

export default function DeliveryNotePage({ jobId }: { jobId: string }) {
  const [state, setState] = useState<State>(() => ({ status: isJobId(jobId) ? 'loading' : 'missing' }))
  useEffect(() => {
    if (!isJobId(jobId)) return
    const controller = new AbortController()
    load(jobId.toLowerCase(), controller.signal).then(
      data => { if (!controller.signal.aborted) setState(data ? { status: 'ready', data } : { status: 'missing' }) },
      (e: unknown) => { if (!controller.signal.aborted) setState({ status: 'error', message: thaiError(e instanceof Error ? e.message : undefined) }) },
    )
    return () => controller.abort()
  }, [jobId])

  const message = state.status === 'loading' ? <p role="status" className="text-muted"><Tr th="กำลังโหลดใบจัดส่ง…" /></p>
    : state.status === 'missing' ? <p role="alert" className="text-danger"><Tr th="ไม่พบงานนี้" /></p>
    : state.status === 'error' ? <p role="alert" className="text-danger"><Tr th="โหลดใบจัดส่งไม่สำเร็จ · {reason}" vars={{ reason: { th: state.message } }} /></p>
    : !state.data.done ? <p role="status" className="text-warn"><Tr th="งาน {no} ยังไม่เสร็จ · พิมพ์ใบจัดส่งได้เมื่อ QC + Packing กดเสร็จแล้ว" vars={{ no: state.data.job.no }} /></p>
    : state.data.claim?.waiting.length ? <p role="status" className="text-warn"><Tr th="งานเคลม {no} ยังทำไม่ครบ รอ {jobs} · พิมพ์ใบจัดส่งได้เมื่อ QC + Packing กดเสร็จครบ" vars={{ no: state.data.claim.no, jobs: state.data.claim.waiting.join(' · ') }} /></p>
    : null
  if (message || state.status !== 'ready') return (
    <div className="mx-auto max-w-xl p-4 sm:p-6">
      <Card className="p-5"><h1 className="mb-2 text-xl font-bold"><Tr inline th="ใบจัดส่ง" /></h1>{message}</Card>
    </div>
  )
  return <NoteEditor {...state.data} />
}

// วัดความสูงจริงทุกขั้นนอกจอ แล้วใช้ขั้นที่ตัวหนังสือใหญ่สุดซึ่งลงหน้าเดียว · วัดใหม่เองเมื่อฟอนต์เว็บโหลดเสร็จ
function useOnePageFit() {
  const box = useRef<HTMLDivElement>(null)
  const [fit, setFit] = useState(0)
  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    const measure = () => setFit(pickFit(Array.from(el.children, c => c.getBoundingClientRect().height), A4_LIMIT_MM * MM))
    const watch = new ResizeObserver(measure)
    for (const c of el.children) watch.observe(c)
    measure()
    return () => watch.disconnect()
  }, [])
  return { box, fit }
}

function NoteEditor({ job, info, pics, claim }: Loaded) {
  const [to, setTo] = useState<Recipient>({ contact: info.contact, phone: info.phone, address: info.address })
  const [boxes, setBoxes] = useState('')
  const [note, setNote] = useState('')
  const t = useT()
  const { box, fit } = useOnePageFit()
  const unsaved = useUnsaved()
  const missing = missingRecipient(to, info.method)
  const sheet: SheetData = { job, info, to, extra: { boxes, note } }
  const set = (key: keyof Recipient) => (e: { target: { value: string } }) => setTo(prev => ({ ...prev, [key]: e.target.value }))
  const warn = 'rounded-xl bg-warn-soft px-3 py-2 font-medium text-warn'

  return (
    <div {...unsaved} className="mx-auto grid max-w-3xl grid-cols-[minmax(0,1fr)] gap-4 p-4 sm:p-6">
      <Card>
        <CardHeader icon={IconTruck} title={<><Tr inline th="ใบจัดส่ง" /> · {job.no}</>} sub={`${job.customer} · ${info.method || t('ไม่ได้ระบุวิธีรับสินค้า')}`} />
        <div className="grid gap-3 px-5 pb-5">
          {claim && claim.fine > 0 && <p role="status" className={warn}><Tr th="ไม่พบปัญหา {n} {unit} · คืนลูกค้าพร้อมกัน" vars={{ n: claim.fine, unit: { th: job.unit } }} /></p>}
          {claim && claim.parts.length > 1 && <p role="status" className={warn}><Tr th="ใบนี้รวม {jobs} แล้ว · พิมพ์ครั้งเดียว" vars={{ jobs: claim.parts.join(' · ') }} /></p>}
          {missing.length > 0 && (
            <p role="status" className={warn}><Tr th="ใบยืนยันไม่มี {fields} · ใส่ด้านล่างก่อนพิมพ์ ถ้าเว้นว่างใบจะมีเส้นให้เขียนเอง" vars={{ fields: missing.map(th => ({ th })) }} /></p>
          )}
          {pics === 0 && <p role="status" className={warn}><Tr th="งานนี้ไม่มีรูปม็อคอัพ · ให้แอดมินเพิ่มรูปที่รายละเอียดงาน แล้วเปิดหน้านี้ใหม่" /></p>}
          {pics > MAX_PICS && <p role="status" className="text-muted"><Tr th="งานนี้มี {n} รูป · ใบแสดง {max} รูปแรก" vars={{ n: pics, max: MAX_PICS }} /></p>}
          {Math.min(pics, MAX_PICS) > job.mockups.length && <p role="status" className={warn}><Tr th="โหลดรูปม็อคอัพไม่ครบ · โหลดหน้าใหม่ก่อนพิมพ์" /></p>}
          {fit === TOTAL_ONLY && info.items.length > 0 && <p role="status" className={warn}><Tr th="รายการเยอะเกิน 1 หน้า · ใบจะแสดงยอดรวม แล้วอ้างรายละเอียดตามใบยืนยันการผลิต" /></p>}
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="grid gap-1 font-medium"><Tr inline th="ผู้ติดต่อ" /><input maxLength={100} value={to.contact} onChange={set('contact')} className={fieldClass} /></label>
            <label className="grid gap-1 font-medium"><Tr inline th="เบอร์โทร" /><input type="tel" maxLength={60} value={to.phone} onChange={set('phone')} className={fieldClass} /></label>
          </div>
          {info.method !== PICKUP && <label className="grid gap-1 font-medium"><Tr inline th="ที่อยู่จัดส่ง" /><textarea rows={3} value={to.address} onChange={set('address')} className={`${fieldClass} pt-2`} /></label>}
          <label className="grid gap-1 font-medium"><Tr inline th="หมายเหตุ (พิมพ์ลงทั้ง 2 ฉบับ ลูกค้าเห็น)" />
            <textarea rows={2} maxLength={300} value={note} onChange={e => setNote(e.target.value)} className={`${fieldClass} pt-2`} placeholder={t('เช่น โทรก่อนถึง 30 นาที · เว้นว่าง = มีเส้นให้เขียนเอง')} />
          </label>
          {info.packNote && <p className="text-muted"><Tr th="หมายเหตุการแพ็คจากใบยืนยัน (ไม่พิมพ์ลงใบ): {note}" vars={{ note: info.packNote }} /></p>}
          <label className="grid gap-1 font-medium"><Tr inline th="จำนวนกล่อง / ถุง" /><input {...numericText} value={boxes} onChange={e => setBoxes(digitsOnly(e.target.value))} className={fieldClass} placeholder={t('เว้นว่าง = เขียนเอง')} /></label>
          <p className="text-muted"><Tr th="ที่แก้ในหน้านี้ใช้กับใบที่พิมพ์ครั้งนี้เท่านั้น ไม่เปลี่ยนใบยืนยัน · ให้ลงชื่อทั้ง 2 ฉบับ: ต้นฉบับให้ลูกค้า สำเนานำกลับโรงงาน" /></p>
          <button type="button" onClick={() => void printWhenFontsReady()} className={primaryBtn}><IconPrinter className="size-5 shrink-0" /><Tr th="พิมพ์ต้นฉบับ + สำเนา" /></button>
        </div>
      </Card>
      <Card className="dn-preview p-2 sm:p-4"><DeliverySheet copy="original" fit={fit} {...sheet} /></Card>
      {createPortal(
        <div ref={box} className="dn-measure" aria-hidden="true">
          {SHEET_FITS.map((f, i) => <DeliverySheet key={`${f.pt}/${f.cols}`} copy="copy" fit={i} {...sheet} />)}
        </div>, document.body)}
      {createPortal(
        <div className="po-print">
          <style>{'@page { size: A4; margin: 0; }'}</style>
          <DeliveryPrintPage copy="original" fit={fit} {...sheet} />
          <DeliveryPrintPage copy="copy" fit={fit} {...sheet} />
        </div>, document.body)}
    </div>
  )
}
