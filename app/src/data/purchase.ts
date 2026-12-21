import { supabase } from '../lib/supabase'
import { rpc, type RpcResult } from './useFactoryData'
import { thaiError } from './live'

export type PoStatus = 'pending' | 'ordered' | 'cancelled'
export type PoStage = 'pending' | 'ordered' | 'received' | 'closed' | 'cancelled'

export type PoLine = {
  id: number; seq: number; materialId: number | null; name: string; qty: number; unit: string; note: string | null
  receivedAt: string | null; gone: boolean; price: number | null; eta: string | null
}
export type PoJob = { id: string; no: string; customer: string; jobName: string; product: string | null; due: string; phase: string }
export type PurchaseOrder = {
  id: number; docNo: string; jobId: string; status: PoStatus; supplier: string | null; note: string | null
  issuedBy: string | null; issuedAt: string; orderedBy: string | null; orderedAt: string | null; eta: string | null
  cancelledAt: string | null; cancelReason: string | null; job: PoJob | null; lines: PoLine[]
}
export type PoMaterial = { id: number; name: string; checked_at: string | null; eta: string | null; stock_item_id: number | null; key: string | null }
export type DraftLine = { materialId: number; name: string; qty: string; unit: string; note: string }

export const MAX_PO_LINES = 30
export const PO_STAGE_LABEL: Record<PoStage, string> = { pending: 'รอสั่งซื้อ', ordered: 'สั่งแล้ว รอของ', received: 'ได้รับครบ', closed: 'ปิดตามงาน', cancelled: 'ยกเลิก' }
export const FACTORY_NAME = 'ภาพพิมพ์ 142'

type PoRow = {
  id: number; doc_no: string; job_id: string; status: PoStatus; supplier: string | null; note: string | null
  issued_by: string | null; issued_at: string; ordered_by: string | null; ordered_at: string | null; eta: string | null
  cancelled_at: string | null; cancel_reason: string | null
  jobs: { id: string; confirmation_no: string; customer_name: string; job_name: string; product_type_code: string | null; due_date: string; phase: string } | null
}
type LineRow = { id: number; po_id: number; seq: number; material_id: number | null; name: string; qty: number | string; unit: string; note: string | null }

const PAGE = 1000
const ID_CHUNK = 150
const PO_COLUMNS = 'id, doc_no, job_id, status, supplier, note, issued_by, issued_at, ordered_by, ordered_at, eta, cancelled_at, cancel_reason, jobs(id, confirmation_no, customer_name, job_name, product_type_code, due_date, phase)'

function db() {
  if (!supabase) throw new Error('ยังไม่ได้ตั้งค่า Supabase')
  return supabase
}

async function rows<T>(query: PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<T[]> {
  const { data, error } = await query
  if (error) throw new Error(thaiError(error.message))
  return (data ?? []) as T[]
}

// Supabase ส่งได้ครั้งละ 1000 แถว · ต้องดึงเป็นหน้าไม่งั้นรายการหายเงียบ
async function allRows<T>(page: (from: number, to: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<T[]> {
  const out: T[] = []
  for (let from = 0; ; from += PAGE) {
    const got = await rows<T>(page(from, from + PAGE - 1))
    out.push(...got)
    if (got.length < PAGE) return out
  }
}

// รายการ id ยาวทำให้ URL เกินขนาด · แบ่งดึงทีละชุด · ได้เต็มเพดานแถว = อาจถูกตัด แบ่งครึ่งแล้วดึงใหม่
async function byIds<T>(ids: readonly number[], fetch: (chunk: number[]) => PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<T[]> {
  const whole = async (chunk: number[]): Promise<T[]> => {
    const got = await rows<T>(fetch(chunk))
    if (got.length < PAGE || chunk.length === 1) return got
    const half = Math.ceil(chunk.length / 2)
    return (await Promise.all([whole(chunk.slice(0, half)), whole(chunk.slice(half))])).flat()
  }
  const chunks: number[][] = []
  for (let i = 0; i < ids.length; i += ID_CHUNK) chunks.push(ids.slice(i, i + ID_CHUNK))
  return (await Promise.all(chunks.map(whole))).flat()
}

// ได้รับครบ = ทุกรายการในเช็คลิสต์ติ๊กแล้ว · งานเสร็จแล้วยังรับของต่อได้ · งานถูกยกเลิก = ปิดตามงาน (ฐานข้อมูลไม่ให้ทำต่อ)
export function poStage(po: Pick<PurchaseOrder, 'status' | 'lines' | 'job'>): PoStage {
  if (po.status === 'cancelled') return 'cancelled'
  if (po.status === 'ordered' && po.lines.length > 0 && po.lines.every(l => l.receivedAt || l.gone)) return 'received'
  if (po.job?.phase === 'cancelled') return 'closed'
  return po.status
}

export function isPoLate(po: PurchaseOrder, now: Date): boolean {
  return poStage(po) === 'ordered' && !!po.eta && new Date(po.eta).getTime() < now.getTime()
}

// วันของถึงของรายการนี้ต่างจากวันในใบ (เลื่อนเฉพาะรายการ)
export function lineEta(po: Pick<PurchaseOrder, 'status' | 'eta'>, l: PoLine): string | null {
  if (po.status !== 'ordered' || l.receivedAt || l.gone || !l.eta || !po.eta) return null
  return new Date(l.eta).getTime() === new Date(po.eta).getTime() ? null : l.eta
}

// เลยวันของถึงก่อน → งานใกล้กำหนดส่งก่อน → งานเสร็จแล้วรอของ · ใบที่จบแล้วเรียงใหม่ไปเก่า
export function sortPurchaseOrders(orders: readonly PurchaseOrder[], now: Date): PurchaseOrder[] {
  const rank = (o: PurchaseOrder) => isPoLate(o, now) ? 0 : !['pending', 'ordered'].includes(poStage(o)) ? 3 : o.job?.phase === 'done' ? 2 : 1
  const issued = (o: PurchaseOrder) => new Date(o.issuedAt).getTime()
  const due = (o: PurchaseOrder) => o.job?.due ?? '9999-12-31'
  return [...orders].sort((a, b) => {
    const r = rank(a)
    if (r !== rank(b)) return r - rank(b)
    if (r === 3) return issued(b) - issued(a) || b.id - a.id
    return due(a).localeCompare(due(b)) || issued(a) - issued(b) || a.id - b.id
  })
}

const squash = (text: string) => text.toLowerCase().replace(/\s+/g, '')
export function poMatchesQuery(o: PurchaseOrder, query: string): boolean {
  const q = squash(query)
  return [o.docNo, o.job?.no, o.job?.customer, o.job?.jobName, o.supplier, ...o.lines.map(l => l.name)].some(x => !!x && squash(x).includes(q))
}

export async function loadPurchaseOrders({ jobId, prices }: { jobId?: string; prices: boolean }): Promise<PurchaseOrder[]> {
  const pos = await allRows<PoRow>((from, to) => {
    const base = db().from('purchase_orders').select(PO_COLUMNS)
    return (jobId ? base.eq('job_id', jobId) : base).order('issued_at', { ascending: false }).order('id', { ascending: false }).range(from, to)
  })
  if (!pos.length) return []
  const lines = (await byIds<LineRow>(pos.map(p => p.id), c => db().from('purchase_order_lines').select('id, po_id, seq, material_id, name, qty, unit, note').in('po_id', c)))
    .sort((a, b) => a.seq - b.seq)
  const materialIds = [...new Set(lines.flatMap(l => l.material_id ? [l.material_id] : []))]
  const [materials, priceRows] = await Promise.all([
    byIds<{ id: number; checked_at: string | null; eta: string | null }>(materialIds, c => db().from('job_materials').select('id, checked_at, eta').in('id', c)),
    prices ? byIds<{ line_id: number; price: number | string }>(lines.map(l => l.id), c => db().from('purchase_order_prices').select('line_id, price').in('line_id', c)) : Promise.resolve([]),
  ])
  const materialOf = new Map(materials.map(m => [m.id, m]))
  const priceOf = new Map(priceRows.map(p => [p.line_id, Number(p.price)]))
  return pos.map(p => ({
    id: p.id, docNo: p.doc_no, jobId: p.job_id, status: p.status, supplier: p.supplier, note: p.note,
    issuedBy: p.issued_by, issuedAt: p.issued_at, orderedBy: p.ordered_by, orderedAt: p.ordered_at, eta: p.eta,
    cancelledAt: p.cancelled_at, cancelReason: p.cancel_reason,
    job: p.jobs && { id: p.jobs.id, no: p.jobs.confirmation_no, customer: p.jobs.customer_name, jobName: p.jobs.job_name, product: p.jobs.product_type_code, due: p.jobs.due_date, phase: p.jobs.phase },
    lines: lines.filter(l => l.po_id === p.id).map(l => ({
      id: l.id, seq: l.seq, materialId: l.material_id, name: l.name, qty: Number(l.qty), unit: l.unit, note: l.note,
      receivedAt: l.material_id ? materialOf.get(l.material_id)?.checked_at ?? null : null,
      eta: l.material_id ? materialOf.get(l.material_id)?.eta ?? null : null,
      gone: !l.material_id || !materialOf.has(l.material_id),
      price: priceOf.get(l.id) ?? null,
    })),
  }))
}

export async function loadJobMaterials(jobId: string): Promise<PoMaterial[]> {
  return rows<PoMaterial>(db().from('job_materials').select('id, name, checked_at, eta, stock_item_id, key').eq('job_id', jobId).order('id'))
}

const onPo = (orders: readonly PurchaseOrder[], po: number | null) =>
  new Set(orders.filter(o => o.id === po).flatMap(o => o.lines.flatMap(l => l.materialId ? [l.materialId] : [])))

// ตรงกับ private.po_check_lines: ฟิล์ม · ของสต็อก · ได้รับแล้ว (ยกเว้นที่อยู่ในใบที่กำลังแก้) · อยู่ในใบอื่นที่ยังไม่ยกเลิก ซื้อไม่ได้
export function buyableMaterials(materials: readonly PoMaterial[], orders: readonly PurchaseOrder[], exceptPo: number | null = null): PoMaterial[] {
  const taken = new Set(orders.filter(o => o.status !== 'cancelled' && o.id !== exceptPo).flatMap(o => o.lines.flatMap(l => l.materialId ? [l.materialId] : [])))
  const mine = onPo(orders, exceptPo)
  return materials.filter(m => !m.key && !m.stock_item_id && (!m.checked_at || mine.has(m.id)) && !taken.has(m.id))
}

const THAI_DIGITS = '๐๑๒๓๔๕๖๗๘๙'
export const asciiDigits = (text: string) => text.replace(/[๐-๙]/g, d => String(THAI_DIGITS.indexOf(d)))

// จุลภาคได้เฉพาะคั่นหลักพัน · "1,5" ไม่ใช่ 1.5 และไม่ใช่ 15
export function parseAmount(text: string): number | null {
  const t = asciiDigits(text).trim()
  if (!/^(\d{1,3}(,\d{3})+|\d+)(\.\d+)?$/.test(t)) return null
  const n = Number(t.replace(/,/g, ''))
  return Number.isFinite(n) ? n : null
}

export function parsePoQty(text: string): number | null {
  const n = parseAmount(text)
  if (n === null || !/^[^.]*(\.\d{1,3})?$/.test(asciiDigits(text).trim())) return null
  return n > 0 && n <= 1_000_000 ? n : null
}

export const MAX_PO_PRICE = 100_000_000

export function draftProblem(lines: readonly DraftLine[]): string | null {
  if (!lines.length) return 'เลือกวัตถุดิบที่จะซื้ออย่างน้อย 1 รายการ'
  if (lines.length > MAX_PO_LINES) return `ใบจัดซื้อ 1 ใบไม่เกิน ${MAX_PO_LINES} รายการ`
  for (const l of lines) {
    if (parsePoQty(l.qty) === null) return `ใส่จำนวนที่จะซื้อของ "${l.name}" (ตัวเลขมากกว่า 0)`
    if (!l.unit.trim()) return `ใส่หน่วยของ "${l.name}" เช่น หลา ม้วน ชิ้น`
  }
  return null
}

export const draftPayload = (lines: readonly DraftLine[]) =>
  lines.map(l => ({ material_id: l.materialId, qty: parsePoQty(l.qty), unit: l.unit.trim(), note: l.note.trim() || null }))

const clean = (text: string | null | undefined) => (text ?? '').replace(/\s+/g, ' ').trim()

export function qtyText(qty: number): string {
  return qty.toLocaleString('th-TH', { maximumFractionDigits: 3 })
}

export function thaiBuddhistDate(at: Date): string {
  return at.toLocaleDateString('th-TH', { timeZone: 'Asia/Bangkok', day: 'numeric', month: 'short', year: 'numeric' })
}

export function thaiDateTime(iso: string): string {
  return new Date(iso).toLocaleString('th-TH', { timeZone: 'Asia/Bangkok', day: 'numeric', month: 'short', year: '2-digit', hour: '2-digit', minute: '2-digit' })
}

// รูปแบบข้อความที่เจ้าของใช้สั่งของทาง LINE · ช่องที่ไม่มีข้อมูลใส่ "-" · ไม่ใส่ราคา
export function poLineText(po: PurchaseOrder, opts: { product: string; contact: string; now: Date }): string {
  const dash = (text: string | null | undefined) => clean(text) || '-'
  const items = po.lines.map(l => `${l.name}${l.note ? ` (${clean(l.note)})` : ''}`)
  const amounts = po.lines.map(l => `${qtyText(l.qty)} ${l.unit}`)
  const many = po.lines.length > 1
  const L = [`ใบจัดซื้อ ${po.docNo}`, '', `วันที่ : ${thaiBuddhistDate(opts.now)}`, `รหัสคู่ค้า : ${dash(po.supplier)}`, `รหัสสินค้า : ${dash(opts.product)}`]
  if (many) {
    po.lines.forEach((_, i) => L.push(`วัตถุดิบ ${i + 1} : ${items[i]}`, `จำนวน ${i + 1} : ${amounts[i]}`))
  } else {
    L.push(`วัตถุดิบ : ${items[0] ?? '-'}`, `จำนวน : ${amounts[0] ?? '-'}`)
  }
  L.push(`PoNo. : ${po.docNo}`, `ส่งที่โรงงาน : ${FACTORY_NAME}`, `ผู้ติดต่อ : ${dash(opts.contact)}`)
  if (clean(po.note)) L.push(`หมายเหตุ : ${clean(po.note)}`)
  return L.join('\n')
}

export function poTotal(po: PurchaseOrder): number | null {
  const priced = po.lines.filter(l => l.price !== null)
  return priced.length ? priced.reduce((s, l) => s + (l.price ?? 0), 0) : null
}

export const issuePurchaseOrder = (jobId: string, lines: readonly DraftLine[], supplier: string, note: string): Promise<RpcResult<{ id: number; doc_no: string }>> =>
  rpc('issue_purchase_order', { p_job: jobId, p_lines: draftPayload(lines), p_supplier: supplier.trim() || null, p_note: note.trim() || null })
export const updatePurchaseOrder = (po: number, lines: readonly DraftLine[], supplier: string, note: string) =>
  rpc('update_purchase_order', { p_po: po, p_lines: draftPayload(lines), p_supplier: supplier.trim() || null, p_note: note.trim() || null })
export const cancelPurchaseOrder = (po: number, reason: string) => rpc('cancel_purchase_order', { p_po: po, p_reason: reason.trim() })
export const markPoOrdered = (po: number, eta: Date, supplier: string, reason: string) =>
  rpc('mark_po_ordered', { p_po: po, p_eta: eta.toISOString(), p_supplier: supplier.trim() || null, p_reason: reason.trim() || null })
export const receivePoLine = (line: number, received: boolean) => rpc('receive_po_line', { p_line: line, p_received: received })
export const setPoPrice = (line: number, price: number | null) => rpc('set_po_price', { p_line: line, p_price: price })
