import { describe, expect, it } from 'vitest'
import { jobMatchesQuery, matchBoardJobs } from './jobSearch'
import type { Job } from '../proto/model'

const job = (over: Partial<Job>): Job => ({
  id: 'a', no: 'SC691475-01', customer: 'โรงเรียนบ้านสวน', product: 'เสื้อโปโล', jobName: 'เสื้อกีฬาสี ม.3',
  unit: 'ตัว', qty: 120, due: new Date('2026-12-20T00:00:00+07:00'), route: 'normal', phase: 'done',
  since: new Date('2026-12-10T00:00:00+07:00'), sampleRound: 1, needsSample: false, develop: false,
  materials: { admin: true, qc: true, production: true },
  ...over,
})

describe('ค้นงานบนกระดาน', () => {
  it('ค้นด้วยชื่องานได้ แม้ชื่องานต่างจากชื่อสินค้า', () => {
    expect(matchBoardJobs([job({})], 'กีฬาสี').map(j => j.id)).toEqual(['a'])
    expect(matchBoardJobs([job({})], 'กีฬา สี ม.3').map(j => j.id)).toEqual(['a'])
  })
  it('ค้นเลขที่ใบ ชื่อลูกค้า และสินค้าได้เหมือนเดิม', () => {
    const jobs = [job({})]
    expect(matchBoardJobs(jobs, 'sc6914')).toHaveLength(1)
    expect(matchBoardJobs(jobs, 'บ้าน สวน')).toHaveLength(1)
    expect(matchBoardJobs(jobs, 'โปโล')).toHaveLength(1)
  })
  it('งานที่ไม่มีชื่องานไม่พัง · คำค้นว่าง = ไม่มีผล · ไม่เกิน 6 งาน', () => {
    expect(matchBoardJobs([job({ jobName: undefined })], 'กีฬาสี')).toEqual([])
    expect(matchBoardJobs([job({})], '   ')).toEqual([])
    expect(matchBoardJobs(Array.from({ length: 9 }, (_, i) => job({ id: String(i) })), 'SC')).toHaveLength(6)
  })
})

describe('ตัวกรองค้นหาบนบอร์ด', () => {
  it('งานเสร็จที่ยังอยู่บนบอร์ดค้นด้วยชื่องานเจอ จึงไม่หลุดไปซ้ำในผลงานที่เสร็จแล้ว', () => {
    expect(jobMatchesQuery(job({ phase: 'done' }), 'กีฬาสี')).toBe(true)
  })
  it('ไม่พิมพ์อะไร = ทุกงานผ่าน · คำที่ไม่ตรง = ไม่ผ่าน', () => {
    expect(jobMatchesQuery(job({}), '  ')).toBe(true)
    expect(jobMatchesQuery(job({}), 'หมวก')).toBe(false)
  })
})
