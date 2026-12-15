import { describe, expect, it } from 'vitest'
import { createSettler } from './settle'

const flush = () => new Promise(r => setTimeout(r, 0))
async function settled(done: Promise<void>) {
  let ok = false
  void done.then(() => { ok = true })
  await flush()
  return ok
}

describe('รอรอบโหลดหลังบันทึก', () => {
  it('รอบที่เริ่มก่อนกดบันทึกไม่นับ · รอบเต็มที่เริ่มหลังบันทึกปลดการรอ', async () => {
    const s = createSettler()
    const before = s.loadStarted(true)
    const { done } = s.wait('a')
    s.loadFinished(before)
    expect(await settled(done)).toBe(false)
    s.loadFinished(s.loadStarted(true))
    expect(await settled(done)).toBe(true)
    expect(s.waiting()).toBe(0)
  })

  it('รอบบางส่วนของงานอื่นไม่ปลดการรอ · ต้องเป็นรอบหลัง Realtime แจ้งงานที่กด', async () => {
    const s = createSettler()
    const { done } = s.wait('a')
    s.changed('b', 10)
    s.loadFinished(s.loadStarted(false))
    expect(await settled(done)).toBe(false)
    s.changed('a', 10)
    s.loadFinished(s.loadStarted(false))
    expect(await settled(done)).toBe(true)
  })

  it('การเปลี่ยนที่มาระหว่างโหลดต้องรอรอบถัดไป', async () => {
    const s = createSettler()
    const { done } = s.wait('a')
    const running = s.loadStarted(false)
    s.changed('a', 10)
    s.loadFinished(running)
    expect(await settled(done)).toBe(false)
    s.loadFinished(s.loadStarted(false))
    expect(await settled(done)).toBe(true)
  })

  it('สัญญาณที่มาถึงก่อนคำตอบของคำสั่งนับด้วย ทั้งที่ยังไม่โหลดและโหลดไปแล้ว', async () => {
    const s = createSettler()
    s.changed('a', 10)
    const queued = s.wait('a', 5)
    const index = s.loadStarted(false)
    const running = s.wait('a', 5)
    expect(await settled(running.done)).toBe(false)
    s.loadFinished(index)
    expect(await settled(queued.done)).toBe(true)
    expect(await settled(running.done)).toBe(true)
    expect(await settled(s.wait('a', 5).done)).toBe(true)
  })

  it('การเปลี่ยนเก่าก่อนส่งคำสั่งที่โหลดไปแล้วไม่นับ', async () => {
    const s = createSettler()
    s.changed('a', 10)
    s.loadFinished(s.loadStarted(false))
    const { done } = s.wait('a', 20)
    expect(await settled(done)).toBe(false)
    s.loadFinished(s.loadStarted(true))
    expect(await settled(done)).toBe(true)
  })

  it('ปุ่มที่ไม่บอกเลขงาน หรือการเปลี่ยนที่บอกไม่ได้ว่างานไหน ต้องโหลดทั้งบอร์ด', () => {
    const s = createSettler()
    expect(s.needsFull('b')).toBe(false)
    void s.wait('a')
    expect(s.needsFull('b')).toBe(false)
    expect(s.needsFull('all')).toBe(true)
    void s.wait()
    expect(s.needsFull('b')).toBe(true)
    s.loadStarted(true)
    expect(s.needsFull('b')).toBe(false)
  })

  it('หลายปุ่มรอพร้อมกัน ปลดด้วยรอบเดียวกัน', async () => {
    const s = createSettler()
    const a = s.wait('a'), b = s.wait()
    s.loadFinished(s.loadStarted(true))
    await Promise.all([a.done, b.done])
    expect(s.waiting()).toBe(0)
  })
})
