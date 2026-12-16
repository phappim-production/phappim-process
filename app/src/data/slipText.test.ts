import { describe, expect, it } from 'vitest'
import { cleanName, similarName, slipAmount, slipDate, slipQr, thaiText, voteName } from './slipText'

const TODAY = '2026-12-16'
const vote = (texts: string[], past: string[] = []) => voteName(texts.map(text => ({ text, confidence: 90 })), past)

describe('QR บนสลิป', () => {
  const good = '0038000600000101030060217A00000000000000015102TH9104'
  const crc = (text: string) => { let c = 0xffff; for (const ch of text) { c ^= ch.charCodeAt(0) << 8; for (let b = 0; b < 8; b++) c = (c & 0x8000 ? (c << 1) ^ 0x1021 : c << 1) & 0xffff } return text + c.toString(16).toUpperCase().padStart(4, '0') }
  it('ได้ธนาคารและเลขอ้างอิง', () => expect(slipQr(crc(good))).toEqual({ bank: '006', ref: 'A0000000000000001' }))
  it('รหัสตรวจสอบไม่ตรง = ไม่ใช้', () => expect(slipQr(good + '0000')).toBeNull())
  it('เลขเปลี่ยนหนึ่งตัวแต่รหัสเดิม = ไม่ใช้', () => expect(slipQr(crc(good).replace('0001510', '0002510'))).toBeNull())
  it.each(['', 'https://example.com', '00020101021129370016A000000677010111', '0099ab'])('QR อื่นไม่ใช่สลิป %s', text => expect(slipQr(text)).toBeNull())
  it('QR รับเงินพร้อมเพย์ที่รหัสตรวจสอบถูกก็ไม่ใช่สลิป', () => expect(slipQr(crc('00020101021153037645802TH6304'))).toBeNull())
})

describe('ยอดเงิน', () => {
  it('อ่านตรงกันทุกรอบ', () => expect(slipAmount(['จำนวนเงิน 30.00 บาท', '30.00 ', '30.00 un'])).toEqual({ value: '30', sure: true }))
  it('จุดหายบางรอบยังเป็น 30 ไม่ใช่ 3000', () => expect(slipAmount(['จำนวนเงิน 30 00 บาท', '30.00'])?.value).toBe('30'))
  it.each(['1OO.00', '5O.00', 'l50.00', 'l 50.00', '|50.00', '!50.00', 'l2,345.00', '๑50.00', '50.0O', '1.250.50', '1250.50', '1 250.50', ',345.00', '12 34O.00'])('ตัวเลขเพี้ยนไม่เดา: %s', bad => {
    expect(slipAmount([bad, bad, bad])).toBeNull()
    expect(slipAmount([`จำนวนเงิน ${bad} บาท`, `${bad} บาท`])).toBeNull()
  })
  it('รอบที่เพี้ยนไม่นับ รอบที่เหลือต้องครบ 2', () => {
    expect(slipAmount(['จำนวนเงิน l50.00 บาท', '150.00 un', '150.00 บาท'])?.value).toBe('150')
    expect(slipAmount(['จำนวนเงิน l50.00 บาท', '150.00 un'])).toBeNull()
  })
  it.each([
    ['l50.00', "' 50.00", "' 50.00"], ['15O.00', '15.00', '15.00'], ['l2,345.67', '- 2,345.67', '- 2,345.67'], ['684.24', '684. 24', '634.Z4'], ['150.00', '50.00', '50.00'],
    ['จำนวนเงิน 30.00 บาท จำนวนเงิน 50.00 บาท', '50.00', '50.00'],
  ])('มีรอบที่ขัดกันต้องเว้นว่าง: %s / %s / %s', (...lines) => expect(slipAmount(lines)).toBeNull())
  it('หลักพันและสตางค์', () => expect(slipAmount(['จำนวนเงิน 12,345.67 บาท', '12,345.67'])?.value).toBe('12345.67'))
  it.each([
    ['อ่านได้รอบเดียว', ['30.00', '']], ['สองรอบไม่ตรงกัน', ['30.00', '80.00']], ['หนึ่งในสามรอบไม่ตรง', ['30.00', '30.00', '80.00']],
    ['ไม่มีรอบไหนเห็นจุด', ['30 00', '30 00']], ['จุดหายจนติดกัน', ['3000', '3000']], ['จุลภาคหายหรือเป็นช่องว่าง', ['1 250.00', '1 250.00']],
    ['จุลภาคเป็นจุด', ['1.250.00', '1.250.00']], ['ตัวหน้าหาย', [',250.00', ',250.00']], ['หลักพันไม่มีจุลภาค', ['1250.00', '1250.00']], ['ศูนย์บาท', ['0.00', '0.00']],
    ['ไม่มีเลย', []],
  ])('เว้นว่างเมื่อ%s', (_, lines) => expect(slipAmount(lines)).toBeNull())
})

describe('วันที่', () => {
  const REF = 'A0000000000000001'
  it('วันที่ไทยเป็นปี ค.ศ.', () => expect(slipDate(['วันที่ทำรายการ 6 ธ.ค. 2569 - 08:47', '6 ธ.ค. 2569'], REF, TODAY)).toEqual({ value: '2026-12-06', sure: true }))
  it('ทุกเดือน', () => {
    ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'].forEach((m, i) =>
      expect(slipDate([`1 ${m} 2569`, `1 ${m} 2569`], REF, TODAY)?.value).toBe(`2026-${String(i + 1).padStart(2, '0')}-01`))
  })
  it('เก่ากว่า 4 สัปดาห์ให้ตรวจ เพราะเดือนอาจอ่านผิด', () => expect(slipDate(['3 ม.ค. 2569', '3 ม.ค. 2569'], REF, TODAY)).toEqual({ value: '2026-01-03', sure: false }))
  it.each(['l6 ธ.ค. 2569', '|6 ธ.ค. 2569', 'l 6 ธ.ค. 2569', '๑6 ธ.ค. 2569', '!6 ธ.ค. 2569'])('เลขวันหน้าเพี้ยนไม่เดา: %s', bad => expect(slipDate([bad, bad, `วันที่ทำรายการ ${bad}`], REF, TODAY)).toBeNull())
  it.each([['l6', "'6"], ['l6', ': 6'], ['16', '6'], ['16', '- 6'], ['l6', 'เ 6']])('วันขัดกันต้องเว้นว่าง: %s / %s', (a, b) => expect(slipDate([`${a} ธ.ค. 2569`, `${b} ธ.ค. 2569`, `${b} ธ.ค. 2569`], REF, TODAY)).toBeNull())
  it('รอบที่เดือนอ่านไม่ออกแต่วันกับปีตรง ไม่ถือว่าขัด', () => expect(slipDate(['6 ธ.ค. 2569', '6 ธ.ค. 2569', '6 ร.ค. 2569'], REF, TODAY)?.value).toBe('2026-12-06'))
  it('ตรงกับวันที่ในเลขอ้างอิงเชื่อได้แม้เก่า', () => expect(slipDate(['3 ม.ค. 2569', '3 ม.ค. 2569'], 'C20260103000000000001', TODAY)?.sure).toBe(true))
  it.each([
    ['รอบเดียว', ['6 ธ.ค. 2569'], REF], ['ไม่ตรงกัน', ['6 ธ.ค. 2569', '8 ธ.ค. 2569'], REF], ['อนาคต', ['17 ธ.ค. 2569', '17 ธ.ค. 2569'], REF],
    ['ไม่มีวันนี้ในปฏิทิน', ['31 พ.ย. 2569', '31 พ.ย. 2569'], REF], ['เดือนอ่านไม่ออก', ['6 ร.ค. 2569', '6 ร.ค. 2569'], REF],
    ['ไม่ตรงกับเลขอ้างอิง', ['6 ธ.ค. 2569', '6 ธ.ค. 2569'], 'C20261205000000000001'], ['เก่าเกิน 2 ปี', ['6 ธ.ค. 2566', '6 ธ.ค. 2566'], REF],
  ])('เว้นว่างเมื่อ%s', (_, lines, ref) => expect(slipDate(lines, ref, TODAY)).toBeNull())
})

describe('ชื่อ', () => {
  it('สระอำที่ OCR แยก', () => { expect(thaiText('จํานวน')).toBe('จำนวน'); expect(thaiText('นํ้า')).toBe('น้ำ') })
  it.each(['นายทดสอบ ก***', 'นายทดสอบ ก"***', 'นายทดสอบก”***', 'นายทดสอบ ก* * *', 'นายทดสอบ ก“*”*'])('นามสกุลที่ธนาคารปิด %s', raw => expect(cleanName(raw)).toBe('นายทดสอบ ก***'))
  it('ชื่อเต็มไม่ถูกตัดตัวท้าย', () => expect(cleanName('นาย สมชาย ใจดี |')).toBe('นาย สมชาย ใจดี'))
  it('ชื่ออังกฤษมั่นใจเมื่อตรงกัน 4 จาก 5 รอบ', () => {
    expect(vote(['ABC Trading', 'ABC Trading', 'ABC Trading', 'ABC Trading', 'A8C Trading'])).toEqual({ value: 'ABC Trading', sure: true })
    expect(vote(['ABC Trading', 'ABC Trading', 'ABC Trading', 'A8C Trading', 'A8C Trading'])).toEqual({ value: 'ABC Trading', sure: false })
  })
  it('ชื่อไทยใหม่ให้คนตรวจเสมอแม้อ่านตรงกันทุกรอบ', () => expect(vote(Array(5).fill('สมชาย ใจคี'))).toEqual({ value: 'สมชาย ใจคี', sure: false }))
  it('รวมเสียงของชื่อที่เห็นดอกจันกับไม่เห็น', () => {
    expect(vote(['นายทดสอบก', 'นายทดสอบ ก***', 'นายทดสอบ ข***', 'นายทดสอบ ก***'])?.value).toBe('นายทดสอบ ก***')
    expect(vote(['นายทดสอบก', 'นายทดสอบก', 'นายทดสอบ ก***'], ['นายทดสอบ ก***'])).toEqual({ value: 'นายทดสอบ ก***', sure: true })
  })
  it('รอบใดตรงกับชื่อที่เคยบันทึก ใช้ชื่อนั้น แต่มั่นใจเมื่อเห็นอย่างน้อย 2 รอบ', () => {
    expect(vote(['สมชาย ใจคี', 'สมชาย ใจคี', 'สมชาย ใจดี'], ['สมชาย  ใจดี'])).toEqual({ value: 'สมชาย ใจคี', sure: false })
    expect(vote(['สมชาย ใจคี', 'สมชาย ใจคี', 'สมชาย ใจดี', 'สมชาย ใจดี'], ['สมชาย  ใจดี'])).toEqual({ value: 'สมชาย  ใจดี', sure: false })
    expect(vote(['สมชาย ใจคี', 'สมชาย ใจดี', 'สมชาย ใจดี', 'สมชาย ใจดี'], ['สมชาย  ใจดี'])).toEqual({ value: 'สมชาย  ใจดี', sure: true })
  })
  it('คนละคนที่ชื่อคล้ายกัน ประวัติไม่ชนะเสียงส่วนใหญ่', () => {
    const texts = ['นาย ทดสอบ ถ***', 'นาย ทดสอบ ถ***', 'นาย ทดสอบ ถ***', 'นาย ทดสอบ ก***', 'นาย ทดสอบ ก***']
    expect(vote(texts, ['นาย ทดสอบ ก***'])).toEqual({ value: 'นาย ทดสอบ ถ***', sure: false })
    expect(vote(texts, ['นาย ทดสอบ ก***', 'นาย ทดสอบ ถ***'])).toEqual({ value: 'นาย ทดสอบ ถ***', sure: false })
  })
  it('ชื่ออังกฤษใหม่ที่คล้ายชื่อเดิมให้ตรวจ', () => expect(vote(Array(5).fill('ABC Tradinq'), ['ABC Trading'])).toEqual({ value: 'ABC Tradinq', sure: false }))
  it('จุดเปื้อนท้ายชื่อไม่ทำให้ชื่อเพี้ยน', () => {
    expect(vote(['ABC TRADING', 'ABC TRADING', 'ABC TRADING', 'ABC TRADING', "ABC TRADING'"])).toEqual({ value: 'ABC TRADING', sure: true })
    expect(vote(['ABC TRADING', 'ABC TRADING', 'ABC TRADING', 'ABC TRADING', "ABC TRADING' '"])).toEqual({ value: 'ABC TRADING', sure: false })
    expect(vote(Array(5).fill('ABC TRADING'), ['ABC TRADIN G***', 'ABC TRADING'])).toEqual({ value: 'ABC TRADING', sure: true })
    expect(vote(Array(5).fill('ABC TRADING'), ['ABC TRADIN G***'])).toEqual({ value: 'ABC TRADING', sure: false })
    expect(vote(['สมชาย ทองสุก"'])?.value).toBe('สมชาย ทองสุก')
  })
  it('อ่านไม่ได้ชื่อ', () => { expect(vote([])).toBeNull(); expect(vote(['* * *', '12345'])).toBeNull(); expect(vote(['ก'.repeat(81)])).toBeNull() })
  it('เสนอชื่อเดิมเมื่อสะกดต่างเล็กน้อย', () => {
    expect(similarName('สมชาย ใจคี', ['ร้านผ้า', 'สมชาย ใจดี'])).toBe('สมชาย ใจดี')
    expect(similarName('สมชาย ใจดี', ['สมชาย ใจดี'])).toBeNull()
    expect(similarName('สมชาย ใจดี', ['สมหญิง ใจงาม'])).toBeNull()
  })
})
