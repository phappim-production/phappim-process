export const PATTERN_SIZES = ['SS', 'S', 'M', 'L', 'XL', '2XL', '3XL', '4XL', '5XL', '6XL', '7XL', '8XL', '9XL', '10XL'] as const
export type PatternSize = typeof PATTERN_SIZES[number]
export type Fabric = 'main' | 'rib' | 'other'
export type Box = { x: number; y: number; w: number; h: number }
export type Shape = { d: string; box: Box; area: number; cy: number }
export type Board = { w: number; h: number; shapes: Shape[] }
export type PieceDef = { key: string; th: string; per: number; fabric: Fabric; mirror?: boolean }
export type PatternShape = { piece: string; d: string; box: [number, number, number, number]; turn?: boolean }
export type PatternSizeData = { id: PatternSize; w: number; h: number; shapes: PatternShape[] }
export type PatternData = { pieces: PieceDef[]; sizes: PatternSizeData[] }

export const FABRIC_LABEL: Record<Fabric, string> = { main: 'ผ้าหลัก', rib: 'ผ้าขอบคอ', other: 'ผ้าอื่น' }
export const PIECE_COLORS = ['#2f7d4f', '#2563a8', '#c2410c', '#b45309', '#7e3fa6', '#0f766e', '#be185d', '#4d7c0f', '#1e40af', '#9a3412']
export const pieceColor = (i: number) => PIECE_COLORS[i % PIECE_COLORS.length]

export const TEE_PIECES: PieceDef[] = [
  { key: 'front', th: 'ตัวหน้า', per: 1, fabric: 'main' },
  { key: 'back', th: 'ตัวหลัง', per: 1, fabric: 'main' },
  { key: 'sleeve_r', th: 'แขนขวา', per: 1, fabric: 'main' },
  { key: 'sleeve_l', th: 'แขนซ้าย', per: 1, fabric: 'main', mirror: true },
  { key: 'neck', th: 'ขอบคอ', per: 1, fabric: 'rib' },
]

const PT_TO_CM = 2.54 / 72
const DRAW = { moveTo: 0, lineTo: 1, curveTo: 2, quadraticCurveTo: 3, closePath: 4 } as const
type Matrix = [number, number, number, number, number, number]
type Pt = [number, number]

export type PdfOpCodes = {
  save: number; restore: number; transform: number; constructPath: number
  paintFormXObjectBegin: number; paintFormXObjectEnd: number
  stroke: number; closeStroke: number; fillStroke: number; eoFillStroke: number; closeFillStroke: number; closeEOFillStroke: number
}

const mul = (m: Matrix, n: Matrix): Matrix => [
  m[0] * n[0] + m[1] * n[2], m[0] * n[1] + m[1] * n[3],
  m[2] * n[0] + m[3] * n[2], m[2] * n[1] + m[3] * n[3],
  m[4] * n[0] + m[5] * n[2] + n[4], m[4] * n[1] + m[5] * n[3] + n[5],
]
const num = (n: number) => String(Math.round(n * 100) / 100)
const MIN_STEP_CM = 0.05
export const MAX_SHAPE_PATH = 40000
export const MAX_PATTERN_BYTES = 600 * 1024

// pdf.js 6 ส่ง matrix ของ form XObject เป็น Float32Array ไม่ใช่ array ธรรมดา
function toMatrix(v: unknown): Matrix | null {
  if (!Array.isArray(v) && !ArrayBuffer.isView(v)) return null
  const m = Array.from(v as ArrayLike<unknown>)
  return m.length === 6 && m.every(x => typeof x === 'number' && Number.isFinite(x)) ? (m as Matrix) : null
}
function pathData(arg: unknown): ArrayLike<number> | null {
  if (!Array.isArray(arg) || !arg.length) return null
  const first: unknown = arg[0]
  if (first instanceof Float32Array || first instanceof Float64Array) return first
  if (Array.isArray(first) && first.every(x => typeof x === 'number')) return first as number[]
  return null
}

function polygonStats(pts: Pt[]): { area: number; cy: number } {
  let a = 0, cy = 0
  for (let i = 0; i < pts.length; i++) {
    const [x0, y0] = pts[i === 0 ? pts.length - 1 : i - 1]
    const [x1, y1] = pts[i]
    const c = x0 * y1 - x1 * y0
    a += c
    cy += (y0 + y1) * c
  }
  return { area: Math.abs(a) / 2, cy: a ? cy / (3 * a) : 0 }
}

// pdf.js 6 ส่งเส้นเป็นตัวเลขต่อกัน (รหัสคำสั่ง + พิกัด) · พิกัด PDF แกน y ชี้ขึ้น จึงกลับด้านให้ y ชี้ลงแบบหน้ากระดาษ
function shapeFromPath(data: ArrayLike<number>, ctm: Matrix, view: [number, number, number, number]): Shape | null {
  const [x0, , , y1] = view
  const map = (x: number, y: number): Pt => [
    (ctm[0] * x + ctm[2] * y + ctm[4] - x0) * PT_TO_CM,
    (y1 - (ctm[1] * x + ctm[3] * y + ctm[5])) * PT_TO_CM,
  ]
  const d: string[] = []
  const flat: Pt[] = []
  let cur: Pt = [0, 0]
  let i = 0
  while (i < data.length) {
    const op = data[i++]
    if (op === DRAW.moveTo || op === DRAW.lineTo) {
      const next = map(data[i], data[i + 1]); i += 2
      // เส้นจากโปรแกรม CAD เป็นจุดถี่หลายพันจุด · จุดที่ห่างจุดก่อนไม่ถึง 0.5 มม. ตัดทิ้ง ไม่ให้เกินขนาดที่ฐานข้อมูลรับ
      if (op === DRAW.lineTo && Math.hypot(next[0] - cur[0], next[1] - cur[1]) < MIN_STEP_CM) continue
      cur = next
      d.push((op === DRAW.moveTo ? 'M' : 'L') + num(cur[0]) + ' ' + num(cur[1]))
      flat.push(cur)
    } else if (op === DRAW.curveTo || op === DRAW.quadraticCurveTo) {
      const quad = op === DRAW.quadraticCurveTo
      const raw = quad ? [data[i], data[i + 1], data[i + 2], data[i + 3]] : [data[i], data[i + 1], data[i + 2], data[i + 3], data[i + 4], data[i + 5]]
      i += raw.length
      const start = cur
      const end = map(raw[raw.length - 2], raw[raw.length - 1])
      let c1: Pt, c2: Pt
      if (quad) {
        const q = map(raw[0], raw[1])
        c1 = [start[0] + (2 / 3) * (q[0] - start[0]), start[1] + (2 / 3) * (q[1] - start[1])]
        c2 = [end[0] + (2 / 3) * (q[0] - end[0]), end[1] + (2 / 3) * (q[1] - end[1])]
      } else {
        c1 = map(raw[0], raw[1])
        c2 = map(raw[2], raw[3])
      }
      d.push('C' + [c1, c2, end].map(p => num(p[0]) + ' ' + num(p[1])).join(' '))
      for (let k = 1; k <= 12; k++) {
        const t = k / 12, a = (1 - t) ** 3, b = 3 * (1 - t) ** 2 * t, c = 3 * (1 - t) * t * t, e = t ** 3
        flat.push([a * start[0] + b * c1[0] + c * c2[0] + e * end[0], a * start[1] + b * c1[1] + c * c2[1] + e * end[1]])
      }
      cur = end
    } else if (op === DRAW.closePath) {
      d.push('Z')
    } else {
      return null
    }
  }
  if (flat.length < 3) return null
  const xs = flat.map(p => p[0]), ys = flat.map(p => p[1])
  const box = { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) }
  if (box.w < 0.5 || box.h < 0.5) return null
  return { d: d.join(''), box, ...polygonStats(flat) }
}

// เส้นชิ้นคือเส้นที่ลากขอบ (stroke) · ตัวหนังสือที่แปลงเป็นเส้นแล้วเป็นแบบระบายทึบ จึงไม่นับ
export function boardFromOps(fnArray: number[], argsArray: unknown[], ops: PdfOpCodes, view: [number, number, number, number]): Board {
  const strokes = new Set([ops.stroke, ops.closeStroke, ops.fillStroke, ops.eoFillStroke, ops.closeFillStroke, ops.closeEOFillStroke])
  const stack: Matrix[] = []
  let ctm: Matrix = [1, 0, 0, 1, 0, 0]
  const shapes: Shape[] = []
  fnArray.forEach((fn, i) => {
    const args = argsArray[i]
    if (fn === ops.save) stack.push(ctm)
    else if (fn === ops.restore) ctm = stack.pop() ?? [1, 0, 0, 1, 0, 0]
    else if (fn === ops.transform && toMatrix(args)) ctm = mul(toMatrix(args) as Matrix, ctm)
    else if (fn === ops.paintFormXObjectBegin) {
      stack.push(ctm)
      const m = toMatrix(Array.isArray(args) ? args[0] : null)
      if (m) ctm = mul(m, ctm)
    } else if (fn === ops.paintFormXObjectEnd) ctm = stack.pop() ?? [1, 0, 0, 1, 0, 0]
    else if (fn === ops.constructPath && Array.isArray(args) && strokes.has(args[0] as number)) {
      const data = pathData(args[1])
      const shape = data ? shapeFromPath(data, ctm, view) : null
      if (shape) shapes.push(shape)
    }
  })
  return { w: (view[2] - view[0]) * PT_TO_CM, h: (view[3] - view[1]) * PT_TO_CM, shapes }
}

const isStrip = (s: Shape) => s.box.h < 8 && s.box.w / s.box.h > 5

// เสื้อยืด: ชิ้นยาวบาง = ขอบคอ · 2 ชิ้นใหญ่สุด = ตัว (คอลึกกว่า = พื้นที่น้อยกว่า = ตัวหน้า) · 2 ชิ้นที่เหลือขนาดเท่ากัน = แขน
export function teeAssign(board: Board): (string | null)[] | null {
  if (board.shapes.length !== 5) return null
  const strips = board.shapes.map((s, i) => (isStrip(s) ? i : -1)).filter(i => i >= 0)
  if (strips.length !== 1) return null
  const rest = board.shapes.map((s, i) => ({ s, i })).filter(x => x.i !== strips[0]).sort((a, b) => b.s.area - a.s.area)
  const [b1, b2, s1, s2] = rest
  if (s1.s.area / s2.s.area > 1.1 || b2.s.area < s1.s.area * 1.3) return null
  const out: (string | null)[] = Array(5).fill(null)
  out[strips[0]] = 'neck'
  const [front, back] = b1.s.area <= b2.s.area ? [b1, b2] : [b2, b1]
  out[front.i] = 'front'
  out[back.i] = 'back'
  const [r, l] = [s1, s2].sort((a, b) => a.s.box.y - b.s.box.y || a.s.box.x - b.s.box.x)
  out[r.i] = 'sleeve_r'
  out[l.i] = 'sleeve_l'
  return out
}

export function guessPieces(boards: Board[]): { pieces: PieceDef[]; assign: (string | null)[][] } {
  const tee = boards.map(teeAssign)
  if (boards.length && tee.every(Boolean)) return { pieces: TEE_PIECES.map(p => ({ ...p })), assign: tee as (string | null)[][] }
  const n = Math.max(0, ...boards.map(b => b.shapes.length))
  const pieces: PieceDef[] = Array.from({ length: Math.min(n, 20) }, (_, i) => ({ key: 'p' + (i + 1), th: 'ชิ้น ' + (i + 1), per: 1, fabric: 'main' }))
  const assign = boards.map(b => {
    const rank = b.shapes.map((s, i) => ({ s, i })).sort((a, c) => c.s.area - a.s.area)
    const out: (string | null)[] = Array(b.shapes.length).fill(null)
    rank.forEach((x, k) => { out[x.i] = pieces[k]?.key ?? null })
    return out
  })
  return { pieces, assign }
}

export const defaultSizes = (count: number): PatternSize[] => PATTERN_SIZES.slice(0, Math.min(count, PATTERN_SIZES.length))

// แขนที่วางกลับหัวในไฟล์ (โค้งไหล่อยู่ล่าง) หมุนกลับก่อนวาดรูปเล็กในใบสั่งตัด
const upsideDown = (s: Shape) => s.cy < s.box.y + s.box.h / 2

export function patternIssues(boards: Board[], sizes: (PatternSize | '')[], pieces: PieceDef[], assign: (string | null)[][]): string[] {
  const out: string[] = []
  if (!pieces.length) out.push('ยังไม่มีชิ้น')
  pieces.forEach((p, i) => { if (!p.th.trim()) out.push(`ตั้งชื่อชิ้นที่ ${i + 1}`) })
  const seen = new Set<string>()
  boards.forEach((b, i) => {
    const id = sizes[i]
    if (!id) return
    if (seen.has(id)) out.push(`ไซซ์ ${id} ซ้ำกัน`)
    seen.add(id)
    const have = new Set(assign[i]?.filter(Boolean))
    const missing = pieces.filter(p => !have.has(p.key)).map(p => p.th || p.key)
    if (missing.length) out.push(`ไซซ์ ${id} ยังไม่มี: ${missing.join(', ')}`)
    if (!b.shapes.length) out.push(`ไซซ์ ${id} ไม่มีเส้นชิ้น`)
  })
  if (!seen.size) out.push('เลือกไซซ์อย่างน้อย 1 หน้า')
  if (out.length) return out
  const data = buildPatternData(boards, sizes, pieces, assign)
  for (const size of data.sizes) for (const sh of size.shapes) {
    if (sh.d.length > MAX_SHAPE_PATH) out.push(`ไซซ์ ${size.id} ${pieces.find(p => p.key === sh.piece)?.th ?? sh.piece}: เส้นมีจุดถี่เกินไป · ใน Illustrator เลือกชิ้นนี้ แล้วกด Object → Path → Simplify แล้วนำเข้าใหม่`)
  }
  if (!out.length && new Blob([JSON.stringify(data)]).size > MAX_PATTERN_BYTES) out.push('แพทเทิร์นนี้ใหญ่เกิน 600 KB · ลดไซซ์ที่ใช้ หรือ Simplify เส้นใน Illustrator แล้วนำเข้าใหม่')
  return out
}

export function buildPatternData(boards: Board[], sizes: (PatternSize | '')[], pieces: PieceDef[], assign: (string | null)[][]): PatternData {
  const sleeves = new Set(['sleeve_r', 'sleeve_l'])
  return {
    pieces: pieces.map(p => ({ key: p.key, th: p.th.trim(), per: p.per, fabric: p.fabric, ...(p.mirror ? { mirror: true } : {}) })),
    sizes: boards.flatMap((b, i) => {
      const id = sizes[i]
      if (!id) return []
      const shapes = b.shapes.flatMap((s, k) => {
        const piece = assign[i]?.[k]
        if (!piece) return []
        const box: [number, number, number, number] = [s.box.x, s.box.y, s.box.w, s.box.h].map(v => Math.round(v * 100) / 100) as [number, number, number, number]
        return [{ piece, d: s.d, box, ...(sleeves.has(piece) && upsideDown(s) ? { turn: true } : {}) }]
      })
      return [{ id, w: Math.round(b.w * 10) / 10, h: Math.round(b.h * 10) / 10, shapes }]
    }),
  }
}

export const sizeRank = (id: string) => {
  const i = (PATTERN_SIZES as readonly string[]).indexOf(id)
  return i < 0 ? 99 : i
}
