import { PATTERN_SIZES, sizeRank, type Fabric, type PatternData, type PatternShape, type PatternSize, type PatternSizeData, type PieceDef } from './patternImport'

export type PatternRow = {
  id: string; name: string; product: string | null; source: string | null; data: PatternData; version: number; updatedAt: string
}
export type CutQty = Partial<Record<PatternSize, number>>

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const isSize = (v: unknown): v is PatternSize => typeof v === 'string' && (PATTERN_SIZES as readonly string[]).includes(v)
const isFabric = (v: unknown): v is Fabric => v === 'main' || v === 'rib' || v === 'other'
const finite = (v: unknown, fallback = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback)

export function normalizePatternData(raw: unknown): PatternData {
  const d = isObj(raw) ? raw : {}
  const pieces: PieceDef[] = (Array.isArray(d.pieces) ? d.pieces : []).flatMap(p => {
    if (!isObj(p) || typeof p.key !== 'string') return []
    return [{
      key: p.key, th: typeof p.th === 'string' ? p.th : p.key, per: Math.max(1, Math.round(finite(p.per, 1))),
      fabric: isFabric(p.fabric) ? p.fabric : 'main', ...(p.mirror === true ? { mirror: true } : {}),
    }]
  })
  const keys = new Set(pieces.map(p => p.key))
  const sizes: PatternSizeData[] = (Array.isArray(d.sizes) ? d.sizes : []).flatMap(s => {
    if (!isObj(s) || !isSize(s.id)) return []
    const shapes: PatternShape[] = (Array.isArray(s.shapes) ? s.shapes : []).flatMap(sh => {
      if (!isObj(sh) || typeof sh.piece !== 'string' || !keys.has(sh.piece) || typeof sh.d !== 'string') return []
      const box = Array.isArray(sh.box) && sh.box.length === 4 && sh.box.every(n => typeof n === 'number') ? sh.box as [number, number, number, number] : [0, 0, 0, 0] as [number, number, number, number]
      return [{ piece: sh.piece, d: sh.d, box, ...(sh.turn === true ? { turn: true } : {}) }]
    })
    return [{ id: s.id, w: finite(s.w, 150), h: finite(s.h, 100), shapes }]
  })
  return { pieces, sizes }
}

export const patternSizes = (data: PatternData) => data.sizes.map(s => s.id)

export function sizeRange(data: PatternData): string {
  const ids = [...patternSizes(data)].sort((a, b) => sizeRank(a) - sizeRank(b))
  if (!ids.length) return ''
  return ids.length === 1 ? ids[0] : `${ids[0]} – ${ids[ids.length - 1]}`
}

// แพทเทิร์นของสินค้าเดียวกับงานขึ้นก่อน แล้วเรียงตามชื่อ
export function sortForJob(patterns: PatternRow[], productCode: string | null | undefined): PatternRow[] {
  return [...patterns].sort((a, b) =>
    Number(b.product === productCode && !!productCode) - Number(a.product === productCode && !!productCode) || a.name.localeCompare(b.name, 'th'))
}

// จำนวนต่อไซซ์จากใบยืนยัน · ไซซ์ที่แพทเทิร์นไม่มีแยกไว้เตือน ไม่ใส่ในใบสั่งตัด
// ใบยืนยันมีไซซ์ถึง 10XL แต่ตัวอ่านใบยืนยันรู้จักถึง 8XL · 9XL/10XL และไซซ์แปลกอยู่ใน otherSizes
export function jobSizeQty(qty: Partial<Record<string, number>>, otherSizes: { name: string; qty: number }[]): Record<string, number> {
  const out: Record<string, number> = {}
  for (const [size, n] of Object.entries(qty)) if (n && n > 0) out[size] = n
  for (const o of otherSizes) {
    if (!(o.qty > 0)) continue
    const name = o.name.trim()
    const key = PATTERN_SIZES.find(s => s === name.toUpperCase()) ?? name
    out[key] = (out[key] ?? 0) + o.qty
  }
  return out
}

export function qtyFromJob(jobQty: Partial<Record<string, number>>, data: PatternData): { qty: CutQty; missing: { size: string; qty: number }[] } {
  const have = new Set<string>(patternSizes(data))
  const qty: CutQty = {}
  const missing: { size: string; qty: number }[] = []
  for (const [size, n] of Object.entries(jobQty)) {
    if (!n || n <= 0) continue
    if (have.has(size) && isSize(size)) qty[size] = n
    else missing.push({ size, qty: n })
  }
  return { qty, missing }
}

export const qtyTotal = (qty: CutQty) => Object.values(qty).reduce((a, n) => a + (n ?? 0), 0)

export function orderedSizes(data: PatternData, qty: CutQty): PatternSizeData[] {
  return data.sizes.filter(s => (qty[s.id] ?? 0) > 0).sort((a, b) => sizeRank(a.id) - sizeRank(b.id))
}

export type CutRow = { piece: PieceDef; index: number; bySize: { size: PatternSize; count: number }[]; total: number }

export function cutRows(data: PatternData, qty: CutQty): CutRow[] {
  const sizes = orderedSizes(data, qty)
  return data.pieces.map((piece, index) => {
    const bySize = sizes.map(s => ({ size: s.id, count: (qty[s.id] ?? 0) * piece.per }))
    return { piece, index, bySize, total: bySize.reduce((a, c) => a + c.count, 0) }
  })
}

// ไซซ์ที่โชว์เป็นผังหลักในหน้าแรก = ไซซ์กลางของที่สั่ง
export function middleSize(data: PatternData, qty: CutQty): PatternSizeData | null {
  const sizes = orderedSizes(data, qty)
  return sizes[Math.floor((sizes.length - 1) / 2)] ?? null
}

export function usedFabrics(data: PatternData): Fabric[] {
  return (['main', 'rib', 'other'] as const).filter(f => data.pieces.some(p => p.fabric === f))
}

export function shapeOf(size: PatternSizeData, piece: string): PatternShape | null {
  return size.shapes.find(s => s.piece === piece) ?? null
}

export function cleanQty(input: Partial<Record<string, string | number>>, data: PatternData): CutQty {
  const out: CutQty = {}
  for (const id of patternSizes(data)) {
    const n = Number(input[id] ?? 0)
    if (Number.isInteger(n) && n > 0) out[id] = Math.min(n, 100000)
  }
  return out
}

// A4 แนวนอนหน้าหนึ่งใส่แถวชิ้นได้ 5 แถวพร้อมช่องเซ็นชื่อ แม้ชื่อชิ้นยาว 2 บรรทัด · เกิน 8 ไซซ์ย่อคอลัมน์
export const SHEET_ROWS_PER_PAGE = 5
export function sheetLayout(pieceCount: number, sizeCount: number): { rowPages: [number, number][]; dense: boolean; wide: boolean } {
  const rowPages: [number, number][] = []
  for (let i = 0; i < Math.max(pieceCount, 1); i += SHEET_ROWS_PER_PAGE) rowPages.push([i, Math.min(i + SHEET_ROWS_PER_PAGE, pieceCount)])
  return { rowPages, dense: pieceCount > 5, wide: sizeCount > 8 }
}
