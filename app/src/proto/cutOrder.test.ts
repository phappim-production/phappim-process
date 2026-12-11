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

  it('ใบพิมพ์: ไม่เกิน 7 ชิ้นอยู่หน้าเดียว · เกินนั้นแบ่งหน้าเท่าๆ กัน ไม่มีหน้าที่เหลือแถวเดียว', () => {
    const many = (n: number, sizes: string[]): PatternData => ({
      pieces: Array.from({ length: n }, (_, i) => ({ key: `p${i}`, th: `ชิ้น ${i}`, per: 1, fabric: 'main' as const })),
      sizes: sizes.map(id => ({ id, w: 150, h: 80, shapes: [] })) as PatternData['sizes'],
    })
    const pages = (n: number) => sheetLayout(many(n, ['M']), { M: 1 }).rowPages
    expect(pages(5)).toEqual([[0, 5]])
    expect(pages(7)).toEqual([[0, 7]])
    expect(pages(8)).toEqual([[0, 4], [4, 8]])
    expect(pages(11)).toEqual([[0, 6], [6, 11]])
    expect(sheetLayout(many(5, ['M']), { M: 1 })).toMatchObject({ dense: false, wide: false })
    expect(sheetLayout(many(7, ['M']), { M: 1 }).dense).toBe(true)
  })

  it('ใบพิมพ์: ตัวเลขย่อให้พอดีช่องเสมอ แม้ 14 ไซซ์ × 1,250 ตัว · ไซซ์น้อยไม่ขยายช่องจนกว้างเกิน', () => {
    const ids = ['SS', 'S', 'M', 'L', 'XL', '2XL', '3XL', '4XL', '5XL', '6XL', '7XL', '8XL', '9XL', '10XL']
    const d: PatternData = { pieces: data.pieces, sizes: ids.map(id => ({ id, w: 150, h: 80, shapes: [] })) as PatternData['sizes'] }
    const l = sheetLayout(d, Object.fromEntries(ids.map(id => [id, 1250])))
    const widthMm = (px: number, chars: number) => (px * chars * 0.55) / 3.78 + 2
    expect(l.wide).toBe(true)
    expect(widthMm(l.numPx, 4)).toBeLessThanOrEqual(l.sizeMm)
    expect(widthMm(l.headPx, 4)).toBeLessThanOrEqual(l.sizeMm)
    expect(widthMm(l.totPx, 5)).toBeLessThanOrEqual(l.totMm)
    expect(l.leftMm + 5 + l.pcMm + l.sizeMm * ids.length + l.totMm).toBeCloseTo(279)
    const one = sheetLayout(data, { M: 3 })
    expect(one.sizeMm).toBe(32)
    expect(one.numPx).toBe(30)
  })

  it('ใบพิมพ์: ผ้าชนิดเดียวไม่ต้องเขียนชื่อผ้าซ้ำทุกแถว', () => {
    expect(sheetLayout(data, { M: 1 }).hideFabric).toBe(false)
    expect(sheetLayout({ ...data, pieces: data.pieces.map(p => ({ ...p, fabric: 'main' as const })) }, { M: 1 }).hideFabric).toBe(true)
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
