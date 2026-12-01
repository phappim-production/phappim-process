import type { Annotation, Logo } from './placement'

const IN = 2.54

// ชิ้นงานแบน (ป้ายผ้า ธง ผ้ากันเปื้อน ฯลฯ) · พิกัด ซม. จากมุมซ้ายบนของผืนสำเร็จ
export type JoinDir = 'v' | 'h'
export type Piece = {
  id: string; name: string; w: number; h: number; qty: number
  joins: number; dir: JoinDir; sections: number[]; hem: number; seamGap: number
}
export type FlatLogo = { id: string; pieceId: string; logoId: string; aspect: number; w: number; top: number; left: number; note: string }

export const PRESS_W = 38
export const PRESS_H = 45
export const JOIN_LABEL: Record<JoinDir, string> = { v: 'ต่อด้านข้าง (ตะเข็บแนวตั้ง)', h: 'ต่อบน-ล่าง (ตะเข็บแนวนอน)' }
const r1 = (v: number) => Math.round(v * 10) / 10
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const posNum = (v: unknown, fallback: number) => {
  const n = typeof v === 'number' ? v : Number(v)
  return Number.isFinite(n) && n > 0 ? n : fallback
}
const nonNeg = (v: unknown, fallback: number) => {
  const n = typeof v === 'number' ? v : Number(v)
  return Number.isFinite(n) && n >= 0 ? n : fallback
}
const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '')

export function newPiece(id: string, w = 100, h = 60, qty = 1, name = ''): Piece {
  return { id, name, w, h, qty, joins: 1, dir: 'v', sections: [], hem: 2, seamGap: 1.5 }
}

// ความยาวตามแนวที่ต่อ: ตะเข็บแนวตั้งแบ่งความกว้าง · ตะเข็บแนวนอนแบ่งความสูง
export const joinLength = (p: Piece) => (p.dir === 'v' ? p.w : p.h)

export function sectionsOf(p: Piece): number[] {
  const n = Math.max(1, Math.round(p.joins))
  const total = joinLength(p)
  if (p.sections.length === n && p.sections.every(s => s > 0) && Math.abs(p.sections.reduce((a, b) => a + b, 0) - total) < 0.05) return p.sections
  return Array.from({ length: n }, () => r1(total / n))
}
export function sectionsMismatch(p: Piece): number {
  if (p.joins <= 1 || p.sections.length !== p.joins) return 0
  return r1(p.sections.reduce((a, b) => a + b, 0) - joinLength(p))
}
export function seamLines(p: Piece): number[] {
  const secs = sectionsOf(p), out: number[] = []
  let at = 0
  for (let i = 0; i < secs.length - 1; i++) { at += secs[i]; out.push(r1(at)) }
  return out
}
// แก้ความยาวตอนหนึ่ง แล้วให้ตอนสุดท้ายรับส่วนที่เหลือ ผลรวมจึงเท่าผืนเสมอ
export function setSection(p: Piece, index: number, value: number): Piece {
  const secs = [...sectionsOf(p)]
  if (index >= secs.length - 1 || value <= 0) return p
  secs[index] = r1(value)
  const rest = r1(joinLength(p) - secs.slice(0, -1).reduce((a, b) => a + b, 0))
  if (rest <= 0) return p
  secs[secs.length - 1] = rest
  return { ...p, sections: secs }
}
export function setJoins(p: Piece, joins: number): Piece {
  return { ...p, joins: Math.min(10, Math.max(1, Math.round(joins))), sections: [] }
}

export const logoAspect = (l: FlatLogo, logos: Record<string, Logo>) => {
  const logo = logos[l.logoId]
  return logo && logo.aspect > 0 ? logo.aspect : l.aspect > 0 ? l.aspect : 1.6
}
export const logoHeight = (l: FlatLogo, logos: Record<string, Logo>) => r1(l.w / logoAspect(l, logos))

export function defaultFlatLogo(p: Piece, id: string, logoId: string, aspect: number, logos: Record<string, Logo>): FlatLogo {
  const a = logoId && logos[logoId] ? logos[logoId].aspect : aspect > 0 ? aspect : 1.6
  const room = Math.max(2, Math.min(p.w, p.h * a) - 2 * p.hem)
  const w = r1(Math.max(2, Math.min(30, p.w * 0.5, room)))
  const h = w / a
  return { id, pieceId: p.id, logoId, aspect, w, top: r1(Math.max(0, (p.h - h) / 2)), left: r1(Math.max(0, (p.w - w) / 2)), note: '' }
}
export function centerLogo(p: Piece, l: FlatLogo, logos: Record<string, Logo>, axis: 'x' | 'y'): FlatLogo {
  return axis === 'x' ? { ...l, left: r1((p.w - l.w) / 2) } : { ...l, top: r1((p.h - logoHeight(l, logos)) / 2) }
}

export function flatWarnings(p: Piece, l: FlatLogo, all: FlatLogo[], logos: Record<string, Logo>): string[] {
  const out: string[] = []
  const h = l.w / logoAspect(l, logos), right = l.left + l.w, bottom = l.top + h
  if (l.w < 3) out.push('เล็กกว่า 3 ซม. รายละเอียดอาจไม่ชัด')
  if (l.left < 0 || l.top < 0 || right > p.w || bottom > p.h) out.push('โลโก้เกินขอบผืน')
  else if (l.left < p.hem || l.top < p.hem || right > p.w - p.hem || bottom > p.h - p.hem) out.push(`ทับขอบพับ (ควรห่างขอบ ≥ ${r1(p.hem)} ซม.)`)
  const [from, to] = p.dir === 'v' ? [l.left, right] : [l.top, bottom]
  seamLines(p).forEach((s, i) => {
    if (s > from - p.seamGap && s < to + p.seamGap) out.push(`ทับรอยต่อผ้าระหว่างตอน ${i + 1}–${i + 2} (รีดบนตะเข็บ ฟิล์มติดไม่เรียบ)`)
  })
  if (l.w > PRESS_W || h > PRESS_H) out.push(`ใหญ่กว่าแท่นรีด (${PRESS_W}×${PRESS_H} ซม.) ต้องรีดหลายครั้ง`)
  all.forEach((o, i) => {
    if (o.id === l.id || o.pieceId !== l.pieceId) return
    const oh = o.w / logoAspect(o, logos)
    if (l.left < o.left + o.w && o.left < right && l.top < o.top + oh && o.top < bottom) out.push(`ทับกับโลโก้ ${i + 1}`)
  })
  return out
}

export function flatAnnotations(l: FlatLogo, logos: Record<string, Logo>): Annotation[] {
  const h = l.w / logoAspect(l, logos), cx = l.left + l.w / 2, cy = l.top + h / 2
  return [
    { t: 'guide', x1: cx, y1: 0, x2: cx, y2: l.top },
    { t: 'dimV', x: cx, y1: 0, y2: l.top, cm: l.top, side: 1 },
    { t: 'dimH', y: cy, x1: 0, x2: l.left, cm: l.left },
    { t: 'dimH', y: l.top + h + 1.4, x1: l.left, x2: l.left + l.w, cm: l.w },
    { t: 'dimV', x: l.left + l.w + 1.4, y1: l.top, y2: l.top + h, cm: r1(h), side: 1 },
  ]
}

export type FlatFilm = { logoId: string; w: number; h: number; qty: number; where: string[] }
export function flatFilmSummary(pieces: Piece[], list: FlatLogo[], logos: Record<string, Logo>): FlatFilm[] {
  const map = new Map<string, FlatFilm>()
  list.forEach((l, i) => {
    const piece = pieces.find(p => p.id === l.pieceId)
    if (!piece || !piece.qty) return
    const h = logoHeight(l, logos), key = `${l.logoId}|${l.w}|${h}`
    const f = map.get(key) ?? { logoId: l.logoId, w: l.w, h, qty: 0, where: [] }
    f.qty += piece.qty
    f.where.push(`โลโก้ ${i + 1} (${pieceLabel(piece, pieces)})`)
    map.set(key, f)
  })
  return [...map.values()].sort((a, b) => b.w * b.h - a.w * a.h)
}
export const pieceLabel = (p: Piece, all: Piece[]) => p.name || `ผืน ${all.indexOf(p) + 1}`

// ขนาดชิ้นจากตาราง "รายการ" ของใบยืนยัน (ขนาดสำเร็จ) · ขอบพับจากช่องเก็บขอบของป้ายผ้า
// กระเป๋า / ถุง: ขนาดอยู่ในช่อง "ขนาดสำเร็จ" (dims_0 กว้าง · dims_1 สูง) · 1 แบบ (ลาย/สี) = 1 ผืน (หน้ากระเป๋า)
function bagPieces(part: Record<string, unknown>): Piece[] {
  const k = text(part.dims__unit) === 'นิ้ว' ? IN : 1
  const w = posNum(part.dims_0, 0), h = posNum(part.dims_1, 0)
  if (!w || !h) return []
  const rows = Array.isArray(part.items) ? part.items.filter(isObj) : []
  const variants = rows.map((row, i) => ({ i, name: [text(row.name), text(row.color)].filter(Boolean).join(' '), qty: Math.floor(posNum(row.qty, 0)) })).filter(v => v.qty > 0)
  const list = variants.length ? variants : [{ i: 0, name: '', qty: Math.floor(posNum(part.qty, 0)) }]
  return list.map(v => ({ ...newPiece(`pc${v.i + 1}`, r1(w * k), r1(h * k), v.qty, v.name ? `หน้ากระเป๋า ${v.name}` : 'หน้ากระเป๋า'), hem: 1.5 }))
}

export function piecesFromSpec(part: Record<string, unknown>): Piece[] {
  if (part.dims_0 !== undefined && part.dims_1 !== undefined) return bagPieces(part)
  if (!Array.isArray(part.items)) return []
  const unit = text(part.items__unit)
  const k = unit === 'นิ้ว' ? IN : 1
  const edge = text(part.edge)
  const hem = edge === 'พับริมเย็บ 4 ด้าน' ? posNum(part.edge_w, 2) : edge === 'ตัดร้อน (ไม่เย็บ)' ? 0.5 : edge ? 1 : 2
  return part.items.flatMap((row, i) => {
    if (!isObj(row)) return []
    const w = posNum(row.w, 0), h = posNum(row.h, 0), qty = Math.floor(posNum(row.qty, 0))
    if (!w || !h) return []
    return [{ ...newPiece(`pc${i + 1}`, r1(w * k), r1(h * k), qty, text(row.name)), hem }]
  })
}

export function normalizePieces(raw: unknown): Piece[] {
  if (!Array.isArray(raw)) return []
  return raw.flatMap((v, i) => {
    if (!isObj(v)) return []
    const joins = Math.min(10, Math.max(1, Math.round(posNum(v.joins, 1))))
    return [{
      id: text(v.id) || `pc${i + 1}`, name: text(v.name), w: posNum(v.w, 100), h: posNum(v.h, 60), qty: Math.floor(nonNeg(v.qty, 0)),
      joins, dir: v.dir === 'h' ? 'h' : 'v', sections: Array.isArray(v.sections) ? v.sections.map(s => posNum(s, 0)).filter(s => s > 0) : [],
      hem: nonNeg(v.hem, 2), seamGap: nonNeg(v.seamGap, 1.5),
    } satisfies Piece]
  })
}
export function normalizeFlatLogos(raw: unknown): FlatLogo[] {
  if (!Array.isArray(raw)) return []
  return raw.flatMap((v, i) => {
    if (!isObj(v) || !text(v.pieceId)) return []
    return [{
      id: text(v.id) || `fl${i + 1}`, pieceId: text(v.pieceId), logoId: text(v.logoId), aspect: nonNeg(v.aspect, 0),
      w: posNum(v.w, 10), top: nonNeg(v.top, 0), left: nonNeg(v.left, 0), note: text(v.note),
    } satisfies FlatLogo]
  })
}
