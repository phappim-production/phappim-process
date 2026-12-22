import type { Job } from '../proto/model'
import type { ClaimJob } from './claims'
import { expect, it } from 'vitest'
import { claimDelivery, deliveryInfo, inColumns, missingRecipient, pickFit, PICKUP, readyToShip, TOTAL_ONLY } from './deliveryNote'

const spec = {
  product: 'tshirt',
  h: { contact: ' คุณทดสอบ ', phone: '0800000000', delivery: 'รถบริษัทไปส่ง', address: '1 ถนนจำลอง\nกรุงเทพฯ', admin: 'แอดมินจำลอง', admin_phone: '0811111111' },
  p: { tshirt: { box_note: 'แยกกล่องตามสี', sizes: [{ label: 'ดำ', q: { M: 20, S: 10 } }, { label: 'ขาว', q: { L: 5 } }] } },
}

it('อ่านผู้รับ ที่อยู่ และรายการไซซ์จากใบยืนยัน', () => {
  const info = deliveryInfo(spec, 35, false)
  expect(info).toMatchObject({ contact: 'คุณทดสอบ', phone: '0800000000', address: '1 ถนนจำลอง\nกรุงเทพฯ', method: 'รถบริษัทไปส่ง', packNote: 'แยกกล่องตามสี' })
  expect(info.items.map(i => [i.name, i.sizes, i.qty])).toEqual([['ดำ', 'S 10 · M 20', 30], ['ขาว', 'L 5', 5]])
})

it('ยอดตามไซซ์ไม่ตรงกับจำนวนของงาน (แบ่งงาน / นับหลังตัด) ไม่แสดงรายการไซซ์', () => {
  expect(deliveryInfo(spec, 20, false).items).toEqual([])
})

it('งานเคลมไม่แสดงรายการไซซ์ของออร์เดอร์เดิม', () => {
  expect(deliveryInfo(spec, 35, true).items).toEqual([])
})

const part = (no: string, qty: number, phase = 'done') => ({ no, qty, phase }) as ClaimJob

it('งานเคลมนับทุกชิ้นที่คืน: ตัวที่แก้ทุกส่วน + ตัวที่ไม่พบปัญหา', () => {
  const claim = { no: 'SC1-C1', decision: 'fix' as const, received: 5, defective: 3 }
  expect(claimDelivery({ ...claim, made: [part('SC1-C1', 3)] })).toMatchObject({ no: 'SC1-C1', qty: 5, fine: 2, waiting: [] })
  expect(claimDelivery({ ...claim, made: [part('SC1-C1', 2), part('SC1-C1-2', 1)] })).toMatchObject({ qty: 5, fine: 2, parts: ['SC1-C1', 'SC1-C1-2'], waiting: [] })
  expect(claimDelivery({ ...claim, made: [part('SC1-C1', 2)] })).toMatchObject({ qty: 4, fine: 2 })
})

it('งานเคลมที่ลูกค้าไม่ส่งของมา นับเฉพาะตัวที่ผลิตใหม่', () => {
  expect(claimDelivery({ no: 'SC1-C1', decision: 'remake', received: 0, defective: 3, made: [part('SC1-C1', 3)] })).toMatchObject({ qty: 3, fine: 0 })
})

it('งานเคลมที่แบ่งแล้วยังเสร็จไม่ครบ บอกใบที่รอ', () => {
  expect(claimDelivery({ no: 'SC1-C1', decision: 'fix', received: 3, defective: 3, made: [part('SC1-C1', 2), part('SC1-C1-2', 1, 'production')] }).waiting).toEqual(['SC1-C1-2'])
})

it('งานที่ไม่มีใบจากฟอร์มได้ช่องว่างทุกช่อง', () => {
  for (const empty of [null, {}, { h: 'x', p: [] }]) {
    expect(deliveryInfo(empty, 10, false)).toMatchObject({ contact: '', phone: '', address: '', method: '', items: [] })
  }
})

it('ช่องที่กดไม่ใช้กับงานนี้ถือว่าว่าง', () => {
  expect(deliveryInfo({ ...spec, h: { ...spec.h, contact__na: true } }, 35, false).contact).toBe('')
})

it('บอกข้อมูลผู้รับที่ขาด · ลูกค้ารับเองไม่ต้องมีที่อยู่', () => {
  const none = { contact: '', phone: ' ', address: '' }
  expect(missingRecipient(none, 'รถบริษัทไปส่ง')).toEqual(['ผู้ติดต่อ', 'เบอร์โทร', 'ที่อยู่จัดส่ง'])
  expect(missingRecipient(none, '')).toContain('ที่อยู่จัดส่ง')
  expect(missingRecipient(none, PICKUP)).toEqual(['ผู้ติดต่อ', 'เบอร์โทร'])
  expect(missingRecipient({ contact: 'ก', phone: '1', address: 'ข' }, '')).toEqual([])
})

it('ไซซ์เรียงจากเล็กไปใหญ่แม้ฐานข้อมูลคืน key สลับลำดับ', () => {
  const q = { L: 1, '2XL': 1, 'เด็ก M': 1, S: 1, 'เด็ก S': 1, '10': 1, '8': 1 }
  expect(deliveryInfo({ product: 'x', p: { x: { sizes: [{ label: '', q }] } } }, 7, false).items[0].sizes)
    .toBe('S 1 · L 1 · 2XL 1 · 8 1 · 10 1 · เด็ก S 1 · เด็ก M 1')
})

it('เลือกขนาดใหญ่สุดที่ลงหน้าเดียว · ไม่ลงเลยเหลือยอดรวม', () => {
  expect(pickFit([900, 700, 500], 1000)).toBe(0)
  expect(pickFit([1200, 900, 500], 1000)).toBe(1)
  expect(pickFit([1200, 1100], 1000)).toBe(TOTAL_ONLY)
})

it('แบ่งคอลัมน์แล้วรายการครบและเรียงต่อกัน', () => {
  expect(inColumns([1, 2, 3, 4, 5], 2)).toEqual([[1, 2, 3], [4, 5]])
  expect(inColumns([1, 2, 3, 4], 3).flat()).toEqual([1, 2, 3, 4])
  expect(inColumns([1], 3)).toEqual([[1]])
})

it('พร้อมส่ง: เฉพาะงานเสร็จที่ยังไม่ส่ง ไม่รวมงานจากใบ R&D · เสร็จล่าสุดขึ้นก่อน', () => {
  const job = (id: string, more: Partial<Job>) => ({ id, phase: 'done', doneAt: new Date('2026-12-20T03:00:00Z'), ...more }) as Job
  const list = [
    job('เก่า', {}), job('ใหม่', { doneAt: new Date('2026-12-21T03:00:00Z') }), job('เคลม', { doneAt: new Date('2026-12-19T03:00:00Z'), claim: {} as Job['claim'] }),
    job('ส่งแล้ว', { delivered: { at: new Date() } as Job['delivered'] }), job('R&D', { developOrderId: 1 }), job('ผลิต', { phase: 'production' }),
  ]
  expect(readyToShip(list).map(j => j.id)).toEqual(['ใหม่', 'เก่า', 'เคลม'])
})

it('กรอกขีดหรือ "ไม่มี" แทนข้อมูล นับว่าขาด ต้องเตือนก่อนพิมพ์', () => {
  const info = deliveryInfo({ h: { contact: '-', phone: ' - ', address: 'ไม่มี', delivery: 'รถบริษัทไปส่ง' } }, 1, false)
  expect([info.contact, info.phone, info.address]).toEqual(['', '', ''])
  expect(missingRecipient(info, info.method)).toEqual(['ผู้ติดต่อ', 'เบอร์โทร', 'ที่อยู่จัดส่ง'])
  expect(deliveryInfo({ h: { contact: 'ไม่มีเสียง', phone: '02-000-0000' } }, 1, false)).toMatchObject({ contact: 'ไม่มีเสียง', phone: '02-000-0000' })
})
