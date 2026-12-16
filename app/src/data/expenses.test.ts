import { describe, expect, it } from 'vitest'
import { baht, costBeforeVat, draftForGap, emptyDraft, expenseArgs, expenseProblem, expenseTotal, gapChoices, hasReceipt, linkGap, pricedElsewhere, thaiDay, type CostGap, type Expense } from './expenses'

const today = '2026-12-15'
const gap = (over: Partial<CostGap>): CostGap => ({ source: 'outsource', ref: 7, item: 'ตัด', detail: 'บริษัท ก', qty: 100, unit: 'ตัว', at: null, ...over })
const expense = (amount: number, voidedAt: string | null = null): Expense => ({
  id: 1, category: 'shipping', item: null, amount, spentOn: today, payee: null, note: null, by: null, voidedAt, voidedBy: null, voidReason: null,
  payer: null, receiptNo: null, receiptPath: null, receiptAmount: amount, vatIncluded: false,
})

describe('ฟอร์มบันทึกเองเมื่อมีรายการรอราคา', () => {
  const run = gap({ source: 'outsource', ref: 7, detail: 'บริษัท ก' })
  const cloth = gap({ source: 'material', ref: 8, item: 'ซิป', detail: null })
  const order = gap({ source: 'po', ref: 9, item: 'กระดุม' })
  const shelf = gap({ source: 'stock', ref: 3, item: 'ผ้าจูติ' })
  const film = gap({ source: 'film', ref: null, detail: null })
  const all = [run, cloth, order, shelf, film]
  it('ถามว่าเป็นค่าของรายการไหนเฉพาะหมวดที่ผูกรายการได้', () => {
    expect(gapChoices(all, 'outsource')).toEqual([run])
    expect(gapChoices(all, 'material')).toEqual([cloth])
    for (const c of ['film', 'shipping', 'labor', 'other', ''] as const) expect(gapChoices(all, c)).toEqual([])
  })
  it('เตือนของที่ต้องใส่ราคาที่ใบจัดซื้อหรือหน้าสต็อก', () => {
    expect(pricedElsewhere(all, 'material')).toEqual([order, shelf])
    expect(pricedElsewhere(all, 'film')).toEqual([order])
    expect(pricedElsewhere(all, 'shipping')).toEqual([])
  })
  it('ผูกรายการแล้วเปลี่ยนใจได้ ไม่แตะผู้รับเงิน', () => {
    const d = emptyDraft('2026-12-15')
    expect(linkGap(d, run)).toMatchObject({ run: 7, material: null, payee: '' })
    expect(linkGap({ ...d, payee: 'ลุงดำ' }, run).payee).toBe('ลุงดำ')
    expect(linkGap(linkGap(d, run), cloth)).toMatchObject({ run: null, material: 8 })
    expect(linkGap(linkGap(d, cloth), null)).toMatchObject({ run: null, material: null })
  })
})

describe('ค่าใช้จ่ายของงาน', () => {
  it('รายการที่ขาดราคาเติมหมวดและผูกรอบส่ง / วัตถุดิบให้', () => {
    expect(draftForGap(gap({}), today)).toMatchObject({ category: 'outsource', payee: 'บริษัท ก', run: 7, material: null, spentOn: today })
    expect(draftForGap(gap({ source: 'material', detail: null }), today)).toMatchObject({ category: 'material', payee: '', run: null, material: 7 })
    expect(draftForGap(gap({ source: 'film', ref: null, detail: null }), today)).toMatchObject({ category: 'film', run: null, material: null })
  })
  it('สต็อกและใบจัดซื้อใส่ราคาที่หน้าของตัวเอง', () => {
    expect(draftForGap(gap({ source: 'stock' }), today)).toBeNull()
    expect(draftForGap(gap({ source: 'po' }), today)).toBeNull()
  })
  it('บอกสิ่งที่ยังขาดตามลำดับช่อง', () => {
    const d = emptyDraft(today)
    const ship = { ...d, category: 'shipping' as const }
    expect(expenseProblem(d)).toBe('เลือกหมวดค่าใช้จ่าย')
    expect(expenseProblem(ship)).toBe('ใส่จำนวนเงิน')
    expect(expenseProblem({ ...ship, amount: '1,5' })).toMatch(/ต้องเป็นตัวเลข/)
    expect(expenseProblem({ ...ship, amount: '1.005' })).toMatch(/ทศนิยม/)
    expect(expenseProblem({ ...ship, amount: '100000001' })).toMatch(/สูงเกินไป/)
    expect(expenseProblem({ ...ship, amount: '10', vat: 'included', spentOn: '' })).toBe('เลือกวันที่จ่าย')
    const other = { ...d, category: 'other' as const, amount: '10', vat: 'included' as const }
    expect(expenseProblem({ ...other, item: ' ', note: 'ด่วน' })).toBe('ใส่ชื่อรายการว่าเป็นค่าอะไร')
    expect(expenseProblem({ ...other, item: 'ค่าที่จอดรถ' })).toBeNull()
    expect(expenseProblem({ ...ship, amount: '1,250.55' })).toBe('เลือกว่ายอดนี้รวม VAT หรือไม่รวม VAT')
    expect(expenseProblem({ ...ship, amount: '1,250.55', vat: 'excluded' })).toBeNull()
    expect(expenseProblem({ ...d, category: 'material', amount: '0' })).toBeNull()
  })
  it('ส่งเลขไทยเป็นตัวเลข และช่องว่างเป็นค่าว่าง', () => {
    expect(expenseArgs('j', { ...emptyDraft(today), category: 'shipping', amount: '๑,๒๕๐.๕', payee: ' ', note: ' ด่วน ' }))
      .toEqual({ p_job: 'j', p_category: 'shipping', p_amount: 1250.5, p_spent_on: today, p_payee: null, p_payer: null, p_note: 'ด่วน', p_run: null, p_material: null,
        p_vat_included: null, p_receipt_no: null, p_receipt_path: null, p_receipt_shared: false, p_item: null })
  })
  it('ส่งยอดในใบตามที่ใส่ ให้ฐานข้อมูลถอด VAT', () => {
    const d = { ...emptyDraft(today), category: 'film' as const, amount: '1,070', receiptNo: ' IV-1 ' }
    expect(expenseArgs('j', { ...d, vat: 'included' })).toMatchObject({ p_amount: 1070, p_vat_included: true, p_receipt_no: 'IV-1' })
    expect(expenseArgs('j', { ...d, vat: 'excluded' })).toMatchObject({ p_amount: 1070, p_vat_included: false })
  })
  it('ส่งชื่อรายการเฉพาะหมวดอื่น ๆ แม้เปลี่ยนหมวดหลังพิมพ์', () => {
    const d = { ...emptyDraft(today), amount: '10', item: ' ค่าที่จอดรถ ' }
    expect(expenseArgs('j', { ...d, category: 'other' }).p_item).toBe('ค่าที่จอดรถ')
    expect(expenseArgs('j', { ...d, category: 'shipping' }).p_item).toBeNull()
  })
  it('ถอด VAT 7% ปัด 2 ตำแหน่งเท่ากับฐานข้อมูล', () => {
    expect([1070, 99.99, 0.01, 1.07, 0].map(n => costBeforeVat(n, 'included'))).toEqual([1000, 93.45, 0.01, 1, 0])
    expect([costBeforeVat(1070, 'excluded'), costBeforeVat(1070, '')]).toEqual([1070, 1070])
  })
  it('ตรวจใบซ้ำเมื่อมีเลขที่หรือรูปเท่านั้น', () => {
    const d = emptyDraft(today)
    expect([hasReceipt(d), hasReceipt({ ...d, receiptNo: ' ' }), hasReceipt({ ...d, receiptNo: '1' }), hasReceipt({ ...d, receiptPath: 'expense-receipts/a.jpg' })]).toEqual([false, false, true, true])
  })
  it('ยอดรวมไม่นับรายการที่ยกเลิก และไม่มีเศษทศนิยมลอย', () => {
    expect(expenseTotal([expense(0.1), expense(0.2), expense(99, today)])).toBe(0.3)
  })
  it('จำนวนเงินมีสตางค์ครบสองหลัก · วันที่เป็นวันไทย', () => {
    expect([baht(1250), baht(1250.5)]).toEqual(['1,250', '1,250.50'])
    expect(thaiDay(today)).toBe('15 ธ.ค. 69')
  })
})
