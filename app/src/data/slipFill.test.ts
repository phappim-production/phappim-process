import { describe, expect, it } from 'vitest'
import { emptyDraft } from './expenses'
import { applyRead, clearFilled, confirmSlip, fillFromSlip, slipProblem, slipRows, takeSlipValue, type SlipState } from './slipFill'
import type { SlipRead } from './slipText'

const TODAY = '2026-12-16'
const read: SlipRead = {
  bank: '006', amount: { value: '93', sure: true }, spentOn: { value: '2026-12-15', sure: true }, receiptNo: { value: 'A0000000000000001', sure: true },
  payee: { value: 'ร้านขนส่ง', sure: false }, payer: null,
}

describe('กรอกข้อมูลจากสลิป', () => {
  it('กรอกช่องว่างทุกช่อง และบอกช่องที่ต้องตรวจกับช่องที่อ่านไม่ออก', () => {
    const { draft, filled } = fillFromSlip(emptyDraft(TODAY), read, TODAY)
    expect([draft.amount, draft.spentOn, draft.receiptNo, draft.payee, draft.payer, draft.vat]).toEqual(['93', '2026-12-15', 'A0000000000000001', 'ร้านขนส่ง', '', ''])
    expect(slipRows(draft, read, filled).map(r => r.state)).toEqual(['filled', 'filled', 'filled', 'check', 'unread'])
  })
  it('ไม่ทับสิ่งที่คนใส่แล้ว และบอกว่าไม่ตรง', () => {
    const typed = { ...emptyDraft(TODAY), amount: '50', spentOn: '2026-12-14', payee: 'ร้านอื่น' }
    const { draft, filled } = fillFromSlip(typed, read, TODAY)
    expect([draft.amount, draft.spentOn, draft.payee, draft.receiptNo]).toEqual(['50', '2026-12-14', 'ร้านอื่น', 'A0000000000000001'])
    expect(slipRows(draft, read, filled).map(r => r.state)).toEqual(['differs', 'differs', 'filled', 'differs', 'unread'])
  })
  it('ใส่เองตรงกับสลิปไม่นับว่าไม่ตรง', () => {
    const typed = { ...emptyDraft(TODAY), amount: '93.00', payee: 'ร้าน ขนส่ง' }
    const { draft, filled } = fillFromSlip(typed, read, TODAY)
    expect(slipRows(draft, read, filled).map(r => r.state)).toEqual(['same', 'filled', 'filled', 'same', 'unread'])
  })
  it('แก้ช่องที่กรอกให้แล้ว = ไม่ตรงกับสลิป', () => {
    const { draft, filled } = fillFromSlip(emptyDraft(TODAY), read, TODAY)
    expect(slipRows({ ...draft, amount: '930' }, read, filled)[0].state).toBe('differs')
  })
  it('เอารูปออกแล้วล้างเฉพาะค่าที่มาจากสลิป', () => {
    const { draft, filled } = fillFromSlip({ ...emptyDraft(TODAY), note: 'ส่งด่วน' }, read, TODAY)
    const cleared = clearFilled({ ...draft, payee: 'แก้เอง' }, filled, TODAY)
    expect([cleared.amount, cleared.spentOn, cleared.receiptNo, cleared.payee, cleared.note]).toEqual(['', TODAY, '', 'แก้เอง', 'ส่งด่วน'])
  })
  it('ต้องกดตรวจก่อนบันทึก และแก้ค่าหลังตรวจต้องตรวจใหม่', () => {
    const { draft, filled } = fillFromSlip(emptyDraft(TODAY), read, TODAY)
    const slip: SlipState = { photo: 'blob:x', file: new File([], 'x.jpg'), result: { kind: 'slip', read }, filled, checkedAs: null }
    expect(slipProblem(slip, draft)).toContain('ตรวจแล้ว')
    const checked = confirmSlip(slip, draft)
    expect(slipProblem(checked, draft)).toBeNull()
    expect(slipProblem(checked, { ...draft, amount: '930' })).toContain('ตรวจแล้ว')
    expect(slipProblem(checked, { ...draft, note: 'ส่งด่วน', vat: 'excluded' })).toBeNull()
    expect(slipProblem({ ...slip, result: { kind: 'not-slip' } }, draft)).toBeNull()
    expect(slipProblem(null, draft)).toBeNull()
  })
  const blank: SlipState = { photo: 'blob:x', file: new File([], 'x.jpg'), result: null, filled: {}, checkedAs: null }
  const refOnly: SlipRead = { bank: '004', amount: null, spentOn: null, receiptNo: read.receiptNo, payee: null, payer: null }
  it('อ่านล้มแล้วอ่านซ้ำ เปลี่ยนรูปแล้วเลขอ้างอิงรอบแรกไม่ค้าง', () => {
    const first = applyRead(emptyDraft(TODAY), blank, { kind: 'failed', read: refOnly }, TODAY)
    expect(first.draft.receiptNo).toBe('A0000000000000001')
    for (const result of [{ kind: 'slip', read }, { kind: 'failed', read: null }, { kind: 'failed', read: refOnly }] as const) {
      const again = applyRead(first.draft, { ...first.slip, result: null }, result, TODAY)
      expect(clearFilled(again.draft, again.slip.filled, TODAY)).toEqual(emptyDraft(TODAY))
    }
  })
  it('ค่าที่กดใช้จากสลิปถูกล้างเมื่อเปลี่ยนรูป', () => {
    const typed = applyRead({ ...emptyDraft(TODAY), amount: '50' }, blank, { kind: 'slip', read }, TODAY)
    const used = takeSlipValue(typed.draft, typed.slip, 'amount', '93')
    const named = takeSlipValue(used.draft, used.slip, 'payee', 'ร้านขนส่ง เดิม')
    expect(clearFilled(named.draft, named.slip.filled, TODAY)).toEqual(emptyDraft(TODAY))
  })
  it('สลิปธนาคารอื่นหรืออ่านไม่สำเร็จก็ต้องตรวจก่อนบันทึก', () => {
    const { draft, slip } = applyRead(emptyDraft(TODAY), blank, { kind: 'other-bank', read: refOnly }, TODAY)
    expect(slipRows(draft, refOnly, slip.filled).map(r => r.state)).toEqual(['unread', 'unread', 'filled', 'unread', 'unread'])
    expect(slipProblem(slip, draft)).toContain('ตรวจแล้ว')
    expect(slipProblem({ ...slip, result: { kind: 'failed', read: refOnly } }, draft)).toContain('ตรวจแล้ว')
    expect(slipProblem(confirmSlip(slip, draft), draft)).toBeNull()
    expect(slipProblem({ ...slip, result: { kind: 'failed', read: null } }, draft)).toBeNull()
    expect(slipProblem({ ...slip, result: { kind: 'skipped' } }, draft)).toBeNull()
  })
})
