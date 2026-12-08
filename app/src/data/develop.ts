import type { Tone } from '../components/tone'
import { ROUTES, routeFitsCategory, STATION_NAME, STATUS_NAME, type Phase, type RouteCode, type StationCode, type StationStatus } from '../proto/model'
import { SERVICE_ROUTES } from './service'

export type DevelopStatus = 'open' | 'doing' | 'done' | 'cancelled'
export type DevelopUrgency = 'normal' | 'urgent' | 'very_urgent'
export type DevelopResult = 'pass' | 'rework' | 'fail'

export type DevelopPart = {
  name: string; style: string
  tasks: string[]; task_other: string; sources: string[]
  base_size: string; sizes: string[]; size_other: string; seam: string
  material: string; detail: string
  prod_kind: string; prod_unit: string; prod: Record<string, string>
}
export type DevelopItem = {
  product: string; product_code: string | null; wearer: string
  qty: number | null; unit: string; parts: DevelopPart[]
}
export type DevelopSpec = {
  purpose: string[]; purpose_other: string; ref: string
  items: DevelopItem[]; outputs: string[]; formats: string[]; files_at: string; notes: string
}
export type DevelopOrder = {
  id: number; doc_no: string; status: DevelopStatus; urgency: DevelopUrgency; due_date: string | null
  spec: DevelopSpec; photos: string[]
  created_by: string | null; created_at: string; updated_at: string
  taken_by: string | null; taken_at: string | null; finished_by: string | null; finished_at: string | null
  result: DevelopResult | null; result_where: string | null; result_note: string | null; result_photos: string[]
  cancelled_by: string | null; cancelled_at: string | null; cancel_reason: string | null
}
export type DevelopEvent = { id: number; order_id: number; kind: string; by: string | null; at: string; data: Record<string, unknown> }
export type DevelopProduct = { code: string; name: string; category: string; unit: string }

export const DEVELOP_FOLDER = 'develop-orders'
export const MAX_DEVELOP_PHOTOS = 12
export const MAX_DEVELOP_ITEMS = 20
export const MAX_DEVELOP_PARTS = 6
export const PART_NAMES = ['เสื้อ', 'กางเกง', 'กระโปรง', 'เสื้อคลุม']
export const NEW_PRODUCT = 'สินค้าใหม่ (ยังไม่มีในรายการ)'

export const PRODUCT_GROUPS: readonly (readonly [string, string])[] = [
  ['garment', 'เสื้อผ้า / ชุด'], ['flat', 'ผ้าผืน / ป้าย / ธง'], ['bag', 'ถุงและกระเป๋า'], ['hat', 'หมวก'], ['other', 'ของพรีเมียม / งานบริการ / อื่นๆ'],
]
export const PURPOSES = ['พัฒนาสินค้าใหม่', 'ปรับปรุงสินค้าเดิม', 'เตรียมเสนอลูกค้า', 'แก้ปัญหาในการผลิต', 'ทดลองวัสดุ / วิธีผลิต']
export const TASK_GROUPS: readonly (readonly [string, readonly string[]])[] = [
  ['แพทเทิร์น', ['แกะแพทเทิร์นจากของจริง', 'แก้ / ปรับแพทเทิร์นเดิม', 'ทำแพทเทิร์นใหม่จากแบบ / สเก็ตช์', 'ทำไซซ์ (Grading)', 'วางแพทเทิร์น / มาร์คเกอร์']],
  ['ตัวอย่าง', ['ขึ้นตัวอย่าง', 'เย็บทดลอง / หาวิธีเย็บ']],
  ['วัสดุและงานพิมพ์', ['ทดลองผ้า / วัสดุ', 'ทดสอบการหด / สีตก', 'ทดลองงานพิมพ์ / สี', 'ทดลอง DTF / การรีด']],
  ['ข้อมูลการผลิต', ['คำนวณการใช้ผ้าต่อชิ้น', 'ทำตารางขนาดสำเร็จ', 'จับเวลา / หาขั้นตอนผลิต']],
]
const PATTERN_TASKS = new Set(TASK_GROUPS[0][1])
export const SOURCES = ['ของจริง / ตัวอย่าง', 'แพทเทิร์นเดิม', 'รูปภาพ / สเก็ตช์', 'ตารางไซซ์', 'ไม่มี (คิดใหม่)']
export const SIZES = ['SS', 'S', 'M', 'L', 'XL', '2XL', '3XL', '4XL', '5XL', 'Free size']
export const KID = 'เด็ก'
export const WEARERS = ['ผู้ใหญ่', KID]
export const KID_SIZES = ['เด็ก SS', 'เด็ก S', 'เด็ก M', 'เด็ก L', 'เด็ก XL', '0–3 ด.', '3–6 ด.', '6–12 ด.', '1–2 ปี', '2–3 ปี', '3–4 ปี']
export const SEAMS = ['รวมค่าเผื่อเย็บ', 'ไม่รวมค่าเผื่อเย็บ']
export const UNITS = ['ตัว', 'ผืน', 'ใบ', 'ชิ้น', 'ชุด', 'เส้น', 'หลา']
export const OUTPUTS = ['ไฟล์แพทเทิร์น', 'แพทเทิร์นกระดาษ', 'ชิ้นตัวอย่าง', 'ตารางขนาดสำเร็จ', 'การใช้ผ้า / วัสดุต่อชิ้น', 'เวลาผลิตต่อชิ้น', 'รายงานผลทดลอง + รูป']
export const PATTERN_FILE = OUTPUTS[0]
export const FORMATS = ['DXF', 'PDF ขนาดจริง', 'AI']

export type ProdField = { key: string; label: string; len: boolean; ph?: string }
export type ProdKind = 'top' | 'pants' | 'flat' | 'bag' | 'hat' | 'other'
const len = (key: string, label: string): ProdField => ({ key, label, len: true })
const TOP_FIELDS = [len('chest', 'รอบอก'), len('body_len', 'ความยาวเสื้อ (วัดจากไหล่)'), len('shoulder', 'ไหล่กว้าง'), len('sleeve_len', 'ความยาวแขน'), len('sleeve_open', 'ปลายแขน')]
const PANTS_FIELDS = [
  len('waist', 'ขนาดเอว'), len('hip', 'สะโพก'), len('pants_len', 'ความยาว (วัดจากขอบยางเอวบน)'), len('front_rise', 'เป้าหน้า'), len('back_rise', 'เป้าหลัง'),
  { key: 'elastic', label: 'ยางเอว', len: false, ph: 'เช่น ยางทอ 1.5 นิ้ว' },
]
const THREAD: ProdField = { key: 'thread', label: 'สีด้าย', len: false, ph: 'เช่น กรม / ตามสีผ้า' }
export const PROD_KINDS: Record<ProdKind, { label: string; unit: string; fields: readonly ProdField[] }> = {
  pants: { label: 'กางเกง', unit: 'นิ้ว', fields: [...PANTS_FIELDS, THREAD] },
  top: { label: 'เสื้อ', unit: 'นิ้ว', fields: [...TOP_FIELDS, THREAD] },
  flat: { label: 'ผ้าผืน / ป้าย', unit: 'ซม.', fields: [len('width', 'กว้าง'), len('length', 'ยาว'), { key: 'hem', label: 'การเก็บริม', len: false, ph: 'เช่น พับริม 1 ซม.' }, THREAD] },
  bag: { label: 'ถุง / กระเป๋า', unit: 'ซม.', fields: [len('width', 'กว้าง'), len('height', 'สูง'), len('gusset', 'ข้าง / ก้น'), len('handle', 'ความยาวหู'), THREAD] },
  hat: { label: 'หมวก', unit: 'ซม.', fields: [len('head', 'รอบศีรษะ'), len('crown', 'ความสูงหน้าหมวก'), len('brim', 'ความยาวปีก'), THREAD] },
  other: { label: 'อื่นๆ', unit: 'ซม.', fields: [len('width', 'กว้าง'), len('length', 'ยาว'), len('height', 'สูง / หนา'), THREAD] },
}
export const PROD_KIND_KEYS = Object.keys(PROD_KINDS) as ProdKind[]
export const PROD_UNITS = ['นิ้ว', 'ซม.']
const PANTS_CODES = new Set(['elephant', 'muaythai'])
const SET_CODES = new Set(['pajama', 'scrub', 'pe', 'kids'])
export const isSetProduct = (code: string | null) => SET_CODES.has(code ?? '')
const PART_KIND: Record<string, ProdKind> = { 'เสื้อ': 'top', 'เสื้อคลุม': 'top', 'กางเกง': 'pants', 'กระโปรง': 'pants' }
const isProdKind = (v: string): v is ProdKind => (PROD_KIND_KEYS as string[]).includes(v)
type PartKind = Pick<DevelopPart, 'prod_kind' | 'name'>
export function prodKindOf(part: PartKind, item: Pick<DevelopItem, 'product_code'>, products: readonly DevelopProduct[]): ProdKind {
  if (isProdKind(part.prod_kind)) return part.prod_kind
  const byName = PART_KIND[part.name.trim()]
  if (byName) return byName
  const code = item.product_code ?? ''
  if (PANTS_CODES.has(code)) return 'pants'
  const cat = products.find(p => p.code === code)?.category
  return cat === 'garment' ? 'top' : cat === 'flat' || cat === 'bag' || cat === 'hat' ? cat : code ? 'other' : 'top'
}
export const prodUnitOf = (part: PartKind & Pick<DevelopPart, 'prod_unit'>, item: Pick<DevelopItem, 'product_code'>, products: readonly DevelopProduct[]) =>
  PROD_UNITS.includes(part.prod_unit) ? part.prod_unit : PROD_KINDS[prodKindOf(part, item, products)].unit
export function prodLine(part: DevelopPart, item: Pick<DevelopItem, 'product_code'>, products: readonly DevelopProduct[]): string {
  const kind = PROD_KINDS[prodKindOf(part, item, products)], unit = prodUnitOf(part, item, products)
  const filled = kind.fields.filter(f => part.prod[f.key]?.trim())
  if (!filled.length) return ''
  const head = [part.base_size.trim() && `ไซซ์ ${part.base_size.trim()}`, filled.some(f => f.len) && `หน่วย ${unit}`].filter(Boolean).join(' · ')
  return `${head ? `${head}: ` : ''}${filled.map(f => `${f.label} ${part.prod[f.key].trim()}`).join(' · ')}`
}

export const URGENCY: Record<DevelopUrgency, { label: string; tone: Tone }> = {
  normal: { label: 'ปกติ', tone: 'neutral' }, urgent: { label: 'ด่วน', tone: 'warn' }, very_urgent: { label: 'ด่วนมาก', tone: 'danger' },
}
export const STATUS: Record<DevelopStatus, { label: string; tone: Tone }> = {
  open: { label: 'รอรับงาน', tone: 'warn' }, doing: { label: 'กำลังทำ', tone: 'info' }, done: { label: 'เสร็จแล้ว', tone: 'ok' }, cancelled: { label: 'ยกเลิกแล้ว', tone: 'neutral' },
}
export const RESULT: Record<DevelopResult, { label: string; tone: Tone }> = {
  pass: { label: 'ผ่าน ใช้ได้', tone: 'ok' }, rework: { label: 'ต้องแก้ต่อ', tone: 'warn' }, fail: { label: 'ไม่ผ่าน', tone: 'danger' },
}
export const EVENT_LABEL: Record<string, string> = {
  created: 'สั่งงาน', edited: 'แก้ใบ', taken: 'รับงาน', finished: 'บันทึกผล', cancelled: 'ยกเลิก',
}

export const emptyPart = (name = ''): DevelopPart => ({
  name, style: '', tasks: [], task_other: '', sources: [],
  base_size: '', sizes: [], size_other: '', seam: '', material: '', detail: '',
  prod_kind: '', prod_unit: '', prod: {},
})
export const emptyItem = (): DevelopItem => ({ product: '', product_code: null, wearer: '', qty: null, unit: '', parts: [emptyPart()] })
// ชิ้นใหม่ในชุดมักใช้ไซซ์และผ้าชุดเดียวกับชิ้นก่อน
export const nextPart = (prev: DevelopPart | undefined, name = ''): DevelopPart => ({
  ...emptyPart(name),
  ...(prev ? { sources: [...prev.sources], base_size: prev.base_size, sizes: [...prev.sizes], size_other: prev.size_other, seam: prev.seam, material: prev.material } : {}),
})
export function splitForSet(parts: readonly DevelopPart[]): DevelopPart[] {
  const first = parts[0] ?? emptyPart()
  return [{ ...first, name: first.name.trim() || PART_NAMES[0] }, nextPart(first, PART_NAMES[1])]
}
export const emptySpec = (): DevelopSpec => ({ purpose: [], purpose_other: '', ref: '', items: [emptyItem()], outputs: [], formats: [], files_at: '', notes: '' })

type Row = Record<string, unknown>
const str = (v: unknown) => (typeof v === 'string' ? v : '')
const strOrNull = (v: unknown) => (typeof v === 'string' && v !== '' ? v : null)
const strs = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])
const obj = (v: unknown): Row => (v && typeof v === 'object' && !Array.isArray(v) ? v as Row : {})
const num = (v: unknown) => { const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN; return Number.isFinite(n) && n > 0 ? n : null }
const pick = <T extends string>(v: unknown, keys: readonly T[], fallback: T): T => (keys as readonly unknown[]).includes(v) ? v as T : fallback

export function toPart(v: unknown): DevelopPart {
  const r = obj(v)
  return {
    name: str(r.name), style: str(r.style),
    tasks: strs(r.tasks), task_other: str(r.task_other), sources: strs(r.sources),
    base_size: str(r.base_size), sizes: strs(r.sizes), size_other: str(r.size_other), seam: str(r.seam),
    material: str(r.material), detail: str(r.detail),
    prod_kind: isProdKind(str(r.prod_kind)) ? str(r.prod_kind) : '', prod_unit: PROD_UNITS.includes(str(r.prod_unit)) ? str(r.prod_unit) : '',
    prod: Object.fromEntries(Object.entries(obj(r.prod)).filter((e): e is [string, string] => typeof e[1] === 'string')),
  }
}

const TOP_KEYS = new Set([...TOP_FIELDS, THREAD].map(f => f.key))
const PANTS_KEYS = new Set([...PANTS_FIELDS, THREAD].map(f => f.key))
// ใบก่อนแยกชิ้นเก็บสเปกเสื้อ + กางเกงรวมไว้ในงานเดียว (ชนิด "ชุดเซ็ต") · แยกให้ตอนเปิดใบ
function legacyParts(r: Row): DevelopPart[] {
  const base = toPart({ ...r, name: '' })
  const kind = str(r.prod_kind)
  const combined = kind === 'set' || (!kind && isSetProduct(strOrNull(r.product_code)) && Object.keys(base.prod).length > 0)
  if (!combined) return [base]
  const only = (keys: Set<string>) => Object.fromEntries(Object.entries(base.prod).filter(([k]) => keys.has(k)))
  return [
    { ...base, name: PART_NAMES[0], prod_kind: 'top', prod: only(TOP_KEYS) },
    { ...base, name: PART_NAMES[1], style: '', detail: '', prod_kind: 'pants', prod: only(PANTS_KEYS) },
  ]
}

export function toItem(v: unknown): DevelopItem {
  const r = obj(v)
  const parts = Array.isArray(r.parts) && r.parts.length ? r.parts.slice(0, MAX_DEVELOP_PARTS).map(toPart) : legacyParts(r)
  return {
    product: str(r.product), product_code: strOrNull(r.product_code), wearer: WEARERS.includes(str(r.wearer)) ? str(r.wearer) : '',
    qty: num(r.qty), unit: str(r.unit), parts,
  }
}

export function toSpec(v: unknown): DevelopSpec {
  const r = obj(v)
  const items = Array.isArray(r.items) ? r.items.map(toItem) : []
  return {
    purpose: strs(r.purpose), purpose_other: str(r.purpose_other), ref: str(r.ref), items,
    outputs: strs(r.outputs), formats: strs(r.formats), files_at: str(r.files_at), notes: str(r.notes),
  }
}

export function toDevelopOrder(r: Row): DevelopOrder {
  return {
    id: Number(r.id), doc_no: str(r.doc_no),
    status: pick(r.status, ['open', 'doing', 'done', 'cancelled'] as const, 'open'),
    urgency: pick(r.urgency, ['normal', 'urgent', 'very_urgent'] as const, 'normal'),
    due_date: strOrNull(r.due_date), spec: toSpec(r.spec), photos: strs(r.photos),
    created_by: strOrNull(r.created_by), created_at: str(r.created_at), updated_at: str(r.updated_at),
    taken_by: strOrNull(r.taken_by), taken_at: strOrNull(r.taken_at), finished_by: strOrNull(r.finished_by), finished_at: strOrNull(r.finished_at),
    result: r.result === 'pass' || r.result === 'rework' || r.result === 'fail' ? r.result : null,
    result_where: strOrNull(r.result_where), result_note: strOrNull(r.result_note), result_photos: strs(r.result_photos),
    cancelled_by: strOrNull(r.cancelled_by), cancelled_at: strOrNull(r.cancelled_at), cancel_reason: strOrNull(r.cancel_reason),
  }
}

export function toDevelopEvent(r: Row): DevelopEvent {
  return { id: Number(r.id), order_id: Number(r.order_id), kind: str(r.kind), by: strOrNull(r.by), at: str(r.at), data: obj(r.data) }
}

export const hasPatternTask = (p: DevelopPart) => p.tasks.some(t => PATTERN_TASKS.has(t))
const list = (xs: readonly string[]) => xs.map(x => x.trim()).filter(Boolean).join(', ')
export const partTasks = (p: DevelopPart) => list([...p.tasks, p.task_other])
export const partSizes = (p: DevelopPart) => list([...p.sizes, p.size_other])
export const isMultiPart = (it: DevelopItem) => it.parts.length > 1 || Boolean(it.parts[0]?.name.trim())
export const partLabel = (p: DevelopPart, index: number) => p.name.trim() || `ชิ้นที่ ${index + 1}`
export const partHeading = (p: DevelopPart, index: number) => `${partLabel(p, index)}${p.style.trim() ? ` · ${p.style.trim()}` : ''}`
export const purposeText = (s: DevelopSpec) => list([...s.purpose, s.purpose_other])
export const outputsText = (s: DevelopSpec) =>
  list(s.outputs.map(o => (o === PATTERN_FILE && s.formats.length ? `${o} (${list(s.formats)})` : o)))
export const productLabel = (it: Pick<DevelopItem, 'product' | 'wearer'>) => (it.product && it.wearer ? `${it.product} (${it.wearer})` : it.product)
export const productsText = (s: DevelopSpec) => list(s.items.map(productLabel))
// สินค้าใหม่ยังไม่รู้หมวด ให้เลือกผู้ใหญ่/เด็กได้เผื่อเป็นเสื้อผ้า
export const hasWearer = (it: DevelopItem, products: readonly DevelopProduct[]) =>
  it.product_code ? products.find(p => p.code === it.product_code)?.category === 'garment' : Boolean(it.product.trim())
export const sizesFor = (it: Pick<DevelopItem, 'wearer'>) => (it.wearer === KID ? KID_SIZES : SIZES)
export const unitFor = (it: DevelopItem, products: readonly DevelopProduct[]) =>
  it.unit || products.find(p => p.code === it.product_code)?.unit || 'ชิ้น'
export const sizeLine = (p: DevelopPart) =>
  `ต้นแบบ ${p.base_size.trim() || '—'} → ${partSizes(p) || '—'}${p.seam ? ` · ${p.seam}` : ''}`
const hasSizes = (p: DevelopPart) => hasPatternTask(p) && Boolean(p.base_size.trim() || partSizes(p))

// ตรงกับ private.develop_check_spec · บอกครบทุกข้อก่อนกดบันทึก ไม่ต้องส่งไปให้ฐานข้อมูลปฏิเสธทีละข้อ
export function specProblems(spec: DevelopSpec, due: string | null, today: string, dueChanged = true): string[] {
  const out: string[] = []
  if (!spec.items.length) out.push('ใส่งานอย่างน้อย 1 งาน')
  if (spec.items.length > MAX_DEVELOP_ITEMS) out.push(`ใบเดียวใส่ได้ไม่เกิน ${MAX_DEVELOP_ITEMS} งาน · แยกเป็นใบใหม่`)
  spec.items.forEach((it, i) => {
    if (!it.product.trim()) out.push(`งานที่ ${i + 1}: เลือกสินค้า (ไม่มีในรายการ เลือก "สินค้าใหม่" แล้วพิมพ์ชื่อ)`)
    else if (it.product.trim().length > 120) out.push(`งานที่ ${i + 1}: ชื่อสินค้ายาวเกิน 120 ตัวอักษร`)
    if (it.parts.length > MAX_DEVELOP_PARTS) out.push(`งานที่ ${i + 1}: แยกได้ไม่เกิน ${MAX_DEVELOP_PARTS} ชิ้น`)
    const multi = it.parts.length > 1
    it.parts.forEach((p, j) => {
      if (multi && !p.name.trim()) out.push(`งานที่ ${i + 1}: ใส่ชื่อชิ้นที่ ${j + 1} (เช่น เสื้อ กางเกง)`)
      else if (p.name.trim().length > 60) out.push(`งานที่ ${i + 1}: ชื่อชิ้นยาวเกิน 60 ตัวอักษร`)
      if (!partTasks(p)) out.push(`งานที่ ${i + 1}${multi ? ` ชิ้น${p.name.trim() || `ที่ ${j + 1}`}` : ''}: เลือกงานที่ต้องทำอย่างน้อย 1 อย่าง หรือพิมพ์ในช่อง "งานอื่น"`)
    })
  })
  if (due && dueChanged) {
    const year = Number(due.slice(0, 4))
    if (!(year >= 2000 && year <= 2399)) out.push('ปีของวันที่ต้องการไม่ถูกต้อง · ใช้ปี ค.ศ. (เช่น 2026) ไม่ใช่ พ.ศ.')
    else if (due < today) out.push('วันที่ต้องการต้องไม่ก่อนวันนี้')
  }
  return out
}

// สินค้าใหม่เก็บชื่อที่พิมพ์ไว้ใน product เลย ใบที่เปิดดูภายหลังไม่ต้องรู้ว่ามาจากปุ่มไหน
export function cleanSpec(s: DevelopSpec, products: readonly DevelopProduct[] = []): DevelopSpec {
  const t = (v: string) => v.trim()
  return {
    purpose: s.purpose, purpose_other: t(s.purpose_other), ref: t(s.ref),
    items: s.items.map(it => ({
      ...it, product: t(it.product), unit: it.qty ? it.unit : '',
      parts: it.parts.map(p => {
        const pattern = hasPatternTask(p)
        const fields = PROD_KINDS[prodKindOf(p, it, products)].fields
        const prod = Object.fromEntries(fields.map(f => [f.key, t(p.prod[f.key] ?? '').slice(0, 60)]).filter(([, v]) => v))
        return {
          ...p, name: t(p.name), style: t(p.style), task_other: t(p.task_other), material: t(p.material), detail: t(p.detail),
          base_size: pattern ? t(p.base_size) : '', sizes: pattern ? p.sizes : [], size_other: pattern ? t(p.size_other) : '', seam: pattern ? p.seam : '',
          prod, prod_unit: Object.keys(prod).length ? p.prod_unit : '',
        }
      }),
    })),
    outputs: s.outputs, formats: s.outputs.includes(PATTERN_FILE) ? s.formats : [], files_at: t(s.files_at), notes: t(s.notes),
  }
}

// วันตามเวลาไทย (yyyy-mm-dd) ไม่เพี้ยนตามเขตเวลาเครื่อง
export const bangkokDay = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d)

export function thaiDate(day: string | null): string {
  if (!day) return ''
  const d = new Date(`${day.slice(0, 10)}T00:00:00+07:00`)
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('th-TH', { timeZone: 'Asia/Bangkok', day: 'numeric', month: 'short', year: 'numeric' })
}

export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000)
}

// แดง = เลยวันที่ต้องการ · ส้ม = เหลือไม่เกิน 2 วัน · งานที่ปิดแล้วไม่เตือน
export function dueTone(o: Pick<DevelopOrder, 'due_date' | 'status'>, today: string): { tone: Tone; text: string } | null {
  if (!o.due_date) return null
  const left = daysBetween(today, o.due_date)
  const date = thaiDate(o.due_date)
  if (o.status === 'done' || o.status === 'cancelled') return { tone: 'neutral', text: `ต้องการภายใน ${date}` }
  if (left < 0) return { tone: 'danger', text: `เลยวันที่ต้องการ ${-left} วัน (${date})` }
  if (left === 0) return { tone: 'warn', text: `ต้องการวันนี้ (${date})` }
  if (left <= 2) return { tone: 'warn', text: `ต้องการภายใน ${left} วัน (${date})` }
  return { tone: 'neutral', text: `ต้องการภายใน ${date}` }
}

const URGENCY_RANK: Record<DevelopUrgency, number> = { very_urgent: 0, urgent: 1, normal: 2 }
// งานค้างเรียงด่วนก่อน แล้ววันที่ต้องการใกล้สุด · งานที่ปิดแล้วเรียงล่าสุดก่อน
export function sortOrders(list: readonly DevelopOrder[]): DevelopOrder[] {
  return [...list].sort((a, b) => {
    const closedA = a.status === 'done' || a.status === 'cancelled'
    const closedB = b.status === 'done' || b.status === 'cancelled'
    if (closedA !== closedB) return closedA ? 1 : -1
    if (closedA) return (b.finished_at ?? b.cancelled_at ?? b.created_at).localeCompare(a.finished_at ?? a.cancelled_at ?? a.created_at)
    return URGENCY_RANK[a.urgency] - URGENCY_RANK[b.urgency]
      || (a.due_date ?? '9999').localeCompare(b.due_date ?? '9999')
      || a.created_at.localeCompare(b.created_at)
  })
}

const oneLine = (s: string) => s.trim().replace(/\s*\n+\s*/g, ' · ')

function partLines(p: DevelopPart, it: DevelopItem, products: readonly DevelopProduct[]): string[] {
  return [
    partTasks(p) && `งาน: ${partTasks(p)}`,
    p.sources.length > 0 && `ข้อมูลตั้งต้น: ${list(p.sources)}`,
    hasSizes(p) && `ไซซ์: ${sizeLine(p)}`,
    p.material.trim() && `ผ้า / วัสดุ: ${oneLine(p.material)}`,
    prodLine(p, it, products) && `สเปกผลิต: ${prodLine(p, it, products)}`,
  ].filter((x): x is string => Boolean(x))
}

export function lineText(o: Pick<DevelopOrder, 'doc_no' | 'urgency' | 'due_date' | 'spec'>, orderedBy: string, products: readonly DevelopProduct[]): string {
  const s = o.spec
  const L = [`ใบสั่งงาน R&D ${o.doc_no}`, `${o.urgency !== 'normal' ? `${URGENCY[o.urgency].label} · ` : ''}ต้องการภายใน ${thaiDate(o.due_date) || 'ไม่ระบุ'}`]
  if (orderedBy) L.push(`ผู้สั่ง: ${orderedBy}`)
  if (purposeText(s)) L.push(`ทำเพื่อ: ${purposeText(s)}`)
  if (s.ref) L.push(`อ้างอิง: ${s.ref}`)
  s.items.forEach((it, i) => {
    const multi = isMultiPart(it)
    const sample = it.qty ? `ตัวอย่าง: ${it.qty} ${unitFor(it, products)}` : ''
    const only = it.parts[0]
    L.push('', `${i + 1}) ${productLabel(it) || '(ยังไม่เลือกสินค้า)'}${!multi && only?.style ? ` · ${only.style}` : ''}`)
    if (multi) {
      if (sample) L.push(`   ${sample}`)
      it.parts.forEach((p, j) => {
        L.push(`   • ${partHeading(p, j)}`)
        partLines(p, it, products).forEach(x => L.push(`      ${x}`))
        if (p.detail.trim()) L.push(`      โจทย์: ${oneLine(p.detail)}`)
      })
    } else if (only) {
      partLines(only, it, products).forEach(x => L.push(`   ${x}`))
      if (sample) L.push(`   ${sample}`)
      if (only.detail.trim()) L.push(`   โจทย์: ${oneLine(only.detail)}`)
    }
  })
  if (outputsText(s)) L.push('', `ส่งคืน: ${outputsText(s)}`)
  if (s.files_at) L.push(`เก็บไว้ที่: ${s.files_at}`)
  if (s.notes) L.push(`หมายเหตุ: ${s.notes.replace(/\s*\n+\s*/g, ' · ')}`)
  return L.join('\n')
}

export type DevelopSeed = { no: string; product: string; job_name: string; wearer: string; material: string; notes: string }

// ทุกชิ้นใช้ผ้าเดียวกัน = ไม่ต้องบอกชื่อชิ้น
function materialText(it: DevelopItem): string {
  const filled = it.parts.map((p, j) => [partLabel(p, j), oneLine(p.material)] as const).filter(([, m]) => m)
  if (new Set(filled.map(([, m]) => m)).size <= 1) return filled[0]?.[1] ?? ''
  return filled.map(([label, m]) => `${label}: ${m}`).join(' · ')
}

export function developSeed(o: Pick<DevelopOrder, 'doc_no' | 'spec' | 'result' | 'result_where' | 'result_note'>, index: number, products: readonly DevelopProduct[] = []): DevelopSeed | null {
  const it = o.spec.items[index]
  if (!it) return null
  const L = [`จากงาน R&D ${o.doc_no}${o.spec.items.length > 1 ? ` งานที่ ${index + 1}` : ''}${o.result ? ` · ผลตัวอย่าง: ${RESULT[o.result].label}` : ''}`]
  const multi = isMultiPart(it)
  it.parts.forEach((p, j) => {
    const tag = multi ? `[${partLabel(p, j)}] ` : ''
    if (p.style.trim()) L.push(`${tag}แบบ: ${oneLine(p.style)}`)
    if (hasSizes(p)) L.push(`${tag}ไซซ์ที่ทำแพทเทิร์น: ${sizeLine(p)}`)
    if (prodLine(p, it, products)) L.push(`${tag}สเปกผลิต: ${prodLine(p, it, products)}`)
    if (p.detail.trim()) L.push(`${tag}โจทย์: ${oneLine(p.detail)}`)
  })
  if (o.result_note?.trim()) L.push(`ผลงาน: ${oneLine(o.result_note)}`)
  if (o.result_where?.trim()) L.push(`ไฟล์ / ตัวอย่างอยู่ที่: ${oneLine(o.result_where)}`)
  return {
    no: o.doc_no,
    product: it.product_code ?? '',
    job_name: productLabel(it).trim(),
    wearer: it.wearer,
    material: materialText(it),
    notes: L.join('\n'),
  }
}

export type LineDraft = { picked: boolean; product: string; route: RouteCode | ''; qty: string }
export type LineRequest = { item: number; product: string; route: RouteCode; qty: number; note: string }
export const MAX_SAMPLE_QTY = 1000

// ตัวอย่าง R&D ทำในโรงงานเอง ไม่ใช้เส้นทางของงานบริการหรือผลิตข้างนอก
export const lineRoutes = (category: string | undefined): RouteCode[] =>
  (Object.keys(ROUTES) as RouteCode[]).filter(r => r !== 'outside' && !SERVICE_ROUTES.includes(r) && routeFitsCategory(r, category))

export function lineDrafts(items: readonly DevelopItem[], products: readonly DevelopProduct[]): LineDraft[] {
  return items.map(it => ({
    picked: true,
    product: it.product_code && products.some(p => p.code === it.product_code) ? it.product_code : '',
    route: '',
    qty: String(it.qty && it.qty > 0 ? Math.min(it.qty, MAX_SAMPLE_QTY) : 1),
  }))
}

const sampleQty = (s: string) => (/^\d+$/.test(s.trim()) ? Number(s.trim()) : NaN)

// ตรงกับ take_develop_order · บอกครบทุกข้อก่อนกด
export function lineProblems(drafts: readonly LineDraft[], due: string, today: string, products: readonly DevelopProduct[]): string[] {
  const out: string[] = []
  drafts.forEach((d, i) => {
    if (!d.picked) return
    const category = products.find(p => p.code === d.product)?.category
    if (!category) out.push(`งานที่ ${i + 1}: เลือกชนิดสินค้าที่ใช้ในไลน์ผลิต`)
    if (!d.route) out.push(`งานที่ ${i + 1}: เลือกเส้นทางผลิตของตัวอย่าง`)
    else if (category && !lineRoutes(category).includes(d.route)) out.push(`งานที่ ${i + 1}: เส้นทาง "${ROUTES[d.route].name}" ใช้กับสินค้านี้ไม่ได้ เลือกใหม่`)
    const qty = sampleQty(d.qty)
    if (!(qty >= 1 && qty <= MAX_SAMPLE_QTY)) out.push(`งานที่ ${i + 1}: จำนวนตัวอย่างต้องเป็นตัวเลข 1–1,000`)
  })
  if (drafts.some(d => d.picked)) {
    const year = Number(due.slice(0, 4))
    if (!due) out.push('ใส่วันที่ต้องการตัวอย่าง ก่อนส่งเข้าไลน์')
    else if (!(year >= 2000 && year <= 2399)) out.push('ปีของวันที่ต้องการไม่ถูกต้อง · ใช้ปี ค.ศ. (เช่น 2026) ไม่ใช่ พ.ศ.')
    else if (due < today) out.push('วันที่ต้องการต้องไม่ก่อนวันนี้')
  }
  return out
}

// สถานีอ่านใบ R&D ไม่ได้ จึงฝากรายละเอียดที่ต้องใช้ทำตัวอย่างไว้กับงาน
export function sampleNote(it: DevelopItem, products: readonly DevelopProduct[]): string {
  const multi = isMultiPart(it)
  const blocks = it.parts.map((p, j) => [
    multi && `[${partLabel(p, j)}]`,
    p.style.trim() && `แบบ: ${oneLine(p.style)}`,
    ...partLines(p, it, products),
    p.detail.trim() && `โจทย์: ${oneLine(p.detail)}`,
  ].filter(Boolean).join('\n'))
  return blocks.join('\n\n').slice(0, 2000)
}

export function lineRequests(items: readonly DevelopItem[], drafts: readonly LineDraft[], products: readonly DevelopProduct[]): LineRequest[] {
  return drafts.flatMap((d, i) => (d.picked && d.route && items[i]
    ? [{ item: i + 1, product: d.product, route: d.route, qty: sampleQty(d.qty), note: sampleNote(items[i], products) }]
    : []))
}

export type LineJob = { id: string; no: string; name: string; phase: Phase | 'cancelled'; station: StationCode | null; status: StationStatus | null }

export function toLineJob(r: Row): LineJob {
  const phases = ['materials', 'sample', 'sample_review', 'production', 'done', 'cancelled'] as const
  const station = str(r.current_station)
  const status = str(r.station_status)
  return {
    id: str(r.id), no: str(r.confirmation_no), name: str(r.job_name),
    phase: pick(r.phase, phases, 'sample'),
    station: station in STATION_NAME ? station as StationCode : null,
    status: status in STATUS_NAME ? status as StationStatus : null,
  }
}

export const inLine = (j: LineJob) => j.phase === 'materials' || j.phase === 'sample' || j.phase === 'production'

export function lineJobState(j: LineJob): { tone: Tone; text: string } {
  if (j.phase === 'sample_review') return { tone: 'ok', text: 'เดินไลน์ครบแล้ว · รอบันทึกผลที่ใบนี้' }
  if (j.phase === 'done') return { tone: 'ok', text: 'ปิดงานแล้ว' }
  if (j.phase === 'cancelled') return { tone: 'neutral', text: 'ยกเลิกแล้ว' }
  if (j.phase === 'materials' || !j.station) return { tone: 'warn', text: 'รอเข้าคิว' }
  const status = j.status ? STATUS_NAME[j.status] : STATUS_NAME.queued
  return { tone: j.status === 'hold' ? 'danger' : j.status === 'doing' ? 'info' : 'warn', text: `ขึ้นตัวอย่าง · สถานี${STATION_NAME[j.station]} · ${status}` }
}

export const lineLeftText = (jobs: readonly LineJob[]) =>
  jobs.filter(inLine).map(j => `${j.no} (${j.station ? STATION_NAME[j.station] : 'รอเข้าคิว'})`).join(', ')
