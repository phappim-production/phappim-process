import type { Tone } from '../components/tone'

export type StockKind = string
export type StockKindInfo = {
  code: StockKind; name: string; short: string | null; unit: string; pack_unit: string | null; whole: boolean
  variant_label: string; built_in: boolean; active: boolean
}
export type StockItem = {
  id: number; kind: StockKind; name: string; variant: string; roll_m: number | null
  reorder_at: number; on_hand: number; counted_at: string | null; moved_at: string | null; active: boolean
  ordered_at: string | null; order_eta: string | null; order_note: string | null
}
export type StockMoveType = 'count' | 'receive' | 'issue' | 'return' | 'void'
export type StockMove = {
  id: number; item_id: number; type: StockMoveType; qty: number; balance: number; rolls: number | null
  job_id: string | null; reason: string | null; supplier_id: number | null; note: string | null
  void_of: number | null; return_of: number | null; by: string | null; at: string
}
export type StockLevel = 'out' | 'low' | 'ok' | 'uncounted'
export type StockPhoto = { id: number; move_id: number; path: string }
export const MAX_BILL_PHOTOS = 6
export const BILL_FOLDER = 'stock-bills'

const builtIn = (code: string, name: string, short: string | null, unit: string, pack_unit: string | null, whole: boolean, variant_label: string): StockKindInfo =>
  ({ code, name, short, unit, pack_unit, whole, variant_label, built_in: true, active: true })
export const BUILT_IN_KINDS: readonly StockKindInfo[] = [
  builtIn('fabric', 'ผ้า', null, 'หลา', null, false, 'สี'), builtIn('paper', 'กระดาษซับลิเมชั่น', 'กระดาษ', 'เมตร', 'ม้วน', false, 'หน้ากว้าง'),
  builtIn('bag', 'ถุงแพ็ค', null, 'ใบ', 'แพ็ค', true, 'ขนาด'), builtIn('sack', 'ถุงกระสอบ', 'กระสอบ', 'ใบ', null, true, 'ขนาด'),
]

// ชนิดของอยู่ในตาราง stock_kinds (แอดมินเพิ่มเองได้) · โหลดแล้วตั้งที่นี่ทีเดียว ก่อนโหลดใช้ชนิดตั้งต้น
let kindMap = new Map(BUILT_IN_KINDS.map(k => [k.code, k]))
export function setStockKinds(list: readonly StockKindInfo[]): void {
  if (list.length) kindMap = new Map(list.map(k => [k.code, k]))
}
export function stockKinds({ withInactive = false } = {}): StockKindInfo[] {
  return [...kindMap.values()].filter(k => withInactive || k.active)
}
export function kindInfo(kind: StockKind): StockKindInfo {
  return kindMap.get(kind) ?? { code: kind, name: kind, short: null, unit: '', pack_unit: null, whole: false, variant_label: 'ขนาด', built_in: false, active: false }
}
export const unitOf = (kind: StockKind) => kindInfo(kind).unit
export const receiveUnit = (kind: StockKind) => kindInfo(kind).pack_unit ?? kindInfo(kind).unit
export const kindName = (kind: StockKind) => kindInfo(kind).name
export const kindShort = (kind: StockKind) => kindInfo(kind).short ?? kindInfo(kind).name
export const variantLabel = (kind: StockKind) => kindInfo(kind).variant_label
export const isPacked = (kind: StockKind) => kindInfo(kind).pack_unit !== null
export const isWhole = (kind: StockKind) => kindInfo(kind).whole
export const MAX_QTY = 9_999_999
export const MAX_ROLL_M = 100_000
export const MAX_ROLLS = 10_000
export const ISSUE_REASONS = ['ทดสอบเครื่อง', 'ของเสีย / พิมพ์เสีย', 'ทดลองลาย / ตัวอย่าง'] as const

export const LEVEL: Record<StockLevel, { tone: Tone; label: string }> = {
  out: { tone: 'danger', label: 'หมด' },
  low: { tone: 'warn', label: 'ใกล้หมด' },
  ok: { tone: 'ok', label: 'พอใช้' },
  uncounted: { tone: 'neutral', label: 'ยังไม่ได้นับ' },
}

export const MOVE_NAME: Record<StockMoveType, { label: string; tone: Tone }> = {
  count: { label: 'นับสต็อก', tone: 'info' },
  receive: { label: 'รับเข้า', tone: 'ok' },
  issue: { label: 'เบิก', tone: 'brand' },
  return: { label: 'คืนของ', tone: 'info' },
  void: { label: 'ยกเลิกรายการ', tone: 'warn' },
}

// PostgREST ส่ง numeric มาเป็นตัวเลข แต่บางรุ่นส่งเป็นข้อความ
export function toNumber(v: unknown): number {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN
  return Number.isFinite(n) ? n : 0
}

export function toStockItem(r: Record<string, unknown>): StockItem {
  return {
    id: toNumber(r.id), kind: String(r.kind ?? ''), name: String(r.name ?? ''), variant: String(r.variant ?? ''),
    roll_m: r.roll_m === null || r.roll_m === undefined ? null : toNumber(r.roll_m), reorder_at: toNumber(r.reorder_at),
    on_hand: toNumber(r.on_hand), counted_at: typeof r.counted_at === 'string' ? r.counted_at : null,
    moved_at: typeof r.moved_at === 'string' ? r.moved_at : null, active: r.active !== false,
    ordered_at: typeof r.ordered_at === 'string' ? r.ordered_at : null, order_eta: typeof r.order_eta === 'string' ? r.order_eta : null,
    order_note: typeof r.order_note === 'string' && r.order_note !== '' ? r.order_note : null,
  }
}

export function toStockKind(r: Record<string, unknown>): StockKindInfo {
  const text = (v: unknown) => (typeof v === 'string' && v !== '' ? v : null)
  return {
    code: String(r.code ?? ''), name: String(r.name ?? ''), short: text(r.short), unit: String(r.unit ?? ''), pack_unit: text(r.pack_unit),
    whole: r.whole === true, variant_label: text(r.variant_label) ?? 'ขนาด', built_in: r.built_in === true, active: r.active !== false,
  }
}

const MOVE_TYPES: readonly StockMoveType[] = ['count', 'receive', 'issue', 'return', 'void']
export function toStockMove(r: Record<string, unknown>): StockMove {
  const text = (v: unknown) => (typeof v === 'string' && v !== '' ? v : null)
  const id = (v: unknown) => (v === null || v === undefined ? null : toNumber(v))
  return {
    id: toNumber(r.id), item_id: toNumber(r.item_id), type: MOVE_TYPES.find(t => t === r.type) ?? 'count',
    qty: toNumber(r.qty), balance: toNumber(r.balance), rolls: id(r.rolls), job_id: text(r.job_id), reason: text(r.reason),
    supplier_id: id(r.supplier_id), note: text(r.note), void_of: id(r.void_of), return_of: id(r.return_of), by: text(r.by), at: String(r.at ?? ''),
  }
}

export function fmtQty(n: number): string {
  return n.toLocaleString('th-TH', { maximumFractionDigits: 2 })
}

// สุทธิที่ใช้กับงาน (เบิก − คืน ± ยกเลิก) ต่อรายการ · รายการคืน/ยกเลิกเก็บเลขงานเดิมไว้
export function usedByItem(moves: readonly Pick<StockMove, 'item_id' | 'type' | 'qty'>[]): Map<number, number> {
  const out = new Map<number, number>()
  for (const m of moves) {
    if (m.type !== 'issue' && m.type !== 'return' && m.type !== 'void') continue
    out.set(m.item_id, Math.round(((out.get(m.item_id) ?? 0) - m.qty) * 100) / 100)
  }
  for (const [id, qty] of out) if (qty === 0) out.delete(id)
  return out
}

export function signedQty(n: number): string {
  return n > 0 ? `+${fmtQty(n)}` : n < 0 ? `−${fmtQty(-n)}` : '0'
}

export function itemLabel(i: Pick<StockItem, 'name' | 'variant'>): string {
  return i.variant ? `${i.name} · ${i.variant}` : i.name
}

export function stockLevel(i: Pick<StockItem, 'on_hand' | 'reorder_at' | 'moved_at'>): StockLevel {
  if (i.moved_at === null) return 'uncounted'
  if (i.on_hand <= 0) return 'out'
  if (i.reorder_at > 0 && i.on_hand <= i.reorder_at) return 'low'
  return 'ok'
}

export function rollsText(i: Pick<StockItem, 'kind' | 'roll_m' | 'on_hand'>): string | null {
  if (!isPacked(i.kind) || !i.roll_m) return null
  const packs = i.on_hand / i.roll_m
  return `ประมาณ ${packs.toLocaleString('th-TH', { maximumFractionDigits: 1 })} ${receiveUnit(i.kind)}`
}

export function packSizeText(i: Pick<StockItem, 'kind' | 'roll_m'>): string | null {
  if (!isPacked(i.kind) || !i.roll_m) return null
  return `${receiveUnit(i.kind)}ละ ${fmtQty(i.roll_m)} ${unitOf(i.kind)}`
}

export type OpenPack = { label: string; qty: number; short: string | null }
// เปิดม้วน/แพ็คใหม่ = เบิกทั้งม้วนครั้งเดียว ไม่ต้องจดว่าแต่ละงานใช้กี่เมตร
export function openPack(i: Pick<StockItem, 'kind' | 'roll_m' | 'on_hand' | 'active'>): OpenPack | null {
  if (!i.active || !isPacked(i.kind) || !i.roll_m) return null
  const pack = receiveUnit(i.kind)
  return {
    label: `เปิด${pack}ใหม่`,
    qty: i.roll_m,
    short: i.on_hand < i.roll_m ? `เหลือไม่ถึง 1 ${pack} · ถ้ามีของจริง กด "นับ" ก่อน` : null,
  }
}

// ชื่อผ้าในใบยืนยันกับในสต็อกเขียนต่างกันได้ ("ผ้าโซลอน" / "โซล่อน" / "ไมโครเรียบ (พิมพ์ลาย)") · เทียบแบบไม่สน "ผ้า" วรรณยุกต์ วงเล็บ ช่องว่าง
export function fabricKey(name: string): string {
  return name.normalize('NFC').replace(/\(.*?\)/g, '').replace(/^\s*ผ้า/, '').replace(/[\u0E48-\u0E4B\s]/g, '').toLowerCase()
}

export type SpecFabric = { name: string; color: string }
export function specFabric(spec: unknown): SpecFabric | null {
  if (!spec || typeof spec !== 'object') return null
  const { product, p } = spec as { product?: unknown; p?: unknown }
  if (typeof product !== 'string' || !p || typeof p !== 'object') return null
  const part = (p as Record<string, unknown>)[product]
  if (!part || typeof part !== 'object') return null
  const { fabric, fabric__other: other, fabric_color: color } = part as { fabric?: unknown; fabric__other?: unknown; fabric_color?: unknown }
  const text = (v: unknown) => typeof v === 'string' ? v.trim() : ''
  const name = text(fabric) === 'อื่นๆ' ? text(other) : text(fabric)
  return name ? { name, color: text(color) } : null
}

export function fabricSuggestions(fabric: SpecFabric | null, stock: readonly StockItem[], taken: ReadonlySet<number>): StockItem[] {
  if (!fabric || !fabricKey(fabric.name)) return []
  const key = fabricKey(fabric.name)
  const color = fabricKey(fabric.color)
  const sameColor = (i: StockItem) => !!color && fabricKey(i.variant).includes(color)
  return sortItems(stock.filter(i => i.kind === 'fabric' && i.active && !taken.has(i.id) && fabricKey(i.name) === key))
    .sort((a, b) => Number(sameColor(b)) - Number(sameColor(a)))
}

const LEVEL_ORDER: Record<StockLevel, number> = { out: 0, low: 1, uncounted: 2, ok: 3 }
export function sortItems(items: readonly StockItem[]): StockItem[] {
  return [...items].sort((a, b) =>
    Number(b.active) - Number(a.active) || LEVEL_ORDER[stockLevel(a)] - LEVEL_ORDER[stockLevel(b)]
    || a.name.localeCompare(b.name, 'th') || a.variant.localeCompare(b.variant, 'th'))
}

// เลขไทยแปลงเป็นเลขอารบิก · จุลภาคใช้ได้เฉพาะคั่นหลักพัน ("1,5" ไม่ใช่ 15 · ทศนิยมต้องใช้จุด)
const plainQty = (text: string) => text.replace(/[๐-๙]/g, d => String(d.charCodeAt(0) - 0x0e50)).replace(/\s/g, '')

export function parseQty(text: string): number | null {
  const s = plainQty(text)
  if (!/^(\d+|\d{1,3}(,\d{3})+)(\.\d+)?$/.test(s)) return null
  const n = Number(s.replace(/,/g, ''))
  return Number.isFinite(n) ? n : null
}

export function qtyProblem(text: string, what: string, { zero = false, whole = false, max = MAX_QTY } = {}): string | null {
  if (!text.trim()) return `ใส่${what}`
  const n = parseQty(text)
  if (n === null) return whole ? `${what}ต้องเป็นตัวเลขจำนวนเต็ม เช่น 120` : `${what}ต้องเป็นตัวเลข เช่น 12.5 (ทศนิยมใช้จุด)`
  if (!zero && n <= 0) return `${what}ต้องมากกว่า 0`
  if (whole && !Number.isInteger(n)) return `${what}ต้องเป็นจำนวนเต็ม`
  if (!/^\d+(\.\d{1,2})?$/.test(plainQty(text).replace(/,/g, ''))) return `${what}ใส่ทศนิยมได้ไม่เกิน 2 ตำแหน่ง`
  if (n > max) return `${what}มากเกินไป · ตรวจตัวเลขอีกครั้ง`
  return null
}

// กระดาษ/ถุงนับเป็นม้วน/แพ็คเต็ม + ที่เหลือในม้วน/แพ็คที่เปิด · ปัดเศษทศนิยมลอยของ JS ให้เหลือ 2 ตำแหน่ง
export function paperTotal(rolls: number, meters: number, rollM: number): number {
  return Math.round((rolls * rollM + meters) * 100) / 100
}

// ตรงกับเงื่อนไขใน void_stock_move · ฐานข้อมูลตรวจซ้ำ
export type VoidRights = { receive: boolean; issue: boolean; receiveUnpriced?: boolean }
// รับเข้าที่ยังไม่มีราคา ฝ่ายผลิต/QC ยกเลิกเองได้ · ใส่ราคาแล้วต้องให้แอดมินยกเลิก
export function voidBlocker(m: StockMove, moves: readonly StockMove[], item: StockItem | undefined, can: VoidRights, unpriced = false): string | null {
  if (m.type === 'count') return 'การนับยกเลิกไม่ได้ · นับใหม่อีกครั้งแทน'
  if (m.type === 'void') return 'รายการนี้เป็นการยกเลิกอยู่แล้ว'
  if (moves.some(x => x.void_of === m.id)) return 'ยกเลิกไปแล้ว'
  if (m.type === 'receive' && !can.receive && !(unpriced && can.receiveUnpriced)) {
    return unpriced ? 'ยกเลิกรับเข้าได้เฉพาะแอดมิน ฝ่ายผลิต และ QC' : 'ยกเลิกรับเข้าที่ใส่ราคาแล้วได้เฉพาะแอดมิน'
  }
  if (m.type === 'issue' && !can.issue) return 'ยกเลิกการเบิกได้เฉพาะฝ่ายผลิต'
  if (m.type === 'return' && !can.issue) return 'ยกเลิกการคืนได้เฉพาะฝ่ายผลิต'
  if (m.type === 'issue' && activeReturns(m.id, moves) > 0) return 'มีการคืนของแล้ว · ยกเลิกรายการคืนก่อน'
  if (moves.some(x => x.item_id === m.item_id && x.type === 'count' && x.id > m.id)) return 'นับสต็อกหลังรายการนี้แล้ว · ถ้ายอดไม่ตรงให้นับใหม่'
  if (item && item.on_hand - m.qty < 0) return `ของถูกเบิกไปแล้ว เหลือ ${fmtQty(item.on_hand)} ${unitOf(item.kind)} · นับใหม่แทน`
  return null
}

function activeReturns(issueId: number, moves: readonly StockMove[]): number {
  const voided = new Set(moves.map(x => x.void_of))
  return Math.round(moves.filter(x => x.return_of === issueId && !voided.has(x.id)).reduce((sum, x) => sum + x.qty, 0) * 100) / 100
}

// ตรงกับเพดานใน return_stock (เบิก − คืนแล้วที่ไม่ยกเลิก) · ฐานข้อมูลตรวจซ้ำ
export function returnable(m: StockMove, moves: readonly StockMove[]): number {
  if (m.type !== 'issue' || moves.some(x => x.void_of === m.id)) return 0
  return Math.max(0, Math.round((-m.qty - activeReturns(m.id, moves)) * 100) / 100)
}

export type UsageRow = {
  job_id: string; no: string; customer: string; job: string; item_id: number; item: string; kind: StockKind
  unit: string; qty: number; unit_cost: number | null; cost: number | null
}

export function toUsageRow(r: Record<string, unknown>): UsageRow {
  const maybe = (v: unknown) => (v === null || v === undefined ? null : toNumber(v))
  return {
    job_id: String(r.job_id ?? ''), no: String(r.confirmation_no ?? ''), customer: String(r.customer_name ?? ''), job: String(r.job_name ?? ''),
    item_id: toNumber(r.item_id), item: String(r.item ?? ''), kind: String(r.kind ?? ''),
    unit: String(r.unit ?? ''), qty: toNumber(r.qty), unit_cost: maybe(r.unit_cost), cost: maybe(r.cost),
  }
}

export type UsageJob = { job_id: string; no: string; customer: string; job: string; rows: UsageRow[]; cost: number; missingCost: boolean }

export function groupUsage(rows: readonly UsageRow[]): UsageJob[] {
  const jobs = new Map<string, UsageJob>()
  for (const r of rows) {
    const j = jobs.get(r.job_id) ?? { job_id: r.job_id, no: r.no, customer: r.customer, job: r.job, rows: [], cost: 0, missingCost: false }
    j.rows.push(r)
    j.cost = Math.round((j.cost + (r.cost ?? 0)) * 100) / 100
    if (r.cost === null) j.missingCost = true
    jobs.set(r.job_id, j)
  }
  return [...jobs.values()]
}

export type DiffRow = { month: string; item_id: number; item: string; unit: string; counts: number; lost: number; found: number; unit_cost: number | null; lost_cost: number | null }
export type DiffMonth = { month: string; rows: DiffRow[]; lostCost: number; missingCost: boolean }

export function toDiffRow(r: Record<string, unknown>): DiffRow {
  const maybe = (v: unknown) => (v === null || v === undefined ? null : toNumber(v))
  return {
    month: String(r.month ?? '').slice(0, 7), item_id: toNumber(r.item_id), item: String(r.item ?? ''), unit: String(r.unit ?? ''),
    counts: toNumber(r.counts), lost: toNumber(r.lost), found: toNumber(r.found), unit_cost: maybe(r.unit_cost), lost_cost: maybe(r.lost_cost),
  }
}

// เดือนใหม่ก่อน · ต้นทุนรวมเฉพาะของที่หาย (ของที่เจอเพิ่มไม่หักลบ เพราะมักเป็นรับเข้าที่ลืมบันทึก)
export function groupDiffs(rows: readonly DiffRow[]): DiffMonth[] {
  const months = new Map<string, DiffMonth>()
  for (const r of rows) {
    const m = months.get(r.month) ?? { month: r.month, rows: [], lostCost: 0, missingCost: false }
    m.rows.push(r)
    m.lostCost = Math.round((m.lostCost + (r.lost_cost ?? 0)) * 100) / 100
    if (r.lost > 0 && r.lost_cost === null) m.missingCost = true
    months.set(r.month, m)
  }
  return [...months.values()].sort((a, b) => b.month.localeCompare(a.month))
}

export function monthLabel(month: string): string {
  return new Date(`${month}-01T00:00:00Z`).toLocaleDateString('th-TH', { timeZone: 'UTC', month: 'long', year: 'numeric' })
}

export function fmtBaht(n: number): string {
  return n.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

// วันที่ปฏิทินไทย (YYYY-MM-DD) · เครื่องผู้ใช้อาจตั้งเขตเวลาอื่น
export function bangkokDate(at: Date): string {
  return new Date(at.getTime() + 7 * 3600_000).toISOString().slice(0, 10)
}

// กระดาษ/ถุงแบ่งเป็นม้วน/แพ็คเต็ม + เศษ · ผ้าไม่แบ่ง
export function packParts(i: Pick<StockItem, 'kind' | 'roll_m'>, qty: number): { full: number; loose: number } | null {
  if (!isPacked(i.kind) || !i.roll_m) return null
  const full = Math.floor(qty / i.roll_m + 1e-9)
  return { full, loose: Math.round((qty - full * i.roll_m) * 100) / 100 }
}

export function amountText(i: Pick<StockItem, 'kind' | 'roll_m'>, qty: number): string {
  const parts = packParts(i, qty)
  const unit = unitOf(i.kind)
  if (parts && qty <= 0) return `0 ${receiveUnit(i.kind)}`
  if (!parts || parts.full === 0) return `${fmtQty(qty)} ${unit}`
  const packs = `${fmtQty(parts.full)} ${receiveUnit(i.kind)}`
  return parts.loose ? `${packs} + ${fmtQty(parts.loose)} ${unit}` : packs
}

export type QtyView = { main: string; unit: string; sub: string | null }

export function qtyView(i: Pick<StockItem, 'kind' | 'roll_m' | 'on_hand'>): QtyView {
  const unit = unitOf(i.kind)
  const parts = packParts(i, i.on_hand)
  if (!parts) return { main: fmtQty(i.on_hand), unit, sub: null }
  const pack = receiveUnit(i.kind)
  if (i.on_hand <= 0) return { main: '0', unit: pack, sub: `0 ${unit}` }
  if (parts.full === 0) return { main: fmtQty(i.on_hand), unit, sub: `ไม่ถึง 1 ${pack}` }
  const total = `${fmtQty(i.on_hand)} ${unit}`
  return { main: fmtQty(parts.full), unit: pack, sub: parts.loose ? `+ ${fmtQty(parts.loose)} ${unit} · รวม ${total}` : total }
}

// หลอดระดับ: ขั้นต่ำอยู่กลางหลอดเมื่อของน้อย · ของมากหลอดเต็มและเส้นขั้นต่ำเลื่อนซ้าย
export function gauge(i: Pick<StockItem, 'on_hand' | 'reorder_at'>): { fill: number; marker: number | null } {
  const qty = Math.max(0, i.on_hand)
  if (i.reorder_at <= 0) return { fill: qty > 0 ? 100 : 0, marker: null }
  const max = Math.max(i.reorder_at * 2, qty)
  return { fill: Math.round((qty / max) * 1000) / 10, marker: Math.round((i.reorder_at / max) * 1000) / 10 }
}

export function levelText(i: StockItem): string {
  const level = stockLevel(i)
  if (level === 'uncounted') return 'ยังไม่ได้นับ · กด "นับ" ใส่ยอดจริง'
  if (level === 'out') return 'หมด · ต้องสั่งด่วน'
  if (level === 'ok') return 'พอใช้'
  const short = Math.round((i.reorder_at - i.on_hand) * 100) / 100
  return short > 0 ? `ขาดอีก ${amountText(i, short)} ถึงขั้นต่ำ` : 'เหลือเท่าขั้นต่ำ · ควรสั่ง'
}

export type OrderState = { text: string; late: boolean }
export function orderState(i: Pick<StockItem, 'ordered_at' | 'order_eta'>, today: string): OrderState | null {
  if (!i.ordered_at) return null
  if (!i.order_eta) return { text: 'สั่งแล้ว รอของ', late: false }
  const day = thaiDay(i.order_eta)
  if (i.order_eta < today) return { text: `สั่งแล้ว · เลยวันที่คาดว่าของถึง (${day})`, late: true }
  return { text: i.order_eta === today ? 'สั่งแล้ว รอของ · คาดว่าถึงวันนี้' : `สั่งแล้ว รอของ · คาดว่าถึง ${day}`, late: false }
}

function thaiDay(isoDate: string): string {
  return new Date(`${isoDate}T00:00:00Z`).toLocaleDateString('th-TH', { timeZone: 'UTC', day: 'numeric', month: 'short' })
}

export function needsOrder(items: readonly StockItem[]): StockItem[] {
  return sortItems(items.filter(i => i.active && (stockLevel(i) === 'out' || stockLevel(i) === 'low')))
}

// ของที่เลือกได้ในเช็คลิสต์รอผลิต · รายการที่ปิดใช้แล้วยังแสดงถ้าผูกอยู่เดิม
export function stockChoices(stock: readonly StockItem[], keep: number | null = null): StockItem[] {
  return sortItems(stock).filter(s => s.active || s.id === keep)
}

export function pickProblem(item: StockItem | undefined, qtyText: string): string | null {
  if (!item) return 'เลือกของจากสต็อกก่อน'
  if (!item.active) return `"${itemLabel(item)}" ปิดใช้ในสต็อกแล้ว · เลือกรายการอื่น`
  return qtyProblem(qtyText, `จำนวน${unitOf(item.kind)}ที่งานนี้ใช้`, { whole: isWhole(item.kind) })
}
