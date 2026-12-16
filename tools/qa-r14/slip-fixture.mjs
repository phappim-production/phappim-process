// สลิปกรุงไทยจำลอง วาดในเบราว์เซอร์ · ชื่อและเลขทั้งหมดแต่งขึ้น ห้ามใช้สลิปจริงในโปรเจกต์นี้ (repo เป็นสาธารณะ)
import { writeFileSync } from 'node:fs'
import { qrMatrix } from '../../app/src/pages/job-label/qr.ts'

function crc16(text) {
  let crc = 0xffff
  for (const ch of text) {
    crc ^= ch.charCodeAt(0) << 8
    for (let bit = 0; bit < 8; bit++) crc = (crc & 0x8000 ? (crc << 1) ^ 0x1021 : crc << 1) & 0xffff
  }
  return crc.toString(16).toUpperCase().padStart(4, '0')
}
const tag = (id, value) => id + String(value.length).padStart(2, '0') + value
export function slipPayload(bank, ref) {
  const body = tag('00', tag('00', '000001') + tag('01', bank) + tag('02', ref)) + tag('51', 'TH') + '9104'
  return body + crc16(body)
}

const MONTHS = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.']
export const slipDay = iso => { const [y, m, d] = iso.split('-').map(Number); return `${d} ${MONTHS[m - 1]} ${y + 543} - 08:47` }

export async function drawSlip(t, file, { bank = '006', ref, amount, date, payer = 'นายทดสอบ ก***', payee = 'ABC Trading', payload }) {
  const qr = payload === null ? null : qrMatrix(payload ?? slipPayload(bank, ref)).map(row => [...row].map(Boolean))
  const url = await t.ev(s => {
    const c = Object.assign(document.createElement('canvas'), { width: 984, height: 1426 })
    const g = c.getContext('2d')
    g.fillStyle = '#fff'; g.fillRect(0, 0, 984, 1426)
    g.fillStyle = '#1aa7e8'; g.fillRect(0, 0, 984, 230)
    const text = (value, x, y, size, { bold = false, color = '#000', right = false } = {}) => {
      g.font = `${bold ? 'bold ' : ''}${size}px "Leelawadee UI", "Noto Sans Thai", Tahoma, sans-serif`
      g.fillStyle = color; g.textAlign = right ? 'right' : 'left'; g.fillText(value, x, y)
    }
    text('โอนเงินสำเร็จ', 217, 320, 56, { bold: true, color: '#63bf00' })
    text('รหัสอ้างอิง ' + s.ref, 217, 385, 30, { color: '#5b6b77' })
    if (s.qr) {
      const cell = 192 / s.qr.length
      g.fillStyle = '#000'
      s.qr.forEach((row, y) => row.forEach((on, x) => { if (on) g.fillRect(744 + x * cell, 261 + y * cell, cell + 0.4, cell + 0.4) }))
    }
    for (const [label, name, bankName, account, y] of [['จาก', s.payer, 'กรุงไทย', 'XXX-X-XX012-3', 495], ['ไปยัง', s.payee, 'พร้อมเพย์', 'XXX XXX 4567', 808]]) {
      text(label, 217, y, 38, { bold: true, color: '#0aa3e0' })
      text(name, 217, y + 75, 48, { bold: true })
      text(bankName, 217, y + 143, 38)
      text(account, 217, y + 205, 38, { color: '#5b6b77' })
    }
    for (const [label, value, y, bold] of [['จำนวนเงิน', s.amount, 1140, true], ['ค่าธรรมเนียม', '0.00', 1228, false]]) {
      text(label, 49, y, 42, { bold: true }); text(value, 835, y, bold ? 54 : 46, { bold, right: true }); text('บาท', 935, y, 42, { right: true })
    }
    text('วันที่ทำรายการ', 49, 1310, 42, { bold: true }); text(s.date, 935, 1310, 46, { right: true })
    return c.toDataURL('image/jpeg', 0.85)
  }, { ref, amount, date: slipDay(date), payer, payee, qr })
  writeFileSync(file, Buffer.from(url.split(',')[1], 'base64'))
  return file
}
