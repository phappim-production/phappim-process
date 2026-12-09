import { describe, expect, it } from 'vitest'
import { doneJobFilter, doneLabel, doneWord, toDoneHits, type DoneJobRow } from './doneJobs'
import { translate } from '../i18n/lang'

const row = (over: Partial<DoneJobRow>): DoneJobRow => ({
  id: 'a', confirmation_no: 'SC691475-01', customer_name: 'โรงเรียนบ้านสวน', job_name: 'เสื้อกีฬาสี', product_type_code: 'sport',
  qty: 120, unit: 'ตัว', finished_at: '2026-11-02T03:00:00Z', delivered_at: '2026-11-03T05:00:00Z', mockup_path: null, ...over,
})

describe('ค้นงานที่เสร็จแล้วจากฐานข้อมูล', () => {
  it('ค้นเลขที่ใบยืนยัน ชื่อลูกค้า และชื่องาน · ช่องว่างระหว่างคำ = อะไรก็ได้', () => {
    expect(doneJobFilter('  SC6914 ')).toBe('confirmation_no.ilike.*SC6914*,customer_name.ilike.*SC6914*,job_name.ilike.*SC6914*')
    expect(doneJobFilter('บ้าน สวน')).toContain('customer_name.ilike.*บ้าน*สวน*')
  })
  it('ตัดตัวคั่นและตัวแทนอักษรที่ทำให้ตัวกรองเพี้ยน', () => {
    const filter = doneJobFilter('บจก.(ไทย),%_*เทส\\')
    expect(filter).toBe('confirmation_no.ilike.*บจก*ไทย*เทส*,customer_name.ilike.*บจก*ไทย*เทส*,job_name.ilike.*บจก*ไทย*เทส*')
  })
  it('สั้นกว่า 2 ตัว หรือมีแต่สัญลักษณ์ = ไม่ค้นฐานข้อมูล', () => {
    expect(doneJobFilter('S')).toBeNull()
    expect(doneJobFilter('  ')).toBeNull()
    expect(doneJobFilter('(),.%')).toBeNull()
    expect(doneJobFilter('S C')).not.toBeNull()
  })
  it('ไม่ซ้ำกับงานที่อยู่บนกระดานแล้ว · ใส่ชื่อสินค้า · ค่าว่างไม่พัง', () => {
    const hits = toDoneHits([
      row({ id: 'a' }),
      row({ id: 'b', customer_name: null, job_name: null, product_type_code: 'unknown', qty: null, unit: null, finished_at: null, delivered_at: null }),
    ], new Map([['sport', 'เสื้อกีฬา']]), new Set(['a']))
    expect(hits).toHaveLength(1)
    expect(hits[0]).toMatchObject({ id: 'b', customer: '', product: '', qty: 0, finishedAt: null, deliveredAt: null })
    expect(toDoneHits([row({})], new Map([['sport', 'เสื้อกีฬา']]), new Set())[0].product).toBe('เสื้อกีฬา')
  })
  it('ป้ายบอกวันที่ส่งหรือวันที่เสร็จตามเวลาไทย พร้อมปี', () => {
    expect(doneLabel({ finishedAt: new Date('2026-11-02T03:00:00Z'), deliveredAt: new Date('2026-11-30T18:00:00Z') })).toBe('จัดส่งแล้ว 1 ธ.ค. 69')
    expect(doneLabel({ finishedAt: new Date('2025-12-31T20:00:00Z'), deliveredAt: null })).toBe('เสร็จ 1 ม.ค. 69 · ยังไม่บันทึกส่ง')
    expect(doneLabel({ finishedAt: null, deliveredAt: null })).toBe('เสร็จแล้ว')
  })
})

it('ป้ายงานที่เสร็จแล้วบนบอร์ดแปลได้ทั้งไทยและพม่า · บอกวันจัดส่งหรือวันเสร็จ', () => {
  const delivered = doneWord({ finishedAt: new Date('2026-11-02T03:00:00Z'), deliveredAt: new Date('2026-11-30T18:00:00Z') })
  expect(translate('th', delivered.th, delivered.vars)).toBe('จัดส่งแล้ว 1 ธ.ค.')
  expect(translate('my', delivered.th, delivered.vars)).toBe('ပို့ပြီး 01/12')
  const waiting = doneWord({ finishedAt: new Date('2026-11-02T03:00:00Z'), deliveredAt: null })
  expect(translate('th', waiting.th, waiting.vars)).toBe('เสร็จ 2 พ.ย. · ยังไม่บันทึกส่ง')
  expect(doneWord({ finishedAt: null, deliveredAt: null })).toEqual({ th: 'เสร็จแล้ว' })
})
