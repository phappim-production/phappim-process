import { describe, expect, it } from 'vitest'
import { eventLine, visitLines, type EventRow, type Names, type VisitRow } from './history'

const names: Names = { station: c => c, step: (_s, k) => k }
const ev = (payload: Record<string, unknown>): EventRow =>
  ({ id: 1, type: 'machines_released', phase: 'production', station_code: 'sew', payload, by: null, at: '2026-11-19T03:00:00Z' })

describe('ไทม์ไลน์: คืนจักร', () => {
  it('คืนเพราะจักรเสีย = บอกสาเหตุและอาการ (QA รอบ 7 บั๊ก #1)', () => {
    expect(eventLine(ev({ machines: ['SN-013'], reason: 'จักรเสีย', note: 'เข็มหัก' }), names))
      .toEqual({ title: 'คืนจักร', detail: 'SN-013 · จักรเสีย (เข็มหัก)', tone: 'warn' })
  })
  it('ปิดใช้งานโดยไม่มีหมายเหตุ = บอกสาเหตุ', () => {
    expect(eventLine(ev({ machines: ['SN-013'], reason: 'ปิดใช้งาน' }), names).detail).toBe('SN-013 · ปิดใช้งาน')
  })
  it('คืนด้วยปุ่ม − / เย็บเสร็จ = แสดงรหัสอย่างเดียว', () => {
    expect(eventLine(ev({ machines: ['SN-013', 'SN-014'] }), names)).toEqual({ title: 'คืนจักร', detail: 'SN-013, SN-014', tone: 'neutral' })
  })
})

describe('ไทม์ไลน์: รูปม็อคอัพ', () => {
  const pic = (replaced: boolean): EventRow => ({ id: 2, type: 'mockup', phase: 'production', station_code: null, payload: { path: 'a.jpg', replaced }, by: null, at: '2026-11-19T03:00:00Z' })
  it('เพิ่ม / เปลี่ยนรูปเป็นข้อความไทย ไม่ใช่ชื่อชนิดภาษาอังกฤษ', () => {
    expect(eventLine(pic(false), names)).toEqual({ title: 'เพิ่มรูปม็อคอัพ', tone: 'ok' })
    expect(eventLine(pic(true), names).title).toBe('เปลี่ยนรูปม็อคอัพ')
  })
})

describe('ไทม์ไลน์: จัดส่ง', () => {
  const row = (type: string, payload: Record<string, unknown>): EventRow => ({ id: 3, type, phase: 'done', station_code: null, payload, by: null, at: '2026-11-21T03:00:00Z' })
  it('จัดส่งแล้วแสดงเลขพัสดุ · ยกเลิกแสดงเหตุผล', () => {
    expect(eventLine(row('delivered', { note: 'Kerry KEX123' }), names)).toEqual({ title: 'จัดส่งให้ลูกค้าแล้ว', detail: 'Kerry KEX123', tone: 'ok' })
    expect(eventLine(row('delivered', { note: null }), names)).toEqual({ title: 'จัดส่งให้ลูกค้าแล้ว', tone: 'ok' })
    expect(eventLine(row('delivery_undone', { reason: 'กดผิดงาน' }), names)).toEqual({ title: 'ยกเลิกการบันทึกจัดส่ง', detail: 'กดผิดงาน', tone: 'warn' })
  })
})

describe('ไทม์ไลน์: ยกเลิกงาน', () => {
  it('แสดงสถานีที่งานอยู่ตอนยกเลิกและเหตุผล', () => {
    const row: EventRow = { id: 4, type: 'job_cancelled', phase: 'production', station_code: 'cut', payload: { reason: 'ลูกค้ายกเลิกออเดอร์' }, by: null, at: '2026-11-21T03:00:00Z' }
    const line = eventLine(row, names)
    expect(line.tone).toBe('danger')
    expect(line.title).toMatch(/^ยกเลิกงาน \(อยู่ที่.+\)$/)
    expect(line.detail).toBe('ลูกค้ายกเลิกออเดอร์')
  })
})

describe('ไทม์ไลน์: ใช้เลขที่ใบของงานที่ยกเลิกกับใบใหม่', () => {
  it('บอกเลขเดิมและเลขใหม่ของงานที่ยกเลิก', () => {
    const row: EventRow = { id: 6, type: 'confirmation_no_freed', phase: 'cancelled', station_code: null, payload: { from: 'SC690123', to: 'SC690123 (ยกเลิก)' }, by: null, at: '2026-11-26T03:00:00Z' }
    expect(eventLine(row, names).title).toBe('ใช้เลข SC690123 กับใบใหม่ · งานนี้เปลี่ยนเลขเป็น SC690123 (ยกเลิก)')
  })
})

describe('ไทม์ไลน์: แก้ใบยืนยันหลังรับงาน', () => {
  const row = (payload: Record<string, unknown>): EventRow =>
    ({ id: 5, type: 'spec_revised', phase: 'production', station_code: 'print', payload, by: null, at: '2026-11-23T03:00:00Z' })
  it('บอกครั้งที่แก้ จำนวน/กำหนดส่งที่เปลี่ยน และช่องที่แก้', () => {
    expect(eventLine(row({ rev: 2, fields: ['สีเนื้อผ้า', 'ที่อยู่จัดส่ง'], mockup_stale: 0, qty_from: 100, qty_to: 120,
      due_from: '2026-12-20', due_to: '2026-12-20', spare_from: 2, spare_to: 2, renamed: ['ชื่องาน'] }), names, 'ตัว')).toEqual({
      title: 'แก้ใบยืนยัน ครั้งที่ 2 · ผลิตตามสเปกใหม่', tone: 'warn',
      detail: 'จำนวน 100 → 120 ตัว · ชื่องาน · ช่องที่แก้: สีเนื้อผ้า, ที่อยู่จัดส่ง',
    })
  })
  it('เลื่อนกำหนดส่ง = บอกวันเดิมและวันใหม่', () => {
    const line = eventLine(row({ rev: 1, qty_from: 10, qty_to: 10, due_from: '2026-12-20', due_to: '2026-12-25', spare_from: 0, spare_to: 0 }), names)
    expect(line.detail).toMatch(/^กำหนดส่ง .*20.* → .*25/)
  })
  it('ม็อคอัพฉบับอนุมัติยังเป็นค่าเก่า = เตือนในประวัติ', () => {
    expect(eventLine(row({ rev: 1, summary: [], fields: [], mockup_rev: 3, mockup_stale: 2 }), names).detail)
      .toBe('ม็อคอัพกำกับสเปกฉบับ 3 ยังเป็นค่าเก่า 2 จุด')
  })
})

describe('เวลาที่ใช้ต่อสถานี: รออนุมัติชิ้นแรก', () => {
  const visit = (started_at: string, done_at: string | null): VisitRow =>
    ({ station_code: 'print', phase: 'production', visit: 0, started_at, done_at, rework: false })
  const e = (type: string, at: string) => ({ type, at })
  it('หักเวลารออนุมัติชิ้นแรกเหมือนเวลามาตรฐาน · ทับช่วงพักหักครั้งเดียว', () => {
    const [line] = visitLines([visit('2026-11-23T01:00:00Z', '2026-11-23T09:00:00Z')], names, new Date('2026-11-24T00:00:00Z'), [
      e('hold', '2026-11-23T02:00:00Z'), e('resume', '2026-11-23T04:00:00Z'),
      e('first_piece_sent', '2026-11-23T03:00:00Z'), e('first_piece_ok', '2026-11-23T05:00:00Z'),
    ])
    expect(line.pausedMs).toBe(2 * 3_600_000)
    expect(line.waitedMs).toBe(3_600_000)
    expect(line.workedMs).toBe(5 * 3_600_000)
    expect(line.waited).toBe('1 ชม.')
  })
  it('รูปที่ค้างไม่ได้ตัดสินแล้วสถานีจบไปแล้ว ไม่หัก · ยังทำอยู่หักถึงตอนนี้', () => {
    const events = [e('first_piece_sent', '2026-11-23T03:00:00Z')]
    const [done] = visitLines([visit('2026-11-23T01:00:00Z', '2026-11-23T09:00:00Z')], names, new Date('2026-11-24T00:00:00Z'), events)
    expect(done.waitedMs).toBe(0)
    const [doing] = visitLines([visit('2026-11-23T01:00:00Z', null)], names, new Date('2026-11-23T05:00:00Z'), events)
    expect(doing.waitedMs).toBe(2 * 3_600_000)
    expect(doing.workedMs).toBe(2 * 3_600_000)
  })
})

describe('ไทม์ไลน์: เช็ควัตถุดิบก่อนเข้าไลน์', () => {
  const row = (type: string, payload: Record<string, unknown>, phase = 'materials'): EventRow => ({ id: 4, type, phase, station_code: null, payload, by: null, at: '2026-11-26T03:00:00Z' })
  it('ตั้งรายการ = บอกจำนวนและชื่อรายการ', () => {
    expect(eventLine(row('materials_set', { items: ['ผ้า', 'ด้าย'] }), names)).toEqual({ title: 'ตั้งรายการวัตถุดิบ 2 รายการ', detail: 'ผ้า, ด้าย', tone: 'neutral' })
  })
  it('ถ่ายรูป / ลบรูปวัตถุดิบ', () => {
    expect(eventLine(row('material_photos', { added: 3 }), names).title).toBe('ถ่ายรูปวัตถุดิบ 3 รูป')
    expect(eventLine(row('material_photo_removed', { path: 'a/b.jpg' }), names).title).toBe('ลบรูปวัตถุดิบ 1 รูป')
  })
  it('ออกใบสั่งตัด = บอกฉบับ ยอดตัว แพทเทิร์น และหมายเหตุ', () => {
    expect(eventLine(row('cut_order_issued', { seq: 2, total: 1250, pattern: 'เสื้อคอกลม แขนสั้น', note: 'ตัดผ้าดำก่อน' }, 'production'), names))
      .toEqual({ title: 'ออกใบสั่งตัด ฉบับที่ 2 · 1,250 ตัว', detail: 'เสื้อคอกลม แขนสั้น · ตัดผ้าดำก่อน', tone: 'ok' })
  })

  it('ใบจัดซื้อ = เลขใบ รายการ วันของถึง เหตุผล · ได้รับของบอกเลขใบ', () => {
    expect(eventLine(row('po_issued', { doc_no: 'PO-2612-001', items: ['ผ้า', 'ป้ายคอ'] }), names)).toEqual({ title: 'ออกใบจัดซื้อ PO-2612-001', detail: 'ผ้า, ป้ายคอ', tone: 'neutral' })
    expect(eventLine(row('po_ordered', { doc_no: 'PO-2612-001', eta: '2026-12-16T03:00:00Z', supplier: 'ร้านผ้า' }), names))
      .toMatchObject({ title: 'จัดซื้อสั่งของแล้ว PO-2612-001', tone: 'info' })
    expect(eventLine(row('po_eta_changed', { doc_no: 'PO-2612-001', eta: '2026-12-18T03:00:00Z', from: '2026-12-16T03:00:00Z', reason: 'ร้านของหมด' }), names).detail).toContain('ร้านของหมด')
    expect(eventLine(row('po_cancelled', { doc_no: 'PO-2612-001', reason: 'ลูกค้าส่งผ้ามาเอง' }), names)).toEqual({ title: 'ยกเลิกใบจัดซื้อ PO-2612-001', detail: 'ลูกค้าส่งผ้ามาเอง', tone: 'warn' })
    expect(eventLine(row('material_checked', { name: 'ผ้า', po: 'PO-2612-001' }), names)).toEqual({ title: 'ติ๊กวัตถุดิบ: ผ้า', detail: 'ได้รับตามใบจัดซื้อ PO-2612-001', tone: 'ok' })
    expect(eventLine(row('material_checked', { name: 'ผ้า' }), names).detail).toBeUndefined()
    expect(eventLine(row('goods_moved', { to: 'SC1-2', docs: ['SC1'], items: ['ผ้า'] }), names)).toEqual({ title: 'ย้ายของที่สั่งไปงาน SC1-2', detail: 'SC1, ผ้า', tone: 'neutral' })
    expect(eventLine(row('outsource_qty', { vendor: 'บ.A', from: 100, to: 80 }), names)).toEqual({ title: 'จำนวนที่ บ.A เปลี่ยน 100 → 80 ชิ้น · แจ้งบริษัท', tone: 'warn' })
    expect(eventLine(row('goods_moved', { from: 'SC1', docs: [], items: ['ผ้า'] }), names).title).toBe('รับของที่สั่งต่อจากงาน SC1')
  })

  it('ฝ่ายผลิตนัดวัน / เลื่อนวัน = บอกวันใหม่ วันเดิม เหตุผล และแดงเมื่อเลยวันส่ง', () => {
    expect(eventLine(row('plan_set', { start: '2026-12-10', finish: '2026-12-18', late: false }, 'production'), names))
      .toEqual({ title: 'นัดวันผลิต: เริ่ม 10 ธ.ค. · คาดว่าเสร็จ 18 ธ.ค.', detail: undefined, tone: 'ok' })
    expect(eventLine(row('plan_set', { start: '2026-12-10', finish: '2026-12-28', late: true }, 'production'), names))
      .toMatchObject({ detail: 'เลยวันส่งลูกค้า', tone: 'danger' })
    expect(eventLine(row('plan_changed', { start: '2026-12-10', finish: '2026-12-20', from_start: '2026-12-10', from_finish: '2026-12-18', reason: 'จักรเสีย', late: false }, 'production'), names))
      .toEqual({ title: 'เลื่อนวันผลิต: เริ่ม 10 ธ.ค. · คาดว่าเสร็จ 20 ธ.ค.', detail: 'เดิม 10 ธ.ค. – 18 ธ.ค. · จักรเสีย', tone: 'warn' })
  })
  it('แอดมินปล่อยเข้าไลน์ = บอกยอดที่เช็คและที่ไปต่อ · ปล่อยเองตอนรับงาน = ข้อความเดิม', () => {
    expect(eventLine(row('released', { manual: true, materials: 4, photos: 2 }, 'production'), names))
      .toEqual({ title: 'ปล่อยเข้าไลน์การผลิต', detail: 'เช็ควัตถุดิบครบ 4 รายการ · รูป 2 รูป · เข้าผลิตจริงที่สถานีแรก', tone: 'ok' })
    expect(eventLine(row('released', { manual: true, materials: 1, photos: 1 }, 'sample'), names).detail).toMatch(/ไปขึ้นตัวอย่าง$/)
    expect(eventLine(row('released', { manual: true, materials: 3, photos: 0 }, 'production'), names).detail)
      .toBe('เช็ควัตถุดิบครบ 3 รายการ · ไม่มีรูป · เข้าผลิตจริงที่สถานีแรก')
    expect(eventLine(row('released', {}, 'production'), names).title).toBe('เข้าผลิตจริงที่สถานีแรก')
  })
  it('ปล่อยตอนของยังไม่ครบ = บอกจำนวนที่ยังไม่ได้รับ', () => {
    expect(eventLine(row('released', { manual: true, materials: 4, pending: 2, photos: 0 }, 'production'), names).detail)
      .toBe('วัตถุดิบ 4 รายการ · ยังไม่ได้รับ 2 รายการ · เข้าผลิตจริงที่สถานีแรก')
    expect(eventLine(row('released', { manual: true, materials: 4, pending: 0, photos: 0 }, 'production'), names).detail)
      .toBe('เช็ควัตถุดิบครบ 4 รายการ · ไม่มีรูป · เข้าผลิตจริงที่สถานีแรก')
  })
})

it('ไทม์ไลน์: ส่งออกบริษัทภายนอกจากรอผลิต = บอกว่าไม่ต้องเช็ควัตถุดิบ', () => {
  const row: EventRow = { id: 5, type: 'released', phase: 'production', station_code: null, payload: { manual: true, outsource: true, materials: 0, photos: 0 }, by: null, at: '2026-11-26T03:00:00Z' }
  expect(eventLine(row, names)).toEqual({ title: 'ปล่อยเข้าไลน์การผลิต', detail: 'ส่งออกบริษัทภายนอก · ไม่ต้องเช็ควัตถุดิบ', tone: 'ok' })
})

it('ไทม์ไลน์: แนบใบที่ลูกค้าเซ็นเป็นรูป / PDF บอกชนิดไฟล์', () => {
  const row = (path: string, replaced: boolean): EventRow => ({ id: 9, type: 'confirmation_pdf', phase: 'production', station_code: null, payload: { path, replaced }, by: null, at: '2026-11-28T03:00:00Z' })
  expect(eventLine(row('SC1/ab12.jpg', false), names).title).toBe('แนบรูปใบยืนยันที่ลูกค้าเซ็น')
  expect(eventLine(row('SC1/ab12.png', true), names).title).toBe('เปลี่ยนใบยืนยันที่ลูกค้าเซ็นเป็นรูป')
  expect(eventLine(row('SC1/ab12.pdf', false), names).title).toBe('แนบ PDF ใบยืนยันที่ลูกค้าเซ็น')
  expect(eventLine(row('SC1/ab12.pdf', true), names).title).toBe('เปลี่ยน PDF ใบยืนยัน')
})

describe('ไทม์ไลน์: วันที่คาดว่าได้รับวัตถุดิบ', () => {
  const row = (type: string, payload: Record<string, unknown>): EventRow => ({ id: 6, type, phase: 'materials', station_code: null, payload, by: null, at: '2026-11-26T03:00:00Z' })
  it('เพิ่มรายการบอกวันคาดว่าได้รับ หรือมีของแล้ว · เลื่อนวันบอกวันเดิมและวันใหม่', () => {
    expect(eventLine(row('material_added', { name: 'ผ้า', eta: '2026-11-28T07:30:00Z', have: false }), names).detail).toMatch(/^คาดว่าได้รับ 28 พ\.ย\. 14:30 น\.$/)
    expect(eventLine(row('material_added', { name: 'หมึก', eta: null, have: true }), names)).toEqual({ title: 'เพิ่มวัตถุดิบ: หมึก', detail: 'มีของแล้ว', tone: 'neutral' })
    expect(eventLine(row('material_added', { name: 'ถุง', eta: null, have: true, qty: 120, unit: 'ใบ' }), names).detail).toBe('120 ใบ · มีของแล้ว')
    expect(eventLine(row('stock_issued', { item: 'ผ้า · ขาว', qty: 25, unit: 'หลา', auto: true }), names).detail).toBe('25 หลา · ตัดอัตโนมัติตอนปล่อยเข้าไลน์')
    expect(eventLine(row('stock_issued', { item: 'ผ้า · ขาว', qty: 25, unit: 'หลา' }), names).detail).toBe('25 หลา')
    expect(eventLine(row('material_eta', { name: 'ผ้า', eta: '2026-11-30T03:00:00Z', from: '2026-11-28T07:30:00Z' }), names))
      .toEqual({ title: 'เลื่อนวันที่คาดว่าได้รับ: ผ้า', detail: '28 พ.ย. 14:30 น. → 30 พ.ย. 10:00 น.', tone: 'warn' })
    expect(eventLine(row('material_eta', { name: 'ผ้า', eta: '2026-11-30T03:00:00Z', from: null }), names))
      .toEqual({ title: 'ใส่วันที่คาดว่าได้รับ: ผ้า', detail: 'คาดว่าได้รับ 30 พ.ย. 10:00 น.', tone: 'neutral' })
  })
})

describe('ไทม์ไลน์: QC + Packing เสร็จพร้อมหมายเหตุ', () => {
  const done = (payload: Record<string, unknown>): EventRow => ({ id: 9, type: 'station_done', phase: 'production', station_code: 'qc_pack', payload, by: null, at: '2026-11-30T03:00:00Z' })
  it('มีหมายเหตุ = แสดงใต้หัวข้อ', () => {
    expect(eventLine(done({ visit: 1, rework: false, note: 'แพ็ค 2 กล่อง' }), names).detail).toBe('หมายเหตุ: แพ็ค 2 กล่อง')
  })
  it('งานแก้ + หมายเหตุ = บอกทั้งสองอย่าง', () => {
    expect(eventLine(done({ visit: 2, rework: true, note: 'แก้ตะเข็บแล้ว' }), names).detail).toBe('งานแก้ · หมายเหตุ: แก้ตะเข็บแล้ว')
  })
  it('ไม่มีหมายเหตุ = เหมือนเดิม', () => {
    expect(eventLine(done({ visit: 1, rework: false }), names).detail).toBeUndefined()
    expect(eventLine(done({ visit: 2, rework: true }), names).detail).toBe('งานแก้')
  })
})

describe('ไทม์ไลน์: เปลี่ยนเส้นทางผลิต', () => {
  it('บอกเส้นทางเดิม → ใหม่ (ชื่อไทย) · สถานีที่ไปรอ · เหตุผล', () => {
    const e: EventRow = { id: 3, type: 'route_changed', phase: 'production', station_code: 'sew',
      payload: { from: 'dtf', to: 'dtf_flat', from_station: 'dtf_press', reason: 'ผ้าผืนเย็บก่อนแล้วค่อยรีดฟิล์ม' }, by: null, at: '2026-12-03T05:00:00Z' }
    expect(eventLine(e, names)).toEqual({ title: 'เปลี่ยนเส้นทางผลิต', detail: 'DTF → DTF ผ้าผืน · ไปรอที่sew · ผ้าผืนเย็บก่อนแล้วค่อยรีดฟิล์ม', tone: 'warn' })
  })
  it('รหัสเส้นทางที่ไม่รู้จักแสดงรหัสเดิม', () => {
    const e: EventRow = { id: 4, type: 'route_changed', phase: 'production', station_code: null, payload: { from: 'old_x', to: 'dtf' }, by: null, at: '2026-12-03T05:00:00Z' }
    expect(eventLine(e, names).detail).toBe('old_x → DTF')
  })
})

describe('ไทม์ไลน์: เวลาคาดว่าเสร็จของสถานี', () => {
  const eta = (phase: string, payload: Record<string, unknown>): EventRow => ({ id: 12, type: 'station_eta', phase, station_code: 'print', payload, by: null, at: '2026-12-10T03:00:00Z' })
  it('ใส่ครั้งแรก = บอกสถานีและเวลา · เลื่อน = เวลาเดิมและเหตุผล สีส้ม', () => {
    expect(eventLine(eta('production', { visit: 2, finish: '2026-12-10T08:00:00Z', from: null, reason: null }), names))
      .toEqual({ title: 'print คาดว่าเสร็จ 10 ธ.ค. 15:00 น.', detail: undefined, tone: 'info' })
    expect(eventLine(eta('sample', { visit: 2, finish: '2026-12-10T10:00:00Z', from: '2026-12-10T08:00:00Z', reason: 'หมึกหมด' }), names))
      .toEqual({ title: 'เลื่อนเวลา print คาดว่าเสร็จ 10 ธ.ค. 17:00 น. (ตัวอย่าง)', detail: 'เดิม 10 ธ.ค. 15:00 น. · หมึกหมด', tone: 'warn' })
  })
})

describe('ไทม์ไลน์: ตัวอย่างหักจากออร์เดอร์', () => {
  const res = (payload: Record<string, unknown>): EventRow => ({ id: 13, type: 'sample_result', phase: 'sample_review', station_code: null, payload, by: null, at: '2026-12-10T03:00:00Z' })
  it('ผ่าน + หักจากออร์เดอร์ = บอกจำนวนที่นับเป็นผ่าน QC · แยกจากออร์เดอร์ไม่มีรายละเอียด', () => {
    expect(eventLine(res({ round: 1, pass: true, in_order: 2 }), names, 'ตัว').detail).toBe('นับตัวอย่าง 2 ตัว เป็นผ่าน QC (หักจากออร์เดอร์)')
    expect(eventLine(res({ round: 1, pass: true }), names, 'ตัว').detail).toBeUndefined()
  })
})

describe('ไทม์ไลน์: คอมเมนต์ที่สถานี', () => {
  const note = (phase: string, payload: Record<string, unknown>): EventRow => ({ id: 11, type: 'station_note', phase, station_code: 'print', payload, by: null, at: '2026-12-03T04:00:00Z' })
  it('บอกสถานีและข้อความ · สีปกติ (ไม่ใช่พักงาน)', () => {
    expect(eventLine(note('production', { note: 'สีชมพูเพี้ยนเล็กน้อย', visit: 1, status: 'doing' }), names))
      .toEqual({ title: 'คอมเมนต์ที่ print', detail: 'สีชมพูเพี้ยนเล็กน้อย', tone: 'neutral' })
  })
  it('ตอนขึ้นตัวอย่าง บอกว่าเป็นตัวอย่าง', () => {
    expect(eventLine(note('sample', { note: 'ลองผ้าใหม่' }), names).title).toBe('คอมเมนต์ที่ print (ตัวอย่าง)')
  })
})
