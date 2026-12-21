import { describe, expect, it } from 'vitest'
import { buyableMaterials, draftPayload, draftProblem, isPoLate, lineEta, parseAmount, parsePoQty, poLineText, poMatchesQuery, poStage, poTotal, sortPurchaseOrders, type PoLine, type PoMaterial, type PurchaseOrder } from './purchase'

const line = (over: Partial<PoLine> = {}): PoLine => ({
  id: 1, seq: 1, materialId: 10, name: 'ผ้าคอตตอน', qty: 60, unit: 'หลา', note: null, receivedAt: null, gone: false, price: null, eta: null, ...over,
})
const po = (over: Partial<PurchaseOrder> = {}): PurchaseOrder => ({
  id: 1, docNo: 'PO-6912-001', jobId: 'j1', status: 'ordered', supplier: null, note: null, issuedBy: null, issuedAt: '2026-12-14T03:00:00Z',
  orderedBy: null, orderedAt: null, eta: '2026-12-16T03:00:00Z', cancelledAt: null, cancelReason: null, job: null, lines: [line()], ...over,
})
const mat = (over: Partial<PoMaterial> = {}): PoMaterial => ({ id: 10, name: 'ผ้าคอตตอน', checked_at: null, eta: null, stock_item_id: null, key: null, ...over })

describe('สถานะใบจัดซื้อ', () => {
  it('ได้รับครบเมื่อทุกรายการติ๊กแล้ว', () => {
    expect(poStage(po({ lines: [line({ receivedAt: '2026-12-15T00:00:00Z' }), line({ id: 2, receivedAt: null })] }))).toBe('ordered')
    expect(poStage(po({ lines: [line({ receivedAt: '2026-12-15T00:00:00Z' })] }))).toBe('received')
  })
  it('รายการที่ถูกลบจากเช็คลิสต์ไม่ค้างสถานะ', () => {
    expect(poStage(po({ lines: [line({ gone: true })] }))).toBe('received')
  })
  it('รอสั่งซื้อ / ยกเลิก ตามฐานข้อมูล', () => {
    expect(poStage(po({ status: 'pending', lines: [line({ receivedAt: 'x' })] }))).toBe('pending')
    expect(poStage(po({ status: 'cancelled' }))).toBe('cancelled')
  })
  it('งานเสร็จแล้วยังรอของต่อ · งานถูกยกเลิก = ปิดตามงาน ไม่ขึ้นเลยวันถึง', () => {
    const job = (phase: string) => ({ id: 'j1', no: 'SC1', customer: 'ลูกค้า', jobName: 'งาน', product: null, due: '2026-12-30', phase })
    const after = new Date('2026-12-17T00:00:00Z')
    expect(poStage(po({ job: job('done') }))).toBe('ordered')
    expect(poStage(po({ status: 'pending', job: job('done') }))).toBe('pending')
    expect(poStage(po({ job: job('cancelled') }))).toBe('closed')
    expect(poStage(po({ status: 'pending', job: job('cancelled') }))).toBe('closed')
    expect(isPoLate(po({ job: job('done') }), after)).toBe(true)
    expect(isPoLate(po({ job: job('cancelled') }), after)).toBe(false)
    expect(poStage(po({ job: job('done'), lines: [line({ receivedAt: 'x' })] }))).toBe('received')
    expect(poStage(po({ job: job('production') }))).toBe('ordered')
  })
  it('เลยวันของถึงเฉพาะใบที่สั่งแล้วและยังได้ไม่ครบ', () => {
    const after = new Date('2026-12-17T00:00:00Z')
    expect(isPoLate(po(), after)).toBe(true)
    expect(isPoLate(po(), new Date('2026-12-15T00:00:00Z'))).toBe(false)
    expect(isPoLate(po({ lines: [line({ receivedAt: 'x' })] }), after)).toBe(false)
    expect(isPoLate(po({ status: 'pending' }), after)).toBe(false)
  })
})

describe('วันของถึงรายรายการ', () => {
  it('แสดงเฉพาะรายการที่ยังไม่มาและวันต่างจากในใบ', () => {
    const other = '2026-12-18T03:00:00Z'
    expect(lineEta(po(), line({ eta: other }))).toBe(other)
    expect(lineEta(po(), line({ eta: '2026-12-16T03:00:00+00:00' }))).toBe(null)
    expect(lineEta(po(), line({ eta: other, receivedAt: 'x' }))).toBe(null)
    expect(lineEta(po({ status: 'pending', eta: null }), line({ eta: other }))).toBe(null)
  })
})

describe('ลำดับและค้นหาใบจัดซื้อ', () => {
  const now = new Date('2026-12-15T03:00:00Z')
  const job = (due: string, over: object = {}) => ({ id: 'j', no: 'SC770001', customer: 'ร้านตัวอย่าง', jobName: 'เสื้อ วิ่งการกุศล', product: null, due, phase: 'materials', ...over })
  const ids = (list: PurchaseOrder[]) => sortPurchaseOrders(list, now).map(o => o.id)

  it('ของเลยวันถึงก่อน แล้วงานใกล้กำหนดส่ง แล้วใบที่จบแล้วใหม่ไปเก่า', () => {
    expect(ids([
      po({ id: 1, status: 'cancelled', issuedAt: '2026-12-10T03:00:00Z', job: job('2026-12-16') }),
      po({ id: 2, status: 'pending', job: job('2027-01-10') }),
      po({ id: 3, lines: [line({ receivedAt: 'x' })], issuedAt: '2026-12-12T03:00:00Z', job: job('2026-12-16') }),
      po({ id: 4, status: 'pending', job: job('2026-12-17') }),
      po({ id: 5, eta: '2026-12-14T03:00:00Z', job: job('2027-02-01') }),
      po({ id: 6, job: job('2026-12-20') }),
    ])).toEqual([5, 4, 6, 2, 3, 1])
  })
  it('งานที่เสร็จแล้วรอของ อยู่หลังงานที่ยังผลิต แต่ก่อนใบที่จบแล้ว', () => {
    expect(ids([
      po({ id: 1, status: 'cancelled', job: job('2026-12-01') }),
      po({ id: 2, job: job('2026-12-01', { phase: 'done' }) }),
      po({ id: 3, job: job('2027-01-10') }),
    ])).toEqual([3, 2, 1])
  })
  it('กำหนดส่งวันเดียวกัน ใบที่ออกก่อนขึ้นก่อน · ไม่มีข้อมูลงานอยู่ท้าย', () => {
    const pending = (id: number, issuedAt: string, due?: string) => po({ id, status: 'pending', issuedAt, job: due ? job(due) : null })
    expect(ids([pending(1, '2026-12-14T03:00:00Z'), pending(2, '2026-12-14T05:00:00Z', '2026-12-20'), pending(3, '2026-12-14T04:00:00Z', '2026-12-20')])).toEqual([3, 2, 1])
  })
  it('ค้นได้ทั้งเลขใบ ลูกค้า ชื่องาน ร้าน วัตถุดิบ ไม่สนช่องว่างและตัวพิมพ์', () => {
    const o = po({ docNo: 'SC770001/2', supplier: 'ร้านผ้า ก', job: job('2026-12-20') })
    for (const q of ['sc 770001/2', 'ตัวอย่าง', 'เสื้อวิ่ง', 'ร้านผ้าก', 'คอตตอน', ' ']) expect(poMatchesQuery(o, q)).toBe(true)
    expect(poMatchesQuery(o, 'ไม่มี')).toBe(false)
    expect(poMatchesQuery(po({ job: null }), 'ร้านผ้า')).toBe(false)
  })
})

describe('เลือกวัตถุดิบออกใบ', () => {
  it('ไม่ให้เลือกฟิล์ม ของสต็อก ของที่ได้รับแล้ว และของที่อยู่ในใบอื่น', () => {
    const list = [mat(), mat({ id: 11, key: 'dtf_film' }), mat({ id: 12, stock_item_id: 3 }), mat({ id: 13, checked_at: 'x' }), mat({ id: 14 }), mat({ id: 15 })]
    const orders = [po({ id: 7, lines: [line({ materialId: 14 })] }), po({ id: 8, status: 'cancelled', lines: [line({ materialId: 15 })] })]
    expect(buyableMaterials(list, orders).map(m => m.id)).toEqual([10, 15])
    expect(buyableMaterials(list, orders, 7).map(m => m.id)).toEqual([10, 14, 15])
  })
  it('แก้ใบ: ของในใบนี้ที่ติ๊กจากเช็คลิสต์แล้วยังอยู่ในใบได้', () => {
    const list = [mat({ checked_at: 'x' }), mat({ id: 11, checked_at: 'x' })]
    const orders = [po({ id: 7, status: 'pending', lines: [line({ materialId: 10 })] })]
    expect(buyableMaterials(list, orders, 7).map(m => m.id)).toEqual([10])
  })
  it('จำนวนต้องเป็นตัวเลขมากกว่า 0', () => {
    expect(parsePoQty('60')).toBe(60)
    expect(parsePoQty('1,200.5')).toBe(1200.5)
    expect(parsePoQty('0')).toBeNull()
    expect(parsePoQty('สิบ')).toBeNull()
    expect(parsePoQty('-3')).toBeNull()
  })
  it('จุลภาคได้เฉพาะคั่นหลักพัน · เลขไทยใช้ได้', () => {
    expect(parsePoQty('1,5')).toBeNull()
    expect(parsePoQty('12,00')).toBeNull()
    expect(parsePoQty('1,000,000')).toBe(1_000_000)
    expect(parsePoQty('๖๐')).toBe(60)
    expect(parsePoQty('1.2345')).toBeNull()
    expect(parsePoQty('1000001')).toBeNull()
    expect(parseAmount('1,250.50')).toBe(1250.5)
    expect(parseAmount('1.2.3')).toBeNull()
  })
  it('บอกรายการที่ยังกรอกไม่ครบ', () => {
    expect(draftProblem([])).toMatch(/อย่างน้อย 1 รายการ/)
    expect(draftProblem([{ materialId: 1, name: 'ผ้า', qty: '', unit: 'หลา', note: '' }])).toMatch(/ใส่จำนวนที่จะซื้อของ "ผ้า"/)
    expect(draftProblem([{ materialId: 1, name: 'ผ้า', qty: '5', unit: ' ', note: '' }])).toMatch(/ใส่หน่วยของ "ผ้า"/)
    expect(draftProblem([{ materialId: 1, name: 'ผ้า', qty: '5', unit: 'หลา', note: '' }])).toBeNull()
  })
  it('ส่งจำนวนเป็นตัวเลข หมายเหตุว่าง = null', () => {
    expect(draftPayload([{ materialId: 1, name: 'ผ้า', qty: '5.5', unit: ' หลา ', note: ' ' }])).toEqual([{ material_id: 1, qty: 5.5, unit: 'หลา', note: null }])
  })
})

describe('ข้อความ LINE', () => {
  const now = new Date('2026-12-14T05:00:00Z')
  it('รายการเดียว ตามรูปแบบที่ใช้สั่งของ · ช่องว่างใส่ "-"', () => {
    expect(poLineText(po({ lines: [line({ note: 'สีดำ' })] }), { product: 'เสื้อยืด', contact: '', now })).toBe([
      'ใบจัดซื้อ PO-6912-001', '', 'วันที่ : 14 ธ.ค. 2569', 'รหัสคู่ค้า : -', 'รหัสสินค้า : เสื้อยืด',
      'วัตถุดิบ : ผ้าคอตตอน (สีดำ)', 'จำนวน : 60 หลา', 'PoNo. : PO-6912-001', 'ส่งที่โรงงาน : ภาพพิมพ์ 142', 'ผู้ติดต่อ : -',
    ].join('\n'))
  })
  it('หลายรายการใส่เลขกำกับ · มีหมายเหตุใบต่อท้าย · ไม่มีราคา', () => {
    const text = poLineText(po({ supplier: 'ร้านผ้าจำลอง', note: 'ด่วน', lines: [line({ price: 4500 }), line({ id: 2, name: 'ป้ายคอ', qty: 1200, unit: 'ชิ้น' })] }), { product: 'เสื้อยืด', contact: 'แอดมิน', now })
    expect(text).toContain('รหัสคู่ค้า : ร้านผ้าจำลอง')
    expect(text).toContain('วัตถุดิบ 2 : ป้ายคอ\nจำนวน 2 : 1,200 ชิ้น')
    expect(text).toContain('ผู้ติดต่อ : แอดมิน')
    expect(text.endsWith('หมายเหตุ : ด่วน')).toBe(true)
    expect(text).not.toContain('4500')
    expect(text).not.toContain('4,500')
  })
})

it('ราคารวมนับเฉพาะรายการที่ใส่ราคา', () => {
  expect(poTotal(po())).toBeNull()
  expect(poTotal(po({ lines: [line({ price: 100 }), line({ id: 2, price: null }), line({ id: 3, price: 50.5 })] }))).toBe(150.5)
})
