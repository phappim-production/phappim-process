import { describe, expect, it } from 'vitest'
import { digitsOnly, numericText } from './numericInput'

describe('ช่องตัวเลขแบบข้อความ', () => {
  it('รับแต่ตัวเลข · ตัดเครื่องหมาย จุด ช่องว่าง ตัวอักษร', () => {
    expect(digitsOnly('12')).toBe('12')
    expect(digitsOnly('-2')).toBe('2')
    expect(digitsOnly('1.5')).toBe('15')
    expect(digitsOnly(' 1 0ตัว')).toBe('10')
    expect(digitsOnly('')).toBe('')
  })
  it('เปิดแป้นตัวเลขบนมือถือ แต่ไม่ใช่ type=number', () => {
    expect(numericText).toMatchObject({ type: 'text', inputMode: 'numeric', pattern: '[0-9]*' })
  })
})
