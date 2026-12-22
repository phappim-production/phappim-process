import { describe, expect, it } from 'vitest'
import { nextLookup, type ProfileLookup } from './profileLookup'

const ready: ProfileLookup<string> = { userId: 'a', result: { status: 'ready', profile: 'แอดมิน' } }
const answer = (status: 'unassigned' | 'inactive' | 'error', userId = 'a'): ProfileLookup<string> => ({ userId, result: { status } })

describe('nextLookup', () => {
  it('ตรวจซ้ำไม่สำเร็จ คงสิทธิ์เดิมไว้', () => expect(nextLookup(ready, answer('error'))).toBe(ready))
  it.each(['inactive', 'unassigned'] as const)('%s มีผลทันที', status => expect(nextLookup(ready, answer(status))).toEqual(answer(status)))
  it('ตรวจครั้งแรกไม่สำเร็จ แสดงว่าผิดพลาด', () => expect(nextLookup(null, answer('error'))).toEqual(answer('error')))
  it('ไม่ใช้สิทธิ์ของบัญชีก่อนหน้า', () => expect(nextLookup(ready, answer('error', 'b'))).toEqual(answer('error', 'b')))
  it('ตรวจสำเร็จหลังผิดพลาด ใช้ค่าใหม่', () => expect(nextLookup(answer('error'), ready)).toBe(ready))
})
