import { describe, expect, it } from 'vitest'
import {
  annotations, applyToAll, defaultStandard, effective, filmSummary, newPlacement, normalizeStandard, parseSize,
  placementFromSpec, readJobSpec, rectOf, setOverride, setWidth, sizeRow, toSizeId, warnings, IN, type Layout, type Placement,
} from './placement'

const layout = (placements: Placement[], type: Layout['type'] = 'tee'): Layout => ({ type, std: defaultStandard(), logos: {}, placements })
const chest = (aspect = 1.6) => ({ ...newPlacement('leftChest', 'p1'), aspect })

describe('มาตรฐานเริ่มต้น', () => {
  it('ใช้รอบอกและความยาวจากตารางไซซ์ภาพพิมพ์ 142 (นิ้ว → ซม.)', () => {
    const s = defaultStandard()
    expect(sizeRow(s, 'SS')).toMatchObject({ chest: 86.4, length: 62.2 })
    expect(sizeRow(s, 'M')).toMatchObject({ chest: 96.5, length: 66 })
    expect(sizeRow(s, '8XL')).toMatchObject({ chest: 142.2, length: 87.6 })
  })
  it('SS–XL อยู่กลุ่ม A (ลายขนาดเดียว) · 2XL ขึ้นไปกลุ่ม B (ขยาย 15% เลื่อนลง 1.3 ซม.)', () => {
    const s = defaultStandard()
    expect(s.sizes.map(x => x.group).join('')).toBe('AAAAABBBBBBB')
    expect(s.groups.B).toEqual({ scale: 115, drop: 1.3 })
  })
  it('ข้อมูลเสียหรือขาดช่อง เติมค่าเริ่มต้นแทน ไม่ทำให้หน้าพัง', () => {
    const s = normalizeStandard({ sizes: [{ id: 'M', chest: 100, length: -1 }], rules: { chest: { w: 'x', anchor: 'side' } }, groups: { B: { scale: 0 } } })
    expect(sizeRow(s, 'M')).toMatchObject({ chest: 100, length: 66 })
    expect(s.rules.chest).toEqual(defaultStandard().rules.chest)
    expect(s.groups.B.scale).toBe(115)
  })
})

describe('ตำแหน่งตามมาตรฐาน', () => {
  it('อกซ้าย S–XL กว้าง 9 ซม. กึ่งกลางโลโก้ต่ำจากคอ 7 ซม. ห่างเส้นกลาง 9.5 ซม. (หน้างานวัดขอบบน)', () => {
    const p = chest()
    const l = layout([p])
    for (const id of ['SS', 'M', 'XL'] as const) {
      const e = effective(l, p, id)
      expect(e.w).toBe(9)
      expect(e.cx).toBe(9.5)
      expect(e.pos + 9 / 1.6 / 2).toBeCloseTo(7, 1)
    }
  })
  it('2XL ขึ้นไปขยาย 15% และวางต่ำลง 1.3 ซม. แต่ไม่เกินความกว้างสูงสุด', () => {
    const p = { ...newPlacement('fullFront', 'p1'), aspect: 1 }
    const l = layout([p])
    expect(effective(l, p, 'M')).toMatchObject({ w: 28, pos: 7.5 })
    expect(effective(l, p, '3XL')).toMatchObject({ w: 30.5, pos: 8.8 })
  })
  it('ใต้คอหลังและแขนไม่เลื่อนลงตามไซซ์', () => {
    const neck = newPlacement('backNeck', 'a'), sleeve = newPlacement('leftSleeve', 'b')
    const l = layout([neck, sleeve])
    expect(effective(l, neck, '5XL').pos).toBe(2.5)
    expect(effective(l, sleeve, '5XL').pos).toBe(2.5)
  })
  it('โปโล: กลางอกเลื่อนลงใต้สาบกระดุม อกซ้ายลง 2 ซม. และไม่มีคำเตือนทับสาบ', () => {
    const center = { ...newPlacement('centerChest', 'a'), aspect: 2 }, left = chest()
    const tee = layout([center, left]), polo = layout([center, left], 'polo')
    expect(effective(polo, center, 'M').pos).toBeGreaterThan(rectOf(polo, center, 'M').g.PL)
    expect(effective(polo, left, 'M').pos).toBeCloseTo(effective(tee, left, 'M').pos + 2, 1)
    expect(warnings(polo, center, 'M')).not.toContain('ทับสาบกระดุมเสื้อโปโล')
  })
  it('ปรับเองแล้วใช้ค่าที่ปรับ และ "ใช้ระยะนี้ทุกไซซ์" คัดลอกระยะไปทุกไซซ์', () => {
    const l = layout([chest()])
    const p = applyToAll(l, setOverride(chest(), 'M', { pos: 5, cx: 10 }), 'M')
    expect(effective({ ...l, placements: [p] }, p, '8XL')).toMatchObject({ pos: 5, cx: 10, manual: { pos: true, cx: true, w: false } })
  })
  it('แก้ความกว้างในโหมดกลุ่ม เปลี่ยนทั้งกลุ่มเดียวกันเท่านั้น', () => {
    const l = layout([chest()])
    const p = setWidth(l, chest(), 'M', 8)
    expect(effective(l, p, 'XL').w).toBe(8)
    expect(effective(l, p, '2XL').w).toBe(10.4)
  })
})

describe('คำเตือน', () => {
  it('โปโล: โลโก้กลางอกที่ทับสาบกระดุมมีคำเตือน', () => {
    const p = setOverride({ ...newPlacement('centerChest', 'a'), aspect: 2 }, 'M', { pos: 3 })
    expect(warnings(layout([p], 'polo'), p, 'M')).toContain('ทับสาบกระดุมเสื้อโปโล')
  })
  it('อกซ้ายที่ล้ำเส้นกลางอก และสองตำแหน่งทับกัน', () => {
    const a = setOverride(chest(), 'M', { cx: 2 }), b = { ...newPlacement('centerChest', 'b'), aspect: 2 }
    const w = warnings(layout([a, b]), a, 'M')
    expect(w).toContain('ล้ำเส้นกึ่งกลางอก')
    expect(w.some(x => x.startsWith('ทับกับตำแหน่ง 2'))).toBe(true)
  })
  it('ค่ามาตรฐานทุกตำแหน่งบนเสื้อคอกลมไม่มีคำเตือนในทุกไซซ์', () => {
    for (const preset of ['leftChest', 'fullFront', 'backNeck', 'fullBack', 'leftSleeve', 'rightSleeve'] as const) {
      const p = { ...newPlacement(preset, preset), aspect: 1.2 }
      const l = layout([p])
      for (const id of defaultStandard().sizes.map(s => s.id)) expect(warnings(l, p, id), `${preset} ${id}`).toEqual([])
    }
  })
})

describe('อ่านใบยืนยันของงาน', () => {
  const spec = {
    product: 'polo',
    p: { polo: {
      sizes: [{ label: 'สีขาว', q: { S: 5, M: '10', XXL: 2, 'เด็ก M': 3 } }, { label: 'สีดำ', q: { M: 4, '9XL': 1 } }],
      placements__unit: 'นิ้ว',
      placements: {
        'หน้าอกซ้าย': { on: true, tech: 'DTF', size: '3.5 x 2', note: 'โลโก้บริษัท' },
        'เต็มด้านหลัง': { on: true, tech: 'DTF', size: '30x35 ซม.' },
        'ปกเสื้อ': { on: true, tech: 'ปัก' },
        'แขนขวา': { on: false },
      },
    } },
  }
  it('รวมจำนวนทุกแถว แปลง XXL เป็น 2XL และแยกไซซ์ที่ไม่มีในมาตรฐาน', () => {
    const j = readJobSpec(spec)
    expect(j.type).toBe('polo')
    expect(j.qty).toEqual({ S: 5, M: 14, '2XL': 2 })
    expect(j.otherSizes).toEqual([{ name: 'เด็ก M', qty: 3 }, { name: '9XL', qty: 1 }])
  })
  it('ตำแหน่งที่เปิดไว้ในใบยืนยันกลายเป็นจุดวาง ขนาดใช้หน่วยของใบ', () => {
    const j = readJobSpec(spec)
    expect(j.placements.map(p => p.preset)).toEqual(['leftChest', 'fullBack'])
    expect(j.placements[0]).toMatchObject({ widthCm: 8.9, heightCm: 5.1 })
    expect(j.placements[1]).toMatchObject({ widthCm: 30, heightCm: 35 })
    expect(j.skipped).toEqual(['ปกเสื้อ'])
    const p = placementFromSpec(j.placements[0], 'x')
    expect(p).toMatchObject({ mode: 'one', note: 'DTF · โลโก้บริษัท' })
    expect(effective(layout([p]), p, '6XL').w).toBe(8.9)
  })
  it('อ่านขนาดหลายรูปแบบ', () => {
    expect(parseSize('9 × 5', 'ซม.')).toEqual({ w: 9, h: 5 })
    expect(parseSize('3.5" x 2"', 'ซม.')).toEqual({ w: Math.round(3.5 * IN * 10) / 10, h: 5.1 })
    expect(parseSize('90x50 มม.', 'นิ้ว')).toEqual({ w: 9, h: 5 })
    expect(parseSize('', 'ซม.')).toEqual({ w: null, h: null })
    expect(toSizeId(' xxl ')).toBe('2XL')
    expect(toSizeId('Free size')).toBeNull()
  })
  it('ใบที่ไม่ใช่รูปแบบฟอร์มไม่ทำให้พัง', () => {
    expect(readJobSpec(null)).toEqual({ type: 'tee', pieces: [], fabric: '', qty: {}, otherSizes: [], placements: [], skipped: [] })
  })
})

describe('สรุปฟิล์มและเส้นวัด', () => {
  it('รวมจำนวนฟิล์มขนาดเดียวกัน แยกตามขนาด', () => {
    const p = chest()
    const films = filmSummary(layout([p]), { S: 5, M: 10, '3XL': 2 })
    expect(films).toEqual([
      { logoId: '', w: 10.4, h: 6.5, qty: 2, sizes: ['3XL'], where: ['1 อกซ้าย'] },
      { logoId: '', w: 9, h: 5.6, qty: 15, sizes: ['S', 'M'], where: ['1 อกซ้าย'] },
    ])
  })
  it('เส้นวัดระยะจากคอยาวเท่ากับระยะที่แสดง', () => {
    const p = chest(), l = layout([p])
    const dim = annotations(l, p, 'M').find(a => a.t === 'dimV')
    expect(dim && dim.t === 'dimV' ? dim.y2 - dim.y1 : 0).toBeCloseTo(effective(l, p, 'M').pos, 5)
  })
})
