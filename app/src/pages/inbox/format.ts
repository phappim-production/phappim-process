import type { Tone } from '../../components/tone.ts'
import { thai, type Word } from '../../i18n/word.ts'

export type InboxKind =
  | 'hold'
  | 'delay_report'
  | 'rework'
  | 'sewing_issue'
  | 'machine_broken'
  | 'sample_failed'
  | 'sla_over'
  | 'film_late'
  | 'materials_late'
  | 'due_soon'
  | 'mockup_pending'
  | 'mockup_returned'
  | 'mockup_approved'
  | 'job_cancelled'
  | 'spec_revised'
  | 'first_piece_pending'
  | 'first_piece_late'
  | 'first_piece_rejected'
  | 'stock_low'
  | 'stock_out'
  | 'outsource_request'
  | 'outsource_decided'
  | 'develop_new'
  | 'develop_done'
  | 'job_plan'
  | 'po_new'
  | 'po_late'
  | 'po_cancelled'
  | 'po_job_done'
  | 'claim_new'
  | 'claim_inspected'
  | 'claim_decided'
  | 'claim_ready'

export type InboxItem = {
  id: number
  kind: InboxKind
  jobId: string | null
  developId: number | null
  claimId: number | null
  title: string
  body: string
  createdAt: Date
  read: boolean
}

export function developIdOf(dedupeKey: string | null): number | null {
  const m = /^dev:(?:new|done):(\d+)$/.exec(dedupeKey ?? '')
  return m ? Number(m[1]) : null
}

export function claimIdOf(dedupeKey: string | null): number | null {
  const m = /^claim:(?:new|inspected|decided|ready):(\d+)(?::|$)/.exec(dedupeKey ?? '')
  return m ? Number(m[1]) : null
}

const DANGER_KINDS = new Set<InboxKind>([
  'hold',
  'sla_over',
  'film_late',
  'rework',
  'machine_broken',
  'sample_failed',
  'mockup_returned',
  'job_cancelled',
  'first_piece_late',
  'first_piece_rejected',
  'stock_out',
  'po_late',
])

export const KIND_LABELS: Record<InboxKind, string> = {
  hold: 'พักงาน',
  sla_over: 'เกินเวลาผลิต',
  film_late: 'ฟิล์มช้า',
  rework: 'งานแก้',
  machine_broken: 'จักรเสีย',
  sample_failed: 'ตัวอย่างไม่ผ่าน',
  due_soon: 'ใกล้กำหนดส่ง',
  materials_late: 'รอผลิตนาน',
  delay_report: 'รายงานล่าช้า',
  sewing_issue: 'ปัญหาเย็บ',
  mockup_pending: 'ม็อคอัพรออนุมัติ',
  mockup_returned: 'ม็อคอัพถูกส่งกลับ',
  mockup_approved: 'สเปกอนุมัติแล้ว',
  job_cancelled: 'ยกเลิกงาน',
  spec_revised: 'แก้ใบยืนยัน',
  first_piece_pending: 'ชิ้นแรกรออนุมัติ',
  first_piece_late: 'ชิ้นแรกรอนาน',
  first_piece_rejected: 'ชิ้นแรกไม่ผ่าน',
  stock_low: 'วัตถุดิบใกล้หมด',
  stock_out: 'วัตถุดิบหมด',
  outsource_request: 'ขอส่งออกรออนุมัติ',
  outsource_decided: 'ผลคำขอส่งออก',
  develop_new: 'งาน R&D ใหม่',
  develop_done: 'งาน R&D เสร็จ',
  job_plan: 'นัดวันผลิต',
  po_new: 'ใบจัดซื้อใหม่',
  po_late: 'ของยังไม่ถึง',
  po_cancelled: 'ยกเลิกใบจัดซื้อ',
  po_job_done: 'งานเสร็จ ของยังไม่ครบ',
  claim_new: 'งานเคลมใหม่',
  claim_inspected: 'งานเคลมรอตัดสิน',
  claim_decided: 'ผลตัดสินงานเคลม',
  claim_ready: 'งานเคลมพร้อมส่งคืน',
}

export function kindTone(kind: InboxKind): Tone {
  return DANGER_KINDS.has(kind) ? 'danger' : 'warn'
}

export function kindLabel(kind: InboxKind): string {
  return KIND_LABELS[kind] ?? kind
}

// เทียบวันนี้/เมื่อวานตามวันไทย ไม่เพี้ยนตามเขตเวลาเครื่อง
function thaiDayKey(d: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Bangkok',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d)
}

function thaiTime(d: Date): string {
  return d.toLocaleTimeString('th-TH', {
    timeZone: 'Asia/Bangkok',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
}

export function relativeTime(at: Date, now: Date): string {
  return thai(relativeWord(at, now))
}

export function relativeWord(at: Date, now: Date): Word {
  const diffMs = Math.max(0, now.getTime() - at.getTime())
  const mins = Math.floor(diffMs / 60_000)
  if (mins < 1) return { th: 'เมื่อสักครู่' }
  if (mins < 60) return { th: '{n} นาทีก่อน', vars: { n: mins } }

  const atDay = thaiDayKey(at)
  const nowDay = thaiDayKey(now)
  if (atDay === nowDay) return { th: '{n} ชม.ก่อน', vars: { n: Math.floor(mins / 60) } }

  const yesterday = thaiDayKey(new Date(now.getTime() - 86_400_000))
  if (atDay === yesterday) return { th: 'เมื่อวาน {time}', vars: { time: thaiTime(at) } }

  return { th: '{day} {time}', vars: { day: { at }, time: thaiTime(at) } }
}

export type InboxGroup = {
  label: 'วันนี้' | 'เมื่อวาน' | 'ก่อนหน้า'
  items: InboxItem[]
}

export function filterInbox(items: InboxItem[], filter: 'unread' | 'all'): InboxItem[] {
  const sorted = [...items].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || b.id - a.id)
  return filter === 'unread' ? sorted.filter(item => !item.read) : sorted
}

export function groupByDay(items: InboxItem[], now: Date): InboxGroup[] {
  const today = thaiDayKey(now)
  const yesterday = thaiDayKey(new Date(now.getTime() - 86_400_000))

  const buckets: Record<InboxGroup['label'], InboxItem[]> = {
    วันนี้: [],
    เมื่อวาน: [],
    ก่อนหน้า: [],
  }

  for (const item of items) {
    const day = thaiDayKey(item.createdAt)
    if (day === today) buckets['วันนี้'].push(item)
    else if (day === yesterday) buckets['เมื่อวาน'].push(item)
    else buckets['ก่อนหน้า'].push(item)
  }

  const order: InboxGroup['label'][] = ['วันนี้', 'เมื่อวาน', 'ก่อนหน้า']
  return order.filter(label => buckets[label].length > 0).map(label => ({ label, items: buckets[label] }))
}

export function unreadBadge(count: number): string | null {
  if (count <= 0) return null
  return count > 99 ? '99+' : String(count)
}
