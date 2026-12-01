import { describe, expect, it } from 'vitest'
import { toSavedLayout, toStandardRow } from './placement'
import { defaultStandard } from '../proto/placement'

describe('อ่านแถวมาตรฐานและผังจากฐานข้อมูล', () => {
  it('ยังไม่เคยบันทึกมาตรฐาน (ฉบับ 0 ข้อมูลว่าง) = ใช้ค่าเริ่มต้นและบอกว่ายังไม่บันทึก', () => {
    const row = toStandardRow({ data: {}, version: 0, updated_at: null })
    expect(row.saved).toBe(false)
    expect(row.data).toEqual(defaultStandard())
  })
  it('มาตรฐานที่บันทึกแล้วใช้ค่าที่บันทึก', () => {
    const std = defaultStandard()
    std.sizes[2].chest = 100
    const row = toStandardRow({ data: std, version: 3, updated_at: '2026-12-01T04:00:00Z' })
    expect(row).toMatchObject({ saved: true, version: 3 })
    expect(row.data.sizes[2].chest).toBe(100)
  })
  it('ผังที่บันทึกไว้: ตัดจุดที่ข้อมูลเสีย ไซซ์อ้างอิงผิดกลับเป็น M โลโก้ไม่มี path ไม่ถูกใช้', () => {
    const saved = toSavedLayout({
      version: 2, shirt_type: 'polo', shirt_color: '#1c1c1c', confirmation_rev: 1, updated_at: '2026-12-01T04:00:00Z',
      data: {
        refSize: 'XXL',
        placements: [{ id: 'a', preset: 'leftChest', logoId: 'l1', mode: 'one', ov: { M: { w: 8, pos: 'x' } } }, { preset: 'hood' }, null],
        logos: { l1: { path: 'PL1/abc.png', aspect: 1.5, name: 'logo.png' }, l2: { aspect: 2 } },
        standard: {},
      },
    })
    expect(saved).toMatchObject({ version: 2, type: 'polo', color: '#1c1c1c', refSize: 'M' })
    expect(saved.placements).toHaveLength(1)
    expect(saved.placements[0]).toMatchObject({ preset: 'leftChest', mode: 'one', ov: { M: { w: 8 } } })
    expect(Object.keys(saved.logos)).toEqual(['l1'])
    expect(saved.standard).toEqual(defaultStandard())
  })
})
