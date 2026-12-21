import { describe, expect, it } from 'vitest'
import { boxCount, MAX_BOXES, splitBoxes } from './boxes'

describe('แบ่งจำนวนลงกล่อง', () => {
  it('แบ่งเท่ากัน เศษอยู่กล่องแรกๆ และรวมเท่าจำนวนงานเสมอ', () => {
    expect(splitBoxes(50, 3)).toEqual([17, 17, 16])
    expect(splitBoxes(60, 3)).toEqual([20, 20, 20])
    for (const n of [1, 7, 50]) expect(splitBoxes(16080, n).reduce((a, b) => a + b, 0)).toBe(16080)
  })

  it('งานน้อยกว่าจำนวนกล่องได้กล่องว่าง ไม่ติดลบ', () => {
    expect(splitBoxes(2, 3)).toEqual([1, 1, 0])
  })

  it('จำนวนกล่องรับ 1 ถึงจำนวนสูงสุดเท่านั้น', () => {
    expect(['1', '12', String(MAX_BOXES)].map(boxCount)).toEqual([1, 12, MAX_BOXES])
    expect(['', '0', String(MAX_BOXES + 1), '999'].map(boxCount)).toEqual([null, null, null, null])
  })
})
