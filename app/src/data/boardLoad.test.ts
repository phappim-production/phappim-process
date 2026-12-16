import { beforeEach, describe, expect, it, vi } from 'vitest'

const lookups = vi.hoisted(() => ({ lists: [] as { id: number; name: string }[][], asked: 0, fresh: 0 }))
vi.mock('../lib/supabase', () => ({ supabase: null }))
vi.mock('./lookups', () => ({
  boardStatics: {
    get: async () => {
      lookups.asked++
      const vendors = lookups.lists[Math.min(lookups.fresh, lookups.lists.length - 1)].map(v => ({ ...v, stations: ['cut'], kind: null, phone: null, address: null, map_url: null, specialty: null, contact: null }))
      return { vendors, types: [], products: [], needs: [] }
    },
    invalidate: () => { lookups.fresh++ },
  },
  stationMachineRows: { get: async () => [] },
}))

import { forJobs, toFactoryData, type BoardRows } from './boardLoad'

const rows = (n: number, id: string) => Array.from({ length: n }, (_, i) => ({ id: `${id}-${i}` }))

describe('forJobs', () => {
  const perJob = (count: (id: string) => number) => {
    const calls: string[][] = []
    const query = (part: string[]) => {
      calls.push(part)
      return Promise.resolve({ data: part.flatMap(id => rows(count(id), id)).slice(0, 1000), error: null })
    }
    return { calls, query }
  }

  it('ได้ไม่ถึงเพดาน: ถามครั้งเดียวต่อ 100 งาน', async () => {
    const ids = Array.from({ length: 150 }, (_, i) => `j${i}`)
    const { calls, query } = perJob(() => 2)
    const reply = await forJobs(ids, query)
    expect(calls.map(c => c.length)).toEqual([100, 50])
    expect(reply.data).toHaveLength(300)
  })

  it('ประวัติเกิน 1,000 แถวใน 100 งาน: ได้ครบทุกแถว', async () => {
    const ids = Array.from({ length: 100 }, (_, i) => `j${i}`)
    const { query } = perJob(() => 35)
    const reply = await forJobs(ids, query)
    expect(reply.data).toHaveLength(3500)
    expect(new Set((reply.data as { id: string }[]).map(r => r.id)).size).toBe(3500)
  })

  it('ชุดย่อยที่แบ่งแล้วผิดพลาด: ส่งข้อผิดพลาดกลับ ไม่ใช้ข้อมูลที่ขาด', async () => {
    const ids = Array.from({ length: 4 }, (_, i) => `j${i}`)
    const reply = await forJobs(ids, part => Promise.resolve(part.length === 4
      ? { data: rows(1000, 'x'), error: null } : { data: null, error: { message: 'ล่ม' } }))
    expect(reply.error?.message).toBe('ล่ม')
  })
})

describe('บริษัทภายนอกที่เพิ่มจากเครื่องอื่น', () => {
  const board = (vendorId: number) => ({
    jobs: [], sla: [], photos: [], revisions: [], holds: [], requests: [{ vendor_id: vendorId }], machines: [], assignments: [], bookings: [], outRuns: [],
    reworks: [], sewEvents: [], specs: { sheets: [], acks: [] }, materials: [], notes: [], plans: [], etas: [],
  }) as unknown as BoardRows

  beforeEach(() => { lookups.asked = 0; lookups.fresh = 0 })

  it('เจอรหัสที่ไม่รู้จัก: โหลดรายชื่อใหม่แล้วใช้รายชื่อใหม่', async () => {
    lookups.lists = [[{ id: 1, name: 'เดิม' }], [{ id: 1, name: 'เดิม' }, { id: 2, name: 'เพิ่มใหม่' }]]
    expect((await toFactoryData(board(2))).vendors.map(v => v.name)).toEqual(['เดิม', 'เพิ่มใหม่'])
    expect(lookups.fresh).toBe(1)
  })

  it('รู้จักทุกรหัส: ไม่ขอเพิ่ม', async () => {
    lookups.lists = [[{ id: 1, name: 'เดิม' }]]
    await toFactoryData(board(1))
    expect([lookups.asked, lookups.fresh]).toEqual([1, 0])
  })

  it('บริษัทที่ปิดใช้แล้วไม่อยู่ในรายชื่อ: ขอใหม่ครั้งเดียว ไม่ขอซ้ำทุกครั้งที่โหลดบอร์ด', async () => {
    lookups.lists = [[{ id: 1, name: 'เดิม' }]]
    await toFactoryData(board(99))
    await toFactoryData(board(99))
    expect(lookups.fresh).toBe(1)
  })
})
