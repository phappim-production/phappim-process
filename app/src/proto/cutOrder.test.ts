import { describe, expect, it } from 'vitest'
import { cleanQty, cutRows, jobSizeQty, middleSize, normalizePatternData, qtyFromJob, qtyTotal, sizeRange, sheetLayout, sortForJob, usedFabrics, type PatternRow } from './cutOrder'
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

  it('ใบพิมพ์: เกิน 5 ชิ้นขึ้นหน้าใหม่และย่อแถว · เกิน 8 ไซซ์ย่อคอลัมน์', () => {
    expect(sheetLayout(5, 6)).toEqual({ rowPages: [[0, 5]], dense: false, wide: false })
    expect(sheetLayout(10, 12)).toEqual({ rowPages: [[0, 5], [5, 10]], dense: true, wide: true })
    expect(sheetLayout(11, 3).rowPages).toEqual([[0, 5], [5, 10], [10, 11]])
  })

  it('จำนวนจากใบยืนยันรวม 9XL / 10XL และไซซ์แปลกที่ตัวอ่านใบยืนยันไม่รู้จัก', () => {
    const job = jobSizeQty({ M: 10, L: 0 }, [{ name: '9xl', qty: 20 }, { name: '10XL ', qty: 5 }, { name: 'รอบอก 60', qty: 3 }])
    expect(job).toEqual({ M: 10, '9XL': 20, '10XL': 5, 'รอบอก 60': 3 })
    const nine: PatternData = { pieces: data.pieces, sizes: [{ ...data.sizes[0], id: '9XL' }, data.sizes[2]] }
    const r = qtyFromJob(job, nine)
    expect(r.qty).toEqual({ '9XL': 20, M: 10 })
    expect(r.missing).toEqual([{ size: '10XL', qty: 5 }, { size: 'รอบอก 60', qty: 3 }])
  })
})
