import { describe, expect, it } from 'vitest'
import { ditherPicture, LARGE_STICKER, layoutSticker, PX_PER_MM, STICKER, stickerFileName, wrapText, type Measure } from './sticker'
import { PACK_KIND_MAX } from './boxes'

const measure: Measure = (text, px) => Array.from(text.replace(/[\u0E31\u0E34-\u0E3A\u0E47-\u0E4E]/g, '')).length * px * 0.62
const base = { no: 'SC889301', customer: 'ลูกค้าจำลอง', jobName: 'เสื้อทีม', qty: '35 ตัว', due: 'ส่ง 25 ธ.ค. 69', claim: false, stations: ['ตัด', 'เย็บ', 'QC + Packing'] }

describe('สติกเกอร์ 50 × 70 มม.', () => {
  it('รูปมีสัดส่วน 50:70 และ QR ลงจุดพอดีที่ 203 dpi (8 จุดต่อ มม.)', () => {
    expect([STICKER.width / PX_PER_MM, STICKER.height / PX_PER_MM]).toEqual([50, 70])
    expect(STICKER.qr.size / 45 / (PX_PER_MM / 8)).toBe(5)
    expect(STICKER.qr.y + STICKER.qr.size).toBeLessThanOrEqual(STICKER.height)
  })

  it('ข้อมูลยาวสุดไม่ล้นขอบและไม่ทับกัน', () => {
    const { texts } = layoutSticker({ ...base, no: 'SC691138-0002-0004-9', customer: 'บริษัทลูกค้าจำลอง'.repeat(6), jobName: 'เสื้อโปโลพนักงาน'.repeat(4), qty: '16,080 ชิ้น', due: 'ส่ง 30 พ.ย. 69', claim: true, stations: Array.from({ length: 10 }, () => 'QC + Packing') }, measure)
    for (const t of texts) {
      expect(t.x + measure(t.text, t.px, t.weight)).toBeLessThanOrEqual(STICKER.width - 24)
      expect(t.y + t.px * 0.25).toBeLessThanOrEqual(STICKER.height)
    }
    const columns = [texts.filter(t => t.x < 600), texts.filter(t => t.x === 690)]
    expect(columns.map(c => c.length)).toEqual([7, 10])
    for (const column of columns) for (let i = 1; i < column.length; i++) expect(column[i].y - column[i].px * 0.75).toBeGreaterThanOrEqual(column[i - 1].y)
  })

  it('ชื่อลูกค้ากับชื่องานเว้นบรรทัดพอให้สระบนไม่ชนกัน', () => {
    const { texts } = layoutSticker({ ...base, customer: 'บริษัทลูกค้าจำลอง'.repeat(6), jobName: 'เสื้อคอปกเสื้อเจอร์ซีย์'.repeat(4) }, measure)
    const names = texts.slice(1, 5)
    for (let i = 1; i < names.length; i++) expect(names[i].y - names[i - 1].y).toBeGreaterThanOrEqual(names[i].px * 1.4)
    expect(texts[5].y - texts[5].px - names[3].y).toBeGreaterThanOrEqual(names[3].px * 0.3)
  })

  it('ตัดบรรทัดที่คำ และจบด้วย … เมื่อยาวเกิน', () => {
    expect(wrapText('AB CD', 2, l => l.length <= 3)).toEqual(['AB', 'CD'])
    expect(wrapText('AB CD EF GH', 2, l => l.length <= 5)).toEqual(['AB CD', 'EF GH'])
    expect(wrapText('AB CD EF GH IJ', 2, l => l.length <= 5)).toEqual(['AB CD', 'EF G…'])
    expect(wrapText('', 2, () => true)).toEqual([])
    expect(wrapText('ABCDEFGH', 1, l => l.length <= 4)).toEqual(['ABC…'])
  })

  it('ป้ายงานเคลมขึ้นเฉพาะงานเคลม', () => {
    expect(layoutSticker(base, measure).texts.map(t => t.text)).not.toContain('งานเคลม')
    expect(layoutSticker({ ...base, claim: true }, measure).texts.map(t => t.text)).toContain('งานเคลม')
  })

  it('ชื่อไฟล์ใช้ได้ทุกเครื่อง', () => {
    expect(stickerFileName('SC691138 -002/01')).toBe('SC691138--002-01-50x70.png')
  })
})

describe('สติกเกอร์ 95 × 145 มม.', () => {
  const longest = { ...base, no: 'SC691138-0002-0004-9', customer: 'บริษัทลูกค้าจำลอง'.repeat(9), jobName: 'เสื้อโปโลพนักงาน'.repeat(9), qty: '16,080 ชิ้น', due: 'ส่ง 30 พ.ย. 69', claim: true, stations: Array.from({ length: 10 }, () => 'QC + Packing') }

  it('รูปมีสัดส่วน 95:145 และช่อง QR ลงจุดพอดีที่ 203 dpi', () => {
    expect([LARGE_STICKER.width / PX_PER_MM, LARGE_STICKER.height / PX_PER_MM]).toEqual([95, 145])
    expect(LARGE_STICKER.qr.size / 45 / (PX_PER_MM / 8)).toBe(8)
    expect(LARGE_STICKER.qr.y + LARGE_STICKER.qr.size).toBeLessThanOrEqual(LARGE_STICKER.height)
  })

  it.each([true, false])('ข้อมูลยาวสุดไม่ล้นขอบ ไม่ทับกัน และไม่ทับรูปม็อคอัพ (มีรูป: %s)', mockup => {
    const { texts } = layoutSticker({ ...longest, mockup }, measure, LARGE_STICKER)
    const main = texts.filter(t => t.x < 1000 && !t.white), steps = texts.filter(t => t.x >= 1000)
    expect([main.length, steps.length]).toEqual([7, 10])
    for (const t of texts) expect(t.x + measure(t.text, t.px, t.weight)).toBeLessThanOrEqual(LARGE_STICKER.edge.right)
    for (const column of [main, steps]) for (let i = 1; i < column.length; i++) expect(column[i].y - column[i].px * 0.75).toBeGreaterThanOrEqual(column[i - 1].y)
    if (mockup) {
      for (const t of main.slice(5)) expect(t.x + measure(t.text, t.px, t.weight)).toBeLessThan(LARGE_STICKER.mockup.x)
      expect(main[4].y + main[4].px * 0.4).toBeLessThanOrEqual(LARGE_STICKER.mockup.y)
    }
    expect(main[6].y + main[6].px * 0.3).toBeLessThanOrEqual(LARGE_STICKER.claim.y)
  })
})

describe('รูปม็อคอัพสำหรับเครื่องขาวดำ', () => {
  const flat = (r: number, g: number, b: number) => new Uint8ClampedArray(Array.from({ length: 40 * 40 }, () => [r, g, b, 255]).flat())
  const ink = (r: number, g: number, b: number) => ditherPicture(flat(r, g, b), 40, 40).reduce((n, v) => n + v, 0) / 1600

  it('ขาวและพื้นเทาอ่อนไม่มีจุด ดำสนิทดำเต็ม', () => {
    expect([ink(255, 255, 255), ink(243, 244, 246), ink(0, 0, 0)]).toEqual([0, 0, 1])
  })

  it('สีเข้มเป็นลายจุด ไม่ดำทึบ และสีเข้มกว่ามีจุดมากกว่า', () => {
    const [navy, green, grey] = [ink(20, 30, 80), ink(22, 101, 52), ink(170, 170, 170)]
    expect(navy).toBeLessThan(0.85)
    expect(green).toBeLessThan(navy)
    expect(grey).toBeLessThan(green)
    expect(grey).toBeGreaterThan(0.1)
  })
})

describe('สติกเกอร์ของแต่ละกล่อง', () => {
  const box = { kind: 'กล่อง', no: 12, of: 50, total: 'ทั้งงาน 16,080 ชิ้น' }
  const longest = { ...base, no: 'SC691138-0002-0004-9', customer: 'บริษัทลูกค้าจำลอง'.repeat(9), jobName: 'เสื้อโปโลพนักงาน'.repeat(9), qty: '1,000 ชิ้น', due: 'ส่ง 30 พ.ย. 69', claim: true, box }

  it.each([['เล็ก', STICKER, false], ['ใหญ่ ไม่มีรูป', LARGE_STICKER, false], ['ใหญ่ มีรูป', LARGE_STICKER, true]] as const)('%s: เลขกล่อง จำนวนในกล่อง และจำนวนทั้งงานไม่ทับกัน', (_, spec, mockup) => {
    const { texts, boxes } = layoutSticker({ ...longest, mockup }, measure, spec)
    const badge = texts.find(t => t.text === 'กล่อง 12/50')
    expect(badge?.white).toBe(true)
    const number = texts[0]
    expect(number.x + measure(number.text, number.px, 700)).toBeLessThanOrEqual(spec.boxed.badge.x)
    for (const b of boxes) expect(b.x + b.width).toBeLessThanOrEqual(spec.edge.right)
    const main = texts.filter(t => t.x === spec.edge.left && !t.white)
    expect(main.slice(-3).map(t => t.text)).toEqual(['1,000 ชิ้น', 'ทั้งงาน 16,080 ชิ้น', 'ส่ง 30 พ.ย. 69'])
    for (let i = 1; i < main.length; i++) expect(main[i].y - main[i].px * 0.75).toBeGreaterThanOrEqual(main[i - 1].y)
    if (mockup) for (const t of main.slice(-3)) expect(t.x + measure(t.text, t.px, 700)).toBeLessThan(LARGE_STICKER.mockup.x)
  })

  it('งานกล่องเดียวไม่มีป้ายกล่อง และชื่อไฟล์แยกตามกล่อง', () => {
    expect(layoutSticker(base, measure).texts.some(t => t.text.includes('กล่อง'))).toBe(false)
    expect(stickerFileName('SC1', 2)).toBe('SC1-pack2-50x70.png')
  })

  it.each([['เล็ก', STICKER], ['ใหญ่', LARGE_STICKER]] as const)('%s: ป้ายใช้คำที่ระบุเอง คำยาวสุดไม่ล้นป้าย', (_, spec) => {
    for (const kind of ['ถุง', 'กระสอบ', 'ม'.repeat(PACK_KIND_MAX)]) {
      const badge = layoutSticker({ ...longest, box: { ...box, kind } }, measure, spec).texts.find(t => t.text === `${kind} 12/50`)
      if (!badge) throw new Error('ไม่มีป้าย ' + kind)
      expect(badge.x + measure(badge.text, badge.px, 700)).toBeLessThanOrEqual(spec.boxed.badge.x + spec.boxed.badge.width - spec.boxed.badge.pad)
    }
  })
})
