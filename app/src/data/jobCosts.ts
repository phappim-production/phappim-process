import { baht, EXPENSE_LABEL, GAP_LABEL, type ExpenseCategory, type GapSource } from './expenses'
import { rpc } from './useFactoryData'
import { isClaimNo } from './claims'

export type CostSource = GapSource | 'expense'
export type CostLine = {
  source: CostSource; category: ExpenseCategory; ref: number | null; item: string | null; detail: string | null
  qty: number | null; unit: string | null; amount: number | null; estimated: boolean; at: string | null
}
export type JobCost = {
  id: string; no: string; customer: string; job: string; product: string | null; qty: number; qty_pending?: boolean; unit: string; phase: string
  develop: boolean; finished_at: string | null; split_from: string | null; split_to: string[]; lines: CostLine[]
}

export const COST_GROUPS = ['stock', 'po', 'outsource', 'film', 'material', 'shipping', 'labor', 'other'] as const
export type CostGroup = typeof COST_GROUPS[number]
export const COST_GROUP_LABEL: Record<CostGroup, string> = { ...EXPENSE_LABEL, stock: 'สต็อก', po: 'ใบจัดซื้อ', material: 'วัตถุดิบอื่น' }

// none = ไม่มีรายการเลย ซึ่งไม่ได้แปลว่างานไม่มีต้นทุน
export type CostStatus = 'none' | 'partial' | 'complete'
export type JobCostSummary = {
  job: JobCost; status: CostStatus; total: number; perPiece: number | null; gaps: CostLine[]; estimated: boolean
  groups: { group: CostGroup; total: number; gaps: number; lines: CostLine[] }[]; repeated: ReadonlySet<CostLine>
}

const satang = (baht: number) => Math.round(baht * 100)
const sum = (lines: readonly CostLine[]) => lines.reduce((n, l) => n + satang(l.amount ?? 0), 0) / 100

export const costGroup = (line: CostLine): CostGroup => line.source === 'stock' || line.source === 'po' ? line.source : line.category

export function lineName(line: CostLine): string {
  if (line.item) return line.item
  return line.source === 'expense' ? EXPENSE_LABEL[line.category] : GAP_LABEL[line.source]
}

export function gapTitle(line: CostLine): string {
  const name = lineName(line)
  const source = line.source === 'expense' ? null : GAP_LABEL[line.source]
  return !source || source === name ? name : `${source} · ${name}`
}

const plain = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]/gu, '')
const MIN_NAME = 4

// ชื่อในสต็อก = "ชื่อ · สี" ส่วนชื่อในใบพิมพ์เอง จึงเทียบแบบยอมให้เขียนไม่ครบ
export function sameItem(stock: string, typed: string): boolean {
  const [name, ...rest] = stock.split(' · ').map(plain)
  const variant = rest.join('')
  const other = plain(typed)
  if (!name || !other) return false
  if (other === name + variant || other === name) return true
  if (name.length >= MIN_NAME && other.includes(name)) return !variant || other.includes(variant)
  return other.length >= MIN_NAME && (name + variant).includes(other)
}

export function repeatedLines(lines: readonly CostLine[]): ReadonlySet<CostLine> {
  const paid = lines.filter(l => (l.amount ?? 0) > 0)
  const found = new Set<CostLine>()
  const mark = (a: CostLine, b: CostLine) => { found.add(a); found.add(b) }
  const orders = paid.filter(l => l.source === 'po')
  const bought = paid.filter(l => l.source === 'po' || (l.source === 'expense' && l.category === 'material'))
  for (const stock of paid.filter(l => l.source === 'stock')) {
    for (const buy of bought) if (sameItem(lineName(stock), buy.item ?? buy.detail ?? '')) mark(stock, buy)
  }
  for (const buy of bought.filter(l => l.source === 'expense')) {
    for (const po of orders) {
      const same = buy.item ? plain(po.item ?? '') === plain(buy.item) : buy.amount === po.amount || sameItem(lineName(po), buy.detail ?? '')
      if (same) mark(buy, po)
    }
  }
  for (const film of paid.filter(l => l.source === 'expense' && l.category === 'film')) {
    for (const po of orders) if (/ฟิล์ม|film/i.test(po.item ?? '')) mark(film, po)
  }
  const typed = paid.filter(l => l.source === 'expense')
  typed.forEach((a, i) => typed.slice(i + 1).forEach(b => {
    const oneUnlinked = !a.item !== !b.item
    if (a.category === b.category && a.amount === b.amount && a.at === b.at && (oneUnlinked || (a.item === b.item && a.detail === b.detail))) mark(a, b)
  }))
  return found
}

// ของที่จ่ายก่อนแบ่งอยู่ที่ใบเดิมใบเดียว หารด้วยจำนวนของใบใดใบหนึ่งจึงไม่ใช่ต้นทุนต่อชิ้นจริง
export const isSplit = (job: JobCost) => job.split_from !== null || job.split_to.length > 0

// งานที่ยังไม่นับหลังตัดมีแค่จำนวนประมาณ · งานยกเลิกไม่มีชิ้นงาน · งานเคลมทำของเดิมซ้ำ ไม่ใช่ต้นทุนปกติต่อชิ้น
const countsPieces = (job: JobCost) => job.qty > 0 && !job.qty_pending && job.phase !== 'cancelled' && !isSplit(job) && !isClaimNo(job.no)

export function summarizeJob(job: JobCost): JobCostSummary {
  const gaps = job.lines.filter(l => l.amount === null)
  const total = sum(job.lines)
  const groups = COST_GROUPS.map(group => {
    const lines = job.lines.filter(l => costGroup(l) === group)
    return { group, lines, total: sum(lines), gaps: lines.filter(l => l.amount === null).length }
  }).filter(g => g.lines.length > 0)
  return {
    job, gaps, total, groups, status: job.lines.length === 0 ? 'none' : gaps.length ? 'partial' : 'complete',
    perPiece: gaps.length < job.lines.length && countsPieces(job) ? total / job.qty : null,
    estimated: job.lines.some(l => l.estimated), repeated: repeatedLines(job.lines),
  }
}

export function costText({ status, gaps, job, total }: JobCostSummary): string {
  if (status === 'none') return 'ยังไม่มีข้อมูล'
  if (gaps.length === job.lines.length) return 'ยังไม่มีราคา'
  return `${status === 'partial' ? 'อย่างน้อย ' : ''}${baht(total)} บาท`
}
export const pieceText = (n: number) => baht(Math.round(n * 100) / 100)

export type CostTotals = {
  jobs: number; total: number; partial: number; none: number; repeated: number
  average: number | null; averageJobs: number; claims: number
}

// เฉลี่ยเฉพาะงานที่ราคาครบ ไม่อย่างนั้นงานที่ยังไม่ใส่ราคาจะดึงให้ดูถูกกว่าจริง
export function costTotals(list: readonly JobCostSummary[]): CostTotals {
  const full = list.filter(s => s.status === 'complete' && !s.job.develop && countsPieces(s.job))
  const pieces = full.reduce((n, s) => n + s.job.qty, 0)
  return {
    jobs: list.length, total: list.reduce((n, s) => n + satang(s.total), 0) / 100,
    partial: list.filter(s => s.status === 'partial').length, none: list.filter(s => s.status === 'none').length,
    repeated: list.filter(s => s.repeated.size > 0).length,
    average: pieces ? full.reduce((n, s) => n + s.total, 0) / pieces : null, averageJobs: full.length,
    claims: list.filter(s => isClaimNo(s.job.no)).reduce((n, s) => n + satang(s.total), 0) / 100,
  }
}

export type CostSort = 'total' | 'piece' | 'gaps'
const STATUS_ORDER: Record<CostStatus, number> = { partial: 0, none: 1, complete: 2 }

export function sortCosts(list: readonly JobCostSummary[], sort: CostSort): JobCostSummary[] {
  const byTotal = (a: JobCostSummary, b: JobCostSummary) => b.total - a.total || a.job.no.localeCompare(b.job.no)
  return [...list].sort((a, b) => {
    if (sort === 'piece') return (b.perPiece ?? -1) - (a.perPiece ?? -1) || byTotal(a, b)
    if (sort === 'gaps') return STATUS_ORDER[a.status] - STATUS_ORDER[b.status] || b.gaps.length - a.gaps.length || byTotal(a, b)
    return byTotal(a, b)
  })
}

export function findCosts(list: readonly JobCostSummary[], query: string): JobCostSummary[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return [...list]
  return list.filter(({ job }) => {
    const text = `${job.no} ${job.customer} ${job.job}`.toLowerCase()
    return words.every(w => text.includes(w))
  })
}

// Excel อ่านช่องที่ขึ้นต้นด้วยเครื่องหมายพวกนี้เป็นสูตร
export function csvCell(value: string | number | null): string {
  if (value === null) return ''
  if (typeof value === 'number') return String(value)
  const text = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}
// ไม่มี BOM แล้ว Excel บน Windows อ่านภาษาไทยเพี้ยน
export const toCsv = (rows: readonly (readonly (string | number | null)[])[]) => '\uFEFF' + rows.map(r => r.map(csvCell).join(',')).join('\r\n') + '\r\n'

const csvDay = (at: string | null) => at ? new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(at)) : null
const money = (n: number) => satang(n) / 100
export const STATUS_LABEL: Record<CostStatus, string> = { none: 'ยังไม่มีข้อมูล', partial: 'ยังขาดราคา', complete: 'ราคาครบ' }
const PHASE_LABEL = (phase: string) => phase === 'done' ? 'เสร็จแล้ว' : phase === 'cancelled' ? 'ยกเลิก' : 'กำลังผลิต'
const jobCells = ({ job }: JobCostSummary) => [job.no, job.customer, job.job]

export function jobsCsv(list: readonly JobCostSummary[]): string {
  return toCsv([
    ['เลขงาน', 'ลูกค้า', 'ชื่องาน', 'งาน Develop', 'งานเคลม', 'แบ่งจากใบ', 'แบ่งไปใบ', 'จำนวน', 'หน่วย', 'สถานะงาน', 'วันที่เสร็จ', ...COST_GROUPS.map(g => `${COST_GROUP_LABEL[g]} (บาท)`),
      'รวมก่อน VAT (บาท)', 'ต่อชิ้น (บาท)', 'ความครบของราคา', 'ขาดราคา (รายการ)', 'มีราคาประมาณ', 'ตรวจว่าซ้ำไหม (รายการ)', 'จำนวนรอนับหลังตัด'],
    ...list.map(s => [...jobCells(s), s.job.develop ? 'ใช่' : '', isClaimNo(s.job.no) ? 'ใช่' : '', s.job.split_from, s.job.split_to.join(' ') || null, s.job.qty, s.job.unit, PHASE_LABEL(s.job.phase), csvDay(s.job.finished_at),
      ...COST_GROUPS.map(g => {
        const found = s.groups.find(x => x.group === g)
        return found && found.gaps < found.lines.length ? found.total : null
      }),
      s.gaps.length === s.job.lines.length ? null : s.total, s.perPiece === null ? null : money(s.perPiece), STATUS_LABEL[s.status], s.gaps.length, s.estimated ? 'ใช่' : '', s.repeated.size, s.job.qty_pending ? 'ใช่' : '']),
  ])
}

export function linesCsv(list: readonly JobCostSummary[]): string {
  return toCsv([
    ['เลขงาน', 'ลูกค้า', 'ชื่องาน', 'หมวด', 'รายการ', 'ที่มา', 'จำนวน', 'หน่วย', 'วันที่', 'จำนวนเงินก่อน VAT (บาท)', 'หมายเหตุ'],
    ...list.flatMap(s => s.groups.flatMap(g => g.lines.map(l => [...jobCells(s), COST_GROUP_LABEL[g.group], lineName(l), l.detail, l.qty, l.unit, csvDay(l.at), l.amount,
      [l.amount === null && 'ยังขาดราคา', l.estimated && 'ราคาประมาณ', s.repeated.has(l) && 'ตรวจว่าซ้ำไหม'].filter(Boolean).join(' · ')]))),
  ])
}

export type CostScope = 'done' | 'active' | 'cancelled'
export type CostQuery = { scope: CostScope; from: string | null; to: string | null } | { job: string }

export async function loadJobCosts(q: CostQuery): Promise<JobCostSummary[]> {
  const r = await rpc<JobCost[]>('job_costs', 'job' in q ? { p_job: q.job } : { p_scope: q.scope, p_from: q.from, p_to: q.to }, { read: true })
  if (!r.ok) throw new Error(r.reason)
  return (r.data ?? []).map(job => summarizeJob({ ...job, split_to: job.split_to ?? [] }))
}
