import { describe, expect, it } from 'vitest'
import { productionAfterSample, sampleSpec } from './sampleSpec.ts'

const YES = 'ขึ้นตัวอย่าง (ลูกค้าจ่ายค่าตัวอย่าง)'

describe('จำนวนตัวอย่างจากใบยืนยัน', () => {
  it('ใบเก่าไม่มีช่อง = 1 ชิ้น แยกจากออร์เดอร์', () => {
    expect(sampleSpec({})).toEqual({ qty: 1, inOrder: false, note: '' })
  })
  it('ตัวอย่าง 2 หักจากออร์เดอร์ 100 = ผลิตจริงอีก 98 · แยกจากออร์เดอร์ = 100', () => {
    const s = sampleSpec({ sample: YES, sample_qty: '2', sample_order: 'หักจากออร์เดอร์ (ตัวอย่างที่ผ่านนับเป็นของส่งลูกค้า)', sample_note: ' ไซซ์ M ' })
    expect(s).toEqual({ qty: 2, inOrder: true, note: 'ไซซ์ M' })
    expect(productionAfterSample(100, s)).toBe(98)
    expect(productionAfterSample(100, sampleSpec({ sample_qty: '2', sample_order: 'แยกจากออร์เดอร์ (ไม่นับรวม)' }))).toBe(100)
  })
  it('จำนวนพิมพ์ผิดเป็น 1 · งาน Develop ไม่หัก · ตัวอย่างมากกว่าออร์เดอร์ไม่ติดลบ', () => {
    expect(sampleSpec({ sample_qty: '2.5' }).qty).toBe(1)
    expect(sampleSpec({ sample_qty: '0' }).qty).toBe(1)
    expect(sampleSpec({ sample: YES, sample_order: 'หักจากออร์เดอร์' }, true).inOrder).toBe(false)
    expect(sampleSpec({ sample: 'ไม่ขึ้นตัวอย่าง', sample_order: 'หักจากออร์เดอร์' }).inOrder).toBe(false)
    expect(productionAfterSample(3, { qty: 5, inOrder: true, note: '' })).toBe(0)
  })
})
