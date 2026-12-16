import { expect, it } from 'vitest'
import { YEAR_PROBLEM, dayDiff, dueDateWarning, duration, relDay, spaced, stageSteps, stageText, thaiFullDate, wholeCount, yearOutOfRange } from './format'
import type { Job, Phase, RouteCode } from './model'

const date = new Date('2026-11-17T00:00:00+07:00')
const job: Job = {
  id: 'j1', no: 'SC-1', customer: 'ลูกค้าทดสอบ', product: 'เสื้อยืด',
  unit: 'ตัว', qty: 80, due: date, since: date,
  route: 'normal', phase: 'production', station: 'sew',
  sampleRound: 2, materials: { admin: true, qc: false, production: false },
}

it.each([
  [59, '59 นาที'],
  [60, '1 ชม.'],
  [120, '2 ชม.'],
  [125, '2 ชม. 5 นาที'],
  [1440, '1 วัน'],
  [1500, '1 วัน 1 ชม.'],
  [-1, '0 นาที'],
])('แสดง %s นาที เป็น %s', (minutes, expected) => {
  expect(duration(minutes * 60_000)).toBe(expected)
})

it('นับวันปฏิทินเมื่อเวลาห่างกันเพียงนาทีเดียวแต่ข้ามเที่ยงคืน', () => {
  expect(dayDiff(date, new Date('2026-11-16T23:59:00+07:00'))).toBe(1)
  expect(relDay(date, date)).toBe('วันนี้')
  expect(relDay(new Date('2026-11-16T00:00:00+07:00'), date)).toBe('เมื่อวาน')
  expect(relDay(new Date('2026-11-20T00:00:00+07:00'), date)).toBe('20 พ.ย.')
})

const routes: [RouteCode, string[]][] = [
  ['normal', ['พิมพ์งาน', 'รีดงาน', 'ตัดงาน', 'เย็บงาน', 'QC + Packing']],
  ['dtf', ['ตัดงาน', 'รีดฟิล์ม', 'เย็บงาน', 'QC + Packing']],
  ['dtg', ['ตัดงาน', 'รีดฟิล์ม', 'เย็บงาน', 'QC + Packing']],
  ['screen', ['ตัดงาน', 'รีดฟิล์ม', 'เย็บงาน', 'QC + Packing']],
  ['emb', ['ตัดงาน', 'ส่งปัก', 'เย็บงาน', 'QC + Packing']],
  ['print_emb', ['พิมพ์งาน', 'รีดงาน', 'ตัดงาน', 'ส่งปัก', 'เย็บงาน', 'QC + Packing']],
  ['print_dtf', ['พิมพ์งาน', 'รีดงาน', 'ตัดงาน', 'รีดฟิล์ม', 'เย็บงาน', 'QC + Packing']],
  ['dtf_flat', ['ตัดงาน', 'เย็บงาน', 'รีดฟิล์ม', 'QC + Packing']],
  ['print_dtf_flat', ['พิมพ์งาน', 'รีดงาน', 'ตัดงาน', 'เย็บงาน', 'รีดฟิล์ม', 'QC + Packing']],
  ['emb_dtf', ['ตัดงาน', 'ส่งปัก', 'รีดฟิล์ม', 'เย็บงาน', 'QC + Packing']],
  ['emb_dtf_flat', ['ตัดงาน', 'ส่งปัก', 'เย็บงาน', 'รีดฟิล์ม', 'QC + Packing']],
  ['cut_only', ['ตัดงาน', 'QC + Packing']],
  ['plain', ['ตัดงาน', 'เย็บงาน', 'QC + Packing']],
]

it.each(routes)('เส้นทาง %s แสดงขั้นก่อนผลิตและสถานีตามลำดับ', (route, stations) => {
  expect(stageSteps({ ...job, route }).steps).toEqual(['วัตถุดิบ', 'ขึ้นตัวอย่าง', 'ลูกค้ายืนยัน', ...stations])
})

it('งานไม่ขึ้นตัวอย่าง: ไม่มีขั้นตัวอย่าง · ผลิตจริงสถานีแรกต่อจากวัตถุดิบทันที', () => {
  const noSample = { ...job, route: 'cut_only' as const, needsSample: false }
  expect(stageSteps(noSample).steps).toEqual(['วัตถุดิบ', 'ตัดงาน', 'QC + Packing'])
  expect(stageSteps({ ...noSample, phase: 'production' as const, station: 'qc_pack' as const }).current).toBe(2)
})

it('งานเคลมแก้ของเดิม: แสดงแค่สถานีที่แก้กับ QC', () => {
  const claim = { id: 1, no: 'SC1-C1', jobId: 'a', jobNo: 'SC1', sheetId: 'a', decision: 'fix' as const, start: 'sew' as const, symptoms: [], detail: '', finding: '', sizes: '', photos: [] }
  const fix = { ...job, route: 'plain' as const, needsSample: false, claim, phase: 'production' as const, station: 'qc_pack' as const }
  expect(stageSteps(fix)).toEqual({ steps: ['เย็บงาน', 'QC + Packing'], current: 1 })
  expect(stageSteps({ ...fix, claim: { ...claim, decision: 'remake', start: null } }).steps).toEqual(['วัตถุดิบ', 'ตัดงาน', 'เย็บงาน', 'QC + Packing'])
})

const phases: [Phase, number, string][] = [
  ['materials', 0, 'รอผลิต · เช็ควัตถุดิบ'],
  ['sample', 1, 'ขึ้นตัวอย่าง รอบ 2 · เย็บงาน'],
  ['sample_review', 2, 'รอลูกค้ายืนยันตัวอย่าง'],
  ['production', 6, 'เย็บงาน · รอคิว'],
  ['done', 8, 'เสร็จ / รอจัดส่ง'],
]

it.each(phases)('สถานะ %s ไฮไลต์ตำแหน่ง %s และแสดงข้อความตามขั้น', (phase, current, label) => {
  expect(stageSteps({ ...job, phase }).current).toBe(current)
  expect(stageText({ ...job, phase })).toBe(label)
})

it('งานเสร็จที่แอดมินบันทึกส่งแล้วแสดงว่าจัดส่งแล้ว', () => {
  expect(stageText({ ...job, phase: 'done', delivered: { at: new Date('2026-11-21T03:00:00Z'), note: '' } })).toBe('จัดส่งแล้ว')
})

it('ขึ้นตัวอย่างรอบแรกที่ยังไม่มีสถานีแสดงเพียงชื่อขั้น', () => {
  expect(stageText({ ...job, phase: 'sample', sampleRound: 1, station: undefined })).toBe('ขึ้นตัวอย่าง')
})

it('งานผลิตที่ยังไม่มีสถานีไฮไลต์สถานีแรกและใช้ข้อความกลาง', () => {
  const withoutStation = { ...job, station: undefined }

  expect(stageSteps(withoutStation).current).toBe(3)
  expect(stageText(withoutStation)).toBe('กำลังผลิต')
})

it('แสดงสถานะพักงานคู่กับชื่อสถานี', () => {
  expect(stageText({ ...job, status: 'hold' })).toBe('เย็บงาน · ติดปัญหา')
})

it('เว้นวรรครอบชื่ออังกฤษในประโยคไทย · ชื่อไทยล้วนไม่เปลี่ยน', () => {
  expect(`เริ่ม${spaced('QC + Packing')}แล้ว`).toBe('เริ่ม QC + Packing แล้ว')
  expect(`เริ่ม${spaced('รีดฟิล์ม')}แล้ว`).toBe('เริ่มรีดฟิล์มแล้ว')
  expect(`${spaced('QC + Packing').trimStart()}เสร็จ`).toBe('QC + Packing เสร็จ')
  expect(`กำลังทำ${spaced('รีด DTF').trimEnd()}`).toBe('กำลังทำรีด DTF')
})

it('เตือนกำหนดส่งย้อนหลังหรือพิมพ์ปี พ.ศ. ตามวันไทย', () => {
  const lateNight = new Date('2026-11-21T23:30:00+07:00')
  expect(dueDateWarning('2026-11-20', lateNight)).toMatch(/ผ่านมาแล้ว/)
  expect(dueDateWarning('2020-01-01', lateNight)).toMatch(/ผ่านมาแล้ว/)
  expect(dueDateWarning('2026-11-21', lateNight)).toBeNull()
  expect(dueDateWarning('2027-11-21', lateNight)).toBeNull()
  expect(dueDateWarning('2569-11-30', lateNight)).toMatch(/พ\.ศ\./)
  expect(dueDateWarning('', lateNight)).toBeNull()
})

it('ช่องจำนวนรับเฉพาะจำนวนเต็ม ไม่ปัดทศนิยมเงียบๆ', () => {
  expect(wholeCount('12')).toBe(12)
  expect(wholeCount(' 3 ')).toBe(3)
  expect(wholeCount('1.5')).toBeNull()
  expect(wholeCount('1e2')).toBeNull()
  expect(wholeCount('-2')).toBeNull()
  expect(wholeCount('')).toBeNull()
})

it('ปีในช่องวันที่ต้องเป็น ค.ศ. 2000–2399 · พิมพ์ปี พ.ศ. ถูกจับได้', () => {
  expect(yearOutOfRange('2569-11-30')).toBe(true)
  expect(yearOutOfRange('1999-12-31')).toBe(true)
  expect(yearOutOfRange('2026-11-30')).toBe(false)
  expect(yearOutOfRange('2399-12-31')).toBe(false)
  expect(yearOutOfRange('')).toBe(false)
  expect(dueDateWarning('2569-11-30', new Date('2026-11-25T10:00:00+07:00'))).toBe(YEAR_PROBLEM)
})

it('วันที่เต็มแสดงปี พ.ศ. ตามเวลาไทย', () => {
  expect(thaiFullDate('2026-11-30')).toBe('30 พ.ย. 2569')
  expect(thaiFullDate('2027-01-04')).toBe('4 ม.ค. 2570')
})
