import { describe, expect, it } from 'vitest'
import {
  centerLogo, defaultFlatLogo, flatAnnotations, flatFilmSummary, flatWarnings, logoHeight, newPiece, normalizeFlatLogos, normalizePieces,
  piecesFromSpec, seamLines, sectionsMismatch, sectionsOf, setJoins, setSection, type FlatLogo,
} from './flatPiece'
import { readJobSpec } from './placement'

const logo = (patch: Partial<FlatLogo> = {}): FlatLogo => ({ id: 'l1', pieceId: 'pc1', logoId: '', aspect: 2, w: 30, top: 10, left: 10, note: '', ...patch })

describe('ผ้าต่อ', () => {
  it('ไม่ต่อ = ผืนเดียว ไม่มีรอยต่อ', () => {
    const p = newPiece('pc1', 200, 100)
    expect(sectionsOf(p)).toEqual([200])
    expect(seamLines(p)).toEqual([])
  })
  it('ต่อ 3 ตอนด้านข้าง แบ่งความกว้างเท่ากัน', () => {
    const p = setJoins(newPiece('pc1', 300, 100), 3)
    expect(sectionsOf(p)).toEqual([100, 100, 100])
    expect(seamLines(p)).toEqual([100, 200])
  })
  it('ต่อบน-ล่าง แบ่งความสูง', () => {
    const p = { ...setJoins(newPiece('pc1', 100, 240), 2), dir: 'h' as const }
    expect(seamLines(p)).toEqual([120])
  })
  it('แก้ความยาวตอน ตอนสุดท้ายรับส่วนที่เหลือ ผลรวมเท่าผืนเสมอ', () => {
    let p = setJoins(newPiece('pc1', 300, 100), 3)
    p = setSection(p, 0, 140)
    expect(sectionsOf(p)).toEqual([140, 100, 60])
    expect(seamLines(p)).toEqual([140, 240])
    expect(sectionsMismatch(p)).toBe(0)
    expect(setSection(p, 1, 200)).toBe(p)
  })
  it('จำนวนตอนจำกัด 1–10', () => {
    expect(setJoins(newPiece('x'), 0).joins).toBe(1)
    expect(setJoins(newPiece('x'), 99).joins).toBe(10)
  })
})

describe('คำเตือนบนผ้าผืน', () => {
  const piece = { ...setJoins(newPiece('pc1', 200, 100), 2), hem: 2 }
  it('วางกลางตอนแรก ไม่มีคำเตือน', () => {
    expect(flatWarnings(piece, logo({ left: 30, top: 30 }), [], {})).toEqual([])
  })
  it('ทับรอยต่อผ้า (รวมเขตห้ามรีดข้างตะเข็บ)', () => {
    expect(flatWarnings(piece, logo({ left: 85 }), [], {})).toContain('ทับรอยต่อผ้าระหว่างตอน 1–2 (รีดบนตะเข็บ ฟิล์มติดไม่เรียบ)')
    expect(flatWarnings(piece, logo({ left: 101 }), [], {}).some(w => w.startsWith('ทับรอยต่อ'))).toBe(true)
    expect(flatWarnings(piece, logo({ left: 102 }), [], {}).some(w => w.startsWith('ทับรอยต่อ'))).toBe(false)
  })
  it('ทับขอบพับ และเกินผืน', () => {
    expect(flatWarnings(piece, logo({ left: 1 }), [], {})).toContain('ทับขอบพับ (ควรห่างขอบ ≥ 2 ซม.)')
    expect(flatWarnings(piece, logo({ left: 190 }), [], {})).toContain('โลโก้เกินขอบผืน')
  })
  it('ใหญ่กว่าแท่นรีด และโลโก้ทับกันบนผืนเดียวกัน', () => {
    const big = logo({ w: 60, left: 20 })
    expect(flatWarnings(newPiece('pc1', 200, 100), big, [], {})).toContain('ใหญ่กว่าแท่นรีด (38×45 ซม.) ต้องรีดหลายครั้ง')
    const a = logo(), b = logo({ id: 'l2', left: 20 })
    expect(flatWarnings(newPiece('pc1', 200, 100), a, [a, b], {})).toContain('ทับกับโลโก้ 2')
  })
})

describe('วางและสรุปฟิล์ม', () => {
  it('โลโก้ใหม่วางกลางผืน ไม่เกิน 30 ซม. และไม่เกินพื้นที่ในขอบพับ', () => {
    const l = defaultFlatLogo(newPiece('pc1', 50, 20), 'l1', '', 2, {})
    expect(l.w).toBeLessThanOrEqual(25)
    expect(l.left).toBeCloseTo((50 - l.w) / 2, 1)
    expect(l.top).toBeCloseTo((20 - l.w / 2) / 2, 1)
  })
  it('จัดกึ่งกลาง และความสูงตามสัดส่วนโลโก้ที่แนบ', () => {
    const p = newPiece('pc1', 100, 60)
    const logos = { a: { path: 'X/a.png', aspect: 3, name: '', opaque: false } }
    const l = centerLogo(p, centerLogo(p, logo({ logoId: 'a' }), logos, 'x'), logos, 'y')
    expect(logoHeight(l, logos)).toBe(10)
    expect([l.left, l.top]).toEqual([35, 25])
  })
  it('เส้นวัดจากขอบบนยาวเท่าระยะที่แสดง', () => {
    const dim = flatAnnotations(logo({ top: 12 }), {}).find(a => a.t === 'dimV')
    expect(dim && dim.t === 'dimV' ? dim.y2 - dim.y1 : 0).toBe(12)
  })
  it('สรุปฟิล์มคูณจำนวนผืน', () => {
    const p1 = { ...newPiece('pc1', 100, 60), qty: 5 }, p2 = { ...newPiece('pc2', 200, 100), qty: 3 }
    const films = flatFilmSummary([p1, p2], [logo(), logo({ id: 'l2', pieceId: 'pc2' })], {})
    expect(films).toEqual([{ logoId: '', w: 30, h: 15, qty: 8, where: ['โลโก้ 1 (ผืน 1)', 'โลโก้ 2 (ผืน 2)'] }])
  })
})

describe('อ่านจากใบยืนยัน', () => {
  it('ป้ายผ้า: ทุกแถวที่มีกว้าง×สูงเป็นผืน · ขอบพับจากช่องเก็บขอบ · นิ้วแปลงเป็นซม.', () => {
    const part = { items__unit: 'นิ้ว', edge: 'พับริมเย็บ 4 ด้าน', edge_w: '3', items: [
      { name: 'ป้ายหน้าร้าน', w: 40, h: 20, qty: 2 }, { name: 'ไม่มีขนาด', qty: 9 }, null,
    ] }
    expect(piecesFromSpec(part)).toEqual([{ ...newPiece('pc1', 101.6, 50.8, 2, 'ป้ายหน้าร้าน'), hem: 3 }])
  })
  it('สินค้าที่มีรายการขนาดแต่ไม่มีตารางไซซ์ = ผ้าผืน', () => {
    const j = readJobSpec({ product: 'banner', p: { banner: { fabric: 'ผ้าโซลอน', items: [{ w: 300, h: 100, qty: 4 }] } } })
    expect(j.type).toBe('flat')
    expect(j.fabric).toBe('ผ้าโซลอน')
    expect(j.pieces[0]).toMatchObject({ w: 300, h: 100, qty: 4, hem: 2 })
    expect(readJobSpec({ product: 'tshirt', p: { tshirt: { sizes: [{ q: { M: 1 } }] } } }).type).toBe('tee')
  })
  it('ข้อมูลที่บันทึกไว้เสียบางช่อง เติมค่าเริ่มต้น ไม่ทำให้พัง', () => {
    expect(normalizePieces([{ id: 'a', w: -1, joins: 99, dir: 'x', sections: ['5', 'y'] }, 'bad'])).toEqual([
      { id: 'a', name: '', w: 100, h: 60, qty: 0, joins: 10, dir: 'v', sections: [5], hem: 2, seamGap: 1.5 },
    ])
    expect(normalizeFlatLogos([{ id: 'x', w: 10 }, { pieceId: 'pc1', w: 0 }])).toEqual([
      { id: 'fl2', pieceId: 'pc1', logoId: '', aspect: 0, w: 10, top: 0, left: 0, note: '' },
    ])
  })
})

describe('กระเป๋า / ถุง', () => {
  it('ขนาดสำเร็จ (กว้าง × สูง) เป็นหน้ากระเป๋า 1 ผืนต่อแบบ จำนวนตามแบบ', () => {
    const part = { dims_0: '35', dims_1: '40', dims_2: '10', items: [{ name: 'ลายช้าง', color: 'ครีม', qty: 50 }, { name: 'ลายหมู', qty: 0 }, { color: 'ดำ', qty: 20 }] }
    expect(piecesFromSpec(part)).toEqual([
      { ...newPiece('pc1', 35, 40, 50, 'หน้ากระเป๋า ลายช้าง ครีม'), hem: 1.5 },
      { ...newPiece('pc3', 35, 40, 20, 'หน้ากระเป๋า ดำ'), hem: 1.5 },
    ])
  })
  it('ไม่มีขนาด = ไม่เดา', () => {
    expect(piecesFromSpec({ dims_0: '', dims_1: '40', items: [{ qty: 5 }] })).toEqual([])
  })
  it('งานถุงผ้าเปิดเป็นผ้าผืนเอง', () => {
    expect(readJobSpec({ product: 'bag', p: { bag: { dims_0: 30, dims_1: 35, items: [{ qty: 7 }] } } }).type).toBe('flat')
  })
})
