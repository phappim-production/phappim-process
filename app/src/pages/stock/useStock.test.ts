import { afterEach, describe, expect, it, vi } from 'vitest'
import { watchStock } from './useStock'

vi.mock('../../lib/supabase', () => ({ supabase: null }))

function fakeClient() {
  const handlers = new Map<string, () => void>()
  const removed: unknown[] = []
  const channel = {
    on: (_type: 'postgres_changes', filter: { table: string }, cb: () => void) => { handlers.set(filter.table, cb); return channel },
    subscribe: vi.fn(),
  }
  return { handlers, removed, channel, client: { channel: () => channel, removeChannel: (ch: unknown) => { removed.push(ch) } } }
}

describe('ฟังการเปลี่ยนของสต็อกในรายละเอียดงานรอผลิต', () => {
  afterEach(() => { vi.useRealTimers() })
  it('ฟังทั้งยอดคงเหลือและสมุดรายการ · หลายแถวในครั้งเดียว = สัญญาณเดียว', () => {
    vi.useFakeTimers()
    const f = fakeClient()
    const onChange = vi.fn()
    watchStock(f.client, onChange, 250)
    expect([...f.handlers.keys()].sort()).toEqual(['stock_items', 'stock_moves'])
    expect(f.channel.subscribe).toHaveBeenCalledOnce()
    f.handlers.get('stock_moves')?.()
    f.handlers.get('stock_items')?.()
    vi.advanceTimersByTime(249)
    expect(onChange).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(onChange).toHaveBeenCalledOnce()
  })
  it('ปิดรายละเอียดงาน = เลิกฟัง และไม่ยิงสัญญาณค้าง', () => {
    vi.useFakeTimers()
    const f = fakeClient()
    const onChange = vi.fn()
    const stop = watchStock(f.client, onChange, 250)
    f.handlers.get('stock_items')?.()
    stop()
    vi.advanceTimersByTime(1000)
    expect(onChange).not.toHaveBeenCalled()
    expect(f.removed).toEqual([f.channel])
  })
})
