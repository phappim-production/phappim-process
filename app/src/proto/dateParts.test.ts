import { describe, expect, it } from 'vitest'
import { dayAllowed, fitDay, joinDate, joinTime, minuteOptions, monthAllowed, splitDate, splitTime, yearOptions } from './dateParts'

describe('ช่องวันที่แบบเลือกวัน · เดือน · ปี', () => {
  it('แยกและรวมเป็น YYYY-MM-DD · ค่าไม่ครบหรือวันไม่มีจริงได้ค่าว่าง', () => {
    expect(splitDate('2026-12-20')).toEqual({ y: '2026', m: '12', d: '20' })
    expect(splitDate('')).toEqual({ y: '', m: '', d: '' })
    expect(splitDate('2026-02-30')).toEqual({ y: '', m: '', d: '' })
    expect(joinDate({ y: '2026', m: '12', d: '20' })).toBe('2026-12-20')
    expect(joinDate({ y: '2026', m: '', d: '20' })).toBe('')
    expect(joinDate({ y: '2027', m: '02', d: '29' })).toBe('')
    expect(joinDate({ y: '2028', m: '02', d: '29' })).toBe('2028-02-29')
  })

  it('เปลี่ยนเดือนแล้ววันเกินสิ้นเดือน เป็นวันสุดท้ายของเดือน', () => {
    expect(fitDay({ y: '2027', m: '02', d: '31' })).toEqual({ y: '2027', m: '02', d: '28' })
    expect(fitDay({ y: '2026', m: '04', d: '30' })).toEqual({ y: '2026', m: '04', d: '30' })
    expect(fitDay({ y: '', m: '02', d: '31' })).toEqual({ y: '', m: '02', d: '31' })
  })

  it('ปีให้เลือก: ปีที่แล้วถึงอีก 2 ปี · ตามช่วงที่กำหนด · รวมปีของค่าเดิมเสมอ', () => {
    expect(yearOptions('', '2026-12-08')).toEqual(['2025', '2026', '2027', '2028'])
    expect(yearOptions('', '2026-12-08', '2026-12-08')).toEqual(['2026', '2027', '2028'])
    expect(yearOptions('', '2026-12-08', undefined, '2026-12-08')).toEqual(['2025', '2026'])
    expect(yearOptions('2020-05-01', '2026-12-08')).toEqual(['2020', '2025', '2026', '2027', '2028'])
  })

  it('เดือน/วันนอกช่วงที่เลือกได้ถูกปิด', () => {
    expect(monthAllowed('2026', '11', '2026-12-08')).toBe(false)
    expect(monthAllowed('2026', '12', '2026-12-08')).toBe(true)
    expect(monthAllowed('2027', '01', undefined, '2026-12-08')).toBe(false)
    expect(dayAllowed('2026', '12', '07', '2026-12-08')).toBe(false)
    expect(dayAllowed('2026', '12', '08', '2026-12-08')).toBe(true)
    expect(dayAllowed('', '12', '01', '2026-12-08')).toBe(true)
  })
})

describe('ช่องเวลาแบบ 24 ชม.', () => {
  it('รวมชั่วโมง + นาที · เลือกแค่ชั่วโมงได้ :00 · ไม่มีชั่วโมง = ว่าง', () => {
    expect(joinTime('14', '30')).toBe('14:30')
    expect(joinTime('00', '')).toBe('00:00')
    expect(joinTime('', '30')).toBe('')
    expect(joinTime('24', '00')).toBe('')
    expect(splitTime('08:45')).toEqual({ h: '08', m: '45' })
    expect(splitTime('2:00 PM')).toEqual({ h: '', m: '' })
  })

  it('นาทีทีละ 5 · ค่าเดิมที่ไม่ลงตัวยังอยู่ในตัวเลือก', () => {
    expect(minuteOptions('')).toHaveLength(12)
    expect(minuteOptions('07')).toContain('07')
    expect(minuteOptions('07').indexOf('07')).toBe(2)
  })
})
