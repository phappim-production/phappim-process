import type { ExpenseDraft } from './expenses'
import { parseAmount } from './purchase'
import type { SlipResult } from './slipReader'
import { SLIP_FIELDS, type SlipField, type SlipRead } from './slipText'

export type SlipRow = { field: SlipField; read: string | null; state: 'filled' | 'check' | 'differs' | 'same' | 'unread' }
export type Filled = Partial<Record<SlipField, string>>
export type SlipState = { photo: string; file: File; result: SlipResult | { kind: 'skipped' } | null; filled: Filled; checkedAs: string | null }

const same = (field: SlipField, a: string, b: string) =>
  field === 'amount' ? parseAmount(a) === parseAmount(b) : a.replace(/\s/g, '').toLowerCase() === b.replace(/\s/g, '').toLowerCase()

// ช่องที่คนใส่เองแล้วไม่ทับ · วันที่จ่ายตั้งต้นเป็นวันนี้ จึงนับว่ายังไม่ได้ใส่
export function fillFromSlip(draft: ExpenseDraft, read: SlipRead, defaultDate: string): { draft: ExpenseDraft; filled: Filled } {
  const next = { ...draft }
  const filled: Filled = {}
  for (const f of SLIP_FIELDS) {
    const value = read[f]?.value
    if (value && (f === 'spentOn' ? draft.spentOn === defaultDate : !draft[f].trim())) next[f] = filled[f] = value
  }
  return { draft: next, filled }
}

// อ่านซ้ำได้ค่าเพิ่มต้องยังจำค่าที่มาจากรอบก่อน ไม่อย่างนั้นเปลี่ยนรูปแล้วค่าเดิมค้าง
export function applyRead(draft: ExpenseDraft, slip: SlipState, result: SlipResult, defaultDate: string): { draft: ExpenseDraft; slip: SlipState } {
  const read = 'read' in result ? result.read : null
  if (!read) return { draft, slip: { ...slip, result } }
  const next = fillFromSlip(draft, read, defaultDate)
  return { draft: next.draft, slip: { ...slip, result, filled: { ...slip.filled, ...next.filled } } }
}

export function takeSlipValue(draft: ExpenseDraft, slip: SlipState, field: SlipField, value: string): { draft: ExpenseDraft; slip: SlipState } {
  return { draft: { ...draft, [field]: value }, slip: { ...slip, filled: { ...slip.filled, [field]: value } } }
}

// เปลี่ยนหรือเอารูปออก = ค่าที่มาจากสลิปเดิมต้องไม่ค้างไปกับรูปใหม่ · ช่องที่คนแก้แล้วเก็บไว้
export function clearFilled(draft: ExpenseDraft, filled: Filled, defaultDate: string): ExpenseDraft {
  const next = { ...draft }
  for (const f of SLIP_FIELDS) if (filled[f] !== undefined && draft[f] === filled[f]) next[f] = f === 'spentOn' ? defaultDate : ''
  return next
}

export function slipRows(draft: ExpenseDraft, read: SlipRead, filled: Filled): SlipRow[] {
  return SLIP_FIELDS.map(field => {
    const got = read[field]
    if (!got) return { field, read: null, state: 'unread' }
    if (!same(field, draft[field], got.value)) return { field, read: got.value, state: 'differs' }
    return { field, read: got.value, state: !got.sure && filled[field] !== undefined ? 'check' : filled[field] !== undefined ? 'filled' : 'same' }
  })
}

const slipKey = (d: ExpenseDraft) => JSON.stringify([d.amount, d.spentOn, d.receiptNo, d.payee, d.payer])
export const confirmSlip = (slip: SlipState, d: ExpenseDraft): SlipState => ({ ...slip, checkedAs: slipKey(d) })
export const slipReadOf = (slip: SlipState | null): SlipRead | null => slip?.result && 'read' in slip.result ? slip.result.read : null
export function slipProblem(slip: SlipState | null, d: ExpenseDraft): string | null {
  return slip && slipReadOf(slip) && slip.checkedAs !== slipKey(d) ? 'เทียบกับรูปสลิปก่อน แล้วกด "ตรวจแล้ว ตรงกับสลิป"' : null
}
