import { supabase } from '../lib/supabase'
import { doneJobFilter } from './doneJobs'
import { thaiError } from './live'
import { mockupProblem, shrinkImage, uploadMockup } from './mockups'
import { parseAmount } from './purchase'
import { rpc, type RpcResult } from './useFactoryData'

export const EXPENSE_CATEGORIES = ['outsource', 'film', 'material', 'shipping', 'labor', 'other'] as const
export type ExpenseCategory = typeof EXPENSE_CATEGORIES[number]
export const EXPENSE_LABEL: Record<ExpenseCategory, string> = {
  outsource: 'จ้างบริษัทนอก', film: 'ฟิล์ม', material: 'วัตถุดิบ', shipping: 'ขนส่ง', labor: 'ค่าแรงเหมา', other: 'อื่น ๆ',
}

export type GapSource = 'stock' | 'po' | 'outsource' | 'film' | 'material'
export type CostGap = { source: GapSource; ref: number | null; item: string | null; detail: string | null; qty: number | null; unit: string | null; at: string | null }
export const GAP_LABEL: Record<GapSource, string> = {
  outsource: 'ส่งบริษัทนอก', film: 'ฟิล์ม', material: 'วัตถุดิบ', po: 'ใบจัดซื้อ', stock: 'เบิกจากสต็อก',
}

export type Expense = {
  id: number; category: ExpenseCategory; item: string | null; amount: number; spentOn: string; payee: string | null; note: string | null
  by: string | null; voidedAt: string | null; voidedBy: string | null; voidReason: string | null
  payer: string | null; receiptNo: string | null; receiptPath: string | null; receiptAmount: number | null; vatIncluded: boolean | null
}
export type ExpenseJob = { id: string; no: string; customer: string; jobName: string; qty: number; unit: string; phase: string }
export type VatChoice = 'included' | 'excluded'
export type ExpenseDraft = {
  category: ExpenseCategory | ''; amount: string; vat: VatChoice | ''; spentOn: string; payee: string; note: string; run: number | null; material: number | null
  item: string; payer: string; receiptNo: string; receiptPath: string | null; receiptShared: boolean
}
export type ReceiptUse = { job: string; payee: string | null; amount: number; spentOn: string }

export const MAX_EXPENSE = 100_000_000

export const emptyDraft = (today: string): ExpenseDraft => ({
  category: '', amount: '', vat: '', spentOn: today, payee: '', note: '', run: null, material: null, item: '', payer: '', receiptNo: '', receiptPath: null, receiptShared: false,
})

// ต้องได้เท่ากับ add_job_expense ในฐานข้อมูล · คิดเป็นสตางค์กันเศษทศนิยมลอย
export function costBeforeVat(amount: number, vat: VatChoice | ''): number {
  return vat === 'included' ? Math.round(Math.round(amount * 100) * 100 / 107) / 100 : amount
}

// สต็อกและใบจัดซื้อใส่ราคาที่หน้าของตัวเอง · ที่เหลือใส่เป็นค่าใช้จ่ายของงาน
export function draftForGap(gap: CostGap, today: string): ExpenseDraft | null {
  if (gap.source === 'stock' || gap.source === 'po') return null
  return {
    ...emptyDraft(today), category: gap.source, payee: gap.source === 'outsource' ? (gap.detail ?? '').slice(0, 80) : '',
    run: gap.source === 'outsource' ? gap.ref : null, material: gap.source === 'material' ? gap.ref : null,
  }
}

// รายการที่รอราคาในหมวดนี้ · ไม่บอกว่าเป็นค่าของรายการไหน = รายการนั้นขึ้นว่าขาดราคาต่อไปและถูกใส่ซ้ำทีหลัง
export function gapChoices(gaps: readonly CostGap[], category: ExpenseCategory | ''): CostGap[] {
  return category === 'outsource' || category === 'material' ? gaps.filter(g => g.source === category && g.ref !== null) : []
}

export function pricedElsewhere(gaps: readonly CostGap[], category: ExpenseCategory | ''): CostGap[] {
  return category === 'material' || category === 'film' ? gaps.filter(g => g.source === 'po' || (g.source === 'stock' && category === 'material')) : []
}

export function linkGap(d: ExpenseDraft, gap: CostGap | null): ExpenseDraft {
  return { ...d, run: gap?.source === 'outsource' ? gap.ref : null, material: gap?.source === 'material' ? gap.ref : null }
}

export function expenseProblem(d: ExpenseDraft): string | null {
  if (!d.category) return 'เลือกหมวดค่าใช้จ่าย'
  if (d.category === 'other' && !d.item.trim()) return 'ใส่ชื่อรายการว่าเป็นค่าอะไร'
  if (!d.amount.trim()) return 'ใส่จำนวนเงิน'
  const n = parseAmount(d.amount)
  if (n === null) return 'จำนวนเงินต้องเป็นตัวเลข เช่น 1,250.50'
  if (n > MAX_EXPENSE) return 'จำนวนเงินสูงเกินไป (ไม่เกิน 100 ล้านบาท)'
  if (/\.\d{3,}$/.test(d.amount.trim())) return 'จำนวนเงินมีทศนิยมได้ไม่เกิน 2 ตำแหน่ง'
  if (n > 0 && !d.vat) return 'เลือกว่ายอดนี้รวม VAT หรือไม่รวม VAT'
  if (!d.spentOn) return 'เลือกวันที่จ่าย'
  return null
}

export const expenseArgs = (jobId: string, d: ExpenseDraft) => ({
  p_job: jobId, p_category: d.category, p_amount: parseAmount(d.amount), p_spent_on: d.spentOn,
  p_payee: d.payee.trim() || null, p_note: d.note.trim() || null, p_run: d.run, p_material: d.material,
  p_vat_included: d.vat ? d.vat === 'included' : null, p_receipt_no: d.receiptNo.trim() || null, p_receipt_path: d.receiptPath, p_receipt_shared: d.receiptShared,
  p_item: d.category === 'other' ? d.item.trim() || null : null, p_payer: d.payer.trim() || null,
})

export function expenseTotal(list: readonly Expense[]): number {
  return Math.round(list.filter(e => !e.voidedAt).reduce((sum, e) => sum + e.amount, 0) * 100) / 100
}

export const baht = (n: number) => n.toLocaleString('th-TH', { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 })

export function thaiDay(iso: string): string {
  return new Date(`${iso}T00:00:00+07:00`).toLocaleDateString('th-TH', { timeZone: 'Asia/Bangkok', day: 'numeric', month: 'short', year: '2-digit' })
}

const JOB_COLUMNS = 'id, confirmation_no, customer_name, job_name, qty, unit, phase'
type JobRow = { id: string; confirmation_no: string; customer_name: string; job_name: string; qty: number; unit: string; phase: string }
type ExpenseRow = {
  id: number; category: ExpenseCategory; item: string | null; amount: number | string; spent_on: string; payee: string | null; note: string | null
  created_by: string | null; voided_at: string | null; voided_by: string | null; void_reason: string | null
  payer: string | null; receipt_no: string | null; receipt_path: string | null; receipt_amount: number | string | null; vat_included: boolean | null
}
const toJob = (j: JobRow): ExpenseJob => ({ id: j.id, no: j.confirmation_no, customer: j.customer_name, jobName: j.job_name, qty: j.qty, unit: j.unit, phase: j.phase })

function db() {
  if (!supabase) throw new Error('ยังไม่ได้ตั้งค่า Supabase')
  return supabase
}

export async function loadExpenseJob(jobId: string): Promise<ExpenseJob | null> {
  const { data, error } = await db().from('jobs').select(JOB_COLUMNS).eq('id', jobId).maybeSingle()
  if (error) throw new Error(thaiError(error.message))
  return data ? toJob(data as JobRow) : null
}

export async function loadExpenses(jobId: string): Promise<Expense[]> {
  const { data, error } = await db().from('job_expenses')
    .select('id, category, item, amount, spent_on, payee, note, created_by, voided_at, voided_by, void_reason, payer, receipt_no, receipt_path, receipt_amount, vat_included')
    .eq('job_id', jobId).order('id', { ascending: false })
  if (error) throw new Error(thaiError(error.message))
  return ((data ?? []) as ExpenseRow[]).map(e => ({
    id: e.id, category: e.category, item: e.item, amount: Number(e.amount), spentOn: e.spent_on, payee: e.payee, note: e.note,
    by: e.created_by, voidedAt: e.voided_at, voidedBy: e.voided_by, voidReason: e.void_reason,
    payer: e.payer, receiptNo: e.receipt_no, receiptPath: e.receipt_path, receiptAmount: e.receipt_amount === null ? null : Number(e.receipt_amount), vatIncluded: e.vat_included,
  }))
}

export async function loadGaps(jobId: string): Promise<CostGap[]> {
  const r = await rpc<CostGap[]>('job_cost_gaps', { p_job: jobId }, { read: true })
  if (!r.ok) throw new Error(r.reason)
  return r.data ?? []
}

export const EXPENSE_SEARCH_LIMIT = 20
export async function searchExpenseJobs(query: string, signal: AbortSignal): Promise<ExpenseJob[]> {
  const filter = doneJobFilter(query)
  if (!filter) return []
  const { data, error } = await db().from('jobs').select(JOB_COLUMNS).or(filter)
    .order('created_at', { ascending: false }).limit(EXPENSE_SEARCH_LIMIT).abortSignal(signal)
  if (error) throw new Error(thaiError(error.message))
  return ((data ?? []) as JobRow[]).map(toJob)
}

export type PastNames = { payees: string[]; payers: string[]; items: string[] }
export async function loadPastNames(): Promise<PastNames> {
  const { data, error } = await db().from('job_expenses').select('category, item, payee, payer').is('voided_at', null).order('id', { ascending: false }).limit(300)
  if (error) throw new Error(thaiError(error.message))
  const rows = (data ?? []) as Pick<ExpenseRow, 'category' | 'item' | 'payee' | 'payer'>[]
  const names = (list: (string | null)[]) => [...new Set(list.filter(n => n !== null))]
  return { payees: names(rows.map(r => r.payee)), payers: names(rows.map(r => r.payer)), items: names(rows.filter(r => r.category === 'other').map(r => r.item)) }
}

const RECEIPT_FOLDER = 'expense-receipts'
// ตัวเลขในใบเสร็จต้องอ่านได้ จึงย่อน้อยกว่ารูปทั่วไป
export async function uploadReceipt(file: File): Promise<{ ok: true; path: string } | { ok: false; reason: string }> {
  const bad = mockupProblem(file)
  return bad ? { ok: false, reason: bad } : uploadMockup(RECEIPT_FOLDER, await shrinkImage(file, 1600))
}

export const hasReceipt = (d: ExpenseDraft) => !!(d.receiptNo.trim() || d.receiptPath)
export const receiptUses = (d: ExpenseDraft): Promise<RpcResult<ReceiptUse[]>> =>
  rpc('expense_receipt_uses', { p_receipt_no: d.receiptNo.trim() || null, p_payee: d.payee.trim() || null, p_receipt_path: d.receiptPath }, { read: true })

export const addExpense = (jobId: string, d: ExpenseDraft, requestId: string): Promise<RpcResult<number>> =>
  rpc('add_job_expense', { ...expenseArgs(jobId, d), p_request: requestId })
export const voidExpense = (id: number, reason: string) => rpc('void_job_expense', { p_expense: id, p_reason: reason.trim() })
