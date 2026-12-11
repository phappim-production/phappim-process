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

export type SheetLayout = {
  rowPages: [number, number][]; dense: boolean; wide: boolean; hideFabric: boolean
  rowMm: number; leftMm: number; pcMm: number; sizeMm: number; totMm: number; numPx: number; headPx: number; totPx: number
}

// A4 แนวนอน: กว้างใช้ได้ 279 มม. · ความสูงของแถวทั้งตาราง (ไม่รวมหัวตาราง) ราว 125 มม. เมื่อมีช่องเซ็นชื่อ
export const SHEET_ROWS_PER_PAGE = 7
const SHEET_WIDTH_MM = 279
const SHEET_ROWS_MM = 125
const PX_PER_MM = 3.78
const fitPx = (widthMm: number, chars: number, max: number) =>
  Math.max(11, Math.min(max, Math.floor(((widthMm - 2.5) * PX_PER_MM) / (Math.max(chars, 1) * 0.62))))

export function sheetLayout(data: PatternData, qty: CutQty): SheetLayout {
  const sizes = orderedSizes(data, qty)
  const rows = cutRows(data, qty)
  const pieceCount = data.pieces.length
  const pages = Math.max(1, Math.ceil(pieceCount / SHEET_ROWS_PER_PAGE))
  const per = Math.max(1, Math.ceil(pieceCount / pages))
  const rowPages: [number, number][] = []
  for (let i = 0; i < Math.max(pieceCount, 1); i += per) rowPages.push([i, Math.min(i + per, pieceCount)])
  const dense = per > 5
  const wide = sizes.length > 8
  const leftMm = wide ? 50 : 74
  const tableMm = SHEET_WIDTH_MM - leftMm - 5
  const totMm = wide ? 18 : 22
  const pcMin = wide ? 54 : 66
  const n = Math.max(sizes.length, 1)
  const sizeMm = Math.min(32, (tableMm - pcMin - totMm) / n)
  const cells = [...Object.values(qty), ...rows.flatMap(r => r.bySize.map(c => c.count))]
  const numChars = Math.max(1, ...cells.map(c => String(c ?? 0).length))
  const totChars = Math.max(1, ...rows.map(r => String(r.total).length), String(qtyTotal(qty)).length)
  return {
    rowPages, dense, wide,
    hideFabric: usedFabrics(data).length <= 1,
    rowMm: Math.min(22, Math.floor((SHEET_ROWS_MM / (per + 1)) * 10) / 10),
    leftMm, sizeMm, totMm,
    pcMm: tableMm - totMm - sizeMm * n,
    numPx: fitPx(sizeMm, numChars, 30),
    headPx: fitPx(sizeMm, Math.max(1, ...sizes.map(s => s.id.length)), 26),
    totPx: fitPx(totMm, totChars, 30),
  }
}
