import { describe, expect, it } from 'vitest'
import { onePrintAtATime } from './working'

describe('เครื่องพิมพ์ทีละใบ', () => {
  it('ใบที่สองระหว่างใบแรกยังพิมพ์ไม่ถูกส่ง · จบหรือพลาดแล้วพิมพ์ใบต่อไปได้', async () => {
    const sent: string[] = []
    let finish = () => {}
    const first = onePrintAtATime(async () => { sent.push('1'); await new Promise<void>(done => { finish = done }) })
    expect(await onePrintAtATime(async () => { sent.push('2') })).toBe(false)
    finish()
    expect(await first).toBe(true)
    await expect(onePrintAtATime(async () => { throw new Error('กระดาษหมด') })).rejects.toThrow('กระดาษหมด')
    expect(await onePrintAtATime(async () => { sent.push('3') })).toBe(true)
    expect(sent).toEqual(['1', '3'])
  })
})
