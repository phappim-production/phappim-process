// ใบงานบริการ (ลูกค้าส่งของมา) · ต้องตรงกับ private.service_kind / service_route / spec_product ในฐานข้อมูล
import { ROUTES, type Job, type RouteCode } from '../proto/model.ts'
import { yearOutOfRange } from '../proto/format.ts'

type Spec = Record<string, unknown>
const isRecord = (v: unknown): v is Spec => typeof v === 'object' && v !== null && !Array.isArray(v)
const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '')

export const SERVICE_ROUTES: readonly RouteCode[] = ['cut_sew', 'sew_only', 'print_only', 'print_press_only', 'press_only', 'dtf_only']
const PRINT_PAPER = 'ส่งกระดาษให้ลูกค้า (ลูกค้ารีดเอง)'
const PRINT_ON_FABRIC = 'พิมพ์แล้วรีดลงผ้าของลูกค้า'
const FILM_FACTORY = 'โรงงานสั่งฟิล์ม'
const FILM_CUSTOMER = 'ลูกค้าส่งฟิล์มมาเอง'

function part(spec: Spec, form: string): Spec {
  const p = spec.p
  const own = isRecord(p) ? p[form] : undefined
  return isRecord(own) ? own : {}
}

export function serviceRoute(spec: Spec): RouteCode | null {
  switch (spec.product) {
    case 'svc_cut_sew': return 'cut_sew'
    case 'svc_sew': return 'sew_only'
    case 'svc_print': return part(spec, 'svc_print').print_output === PRINT_ON_FABRIC ? 'print_press_only' : 'print_only'
    case 'svc_press': return 'press_only'
    case 'svc_dtf': return 'dtf_only'
    case 'svc_uvdtf': return 'outside'
    default: return null
  }
}

/** ช่องที่กำหนดขั้นตอนผลิตซึ่งใบยังไม่ได้เลือก · receive_job ปฏิเสธด้วยเงื่อนไขเดียวกัน */
export function serviceChoiceMissing(spec: Spec): string | null {
  if (spec.product === 'svc_print' && ![PRINT_PAPER, PRINT_ON_FABRIC].includes(text(part(spec, 'svc_print').print_output))) return 'ลูกค้าได้อะไรกลับ'
  if (spec.product === 'svc_dtf' && ![FILM_FACTORY, FILM_CUSTOMER].includes(text(part(spec, 'svc_dtf').film_source))) return 'ฟิล์ม DTF (โรงงานสั่งหรือลูกค้าส่งมา)'
  return null
}

const GARMENT_FORMS = ['svc_sew', 'svc_cut_sew']
export const picksGarment = (spec: Spec) => typeof spec.product === 'string' && GARMENT_FORMS.includes(spec.product)

/** null = ใบที่ต้องเลือกสินค้าที่จะเย็บ แต่ยังไม่ได้เลือก */
export function specProduct(spec: Spec): string | null {
  if (typeof spec.product !== 'string') return null
  if (!picksGarment(spec)) return spec.product
  return text(part(spec, spec.product).garment_code) || null
}

export const SERVICE_ROUTE_HINT = 'ใบนี้เป็นสินค้าผลิตทั้งตัว · งานที่ลูกค้าส่งของมา (ตัด + เย็บ หรือ เย็บ / พิมพ์ / รีด / DTF อย่างเดียว) ให้ทำใบงานบริการในฟอร์มใบยืนยัน (ระบบเลือกเส้นทางให้เอง)'
// ตัดอย่างเดียวใช้ได้กับสินค้าทุกชนิด จึงไม่อยู่ใน SERVICE_ROUTES แต่แสดงในกลุ่มเดียวกันให้หาเจอ
export const SERVICE_GROUP: readonly RouteCode[] = ['cut_only', ...SERVICE_ROUTES]
export const routeOptionLabel = (r: RouteCode) => r === 'cut_only' ? `ตัดอย่างเดียว (${ROUTES.cut_only.name})` : ROUTES[r].name

// เส้นทางงานบริการใช้ได้กับสินค้า "งานบริการ" เท่านั้น (ฐานข้อมูลปฏิเสธสินค้าอื่น)
export function pickRoute(cur: { product: string, route: RouteCode | null }, route: RouteCode | null, productLocked: boolean) {
  const service = !!route && SERVICE_ROUTES.includes(route)
  return { route, product: service && !productLocked ? 'service' : cur.product }
}
export function pickProduct(cur: { product: string, route: RouteCode | null }, product: string) {
  const dropRoute = product !== 'service' && !!cur.route && SERVICE_ROUTES.includes(cur.route)
  return { product, route: dropRoute ? null : cur.route }
}
export const CUSTOMER_FABRIC_HINT = 'ลูกค้าส่งผ้ามาเอง: ให้ทำใบในหมวดงานบริการของฟอร์มใบยืนยันแทนใบนี้ · ผ้าผืนที่ต้องตัดแล้วเย็บ = ใบ "ตัด + เย็บ" · ผ้าที่ตัดมาแล้ว = ใบ "เย็บอย่างเดียว" · ถ้าใช้ใบนี้ต่อ ให้เลือกเส้นทาง "ไม่มีงานพิมพ์" (ตัด → เย็บ)'

export function customerFabric(spec: Spec): boolean {
  if (serviceRoute(spec) || typeof spec.product !== 'string') return false
  const methods = part(spec, spec.product).print_method
  return Array.isArray(methods) && methods.some(m => text(m).startsWith('ลูกค้าส่งผ้ามาเอง'))
}

// ข้อความตัวเลือกใน production-confirmation.html (CUT_ALL) และ private.spec_cut_all ห้ามเปลี่ยนคำ
const CUT_ALL = 'ตัดจนผ้าลูกค้าหมด (นับจำนวนหลังตัด)'
export const CUT_ALL_HINT = 'ตัดจนผ้าลูกค้าหมด: รับงานได้โดยไม่ต้องมีจำนวน (ถ้ามีเป็นยอดประมาณ) · สถานีตัดนับแล้วบันทึกจำนวนจริงเข้าระบบเอง ไม่ต้องทำใบแก้ · ก่อนบันทึกจำนวน QC ยังเริ่มไม่ได้'

export function cutAllFabric(spec: Spec): boolean {
  if (typeof spec.product !== 'string') return false
  const picked = part(spec, spec.product).cut_all
  return Array.isArray(picked) && picked.includes(CUT_ALL)
}

export const UVDTF_UNITS = ['แผ่น', 'ชิ้น'] as const

// ใบ UV DTF เลือกนับเป็นแผ่นหรือชิ้นได้ · ใบอื่นใช้หน่วยของสินค้า
export function serviceUnit(spec: Spec, productUnit: string): string {
  if (spec.product !== 'svc_uvdtf') return productUnit
  const u = text(part(spec, 'svc_uvdtf').uv_unit)
  return (UVDTF_UNITS as readonly string[]).includes(u) ? u : productUnit
}

export const customerFilm = (spec: Spec) => spec.product === 'svc_dtf' && part(spec, 'svc_dtf').film_source === FILM_CUSTOMER

// รายการตั้งต้นของขั้นรอผลิต = ของที่ลูกค้าส่งมาตามใบ · วันคาดว่าได้รับ = วันที่ของจะถึงโรงงาน (นับถึงสิ้นวันทำงาน 17:00)
export function suppliedChecklist(spec: Spec): { name: string; eta: Date | null }[] {
  if (!serviceRoute(spec) || typeof spec.product !== 'string') return []
  const own = part(spec, spec.product)
  const day = text(own.supply_date)
  const eta = /^\d{4}-\d{2}-\d{2}$/.test(day) && !yearOutOfRange(day) ? new Date(`${day}T17:00:00+07:00`) : null
  const rows = Array.isArray(own.supplied) ? own.supplied : []
  const names = rows.flatMap(r => {
    if (!isRecord(r)) return []
    const name = text(r.item).replace(/\s+/gu, ' ')
    if (!name) return []
    const qty = Number(r.qty)
    const amount = Number.isFinite(qty) && qty > 0 ? ` ${qty.toLocaleString('th-TH')} ${text(r.unit)}`.trimEnd() : ''
    const bySize = Object.entries(r).flatMap(([k, v]) => {
      const n = Number(v)
      return k.startsWith('sz:') && Number.isFinite(n) && n > 0 ? [`${k.slice(3)} ${n.toLocaleString('th-TH')}`] : []
    })
    const note = text(r.note)
    return [`${name}${amount}${bySize.length ? ` · ${bySize.join(' ')}` : ''}${note ? ` (${note})` : ''}`.slice(0, 80)]
  })
  if (customerFilm(spec)) names.push('ฟิล์ม DTF ของลูกค้า')
  return [...new Set(names)].slice(0, 30).map(name => ({ name, eta }))
}

// การ์ดงานบริการบอกขั้นที่ทำก่อนชื่อสินค้า · ชื่อสินค้า svc_* บอกบริการอยู่แล้ว (แต่พิมพ์มี 2 แบบ) จึงใช้ชื่อเส้นทางแทน
export function serviceLabel(j: Pick<Job, 'route' | 'product' | 'productCode'>): { service: string | null; product: string } {
  if (!SERVICE_ROUTES.includes(j.route)) return { service: null, product: j.product }
  return { service: ROUTES[j.route].short, product: j.productCode?.startsWith('svc_') ? '' : j.product }
}
