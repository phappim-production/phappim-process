// ฟอร์มอยู่เว็บเดียวกับระบบ จึงส่งใบกันผ่าน localStorage ไม่ต้องล็อกอินในฟอร์ม · ชื่อ key ต้องตรงกับ production-confirmation.html
import { formImages, specMockups } from './jobMockups.ts'

export const OUTBOX_KEY = 'pp142.confirmation.outbox'
export const INBOX_KEY = 'pp142.confirmation.inbox'
export const SAVE_HASH = 'confirmation=save'
// มือถือบางเครื่อง window.open คืน null ทั้งที่เปิดแท็บได้ = 2 แท็บแย่งอ่านใบเดียวกัน · แท็บที่ช้ากว่าจึงบอกว่าบันทึกแล้วในอีกแท็บ
export const TAKEN_KEY = 'pp142.confirmation.taken'
const TAKEN_MS = 2 * 60 * 1000
// ใบอยู่ในกล่องส่งจนบันทึกเสร็จ · แท็บที่กำลังบันทึกจองไว้ · หน้าโหลดใหม่กลางทาง (รุ่นใหม่ / กดรีเฟรช) แล้วแท็บนั้นหรือแท็บอื่นบันทึกต่อได้
export const CLAIM_KEY = 'pp142.confirmation.claim'
export const CLAIM_MS = 2 * 60 * 1000
// ฟอร์มรอคำยืนยันนี้ก่อนล้างใบ (ชื่อ key ตรงกับ production-confirmation.html)
export const SAVED_KEY = 'pp142.confirmation.saved'
const TAB_KEY = 'pp142.confirmation.tab'

export type DraftRow = { id: string; confirmation_no: string; customer_name: string | null; data: unknown; updated_at: string }

type Store = Pick<Storage, 'getItem' | 'removeItem' | 'setItem'>

export type OutboxItem = { data: Record<string, unknown>; no: string; sig: string }
export type OutboxClaim = { item: OutboxItem } | { busy: string } | null

export function textSig(text: string): string {
  let a = 0x811c9dc5
  for (let i = 0; i < text.length; i++) a = Math.imul(a ^ text.charCodeAt(i), 0x01000193) >>> 0
  return `${a.toString(36)}.${text.length}`
}

function readJson(store: Pick<Storage, 'getItem'>, key: string): Record<string, unknown> | null {
  try {
    const v: unknown = JSON.parse(store.getItem(key) ?? 'null')
    return v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null
  } catch {
    return null
  }
}

function outboxDocNo(raw: string): { data: Record<string, unknown>; no: string } | null {
  try {
    const data: unknown = JSON.parse(raw)
    if (!data || typeof data !== 'object' || Array.isArray(data)) return null
    const h = (data as { h?: unknown }).h
    const docNo = h && typeof h === 'object' ? (h as { doc_no?: unknown }).doc_no : undefined
    const no = typeof docNo === 'string' ? docNo.trim() : ''
    return no ? { data: data as Record<string, unknown>, no } : null
  } catch {
    return null
  }
}

function freshClaim(claim: Record<string, unknown> | null, sig: string, now: number): claim is { tab: string; sig: string; at: number } {
  return !!claim && claim.sig === sig && typeof claim.at === 'number' && now - claim.at >= 0 && now - claim.at < CLAIM_MS
}

// sessionStorage อยู่ข้ามการโหลดหน้าใหม่ในแท็บเดิม · แท็บเดิมที่โหลดใหม่จึงบันทึกใบที่ตัวเองจองไว้ต่อได้ทันที
export function tabId(session: Pick<Storage, 'getItem' | 'setItem'> | null): string {
  try {
    const have = session?.getItem(TAB_KEY)
    if (have) return have
    const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
    session?.setItem(TAB_KEY, id)
    return id
  } catch {
    return 'tab'
  }
}

// staleOnly = เปิดหน้าเองโดยไม่ได้มาจากปุ่มในฟอร์ม · บันทึกต่อเฉพาะใบที่แท็บที่จองหายไปกลางทาง
export function claimOutbox(store: Store, tab: string, now = Date.now(), staleOnly = false): OutboxClaim {
  let raw: string | null
  try { raw = store.getItem(OUTBOX_KEY) } catch { return null }
  if (!raw) return null
  const parsed = outboxDocNo(raw)
  if (!parsed) {
    try { store.removeItem(OUTBOX_KEY) } catch { /* อ่านไม่ได้ก็ไม่บันทึก */ }
    return null
  }
  const sig = textSig(raw)
  const claim = readJson(store, CLAIM_KEY)
  if (freshClaim(claim, sig, now) && claim.tab !== tab) return { busy: parsed.no }
  if (staleOnly && claim?.sig !== sig) return null
  try {
    store.setItem(CLAIM_KEY, JSON.stringify({ tab, sig, at: now }))
    store.setItem(TAKEN_KEY, JSON.stringify({ no: parsed.no, at: now }))
  } catch { /* จดไม่ได้ก็บันทึกต่อได้ */ }
  return { item: { ...parsed, sig } }
}

// ลบใบออกจากกล่องเมื่อจบแล้วเท่านั้น · ใบใหม่ที่ฟอร์มส่งมาระหว่างนั้นไม่ถูกลบ · saved = ฟอร์มล้างใบได้
export function finishOutbox(store: Store, item: Pick<OutboxItem, 'sig' | 'no'>, saved: boolean, now = Date.now()): void {
  try {
    const raw = store.getItem(OUTBOX_KEY)
    if (raw && textSig(raw) === item.sig) store.removeItem(OUTBOX_KEY)
    if (readJson(store, CLAIM_KEY)?.sig === item.sig) store.removeItem(CLAIM_KEY)
    if (saved) store.setItem(SAVED_KEY, JSON.stringify({ no: item.no, sig: item.sig, at: now }))
  } catch { /* ฟอร์มยังเก็บใบไว้ กดบันทึกซ้ำได้ */ }
}

export function outboxSaving(store: Pick<Storage, 'getItem'>, now = Date.now()): boolean {
  try {
    const raw = store.getItem(OUTBOX_KEY)
    return !!raw && freshClaim(readJson(store, CLAIM_KEY), textSig(raw), now)
  } catch {
    return false
  }
}

/** เลขที่ใบที่อีกแท็บเพิ่งหยิบไปบันทึก (ภายใน 2 นาที) · ไม่มี = null */
export function recentlyTaken(store: Pick<Storage, 'getItem'>, now = Date.now()): string | null {
  const t = readJson(store, TAKEN_KEY)
  if (!t) return null
  const { no, at } = t
  return typeof no === 'string' && typeof at === 'number' && now - at >= 0 && now - at < TAKEN_MS ? no : null
}

export function draftLabel(d: Pick<DraftRow, 'confirmation_no' | 'customer_name' | 'updated_at'>): string {
  const day = new Date(d.updated_at).toLocaleDateString('th-TH', { day: 'numeric', month: 'short', timeZone: 'Asia/Bangkok' })
  return [d.confirmation_no, d.customer_name, `บันทึก ${day}`].filter(Boolean).join(' · ')
}

// งานที่รับแล้วหลุดจากรายการใบร่าง จึงเปิดฟอร์มจากข้อมูลบนงาน · รูปเป็นลิงก์ชั่วคราว ฟอร์มคงรูปในระบบด้วย path ของแต่ละรูป
export function formDataFromJob(spec: unknown, mockupPath: string | null, urls: ReadonlyMap<string, string>): Record<string, unknown> | null {
  if (!spec || typeof spec !== 'object' || Array.isArray(spec)) return null
  const s = spec as Record<string, unknown>
  if (!s.h || typeof s.h !== 'object' || !s.p || typeof s.p !== 'object' || typeof s.product !== 'string') return null
  const out: Record<string, unknown> = { ...s, imgs: formImages(specMockups(s, mockupPath), urls), from_job: true }
  delete out.mockup
  delete out.mockups
  if (mockupPath) out.mockup_path = mockupPath
  return out
}

// develop = งานเดิมเป็นงาน Develop (ตัวอย่างอย่างเดียว) · ใบนี้คือผลิตจริงจากตัวอย่างที่ผ่าน
export type Reorder = { no: string; id: string; route: string; develop: boolean; qty?: number }
export type ReorderImage = { name: string; src: string; ref?: string }

// ต้องตรงกับตัวเลือกช่อง "ขึ้นตัวอย่าง" ในฟอร์ม · ลูกค้าเคยอนุมัติแบบแล้ว เปลี่ยนเป็นขึ้นตัวอย่างได้ในฟอร์ม
const NO_SAMPLE = 'ไม่ขึ้นตัวอย่าง'
const REORDER_DROP_KEYS = ['mockup', 'mockups', 'mockup_path', 'rev_token', 'base_token', 'base_rev', 'revise_job', 'changes', 'from_job', 'job_img', 'job_imgs', 'job_no', 'mockup_no', 'sent_sig', 'customer_sig', 'approver_sig']

// วันที่ของลูกค้าจะถึงโรงงานเป็นของรอบเดิม · ติดไปแล้วรายการรอผลิตของงานใหม่เลยกำหนดทันที
const PER_ORDER_PART_KEYS = ['supply_date']
// เผื่อเสียของตัวอย่างไม่ใช่เผื่อเสียของงานผลิตจริง
function withoutPerOrderDates(part: unknown, fromSample = false): unknown {
  if (!part || typeof part !== 'object' || Array.isArray(part)) return part
  const out = { ...(part as Record<string, unknown>) }
  for (const k of PER_ORDER_PART_KEYS) delete out[k]
  if (fromSample) delete out.spare
  return out
}

// รูปของใบเดิมอยู่ในโฟลเดอร์เลขเดิม ใบเลขใหม่ใช้ไม่ได้ จึงส่งเป็นรูปใหม่ (data URL) ให้ฟอร์มอัปโหลดใต้เลขใหม่
export function reorderFormData(spec: unknown, from: Reorder, images: readonly ReorderImage[]): Record<string, unknown> | null {
  if (!spec || typeof spec !== 'object' || Array.isArray(spec)) return null
  const s = spec as Record<string, unknown>
  if (!s.h || typeof s.h !== 'object' || Array.isArray(s.h) || !s.p || typeof s.p !== 'object' || typeof s.product !== 'string') return null
  const out: Record<string, unknown> = { ...s }
  for (const k of REORDER_DROP_KEYS) delete out[k]
  const h: Record<string, unknown> = { ...(s.h as Record<string, unknown>), doc_no: '', rev: '', due_date: '', due_time: '', sample: NO_SAMPLE }
  delete h.issue_date
  delete h.sample_date
  delete h.sample_qty
  delete h.sample_order
  delete h.sample_note
  out.h = h
  out.p = Object.fromEntries(Object.entries(s.p as Record<string, unknown>).map(([k, v]) => [k, withoutPerOrderDates(v, from.develop)]))
  out.imgs = images.map(m => (m.ref ? { name: m.name, src: '', ref: m.ref } : { name: m.name, src: m.src }))
  out.reorder = from.develop ? { no: from.no, id: from.id, route: from.route, develop: true, qty: from.qty ?? 0 } : { no: from.no, id: from.id, route: from.route, develop: false }
  return out
}

export function reorderOf(spec: unknown): Reorder | null {
  if (!spec || typeof spec !== 'object' || Array.isArray(spec)) return null
  const r = (spec as { reorder?: unknown }).reorder
  if (!r || typeof r !== 'object' || Array.isArray(r)) return null
  const { no, id, route, develop } = r as { no?: unknown; id?: unknown; route?: unknown; develop?: unknown }
  if (typeof no !== 'string' || !no.trim()) return null
  return { no: no.trim(), id: typeof id === 'string' ? id : '', route: typeof route === 'string' ? route : '', develop: develop === true }
}

// ฟอร์มที่เปิดใบของงานไว้ยังส่งมาเป็นใบแก้ แม้งานนั้นถูกยกเลิกไปแล้ว · บันทึกเป็นใบใหม่เลขเดิมแทน (รับงานแล้วงานเก่าเปลี่ยนเป็น "(ยกเลิก)")
const REVISE_ONLY_KEYS = ['revise_job', 'changes', 'base_rev', 'base_token', 'from_job']

export function asNewDraft(data: Record<string, unknown>): Record<string, unknown> {
  const out = { ...data }
  for (const k of REVISE_ONLY_KEYS) delete out[k]
  return out
}

/** ใบร่างที่บันทึกไว้ → ข้อมูลเปิดในฟอร์มพร้อมรูปทุกรูป */
export function formDataFromDraft(data: unknown, urls: ReadonlyMap<string, string>): Record<string, unknown> | null {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null
  const d = data as Record<string, unknown>
  const path = typeof d.mockup_path === 'string' && d.mockup_path ? d.mockup_path : null
  const out: Record<string, unknown> = { ...d, imgs: formImages(specMockups(d, path), urls) }
  delete out.mockups
  return out
}
