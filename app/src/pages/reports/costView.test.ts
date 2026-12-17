import { expect, it } from 'vitest'
import { costHash, costQuery, readClaimPeriod, readCostView, reportTab } from './costView'

it('จำกลุ่มงาน ช่วงวัน และงานที่เปิดไว้ในลิงก์ กลับมาแล้วอยู่ที่เดิม', () => {
  const view = { scope: 'cancelled', days: '90', job: '10000000-0000-4000-8000-000000000001' } as const
  expect(readCostView(costHash(view))).toEqual(view)
  expect(reportTab(costHash(view))).toBe('costs')
})

it('ลิงก์ที่ไม่รู้จักใช้ค่าเริ่มต้น', () => {
  expect(readCostView('#/reports?tab=costs&scope=x&days=999')).toEqual({ scope: 'done', days: '30', job: '' })
  expect(['#/reports', '#/board?tab=costs', '#/reports?tab=x', '#/reports?tab=claims&days=30'].map(reportTab)).toEqual(['production', 'production', 'production', 'claims'])
  expect(['#/reports?tab=claims&days=12m', '#/reports?tab=claims&days=7', '#/reports?tab=claims'].map(readClaimPeriod)).toEqual(['12m', '90', '90'])
})

it('ช่วงวันนับรวมวันนี้ตามเวลาไทย · งานกำลังผลิตไม่มีช่วงวัน', () => {
  const lateEvening = new Date('2026-12-15T18:00:00Z')
  expect(costQuery({ scope: 'done', days: '7' }, lateEvening)).toEqual({ scope: 'done', from: '2026-12-10', to: '2026-12-16' })
  expect(costQuery({ scope: 'active', days: '7' }, lateEvening)).toEqual({ scope: 'active', from: null, to: null })
})
