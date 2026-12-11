import { piecesFromSpec, type Piece } from './flatPiece'

export const SIZE_IDS = ['SS', 'S', 'M', 'L', 'XL', '2XL', '3XL', '4XL', '5XL', '6XL', '7XL', '8XL'] as const
export type SizeId = typeof SIZE_IDS[number]
export type ShirtType = 'tee' | 'polo' | 'flat'
export type View = 'front' | 'back' | 'sleeve'
export type Sleeves = 'short' | 'long'
export type RuleKey = 'fullFront' | 'centerChest' | 'chest' | 'backNeck' | 'upperBack' | 'fullBack' | 'sleeve' | 'longSleeve' | 'upperArm'
export type PresetKey = 'leftChest' | 'rightChest' | 'centerChest' | 'fullFront' | 'backNeck' | 'upperBack' | 'fullBack' | 'leftSleeve' | 'rightSleeve'
  | 'leftUpperArm' | 'rightUpperArm' | 'leftSleeveLong' | 'rightSleeveLong'
export type Mode = 'group' | 'one' | 'each'
export const GROUP_KEYS = ['A', 'B', 'C', 'D'] as const
export type GroupKey = typeof GROUP_KEYS[number]

export type Rule = { w: number; wMax: number; pos: number; anchor: 'top' | 'center'; x: number }
export type SizeRow = { id: SizeId; chest: number; length: number; shoulder: number; sleeve: number; longSleeve: number; group: GroupKey }
export type Standard = {
  sizes: SizeRow[]
  rules: Record<RuleKey, Rule>
  groups: Record<GroupKey, { scale: number; drop: number }>
  measured: { shoulder: boolean; sleeve: boolean; longSleeve: boolean }
}
export type Override = { w?: number; pos?: number; cx?: number }
export type Placement = { id: string; preset: PresetKey; logoId: string; aspect: number; mode: Mode; ov: Partial<Record<SizeId, Override>>; note: string }
export type Logo = { path: string; aspect: number; name: string; opaque: boolean }
export type Layout = { type: ShirtType; sleeves: Sleeves; std: Standard; logos: Record<string, Logo>; placements: Placement[] }

export const IN = 2.54
const r1 = (v: number) => Math.round(v * 10) / 10
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v))

// from = จุดวัดบนแขน: hem ปลายแขนขึ้นไปถึงขอบล่างลาย · top ตะเข็บไหล่ลงมาถึงขอบบนลาย · sleeves = ใช้กับแขนสั้น/ยาวเท่านั้น
export type Preset = { label: string; view: View; rule: RuleKey; side: -1 | 0 | 1; from?: 'hem' | 'top'; sleeves?: Sleeves }
export const PRESETS: Record<PresetKey, Preset> = {
  leftChest: { label: 'อกซ้าย', view: 'front', rule: 'chest', side: 1 },
  rightChest: { label: 'อกขวา', view: 'front', rule: 'chest', side: -1 },
  centerChest: { label: 'กลางอก', view: 'front', rule: 'centerChest', side: 0 },
  fullFront: { label: 'เต็มหน้าอก', view: 'front', rule: 'fullFront', side: 0 },
  backNeck: { label: 'ใต้คอหลัง', view: 'back', rule: 'backNeck', side: 0 },
  upperBack: { label: 'บนหลัง (แถบยาว)', view: 'back', rule: 'upperBack', side: 0 },
  fullBack: { label: 'เต็มแผ่นหลัง', view: 'back', rule: 'fullBack', side: 0 },
  leftSleeve: { label: 'แขนซ้าย', view: 'sleeve', rule: 'sleeve', side: 1, from: 'hem', sleeves: 'short' },
  rightSleeve: { label: 'แขนขวา', view: 'sleeve', rule: 'sleeve', side: -1, from: 'hem', sleeves: 'short' },
  leftUpperArm: { label: 'ต้นแขนซ้าย', view: 'sleeve', rule: 'upperArm', side: 1, from: 'top', sleeves: 'long' },
  rightUpperArm: { label: 'ต้นแขนขวา', view: 'sleeve', rule: 'upperArm', side: -1, from: 'top', sleeves: 'long' },
  leftSleeveLong: { label: 'แขนซ้าย ไล่ตามแขน', view: 'sleeve', rule: 'longSleeve', side: 1, from: 'hem', sleeves: 'long' },
  rightSleeveLong: { label: 'แขนขวา ไล่ตามแขน', view: 'sleeve', rule: 'longSleeve', side: -1, from: 'hem', sleeves: 'long' },
}
export const presetFits = (key: PresetKey, sleeves: Sleeves) => !PRESETS[key].sleeves || PRESETS[key].sleeves === sleeves
// สลับแขนสั้น/ยาว: โลโก้แขนสั้นอยู่ตำแหน่งเดียวกับต้นแขนของแขนยาว
export const SLEEVE_SWAP: Partial<Record<PresetKey, PresetKey>> = {
  leftSleeve: 'leftUpperArm', rightSleeve: 'rightUpperArm', leftUpperArm: 'leftSleeve', rightUpperArm: 'rightSleeve',
}
export const SLEEVES_LABEL: Record<Sleeves, string> = { short: 'แขนสั้น', long: 'แขนยาว' }
export const PRESET_ORDER = Object.keys(PRESETS) as PresetKey[]
export const VIEW_LABEL: Record<View, string> = { front: 'ด้านหน้า', back: 'ด้านหลัง', sleeve: 'แขนเสื้อ' }
export const TYPE_LABEL: Record<ShirtType, string> = { tee: 'เสื้อคอกลม', polo: 'เสื้อโปโล', flat: 'ผ้าผืน / ป้ายผ้า' }
export const MODE_LABEL: Record<Mode, string> = { group: 'ตามกลุ่มไซซ์ (มาตรฐาน)', one: 'ขนาดเดียวทุกไซซ์', each: 'ตามสัดส่วนอก' }

// ค่าเริ่มต้นตามแนวปฏิบัติสากล (โปสเตอร์ตำแหน่งพิมพ์ Ryonet/ScreenPrinting.com · Ninja Transfers · Rush Order Tees) สำหรับไซซ์ S–XL
export const RULE_INFO: Record<RuleKey, { label: string; source: string }> = {
  fullFront: { label: 'เต็มหน้าอก', source: '11×11" · 3" ใต้คอ' },
  centerChest: { label: 'กลางอก', source: '8.5×4" · 2.5–3" ใต้คอ' },
  chest: { label: 'อกซ้าย / อกขวา', source: '3.5×2" · กึ่งกลางลาย 2.5–3" ใต้คอ · 3.5–4" จากกลาง' },
  backNeck: { label: 'ใต้คอหลัง', source: '2–2.5" · 1–2" ใต้คอหลัง' },
  upperBack: { label: 'บนหลัง (แถบยาว)', source: '12×4" · 4" ใต้คอหลัง' },
  fullBack: { label: 'เต็มแผ่นหลัง', source: '12×14" · 3–4" ใต้คอหลัง' },
  sleeve: { label: 'แขนสั้น ซ้าย / ขวา', source: '2.5×1" · 1" เหนือปลายแขน' },
  longSleeve: { label: 'แขนยาว ไล่ตามแขน', source: 'กว้าง ≤ 2.5" ยาว ≤ 14" · ปลายลายห่างข้อมือ 3.5"' },
  upperArm: { label: 'ต้นแขน (เสื้อแขนยาว)', source: 'ที่เดียวกับโลโก้แขนสั้น: 1" เหนือปลายแขนสั้น · วัดจากตะเข็บไหล่' },
}
const DEFAULT_RULES: Record<RuleKey, Rule> = {
  fullFront: { w: 28, wMax: 30.5, pos: 7.5, anchor: 'top', x: 0 },
  centerChest: { w: 21.5, wMax: 25.5, pos: 7, anchor: 'top', x: 0 },
  chest: { w: 9, wMax: 11.5, pos: 7, anchor: 'center', x: 9.5 },
  backNeck: { w: 6, wMax: 7.5, pos: 2.5, anchor: 'top', x: 0 },
  upperBack: { w: 30.5, wMax: 35.5, pos: 10, anchor: 'top', x: 0 },
  fullBack: { w: 30.5, wMax: 33, pos: 9, anchor: 'top', x: 0 },
  sleeve: { w: 6.5, wMax: 9, pos: 2.5, anchor: 'top', x: 0 },
  longSleeve: { w: 6.5, wMax: 6.5, pos: 9, anchor: 'top', x: 0 },
  upperArm: { w: 6.5, wMax: 9, pos: 2.5, anchor: 'top', x: 0 },
}
export const LONG_SLEEVE_MAX_H = 35.5
const NO_DROP: ReadonlySet<RuleKey> = new Set(['backNeck', 'sleeve', 'longSleeve', 'upperArm'])
// รอบอก/ความยาว = ตารางไซซ์ภาพพิมพ์ 142 (นิ้ว) · ไหล่/แขนประมาณจากรอบอก จนกว่าจะวัดเสื้อจริง
// แขนยาว: ฐาน 23" ที่อก 42 จากขนาดเสื้อแขนยาว FS ของโรงงาน (ชุดนอน) · ไซซ์อื่น ±0.5" ต่อไซซ์ (ประมาณ)
const CHART_IN: Record<SizeId, [number, number, number, number, number]> = {
  SS: [34, 24.5, 15.5, 7.5, 21], S: [36, 25, 16.5, 7.75, 21.5], M: [38, 26, 17, 8, 22], L: [40, 27, 18, 8.25, 22.5], XL: [42, 28, 19, 8.5, 23],
  '2XL': [44, 29, 20, 8.75, 23.5], '3XL': [46, 30, 21, 9, 24], '4XL': [48, 31, 22, 9.25, 24.5], '5XL': [50, 32, 23, 9.5, 25],
  '6XL': [52, 33, 24, 9.75, 25.5], '7XL': [54, 34, 25, 10, 26], '8XL': [56, 34.5, 26, 10.25, 26.5],
}

export function defaultStandard(): Standard {
  return {
    sizes: SIZE_IDS.map((id, i) => {
      const [chest, length, shoulder, sleeve, longSleeve] = CHART_IN[id]
      return { id, chest: r1(chest * IN), length: r1(length * IN), shoulder: r1(shoulder * IN), sleeve: r1(sleeve * IN), longSleeve: r1(longSleeve * IN), group: i < 5 ? 'A' : 'B' }
    }),
    rules: structuredClone(DEFAULT_RULES),
    groups: { A: { scale: 100, drop: 0 }, B: { scale: 115, drop: 1.3 }, C: { scale: 115, drop: 1.3 }, D: { scale: 115, drop: 1.3 } },
    measured: { shoulder: false, sleeve: false, longSleeve: false },
  }
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const pos = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : fallback)
const finite = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback)

export function normalizeStandard(raw: unknown): Standard {
  const def = defaultStandard()
  if (!isObj(raw)) return def
  const sizes = Array.isArray(raw.sizes) ? raw.sizes.filter(isObj) : []
  const rules = isObj(raw.rules) ? raw.rules : {}
  const groups = isObj(raw.groups) ? raw.groups : {}
  const measured = isObj(raw.measured) ? raw.measured : {}
  return {
    sizes: def.sizes.map(d => {
      const s = sizes.find(x => x.id === d.id) ?? {}
      const group = GROUP_KEYS.find(g => g === s.group) ?? d.group
      return { id: d.id, chest: pos(s.chest, d.chest), length: pos(s.length, d.length), shoulder: pos(s.shoulder, d.shoulder), sleeve: pos(s.sleeve, d.sleeve), longSleeve: pos(s.longSleeve, d.longSleeve), group }
    }),
    rules: Object.fromEntries((Object.keys(def.rules) as RuleKey[]).map(k => {
      const d = def.rules[k], s = isObj(rules[k]) ? rules[k] : {}
      return [k, { w: pos(s.w, d.w), wMax: pos(s.wMax, d.wMax), pos: finite(s.pos, d.pos), anchor: s.anchor === 'center' || s.anchor === 'top' ? s.anchor : d.anchor, x: finite(s.x, d.x) }]
    })) as Record<RuleKey, Rule>,
    groups: Object.fromEntries(GROUP_KEYS.map(g => {
      const d = def.groups[g], s = isObj(groups[g]) ? groups[g] : {}
      return [g, { scale: pos(s.scale, d.scale), drop: finite(s.drop, d.drop) }]
    })) as Standard['groups'],
    measured: { shoulder: measured.shoulder === true, sleeve: measured.sleeve === true, longSleeve: measured.longSleeve === true },
  }
}

export type Geom = {
  W: number; L: number; SL: number; N: number; FND: number; FNDp: number; BND: number; sd: number; AH: number; SO: number
  PL: number; PW: number; sp: [number, number]; ct: [number, number]; cb: [number, number]; ap: [number, number]; topW: number; ca: number; sa: number
}
// รูปทรงคำนวณจากรอบอก/ความยาว/ไหล่/แขน (ซม.) · พิกัด x=0 เส้นกลางตัว y=0 ยอดไหล่ (HPS)
// แขนยาววาดลู่ลงมากกว่าและปลายแขนแคบเท่าข้อมือ
export function geom(s: SizeRow, sleeves: Sleeves = 'short'): Geom {
  const long = sleeves === 'long'
  const W = s.chest / 2, L = s.length, SL = long ? s.longSleeve : s.sleeve
  const a = (long ? 52 : 22) * Math.PI / 180, ca = Math.cos(a), sa = Math.sin(a)
  const sd = 3.5, SO = long ? 8 + W * 0.06 : 2 + W * 0.32
  const sp: [number, number] = [s.shoulder / 2, sd]
  const ct: [number, number] = [sp[0] + SL * ca, sp[1] + SL * sa]
  const cb: [number, number] = [ct[0] - SO * sa, ct[1] + SO * ca]
  const ap: [number, number] = [W / 2, 10 + W * 0.26]
  return {
    W, L, SL, N: 12 + W * 0.13, FND: 6.5 + W * 0.05, FNDp: 4 + W * 0.03, BND: 2, sd, AH: ap[1], SO,
    PL: 11 + W * 0.06, PW: 3.2, sp, ct, cb, ap, topW: Math.hypot(ap[0] - sp[0], ap[1] - sp[1]), ca, sa,
  }
}
export const frontDrop = (g: Geom, type: ShirtType) => (type === 'polo' ? g.FNDp : g.FND)

const f2 = (v: number) => String(Math.round(v * 100) / 100)
const P = (x: number, y: number) => `${f2(x)} ${f2(y)}`
export function bodyPath(g: Geom, back: boolean, type: ShirtType): string {
  const d = back ? g.BND : frontDrop(g, type), n = g.N / 2
  return `M ${P(-n, 0)} L ${P(-g.sp[0], g.sp[1])} L ${P(-g.ct[0], g.ct[1])} L ${P(-g.cb[0], g.cb[1])} L ${P(-g.ap[0], g.ap[1])} L ${P(-g.W / 2, g.L)} Q ${P(0, g.L + 0.6)} ${P(g.W / 2, g.L)} L ${P(g.ap[0], g.ap[1])} L ${P(g.cb[0], g.cb[1])} L ${P(g.ct[0], g.ct[1])} L ${P(g.sp[0], g.sp[1])} L ${P(n, 0)} C ${P(n, d * 0.75)} ${P(n * 0.55, d)} ${P(0, d)} C ${P(-n * 0.55, d)} ${P(-n, d * 0.75)} ${P(-n, 0)} Z`
}
function collarPath(g: Geom, d: number, b: number): string {
  const n = g.N / 2, n2 = n + Math.min(b, 2.2) * 0.9, d2 = d + b, y0 = g.sd * (n2 - n) / (g.sp[0] - n)
  return `M ${P(-n2, y0)} C ${P(-n2, d2 * 0.75)} ${P(-n2 * 0.55, d2)} ${P(0, d2)} C ${P(n2 * 0.55, d2)} ${P(n2, d2 * 0.75)} ${P(n2, y0)} L ${P(n, 0)} C ${P(n, d * 0.75)} ${P(n * 0.55, d)} ${P(0, d)} C ${P(-n * 0.55, d)} ${P(-n, d * 0.75)} ${P(-n, 0)} Z`
}
function seamPath(g: Geom): string {
  const s: string[] = []
  for (const k of [-1, 1]) {
    s.push(`M ${P(k * g.sp[0], g.sp[1])} L ${P(k * g.ap[0], g.ap[1])}`)
    s.push(`M ${P(k * (g.ct[0] - 2 * g.ca), g.ct[1] - 2 * g.sa)} L ${P(k * (g.cb[0] - 2 * g.ca), g.cb[1] - 2 * g.sa)}`)
  }
  s.push(`M ${P(-g.W / 2 + 0.3, g.L - 2.2)} Q ${P(0, g.L - 1.6)} ${P(g.W / 2 - 0.3, g.L - 2.2)}`)
  return s.join(' ')
}
const circle = (x: number, y: number, r: number) => `M ${P(x - r, y)} A ${f2(r)} ${f2(r)} 0 1 0 ${P(x + r, y)} A ${f2(r)} ${f2(r)} 0 1 0 ${P(x - r, y)} Z`

export type Layer = { d: string; fill: 'shirt' | 'shade' | 'none'; stroke: 'edge' | 'seam'; dash?: boolean }
export function shirtLayers(g: Geom, view: 'front' | 'back', type: ShirtType): Layer[] {
  const back = view === 'back', n = g.N / 2
  const layers: Layer[] = [{ d: bodyPath(g, back, type), fill: 'shirt', stroke: 'edge' }]
  if (type === 'tee') {
    layers.push({ d: collarPath(g, back ? g.BND : g.FND, back ? 1.6 : 2), fill: 'shade', stroke: 'edge' })
  } else if (back) {
    const c = g.BND + 3.2
    layers.push({ d: collarPath(g, g.BND, 3.8), fill: 'shirt', stroke: 'edge' })
    layers.push({ d: `M ${P(-n - 1.5, 1.2)} C ${P(-n - 1.5, c * 0.8)} ${P(-n * 0.5, c)} ${P(0, c)} C ${P(n * 0.5, c)} ${P(n + 1.5, c * 0.8)} ${P(n + 1.5, 1.2)}`, fill: 'none', stroke: 'seam', dash: true })
  } else {
    const d = g.FNDp, pw = g.PW / 2, pl = g.PL
    layers.push({ d: `M ${P(-n, 0)} C ${P(-n, d * 0.75)} ${P(-n * 0.55, d)} ${P(0, d)} C ${P(n * 0.55, d)} ${P(n, d * 0.75)} ${P(n, 0)} Q ${P(0, -0.9)} ${P(-n, 0)} Z`, fill: 'shade', stroke: 'edge' })
    layers.push({ d: `M ${P(-n - 1.8, 0.4)} Q ${P(0, -2.6)} ${P(n + 1.8, 0.4)} L ${P(n, 0)} Q ${P(0, -0.9)} ${P(-n, 0)} Z`, fill: 'shirt', stroke: 'edge' })
    layers.push({ d: `M ${P(-pw, d)} L ${P(pw, d)} L ${P(pw, d + pl)} L ${P(-pw, d + pl)} Z`, fill: 'shirt', stroke: 'edge' })
    for (const t of [0.28, 0.58, 0.88]) layers.push({ d: circle(0, d + pl * t, 0.55), fill: 'shade', stroke: 'edge' })
    for (const k of [-1, 1]) {
      layers.push({ d: `M ${P(k * (n + 1.8), 0.4)} Q ${P(k * (n + 2.6), d * 0.8)} ${P(k * (n * 0.55 + 2.2), d + 3.8)} L ${P(k * 0.15, d + 0.5)} Q ${P(k * n * 0.6, d * 0.9)} ${P(k * n, 0)} Z`, fill: 'shirt', stroke: 'edge' })
    }
  }
  layers.push({ d: seamPath(g), fill: 'none', stroke: 'seam', dash: true })
  return layers
}
export function sleeveOffset(std: Standard): number {
  return Math.max(...std.sizes.map(s => geom(s).topW)) / 2 + 5
}
export const geomOf = (l: Layout, id: SizeId) => geom(sizeRow(l.std, id), l.sleeves)
export function sleeveLayers(g: Geom, ox: number): Layer[] {
  const t = g.topW / 2, b = g.SO / 2
  return [
    { d: `M ${P(ox - t, 0)} Q ${P(ox, -3.2)} ${P(ox + t, 0)} L ${P(ox + b, g.SL)} L ${P(ox - b, g.SL)} Z`, fill: 'shirt', stroke: 'edge' },
    { d: `M ${P(ox - b + 0.25, g.SL - 2)} L ${P(ox + b - 0.25, g.SL - 2)}`, fill: 'none', stroke: 'seam', dash: true },
  ]
}
const sleeveHalfAt = (g: Geom, y: number) => g.topW / 2 + (g.SO / 2 - g.topW / 2) * clamp(y / g.SL, 0, 1)

export const sizeRow = (std: Standard, id: SizeId) => std.sizes.find(s => s.id === id) ?? std.sizes[2]
const groupOf = (std: Standard, id: SizeId) => std.groups[sizeRow(std, id).group]
export const aspectOf = (l: Layout, p: Placement) => {
  const logo = l.logos[p.logoId]
  return logo && logo.aspect > 0 ? logo.aspect : p.aspect > 0 ? p.aspect : 1.6
}

export function gradedWidth(l: Layout, p: Placement, id: SizeId): number {
  const r = l.std.rules[PRESETS[p.preset].rule]
  const w = p.mode === 'group' ? r.w * groupOf(l.std, id).scale / 100
    : p.mode === 'each' ? r.w * sizeRow(l.std, id).chest / sizeRow(l.std, 'L').chest
    : r.w
  return r1(Math.min(w, r.wMax))
}
export function defaultPos(l: Layout, p: Placement, id: SizeId, width = gradedWidth(l, p, id)): number {
  const key = PRESETS[p.preset].rule, r = l.std.rules[key]
  if (key === 'upperArm') return r1(Math.max(1, sizeRow(l.std, id).sleeve - r.pos - width / aspectOf(l, p)))
  let v = r.pos + (NO_DROP.has(key) ? 0 : groupOf(l.std, id).drop)
  // มาตรฐานอกซ้ายกำหนดระยะถึงกึ่งกลางโลโก้ แต่หน้างานวัดถึงขอบบน
  if (r.anchor === 'center') v -= width / aspectOf(l, p) / 2
  if (l.type === 'polo') {
    const g = geomOf(l, id)
    if (key === 'chest') v += 2
    else if (key === 'centerChest' || key === 'fullFront') v = Math.max(v, g.PL + 1.5)
    else if (key === 'backNeck') v += 2.5
    else if (key === 'fullBack' || key === 'upperBack') v += 1.5
  }
  return r1(Math.max(0.5, v))
}
export function defaultCx(l: Layout, p: Placement, id: SizeId, width = gradedWidth(l, p, id)): number {
  const pr = PRESETS[p.preset], r = l.std.rules[pr.rule]
  if (pr.rule !== 'chest') return 0
  let c = r.x
  if (l.type === 'polo') c = Math.max(c, geomOf(l, id).PW / 2 + 1.5 + width / 2)
  return r1(pr.side * c)
}

export type Effective = { w: number; h: number; pos: number; cx: number; manual: { w: boolean; pos: boolean; cx: boolean } }
export function effective(l: Layout, p: Placement, id: SizeId): Effective {
  const o = p.ov[id] ?? {}
  const graded = gradedWidth(l, p, id)
  const w = o.w ?? graded
  return {
    w, h: r1(w / aspectOf(l, p)),
    pos: o.pos ?? defaultPos(l, p, id, graded), cx: o.cx ?? defaultCx(l, p, id, graded),
    manual: { w: o.w !== undefined, pos: o.pos !== undefined, cx: o.cx !== undefined },
  }
}

export type Rect = { x: number; y: number; w: number; h: number; e: Effective; g: Geom; ref: number; ox: number }
export function rectOf(l: Layout, p: Placement, id: SizeId): Rect {
  const g = geomOf(l, id), e = effective(l, p, id), pr = PRESETS[p.preset]
  const h = e.w / aspectOf(l, p)
  if (pr.view === 'sleeve') {
    const ox = pr.side * sleeveOffset(l.std)
    if (pr.from === 'top') return { x: ox + e.cx - e.w / 2, y: e.pos, w: e.w, h, e, g, ref: 0, ox }
    return { x: ox + e.cx - e.w / 2, y: g.SL - e.pos - h, w: e.w, h, e, g, ref: g.SL, ox }
  }
  const ref = pr.view === 'back' ? g.BND : frontDrop(g, l.type)
  return { x: e.cx - e.w / 2, y: ref + e.pos, w: e.w, h, e, g, ref, ox: 0 }
}

export function warnings(l: Layout, p: Placement, id: SizeId): string[] {
  const R = rectOf(l, p, id), g = R.g, pr = PRESETS[p.preset], out: string[] = []
  const hits = (x0: number, y0: number, x1: number, y1: number) => R.x < x1 && x0 < R.x + R.w && R.y < y1 && y0 < R.y + R.h
  if (R.w < 3) out.push('เล็กกว่า 3 ซม. รายละเอียดอาจไม่ชัด')
  if (pr.view === 'sleeve') {
    const left = R.x - R.ox, lim = Math.min(sleeveHalfAt(g, R.y), sleeveHalfAt(g, R.y + R.h)) - 1
    if (pr.sleeves && pr.sleeves !== l.sleeves) out.push(`ตำแหน่งนี้ใช้กับเสื้อ${SLEEVES_LABEL[pr.sleeves]} แต่งานนี้เป็น${SLEEVES_LABEL[l.sleeves]}`)
    if (left < -lim || left + R.w > lim) out.push('กว้างเกินแขน / ใกล้ตะเข็บแขน')
    const toCuff = g.SL - R.y - R.h
    if (l.sleeves === 'long' && toCuff < 5) out.push('ทับข้อมือ / จั๊มปลายแขน (ควรห่างปลายแขน ≥ 5 ซม.)')
    else if (l.sleeves === 'short' && toCuff < 2) out.push('ทับตะเข็บปลายแขน (ควรห่าง ≥ 2 ซม.)')
    if (R.y < 1.5) out.push('ชิดตะเข็บไหล่เกินไป')
    if (pr.rule === 'longSleeve' && R.h > LONG_SLEEVE_MAX_H) out.push(`ยาวเกิน 14" (${LONG_SLEEVE_MAX_H} ซม.) ตามมาตรฐานลายแขนยาว`)
  } else {
    if (R.e.pos < 1) out.push('ชิดตะเข็บคอเกินไป (ควรห่าง ≥ 1 ซม.)')
    const halfAt = (y: number) => y >= g.AH ? g.W / 2 : g.sp[0] + (g.W / 2 - g.sp[0]) * clamp((y - g.sd) / (g.AH - g.sd), 0, 1)
    const lim = Math.min(halfAt(R.y), halfAt(R.y + R.h)) - 2
    if (R.x < -lim || R.x + R.w > lim) out.push('ใกล้ตะเข็บข้าง / วงแขน (ควรห่าง ≥ 2 ซม.)')
    if (R.y + R.h > g.L - 4) out.push('ใกล้ชายเสื้อเกินไป')
    if (pr.rule === 'chest' && ((pr.side > 0 && R.x < 1) || (pr.side < 0 && R.x + R.w > -1))) out.push('ล้ำเส้นกึ่งกลางอก')
    if (R.w > 38 || R.h > 45) out.push('ใหญ่กว่าแท่นรีดทั่วไป (38×45 ซม.)')
    if (l.type === 'polo') {
      if (pr.view === 'front') {
        const pw = g.PW / 2 + 0.5, n = g.N / 2
        if (hits(-pw, R.ref, pw, R.ref + g.PL + 0.5)) out.push('ทับสาบกระดุมเสื้อโปโล')
        else if (hits(-(n + 2.6), 0, n + 2.6, R.ref + 4.3)) out.push('ทับปกเสื้อโปโล')
      } else if (R.e.pos < 4) out.push('ปกเสื้อพับทับโลโก้ (ควรห่างตะเข็บคอ ≥ 4 ซม.)')
    }
  }
  l.placements.forEach((q, i) => {
    if (q === p || PRESETS[q.preset].view !== pr.view) return
    const Q = rectOf(l, q, id)
    if (hits(Q.x, Q.y, Q.x + Q.w, Q.y + Q.h)) out.push(`ทับกับตำแหน่ง ${i + 1} ${PRESETS[q.preset].label}`)
  })
  return out
}

export type Annotation =
  | { t: 'ref'; x: number; y: number }
  | { t: 'guide'; x1: number; y1: number; x2: number; y2: number }
  | { t: 'dimV'; x: number; y1: number; y2: number; cm: number; side: 1 | -1 }
  | { t: 'dimH'; y: number; x1: number; x2: number; cm: number }
export function annotations(l: Layout, p: Placement, id: SizeId): Annotation[] {
  const R = rectOf(l, p, id), e = R.e, X = R.x + R.w / 2, A: Annotation[] = []
  const side: 1 | -1 = X >= R.ox ? 1 : -1
  if (PRESETS[p.preset].view === 'sleeve') {
    const fromTop = PRESETS[p.preset].from === 'top'
    A.push(fromTop
      ? { t: 'dimV', x: X, y1: 0, y2: R.y, cm: e.pos, side: 1 }
      : { t: 'dimV', x: X, y1: R.ref, y2: R.y + R.h, cm: e.pos, side: 1 })
    A.push({ t: 'dimH', y: fromTop ? R.y + R.h + 1.4 : R.y - 1.4, x1: R.x, x2: R.x + R.w, cm: e.w })
    return A
  }
  A.push({ t: 'ref', x: 0, y: R.ref })
  if (Math.abs(e.cx) > 0.05) A.push({ t: 'guide', x1: 0, y1: R.ref, x2: X, y2: R.ref })
  A.push({ t: 'dimV', x: X, y1: R.ref, y2: R.y, cm: e.pos, side })
  A.push({ t: 'dimH', y: R.y + R.h + 1.4, x1: R.x, x2: R.x + R.w, cm: e.w })
  A.push({ t: 'dimV', x: side > 0 ? R.x + R.w + 1.4 : R.x - 1.4, y1: R.y, y2: R.y + R.h, cm: r1(R.h), side })
  if (Math.abs(e.cx) > 0.05) {
    const y = R.y + R.h + 4
    A.push({ t: 'guide', x1: X, y1: R.y + R.h, x2: X, y2: y })
    A.push({ t: 'dimH', y, x1: 0, x2: X, cm: Math.abs(e.cx) })
  }
  return A
}

export function viewBox(std: Standard, view: View, sleeves: Sleeves = 'short'): { x: number; y: number; w: number; h: number } {
  const gs = std.sizes.map(s => geom(s, sleeves))
  if (view === 'sleeve') {
    const reach = Math.ceil(sleeveOffset(std) + Math.max(...gs.map(g => g.topW)) / 2 + 4)
    return { x: -reach, y: -9, w: reach * 2, h: Math.max(...gs.map(g => g.SL)) + 16 }
  }
  const reach = Math.ceil(Math.max(...gs.map(g => g.ct[0])) + 4)
  return { x: -reach, y: -8, w: reach * 2, h: Math.ceil(Math.max(...gs.map(g => Math.max(g.L, g.cb[1]))) + 14) }
}

export function refText(view: View, type: ShirtType): string {
  if (view === 'sleeve') return 'ขอบล่างโลโก้ ← ปลายแขน'
  if (view === 'back') return type === 'polo' ? 'ขอบบนโลโก้ ← ตะเข็บคอหลัง (กึ่งกลาง ใต้ปก)' : 'ขอบบนโลโก้ ← ตะเข็บคอหลัง (กึ่งกลาง)'
  return type === 'polo' ? 'ขอบบนโลโก้ ← ตะเข็บคอหน้า (หัวสาบกระดุม)' : 'ขอบบนโลโก้ ← ตะเข็บคอหน้า (กึ่งกลาง)'
}
export const posLabel = (view: View) => (view === 'sleeve' ? 'ห่างจากปลายแขน' : 'ห่างจากตะเข็บคอ')
export const presetPosLabel = (key: PresetKey) => (PRESETS[key].from === 'top' ? 'ห่างจากตะเข็บไหล่' : posLabel(PRESETS[key].view))
export function presetRefText(key: PresetKey, type: ShirtType): string {
  const pr = PRESETS[key]
  if (pr.from === 'top') return 'ขอบบนโลโก้ ← ตะเข็บไหล่ (หัวแขน) · กึ่งกลางแนวพับแขน'
  if (pr.rule === 'longSleeve') return 'ขอบล่างลาย ← ปลายแขน (ขอบข้อมือ) · ลายไล่ตามแนวพับแขน'
  return refText(pr.view, type)
}
export function cxText(view: View, cx: number, fmt: (cm: number) => string): string {
  if (Math.abs(cx) < 0.05) return 'กึ่งกลาง'
  if (view === 'sleeve') return `${cx > 0 ? 'เยื้องไปด้านหลัง' : 'เยื้องไปด้านหน้า'} ${fmt(Math.abs(cx))}`
  const wearerLeft = view === 'front' ? cx > 0 : cx < 0
  return `${wearerLeft ? 'ไปทางซ้ายผู้สวม' : 'ไปทางขวาผู้สวม'} ${fmt(Math.abs(cx))}`
}

export type Film = { logoId: string; w: number; h: number; qty: number; sizes: SizeId[]; where: string[] }
export function filmSummary(l: Layout, qty: Partial<Record<SizeId, number>>): Film[] {
  const map = new Map<string, Film>()
  l.placements.forEach((p, i) => {
    if (!presetFits(p.preset, l.sleeves)) return
    for (const id of SIZE_IDS) {
      const q = qty[id] ?? 0
      if (!q) continue
      const e = effective(l, p, id), key = `${p.logoId}|${e.w}|${e.h}`
      const f = map.get(key) ?? { logoId: p.logoId, w: e.w, h: e.h, qty: 0, sizes: [], where: [] }
      f.qty += q
      if (!f.sizes.includes(id)) f.sizes.push(id)
      const at = `${i + 1} ${PRESETS[p.preset].label}`
      if (!f.where.includes(at)) f.where.push(at)
      map.set(key, f)
    }
  })
  return [...map.values()].sort((a, b) => b.w * b.h - a.w * a.h)
}

const SPEC_POSITION: Record<string, PresetKey> = {
  'หน้าอกซ้าย': 'leftChest', 'หน้าอกขวา': 'rightChest', 'กลางอกหน้า': 'centerChest', 'เต็มด้านหน้า': 'fullFront',
  'หลังคอ': 'backNeck', 'กลางหลัง': 'upperBack', 'เต็มด้านหลัง': 'fullBack', 'แขนซ้าย': 'leftSleeve', 'แขนขวา': 'rightSleeve',
}
export type SpecPlacement = {
  preset: PresetKey; position: string; tech: string; widthCm: number | null; heightCm: number | null; note: string
  sizeText: string; ambiguous: boolean
}
export type JobSpec = {
  type: ShirtType
  sleeves: Sleeves
  pieces: Piece[]
  fabric: string
  qty: Partial<Record<SizeId, number>>
  mappedSizes: { name: string; to: SizeId; qty: number }[]
  otherSizes: { name: string; qty: number }[]
  placements: SpecPlacement[]
  skipped: string[]
  unsupported: boolean
}

export function toSizeId(name: string): SizeId | null {
  const n = name.trim().toUpperCase().replace(/\s+/g, '')
  const alias: Record<string, SizeId> = { XXL: '2XL', XXXL: '3XL', XXXXL: '4XL' }
  const id = alias[n] ?? n
  return (SIZE_IDS as readonly string[]).includes(id) ? id as SizeId : null
}
// ชุดไซซ์ "FS (อก 42)" และ "ไซซ์ตามรอบอก (นิ้ว)" บอกรอบอกเป็นนิ้ว · เทียบกับรอบอกในตารางไซซ์ของโรงงาน (ปัดเป็นนิ้วเต็ม) · ไม่ตรงไซซ์ไหน = ไม่เดา
export function chestSizeId(name: string, std: Standard = defaultStandard()): SizeId | null {
  const m = /^(?:FS\s*)?อก\s*(\d{2})(?:\s*นิ้ว)?$/i.exec(name.trim())
  if (!m) return null
  const chest = Number(m[1])
  return std.sizes.find(s => Math.round(s.chest / IN) === chest)?.id ?? null
}
// "9 × 5" / "9x5" / "9*5 ซม." / '3.5" x 2"' → ซม. · หน่วยในช่องชนะหน่วยของตาราง
// มีตัวเลขเกิน 2 ตัวหรือมี "/" = ใบยืนยันเขียนหลายขนาดในช่องเดียว ให้คนตรวจ ไม่เดาเอง
export function parseSize(text: string, unit: string): { w: number | null; h: number | null; ambiguous: boolean } {
  const nums = [...text.matchAll(/\d+(?:\.\d+)?/g)].map(m => Number(m[0])).filter(n => n > 0)
  const inch = /นิ้ว|"|″|inch/i.test(text) || (!/ซม|cm|มม|mm/i.test(text) && unit === 'นิ้ว')
  const k = /มม|mm/i.test(text) ? 0.1 : inch ? IN : 1
  const ambiguous = nums.length > 2 || /\//.test(text)
  return { w: nums[0] && !ambiguous ? r1(nums[0] * k) : null, h: nums[1] && !ambiguous ? r1(nums[1] * k) : null, ambiguous }
}
const count = (v: unknown) => {
  const n = Number(v)
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0
}
const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
const choice = (part: Record<string, unknown>, key: string) => {
  const x = text(part[key])
  return x === 'อื่นๆ' ? text(part[`${key}__other`]) : x
}

// สินค้าที่ทรงตรงกับภาพเสื้อคอกลม/โปโลของผัง · สินค้าอื่นที่ไม่มีขนาดผืนให้ใช้โหมดผ้าผืนกำหนดพื้นที่รีดเอง
export const SHIRT_PRODUCTS: ReadonlySet<string> = new Set(['tshirt', 'sport', 'jersey', 'running', 'polo', 'worker', 'pe', 'mourning'])

export function readJobSpec(spec: unknown, std: Standard = defaultStandard()): JobSpec {
  const out: JobSpec = { type: 'tee', sleeves: 'short', pieces: [], fabric: '', qty: {}, mappedSizes: [], otherSizes: [], placements: [], skipped: [], unsupported: false }
  if (!isObj(spec) || typeof spec.product !== 'string') return out
  const part = isObj(spec.p) && isObj(spec.p[spec.product]) ? spec.p[spec.product] as Record<string, unknown> : null
  out.type = spec.product === 'polo' || (part && text(part.cut) === 'คอปก') ? 'polo' : 'tee'
  if (part) {
    out.sleeves = choice(part, 'sleeve').includes('แขนยาว') ? 'long' : 'short'
    out.fabric = [choice(part, 'fabric'), text(part.fabric_color)].filter(Boolean).join(' · ')
    out.pieces = piecesFromSpec(part)
  }
  if (out.pieces.length && !(part && Array.isArray(part.sizes) && part.sizes.length) && spec.product !== 'polo') out.type = 'flat'
  else if (!SHIRT_PRODUCTS.has(spec.product)) { out.type = 'flat'; out.unsupported = true }
  if (!part) return out
  if (Array.isArray(part.sizes)) {
    const other = new Map<string, number>(), mapped = new Map<string, { to: SizeId; qty: number }>()
    for (const row of part.sizes) {
      if (!isObj(row) || !isObj(row.q)) continue
      for (const [name, v] of Object.entries(row.q)) {
        const q = count(v)
        if (!q) continue
        const id = toSizeId(name)
        const byChest = id ? null : chestSizeId(name, std)
        const to = id ?? byChest
        if (to) out.qty[to] = (out.qty[to] ?? 0) + q
        else other.set(name, (other.get(name) ?? 0) + q)
        if (byChest) mapped.set(name, { to: byChest, qty: (mapped.get(name)?.qty ?? 0) + q })
      }
    }
    out.otherSizes = [...other].map(([name, qty]) => ({ name, qty }))
    out.mappedSizes = [...mapped].map(([name, m]) => ({ name, ...m }))
  }
  if (isObj(part.placements)) {
    const unit = text(part.placements__unit) || 'ซม.'
    for (const [position, raw] of Object.entries(part.placements)) {
      if (!isObj(raw) || raw.on !== true) continue
      let preset = SPEC_POSITION[position]
      if (!preset) { out.skipped.push(position); continue }
      if (out.sleeves === 'long') preset = SLEEVE_SWAP[preset] ?? preset
      const sizeText = text(raw.size)
      const size = parseSize(sizeText, unit)
      out.placements.push({ preset, position, tech: text(raw.tech), widthCm: size.w, heightCm: size.h, note: text(raw.note), sizeText, ambiguous: size.ambiguous })
    }
  }
  out.placements.sort((a, b) => PRESET_ORDER.indexOf(a.preset) - PRESET_ORDER.indexOf(b.preset))
  return out
}

// ภาพอ้างอิงเริ่มที่ไซซ์ที่ผลิตมากที่สุดของงาน
export const mainSize = (qty: Partial<Record<SizeId, number>>): SizeId =>
  SIZE_IDS.reduce<SizeId>((best, s) => ((qty[s] ?? 0) > (qty[best] ?? 0) ? s : best), 'M')

export function placementFromSpec(sp: SpecPlacement, id: string): Placement {
  const aspect = sp.widthCm && sp.heightCm ? sp.widthCm / sp.heightCm : 0
  const ov: Partial<Record<SizeId, Override>> = {}
  if (sp.widthCm) for (const s of SIZE_IDS) ov[s] = { w: sp.widthCm }
  const from = sp.position && sp.position !== PRESETS[sp.preset].label ? `ใบยืนยัน: ${sp.position}` : ''
  const size = sp.ambiguous ? `ขนาดในใบยืนยัน "${sp.sizeText}" มีหลายแบบ ตรวจเอง` : ''
  return { id, preset: sp.preset, logoId: '', aspect, mode: sp.widthCm ? 'one' : 'group', ov, note: [from, sp.tech, sp.note, size].filter(Boolean).join(' · ') }
}

export function newPlacement(preset: PresetKey, id: string, logoId = ''): Placement {
  return { id, preset, logoId, aspect: 0, mode: 'group', ov: {}, note: '' }
}

export function setWidth(l: Layout, p: Placement, id: SizeId, w: number): Placement {
  const width = Math.max(1, r1(w))
  const targets = p.mode === 'each' ? [id] : p.mode === 'one' ? SIZE_IDS : SIZE_IDS.filter(s => sizeRow(l.std, s).group === sizeRow(l.std, id).group)
  const ov = { ...p.ov }
  for (const t of targets) ov[t] = { ...ov[t], w: width }
  return { ...p, ov }
}
export function setOverride(p: Placement, id: SizeId, patch: Override): Placement {
  return { ...p, ov: { ...p.ov, [id]: { ...p.ov[id], ...patch } } }
}
export function applyToAll(l: Layout, p: Placement, id: SizeId): Placement {
  const e = effective(l, p, id), ov = { ...p.ov }
  for (const s of SIZE_IDS) ov[s] = { ...ov[s], pos: e.pos, cx: e.cx }
  return { ...p, ov }
}
export function normalizePlacement(raw: unknown): Placement | null {
  if (!isObj(raw) || typeof raw.preset !== 'string' || !(raw.preset in PRESETS)) return null
  const ov: Partial<Record<SizeId, Override>> = {}
  if (isObj(raw.ov)) {
    for (const s of SIZE_IDS) {
      const o = raw.ov[s]
      if (!isObj(o)) continue
      const v: Override = {}
      if (typeof o.w === 'number' && o.w > 0) v.w = o.w
      if (typeof o.pos === 'number' && Number.isFinite(o.pos)) v.pos = o.pos
      if (typeof o.cx === 'number' && Number.isFinite(o.cx)) v.cx = o.cx
      ov[s] = v
    }
  }
  return {
    id: typeof raw.id === 'string' && raw.id ? raw.id : `p${Math.random().toString(36).slice(2, 8)}`,
    preset: raw.preset as PresetKey, logoId: text(raw.logoId), aspect: pos(raw.aspect, 0),
    mode: raw.mode === 'one' || raw.mode === 'each' ? raw.mode : 'group', ov, note: text(raw.note),
  }
}
export function normalizeLogos(raw: unknown): Record<string, Logo> {
  if (!isObj(raw)) return {}
  const out: Record<string, Logo> = {}
  for (const [id, v] of Object.entries(raw)) {
    if (!isObj(v) || typeof v.path !== 'string' || !v.path) continue
    out[id] = { path: v.path, aspect: pos(v.aspect, 1), name: text(v.name), opaque: v.opaque === true }
  }
  return out
}
