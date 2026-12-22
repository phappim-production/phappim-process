import type { Job } from '../proto/model.ts'
import { returnCounts, type Claim } from './claims.ts'
import { specVariants, type Variant } from './jobMockups.ts'

export const PICKUP = 'ลูกค้ารับเองที่โรงงาน'

export type Recipient = { contact: string; phone: string; address: string }
export type DeliveryInfo = Recipient & {
  method: string; admin: string; adminPhone: string; packNote: string
  items: Variant[]
}

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)

// ตรงกับ isNone ในฟอร์มใบยืนยัน · แอดมินใส่ขีดแทนช่องที่ไม่รู้ ต้องนับว่าข้อมูลขาด
const NOTHING = /^(-+|—|ไม่มี|ไม่ต้อง)$/

function answer(from: Obj, key: string): string {
  if (from[`${key}__na`]) return ''
  const v = from[key]
  const text = typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : ''
  return NOTHING.test(text) ? '' : text
}

/** qty = จำนวนของงานใบนี้ */
export function deliveryInfo(spec: unknown, qty: number, claim: boolean): DeliveryInfo {
  const s = isObj(spec) ? spec : {}
  const h = isObj(s.h) ? s.h : {}
  const part = isObj(s.p) && typeof s.product === 'string' ? s.p[s.product] : null
  const variants = specVariants(spec, 0)
  // งานที่แบ่ง งานเคลม และงานที่นับหลังตัด ใช้สเปกของทั้งออร์เดอร์ ยอดต่อไซซ์จึงไม่ใช่ของที่ส่งในใบนี้
  const exact = !claim && variants.reduce((sum, v) => sum + v.qty, 0) === qty
  return {
    contact: answer(h, 'contact'), phone: answer(h, 'phone'), address: answer(h, 'address'),
    method: answer(h, 'delivery'), admin: answer(h, 'admin'), adminPhone: answer(h, 'admin_phone'),
    packNote: isObj(part) ? answer(part, 'box_note') : '',
    items: exact ? variants : [],
  }
}

// รายการเยอะย่อตัวหนังสือและแบ่งคอลัมน์ทีละขั้น ให้ใบจบใน 1 หน้า · ขั้นสุดท้ายเหลือยอดรวมแล้วอ้างใบยืนยัน
export type SheetFit = { pt: number; cols: number; dense?: true }
export const SHEET_FITS: readonly SheetFit[] = [
  { pt: 13, cols: 1 }, { pt: 11, cols: 1 }, { pt: 11, cols: 2 },
  { pt: 10, cols: 2, dense: true }, { pt: 9, cols: 3, dense: true }, { pt: 8, cols: 3, dense: true }, { pt: 13, cols: 0 },
]
export const TOTAL_ONLY = SHEET_FITS.length - 1

export function pickFit(heights: readonly number[], limit: number): number {
  const i = heights.findIndex(h => h <= limit)
  return i < 0 ? TOTAL_ONLY : i
}

export function inColumns<T>(rows: readonly T[], cols: number): T[][] {
  const per = Math.ceil(rows.length / Math.max(1, cols))
  return Array.from({ length: Math.ceil(rows.length / per) }, (_, i) => rows.slice(i * per, (i + 1) * per))
}

export function readyToShip(jobs: readonly Job[]): Job[] {
  return jobs.filter(j => j.phase === 'done' && !j.delivered && j.developOrderId === undefined)
    .sort((a, b) => (b.doneAt?.getTime() ?? 0) - (a.doneAt?.getTime() ?? 0))
}

export type ClaimDelivery = { no: string; qty: number; fine: number; parts: string[]; waiting: string[] }

// ลูกค้าเซ็นรับครั้งเดียว ใบจึงนับทุกชิ้นที่คืน รวมงานที่แบ่งและตัวที่ QC ไม่พบปัญหา
export function claimDelivery(c: Pick<Claim, 'no' | 'decision' | 'received' | 'defective' | 'made'>): ClaimDelivery {
  const { total, fine } = returnCounts(c)
  return { no: c.no, qty: total, fine, parts: c.made.map(j => j.no), waiting: c.made.filter(j => j.phase !== 'done').map(j => j.no) }
}

export function missingRecipient(r: Recipient, method: string): string[] {
  const need: [string, string][] = [['ผู้ติดต่อ', r.contact], ['เบอร์โทร', r.phone]]
  if (method !== PICKUP) need.push(['ที่อยู่จัดส่ง', r.address])
  return need.filter(([, v]) => !v.trim()).map(([label]) => label)
}
