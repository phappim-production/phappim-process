import { describe, expect, it } from 'vitest'
import { cleanQty, cutRows, middleSize, normalizePatternData, qtyFromJob, qtyTotal, sizeRange, sortForJob, usedFabrics, type PatternRow } from './cutOrder'
import type { PatternData } from './patternImport'

const shape = (piece: string) => ({ piece, d: 'M0 0L1 0L1 1Z', box: [0, 0, 1, 1] as [number, number, number, number] })
const data: PatternData = {
  pieces: [
    { key: 'front', th: 'ตัวหน้า', per: 1, fabric: 'main' },
    { key: 'sleeve', th: 'แขน', per: 2, fabric: 'main' },
    { key: 'neck', th: 'ขอบคอ', per: 1, fabric: 'rib' },
  ],
  sizes: ['XL', 'S', 'M', 'L'].map(id => ({ id, w: 150, h: 80, shapes: [shape('front'), shape('sleeve'), shape('neck')] })) as PatternData['sizes'],
}

describe('ใบสั่งตัด', () => {
  it('จำนวนชิ้นต่อไซซ์ = จำนวนตัว × ชิ้นต่อตัว · เรียงไซซ์เล็กไปใหญ่ ไม่เอาไซซ์ที่ไม่ได้สั่ง', () => {
    const rows = cutRows(data, { XL: 5, S: 10 })
    expect(rows.map(r => r.bySize.map(c => `${c.size}:${c.count}`).join(' '))).toEqual(['S:10 XL:5', 'S:20 XL:10', 'S:10 XL:5'])
    expect(rows.map(r => r.total)).toEqual([15, 30, 15])
  })

  it('จำนวนจากใบยืนยัน: ไซซ์ที่แพทเทิร์นไม่มีแยกไว้เตือน', () => {
    expect(qtyFromJob({ S: 10, M: 0, '5XL': 3, L: 4 }, data)).toEqual({ qty: { S: 10, L: 4 }, missing: [{ size: '5XL', qty: 3 }] })
  })

  it('ช่องจำนวน: เก็บเฉพาะจำนวนเต็มบวกของไซซ์ที่แพทเทิร์นมี', () => {
    expect(cleanQty({ S: '12', M: '0', L: '1.5', XL: 'x', '4XL': '9' }, data)).toEqual({ S: 12 })
    expect(qtyTotal({ S: 12, L: 3 })).toBe(15)
  })

  it('ผังหลักหน้าแรกใช้ไซซ์กลางของที่สั่ง', () => {
    expect(middleSize(data, { S: 1, M: 1, L: 1, XL: 1 })?.id).toBe('M')
    expect(middleSize(data, { XL: 2 })?.id).toBe('XL')
    expect(middleSize(data, {})).toBeNull()
  })

  it('แพทเทิร์นของสินค้าเดียวกับงานขึ้นก่อน', () => {
    const row = (name: string, product: string | null): PatternRow => ({ id: name, name, product, source: null, data, version: 1, updatedAt: '' })
    expect(sortForJob([row('ข', null), row('ค', 'polo'), row('ก', 'tshirt')], 'polo').map(p => p.name)).toEqual(['ค', 'ก', 'ข'])
  })

  it('อ่านข้อมูลแพทเทิร์นจากฐานข้อมูลแบบไม่เชื่อรูปแบบ', () => {
    const d = normalizePatternData({ pieces: [{ key: 'a', th: 'ก', per: 2.4, fabric: 'x' }, 'bad'], sizes: [{ id: 'M', shapes: [{ piece: 'a', d: 'M0 0' }, { piece: 'zz', d: 'M0 0' }] }, { id: 'XS' }] })
    expect(d.pieces).toEqual([{ key: 'a', th: 'ก', per: 2, fabric: 'main' }])
    expect(d.sizes).toHaveLength(1)
    expect(d.sizes[0].shapes.map(s => s.piece)).toEqual(['a'])
    expect(normalizePatternData(null)).toEqual({ pieces: [], sizes: [] })
  })

  it('ช่วงไซซ์และผ้าที่ใช้', () => {
    expect(sizeRange(data)).toBe('S – XL')
    expect(usedFabrics(data)).toEqual(['main', 'rib'])
  })
})
