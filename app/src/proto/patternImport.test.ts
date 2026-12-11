import { describe, expect, it } from 'vitest'
import { boardFromOps, buildPatternData, defaultSizes, guessPieces, guessSizes, MAX_SHAPE_PATH, pageLabel, patternIssues, teeAssign, type Board, type PdfOpCodes, type Shape } from './patternImport'

const OPS: PdfOpCodes = {
  save: 10, restore: 11, transform: 12, constructPath: 91, paintFormXObjectBegin: 74, paintFormXObjectEnd: 75,
  stroke: 20, closeStroke: 21, fillStroke: 24, eoFillStroke: 25, closeFillStroke: 26, closeEOFillStroke: 27,
}
const CM = 72 / 2.54
const rect = (x: number, y: number, w: number, h: number) => new Float32Array([0, x, y, 1, x + w, y, 1, x + w, y + h, 1, x, y + h, 4])

describe('อ่านเส้นชิ้นจากไฟล์ .ai (PDF)', () => {
  it('แปลงพิกัด PDF (pt แกน y ขึ้น) เป็นซม. แกน y ลง และคิดตามการเลื่อนตำแหน่ง', () => {
    const view: [number, number, number, number] = [0, 0, 150 * CM, 100 * CM]
    const b = boardFromOps(
      [OPS.save, OPS.transform, OPS.constructPath, OPS.restore],
      [null, [1, 0, 0, 1, 10 * CM, 20 * CM], [OPS.stroke, [rect(0, 0, 30 * CM, 40 * CM)], null], null],
      OPS, view,
    )
    expect(b.w).toBeCloseTo(150)
    expect(b.h).toBeCloseTo(100)
    expect(b.shapes).toHaveLength(1)
    const s = b.shapes[0]
    expect(s.box.x).toBeCloseTo(10)
    expect(s.box.y).toBeCloseTo(40)
    expect(s.box.w).toBeCloseTo(30)
    expect(s.box.h).toBeCloseTo(40)
    expect(s.area).toBeCloseTo(1200, 0)
    expect(s.d.startsWith('M10 80L40 80')).toBe(true)
  })

  it('ไฟล์ Large Canvas (UserUnit 10) ได้ขนาดจริง ไม่เล็กลง 10 เท่า', () => {
    const view: [number, number, number, number] = [0, 0, 15 * CM, 7 * CM]
    const b = boardFromOps([OPS.constructPath], [[OPS.stroke, [rect(0, 0, 4.6 * CM, 6.7 * CM)], null]], OPS, view, 10)
    expect(b.w).toBeCloseTo(150)
    expect(b.h).toBeCloseTo(70)
    expect(b.shapes[0].box.w).toBeCloseTo(46)
    expect(b.shapes[0].box.h).toBeCloseTo(67)
  })

  it('form XObject ที่ pdf.js ส่ง matrix เป็น Float32Array ยังเลื่อน/ย่อชิ้นถูกที่', () => {
    const view: [number, number, number, number] = [0, 0, 100 * CM, 100 * CM]
    const b = boardFromOps(
      [OPS.paintFormXObjectBegin, OPS.constructPath, OPS.paintFormXObjectEnd, OPS.constructPath],
      [[new Float32Array([2, 0, 0, 2, 5 * CM, 0]), null], [OPS.stroke, [rect(0, 0, 10 * CM, 10 * CM)], null], null,
        [OPS.stroke, [rect(0, 0, 10 * CM, 10 * CM)], null]],
      OPS, view,
    )
    expect(b.shapes.map(s => [Math.round(s.box.x), Math.round(s.box.w)])).toEqual([[5, 20], [0, 10]])
  })

  it('เส้นจุดถี่จาก CAD ตัดจุดที่ห่างไม่ถึง 0.5 มม. · ยังเกินขนาดบอกให้ Simplify', () => {
    const view: [number, number, number, number] = [0, 0, 100 * CM, 100 * CM]
    const dense = [0, 0, 0]
    for (let k = 1; k <= 4000; k++) dense.push(1, (k / 4000) * 20 * CM, 0)
    dense.push(1, 20 * CM, 20 * CM, 1, 0, 20 * CM, 4)
    const b = boardFromOps([OPS.constructPath], [[OPS.stroke, [new Float32Array(dense)], null]], OPS, view)
    expect(b.shapes[0].d.split('L').length).toBeLessThan(450)
    expect(b.shapes[0].box.w).toBeCloseTo(20)
    const zig = [0, 0, 0]
    for (let k = 1; k <= 6000; k++) zig.push(1, (k / 6000) * 90 * CM, (k % 2) * CM)
    zig.push(4)
    const big = boardFromOps([OPS.constructPath], [[OPS.stroke, [new Float32Array(zig)], null]], OPS, view)
    expect(big.shapes[0].d.length).toBeGreaterThan(MAX_SHAPE_PATH)
    const issues = patternIssues([big], ['M'], [{ key: 'a', th: 'ตัวหน้า', per: 1, fabric: 'main' }], [['a']])
    expect(issues).toEqual([expect.stringContaining('ไซซ์ M ตัวหน้า: เส้นมีจุดถี่เกินไป')])
  })

  it('ไม่นับตัวหนังสือแบบระบายทึบ เส้นตัดขอบ (clip) และจุดเล็ก', () => {
    const view: [number, number, number, number] = [0, 0, 100 * CM, 100 * CM]
    const b = boardFromOps(
      [OPS.constructPath, OPS.constructPath, OPS.constructPath, OPS.constructPath],
      [[22, [rect(0, 0, 10 * CM, 10 * CM)], null], [28, [rect(0, 0, 100 * CM, 100 * CM)], null],
        [OPS.stroke, [rect(0, 0, 0.1 * CM, 0.1 * CM)], null], [OPS.closeStroke, [rect(5 * CM, 5 * CM, 20 * CM, 20 * CM)], null]],
      OPS, view,
    )
    expect(b.shapes).toHaveLength(1)
    expect(b.shapes[0].box.w).toBeCloseTo(20)
  })

  it('เส้นโค้งเก็บเป็นคำสั่ง C ใน path', () => {
    const view: [number, number, number, number] = [0, 0, 100 * CM, 100 * CM]
    const curve = new Float32Array([0, 0, 0, 2, 0, 10 * CM, 10 * CM, 10 * CM, 10 * CM, 0, 1, 0, 0, 4])
    const b = boardFromOps([OPS.constructPath], [[OPS.stroke, [curve], null]], OPS, view)
    expect(b.shapes[0].d).toMatch(/^M0 100C0 90 10 90 10 100L0 100Z$/)
  })
})

const shape = (x: number, y: number, w: number, h: number, area = w * h, cy = y + h / 2, cx = x + w / 2): Shape =>
  ({ d: `M${x} ${y}h${w}v${h}h${-w}Z`, box: { x, y, w, h }, area, cx, cy })
const teeBoard = (flipSleeves = false): Board => ({
  w: 150, h: 80,
  shapes: [
    shape(0, 0, 46, 67, 2900),
    shape(48, 0, 46, 67, 2800),
    shape(97, 3, 40, 22, 600, flipSleeves ? 10 : 16),
    shape(97, 29, 40, 22, 600, flipSleeves ? 36 : 42),
    shape(3, 72, 57, 5),
  ],
})

describe('เดาชื่อชิ้นเสื้อยืด', () => {
  it('ชิ้นยาวบาง = ขอบคอ · ตัวที่พื้นที่น้อยกว่า (คอลึก) = ตัวหน้า · แขนบนก่อน = แขนขวา', () => {
    expect(teeAssign(teeBoard())).toEqual(['back', 'front', 'sleeve_r', 'sleeve_l', 'neck'])
  })
  it('ไม่ใช่ 5 ชิ้น หรือไม่มีชิ้นยาวบาง = ไม่เดาแบบเสื้อยืด', () => {
    expect(teeAssign({ ...teeBoard(), shapes: teeBoard().shapes.slice(0, 4) })).toBeNull()
    expect(teeAssign({ ...teeBoard(), shapes: [...teeBoard().shapes.slice(0, 4), shape(0, 70, 20, 20)] })).toBeNull()
  })
  it('แพทเทิร์นแบบอื่น ตั้งชื่อ ชิ้น 1, 2, … เรียงจากชิ้นใหญ่สุด ให้คนแก้ชื่อเอง', () => {
    const g = guessPieces([{ w: 150, h: 80, shapes: [shape(0, 0, 10, 10), shape(20, 0, 30, 30), shape(60, 0, 20, 20)] }])
    expect(g.pieces.map(p => p.th)).toEqual(['ชิ้น 1', 'ชิ้น 2', 'ชิ้น 3'])
    expect(g.assign[0]).toEqual(['p3', 'p1', 'p2'])
  })
})

describe('ข้อมูลแพทเทิร์นที่ส่งบันทึก', () => {
  it('ไซซ์เริ่มที่ SS ตามลำดับหน้า', () => {
    expect(defaultSizes(3)).toEqual(['SS', 'S', 'M'])
  })
  it('บอกปัญหาก่อนบันทึก: ไซซ์ซ้ำ · ชิ้นไม่ครบ · ชื่อว่าง', () => {
    const boards = [teeBoard(), teeBoard()]
    const g = guessPieces(boards)
    expect(patternIssues(boards, ['M', 'L'], g.pieces, g.assign)).toEqual([])
    expect(patternIssues(boards, ['M', 'M'], g.pieces, g.assign)).toContain('ไซซ์ M ซ้ำกัน')
    expect(patternIssues(boards, ['M', 'L'], g.pieces, [g.assign[0], [null, null, null, null, 'neck']])[0]).toMatch(/^ไซซ์ L ยังไม่มี: ตัวหน้า/)
    expect(patternIssues(boards, ['M', ''], [{ ...g.pieces[0], th: ' ' }, ...g.pieces.slice(1)], g.assign)).toContain('ตั้งชื่อชิ้นที่ 1')
    expect(patternIssues(boards, ['', ''], g.pieces, g.assign)).toContain('เลือกไซซ์อย่างน้อย 1 หน้า')
  })
  it('ข้ามหน้าที่ไม่เลือกไซซ์ · แขนที่วางกลับหัวติดป้ายหมุน', () => {
    const boards = [teeBoard(), teeBoard(true)]
    const g = guessPieces(boards)
    const data = buildPatternData(boards, ['', 'XL'], g.pieces, g.assign)
    expect(data.sizes.map(s => s.id)).toEqual(['XL'])
    expect(data.sizes[0].shapes.filter(s => s.turn).map(s => s.piece).sort()).toEqual(['sleeve_l', 'sleeve_r'])
    expect(data.pieces.find(p => p.key === 'sleeve_l')?.mirror).toBe(true)
  })
})

describe('ไซซ์ของแต่ละหน้า', () => {
  const page = (label?: string, empty = false): Board => ({ w: 150, h: 80, shapes: empty ? [] : [shape(0, 0, 40, 60)], ...(label ? { label } : {}) })

  it('อ่านไซซ์ที่เขียนในหน้า · ตัวพิมพ์เล็กได้ · คำที่ไม่ใช่ไซซ์แต่ซ้ำมากกว่าแพ้คำที่เป็นไซซ์', () => {
    expect(pageLabel(['SS', 'SS', ' ', 'SS'])).toBe('SS')
    expect(pageLabel(['ผ้า', 'ผ้า', 'ผ้า', 'xl'])).toBe('xl')
    expect(pageLabel(['68', '68'])).toBe('68')
    expect(pageLabel([])).toBeUndefined()
    expect(guessSizes([page('7XL'), page('8XL'), page('68')], 'เสื้อฮาวาย แขนสั้น 7XL-อก68.ai')).toEqual(['7XL', '8XL', ''])
    expect(guessSizes([page('s'), page('S'), page('m', true)])).toEqual(['S', '', ''])
  })

  it('ไม่มีไซซ์ในหน้า ใช้ไซซ์แรกในชื่อไฟล์แล้วเรียงต่อ · ไม่มีในชื่อเริ่ม SS', () => {
    expect(guessSizes([page(), page(), page()], 'เสื้อฮาวาย แขนสั้น S-6XL.ai')).toEqual(['S', 'M', 'L'])
    expect(guessSizes([page(), page(), page()], 'เสื้อคอคางหมู แขนสั้น SS-10XL.ai')).toEqual(['SS', 'S', 'M'])
    expect(guessSizes([page(), page(undefined, true), page()], 'โปโล 7XL-8XL.ai')).toEqual(['7XL', '', '8XL'])
    expect(guessSizes([page(), page()], 'แบบใหม่.ai')).toEqual(['SS', 'S'])
  })

  it('ชิ้นคู่ซ้าย-ขวาพื้นที่เท่ากัน ได้ชื่อเดียวกันทุกไซซ์ แม้สลับลำดับหรือวางกลับหัวในไฟล์', () => {
    const left = (x: number, flip = false) => shape(x, 0, 40, 70, 2400, flip ? 32 : 38, flip ? x + 17 : x + 23)
    const right = (x: number) => shape(x, 0, 40, 70, 2400, 38, x + 17)
    const back = shape(100, 0, 50, 70, 3300)
    const a = guessPieces([
      { w: 150, h: 80, shapes: [left(0), right(45), back] },
      { w: 150, h: 80, shapes: [right(0), back, left(50, true)] },
    ])
    expect(a.assign[0][0]).toBe(a.assign[1][2])
    expect(a.assign[0][1]).toBe(a.assign[1][0])
    expect(a.assign[0][2]).toBe(a.assign[1][1])
    const data = buildPatternData([{ w: 150, h: 80, shapes: [left(0), right(45), back] }, { w: 150, h: 80, shapes: [right(0), back, left(50, true)] }], ['M', 'L'], a.pieces, a.assign)
    expect(data.sizes.map(s => s.shapes.filter(x => x.turn).length)).toEqual([0, 1])
    expect(data.sizes[1].shapes.find(x => x.turn)?.piece).toBe(a.assign[0][0])
  })

  it('ชิ้นเล็กกลับหัว ดูจากไซซ์ส่วนใหญ่ · ตัวเสื้อดูจากด้านแคบอยู่บน', () => {
    const body = (flip: boolean) => shape(0, 0, 50, 70, 3300, flip ? 33 : 37)
    const pocket = (flip: boolean) => shape(60, 0, 12, 15, 160, flip ? 8 : 7)
    const boards = [false, false, true].map(flip => ({ w: 150, h: 80, shapes: [body(true), pocket(flip)] }))
    const a = guessPieces(boards)
    const data = buildPatternData(boards, ['M', 'L', 'XL'], a.pieces, a.assign)
    expect(data.sizes.map(s => s.shapes.filter(x => x.turn).map(x => x.piece))).toEqual([['p1'], ['p1'], ['p1', 'p2']])
  })
})
