import type { Tone } from '../components/tone'

export type StockKind = 'paper' | 'fabric'
export type StockItem = {
  id: number; kind: StockKind; name: string; variant: string; roll_m: number | null
  reorder_at: number; on_hand: number; counted_at: string | null; moved_at: string | null; active: boolean
}
export type StockMoveType = 'count' | 'receive' | 'issue' | 'void'
export type StockMove = {
  id: number; item_id: number; type: StockMoveType; qty: number; balance: number; rolls: number | null
  job_id: string | null; reason: string | null; supplier_id: number | null; note: string | null
  void_of: number | null; by: string | null; at: string
}
export type StockLevel = 'out' | 'low' | 'ok' | 'uncounted'
export type StockPhoto = { id: number; move_id: number; path: string }
export const MAX_BILL_PHOTOS = 6
export const BILL_FOLDER = 'stock-bills'

export const KIND_NAME: Record<StockKind, string> = { fabric: 'ผ้า', paper: 'กระดาษซับลิเมชั่น' }
export const UNIT: Record<StockKind, string> = { fabric: 'หลา', paper: 'เมตร' }
export const RECEIVE_UNIT: Record<StockKind, string> = { fabric: 'หลา', paper: 'ม้วน' }
export const VARIANT_LABEL: Record<StockKind, string> = { fabric: 'สี', paper: 'หน้ากว้าง' }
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
  void: { label: 'ยกเลิกรายการ', tone: 'warn' },
}

// PostgREST ส่ง numeric มาเป็นตัวเลข แต่บางรุ่นส่งเป็นข้อความ
export function toNumber(v: unknown): number {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN
  return Number.isFinite(n) ? n : 0
}

export function toStockItem(r: Record<string, unknown>): StockItem {
  return {
    id: toNumber(r.id), kind: r.kind === 'paper' ? 'paper' : 'fabric', name: String(r.name ?? ''), variant: String(r.variant ?? ''),
    roll_m: r.roll_m === null || r.roll_m === undefined ? null : toNumber(r.roll_m), reorder_at: toNumber(r.reorder_at),
    on_hand: toNumber(r.on_hand), counted_at: typeof r.counted_at === 'string' ? r.counted_at : null,
    moved_at: typeof r.moved_at === 'string' ? r.moved_at : null, active: r.active !== false,
  }
}

const MOVE_TYPES: readonly StockMoveType[] = ['count', 'receive', 'issue', 'void']
export function toStockMove(r: Record<string, unknown>): StockMove {
  const text = (v: unknown) => (typeof v === 'string' && v !== '' ? v : null)
  const id = (v: unknown) => (v === null || v === undefined ? null : toNumber(v))
  return {
    id: toNumber(r.id), item_id: toNumber(r.item_id), type: MOVE_TYPES.find(t => t === r.type) ?? 'count',
    qty: toNumber(r.qty), balance: toNumber(r.balance), rolls: id(r.rolls), job_id: text(r.job_id), reason: text(r.reason),
    supplier_id: id(r.supplier_id), note: text(r.note), void_of: id(r.void_of), by: text(r.by), at: String(r.at ?? ''),
  }
}

export function fmtQty(n: number): string {
  return n.toLocaleString('th-TH', { maximumFractionDigits: 2 })
}

// สุทธิที่เบิกให้งาน (เบิก − ยกเลิก) ต่อรายการ · รายการยกเลิกเก็บเลขงานเดิมไว้
export function usedByItem(moves: readonly Pick<StockMove, 'item_id' | 'type' | 'qty'>[]): Map<number, number> {
  const out = new Map<number, number>()
  for (const m of moves) {
    if (m.type !== 'issue' && m.type !== 'void') continue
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
  if (i.kind !== 'paper' || !i.roll_m) return null
  const rolls = i.on_hand / i.roll_m
  return `ประมาณ ${rolls.toLocaleString('th-TH', { maximumFractionDigits: 1 })} ม้วน`
}

const LEVEL_ORDER: Record<StockLevel, number> = { out: 0, low: 1, uncounted: 2, ok: 3 }
export function sortItems(items: readonly StockItem[]): StockItem[] {
  return [...items].sort((a, b) =>
    Number(b.active) - Number(a.active) || LEVEL_ORDER[stockLevel(a)] - LEVEL_ORDER[stockLevel(b)]
    || a.name.localeCompare(b.name, 'th') || a.variant.localeCompare(b.variant, 'th'))
}

export function parseQty(text: string): number | null {
  const s = text.replace(/[,\s]/g, '')
  if (!/^\d+(\.\d+)?$/.test(s)) return null
  const n = Number(s)
  return Number.isFinite(n) ? n : null
}

export function qtyProblem(text: string, what: string, { zero = false, whole = false, max = MAX_QTY } = {}): string | null {
  if (!text.trim()) return `ใส่${what}`
  const n = parseQty(text)
  if (n === null) return `${what}ต้องเป็นตัวเลข เช่น 12.5`
  if (!zero && n <= 0) return `${what}ต้องมากกว่า 0`
  if (whole && !Number.isInteger(n)) return `${what}ต้องเป็นจำนวนเต็ม`
  if (!/^\d+(\.\d{1,2})?$/.test(text.replace(/[,\s]/g, ''))) return `${what}ใส่ทศนิยมได้ไม่เกิน 2 ตำแหน่ง`
  if (n > max) return `${what}มากเกินไป · ตรวจตัวเลขอีกครั้ง`
  return null
}

// กระดาษนับเป็นม้วนเต็ม + เมตรที่เหลือในม้วนที่เปิดใช้ · ปัดเศษทศนิยมลอยของ JS ให้เหลือ 2 ตำแหน่ง
export function paperTotal(rolls: number, meters: number, rollM: number): number {
  return Math.round((rolls * rollM + meters) * 100) / 100
}

// ตรงกับเงื่อนไขใน void_stock_move · ฐานข้อมูลตรวจซ้ำ
export function voidBlocker(m: StockMove, moves: readonly StockMove[], item: StockItem | undefined, can: { receive: boolean; issue: boolean }): string | null {
  if (m.type === 'count') return 'การนับยกเลิกไม่ได้ · นับใหม่อีกครั้งแทน'
  if (m.type === 'void') return 'รายการนี้เป็นการยกเลิกอยู่แล้ว'
  if (moves.some(x => x.void_of === m.id)) return 'ยกเลิกไปแล้ว'
  if (m.type === 'receive' && !can.receive) return 'ยกเลิกรับเข้าได้เฉพาะแอดมิน'
  if (m.type === 'issue' && !can.issue) return 'ยกเลิกการเบิกได้เฉพาะฝ่ายผลิต'
  if (moves.some(x => x.item_id === m.item_id && x.type === 'count' && x.id > m.id)) return 'นับสต็อกหลังรายการนี้แล้ว · ถ้ายอดไม่ตรงให้นับใหม่'
  if (item && item.on_hand - m.qty < 0) return `ของถูกเบิกไปแล้ว เหลือ ${fmtQty(item.on_hand)} ${UNIT[item.kind]} · นับใหม่แทน`
  return null
}
