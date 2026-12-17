import { describe, expect, it } from 'vitest'
import { claimMonths, periodStart, summarizeClaims, toReportClaim, yearStart } from './claimReport'
import { costTotals, summarizeJob, type CostLine, type JobCost } from './jobCosts'

const line = (amount: number | null): CostLine => ({ source: 'expense', category: 'material', ref: 1, item: 'ผ้า', detail: null, qty: null, unit: null, amount, estimated: false, at: null })
const job = (over: Partial<JobCost> = {}): JobCost => ({
  id: 'm1', no: 'SC1-C1', customer: 'ร้าน ก', job: 'เสื้อวิ่ง', product: 'tshirt', qty: 3, unit: 'ตัว', phase: 'done', develop: false, finished_at: null, split_from: null, split_to: [], lines: [], ...over,
})
type Row = Parameters<typeof toReportClaim>[0]
const claim = (over: Partial<Row> = {}) => toReportClaim({
  id: 1, no: 'SC1-C1', status: 'closed', decision: 'fix', reported_on: '2026-12-10', qty: 5, unit: 'ตัว', symptoms: ['seam'], source_station: 'sew', customer: 'ร้าน ก', job: 'เสื้อวิ่ง', jobs: [job()], ...over,
})
const FROM = '2026-12-01', TO = '2026-12-17'
const sum = (claims: ReturnType<typeof claim>[], delivered: { day: string; qty: number; claimed: number }[] = []) => summarizeClaims({ claims, delivered }, FROM, TO)

describe('รายงานงานเคลม', () => {
  it('แยกรับ ไม่รับ ยังไม่ตัดสิน และไม่นับใบที่ยกเลิก', () => {
    const s = sum([
      claim(), claim({ id: 2, decision: 'remake', jobs: [job({ qty: 2 })] }), claim({ id: 3, decision: 'reject', jobs: [] }),
      claim({ id: 4, status: 'received', decision: null, jobs: [] }), claim({ id: 5, status: 'cancelled', jobs: [job({ phase: 'cancelled' })] }),
    ])
    expect([s.total, s.accepted, s.rejected, s.pending, s.cancelled]).toEqual([4, 2, 1, 1, 1])
    expect([s.pieces, s.fixed, s.remade]).toEqual([5, 3, 2])
    expect(s.list.map(c => c.id)).toEqual([1, 2, 3, 4])
  })
  it('จำนวนชิ้นไม่นับส่วนที่ยกเลิก แต่เงินที่จ่ายไปแล้วยังนับ', () => {
    const s = sum([claim({ jobs: [job({ lines: [line(100.1)] }), job({ id: 'm2', qty: 1, phase: 'cancelled', lines: [line(50.2)] })] }),
      claim({ id: 2, status: 'cancelled', jobs: [job({ phase: 'cancelled', lines: [line(9.7)] })] })])
    expect([s.pieces, s.cost]).toEqual([3, 160])
    expect(s.list.map(c => c.id)).toEqual([1, 2])
  })
  it('บอกว่ายอดเงินยังไม่ครบ แยกจากใบที่ยังไม่มีรายการ', () => {
    const s = sum([claim({ jobs: [job({ lines: [line(10), line(null)] })] }), claim({ id: 2, jobs: [job({ lines: [line(null)] })] }), claim({ id: 3 })])
    expect([s.gapClaims, s.blankClaims]).toEqual([2, 1])
    expect(s.list.map(c => [c.recorded, c.gaps])).toEqual([[true, 1], [false, 1], [false, 0]])
  })
  it('สถานีและอาการนับเฉพาะใบที่รับ เรียงจากชิ้นมากสุด · หลายอาการนับทุกอาการ', () => {
    const s = sum([
      claim({ symptoms: ['seam', 'stain'] }), claim({ id: 2, source_station: 'print', symptoms: ['color'], jobs: [job({ qty: 9, lines: [line(40)] })] }),
      claim({ id: 3, source_station: null, jobs: [job({ qty: 1 })] }), claim({ id: 4, decision: 'reject', source_station: 'cut', jobs: [] }),
    ])
    expect(s.byStation).toEqual([{ key: 'print', claims: 1, pieces: 9, cost: 40, gaps: false }, { key: 'sew', claims: 1, pieces: 3, cost: 0, gaps: false }, { key: null, claims: 1, pieces: 1, cost: 0, gaps: false }])
    expect(s.bySymptom.map(g => [g.key, g.pieces])).toEqual([['color', 9], ['seam', 4], ['stain', 3]])
  })
  it('สัดส่วนคิดจากของที่ส่งในช่วง · ไม่มีของที่ส่งไม่แสดงเป็น 0%', () => {
    const days = [{ day: '2026-11-30', qty: 900, claimed: 900 }, { day: '2026-12-01', qty: 150, claimed: 3 }, { day: '2026-12-17', qty: 50, claimed: 1 }]
    const s = sum([], days)
    expect([s.delivered, s.claimed, s.rate]).toEqual([200, 4, 2])
    expect(sum([]).rate).toBeNull()
  })
  it('วันขอบของช่วงนับรวม นอกช่วงไม่นับ', () => {
    expect(sum([claim({ reported_on: FROM }), claim({ id: 2, reported_on: TO }), claim({ id: 3, reported_on: '2026-11-30' })]).total).toBe(2)
  })
  it('แต่ละเดือน: ใบเคลมตามเดือนที่แจ้ง ของที่ส่งตามเดือนที่ส่ง เดือนใหม่อยู่บน', () => {
    const rows = claimMonths({ claims: [claim({ jobs: [job({ lines: [line(70), line(null)] })] })], delivered: [{ day: '2026-11-20', qty: 100, claimed: 3 }] })
    expect(rows).toEqual([
      { month: '2026-12', claims: 1, pieces: 3, cost: 70, gaps: true, delivered: 0, claimed: 0, rate: null },
      { month: '2026-11', claims: 0, pieces: 0, cost: 0, gaps: false, delivered: 100, claimed: 3, rate: 3 },
    ])
  })
  it('ช่วงวันนับรวมวันนี้ · 12 เดือนเริ่มวันแรกของเดือน', () => {
    expect([periodStart('30', '2026-12-17'), periodStart('90', '2026-03-01'), periodStart('12m', '2026-12-17'), yearStart('2027-01-05')]).toEqual(['2026-11-18', '2025-12-02', '2026-01-01', '2026-02-01'])
  })
  it('ค่าใช้จ่ายต่องานบอกส่วนที่เป็นงานเคลม', () => {
    expect(costTotals([summarizeJob(job({ no: 'SC1', lines: [line(100)] })), summarizeJob(job({ lines: [line(25.5)] }))])).toMatchObject({ total: 125.5, claims: 25.5, averageJobs: 1 })
  })
})
