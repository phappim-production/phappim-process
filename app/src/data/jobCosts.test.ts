import { describe, expect, it } from 'vitest'
import { costText, costTotals, csvCell, findCosts, gapTitle, jobsCsv, linesCsv, repeatedLines, sameItem, sortCosts, summarizeJob, type CostLine, type JobCost } from './jobCosts'

const line = (over: Partial<CostLine>): CostLine => ({
  source: 'expense', category: 'shipping', ref: 1, item: null, detail: null, qty: null, unit: null, amount: 100, estimated: false, at: '2026-12-01T00:00:00+07:00', ...over,
})
const stock = (item: string, amount: number | null = 600) => line({ source: 'stock', category: 'material', item, amount, qty: 12, unit: 'หลา', at: null })
const po = (item: string, amount: number | null = 900) => line({ source: 'po', category: 'material', item, amount, detail: 'SC1 · ร้านผ้า ก' })
const job = (lines: CostLine[], over: Partial<JobCost> = {}) => summarizeJob({
  id: 'a', no: 'SC790001', customer: 'ลูกค้า ก', job: 'เสื้อวิ่ง', product: 'tshirt', qty: 100, unit: 'ตัว', phase: 'done', develop: false,
  finished_at: '2026-12-10T18:30:00Z', split_from: null, split_to: [], lines, ...over,
})

describe('ยอดของงาน', () => {
  it('งานที่ยังไม่นับหลังตัดและงานยกเลิกไม่คิดต่อชิ้น และไม่ถ่วงค่าเฉลี่ย แต่ยอดเงินยังนับ', () => {
    const full = job([line({ amount: 1000 })])
    const waiting = job([line({ amount: 5000 })], { id: 'p', qty: 1, qty_pending: true })
    const cancelled = job([line({ amount: 700 })], { id: 'c', phase: 'cancelled' })
    expect([full.perPiece, waiting.perPiece, cancelled.perPiece]).toEqual([10, null, null])
    const totals = costTotals([full, waiting, cancelled])
    expect([totals.total, totals.average, totals.averageJobs]).toEqual([6700, 10, 1])
  })
  it('งานเคลมนับเงินแต่ไม่คิดต่อชิ้น และ CSV บอกว่าเป็นงานเคลม', () => {
    const claim = job([line({ amount: 300 })], { id: 'k', no: 'SC790001-C1', qty: 3 })
    expect(claim.perPiece).toBeNull()
    expect(costTotals([job([line({ amount: 1000 })]), claim])).toMatchObject({ total: 1300, average: 10, averageJobs: 1, claims: 300 })
    const [head, row] = jobsCsv([claim]).replace('\uFEFF', '').split('\r\n').map(r => r.split(','))
    expect(row[head.indexOf('งานเคลม')]).toBe('ใช่')
  })

  it('รวมเป็นสตางค์ ไม่มีเศษทศนิยมเพี้ยน', () => {
    expect(job([line({ amount: 0.1 }), line({ amount: 0.2, ref: 2 })]).total).toBe(0.3)
  })
  it('แยกสามสถานะ: ไม่มีรายการ · ขาดราคา · ครบ', () => {
    expect(job([])).toMatchObject({ status: 'none', perPiece: null, total: 0 })
    expect(job([line({}), po('ผ้า', null)])).toMatchObject({ status: 'partial', total: 100, perPiece: 1 })
    expect(job([line({ amount: 0 })])).toMatchObject({ status: 'complete', total: 0, perPiece: 0 })
  })
  it('ข้อความยอดบอกว่าเป็นยอดขั้นต่ำเมื่อยังขาดราคา', () => {
    expect([[], [line({ amount: 1250.5 })], [line({}), po('ผ้า', null)], [po('ผ้า', null)]].map(l => costText(job(l)))).toEqual(['ยังไม่มีข้อมูล', '1,250.50 บาท', 'อย่างน้อย 100 บาท', 'ยังไม่มีราคา'])
    expect(job([po('ผ้า', null)]).perPiece).toBeNull()
    expect(gapTitle(line({ source: 'film', category: 'film', item: 'ฟิล์ม' }))).toBe('ฟิล์ม')
    expect(gapTitle(line({ source: 'outsource', category: 'outsource', item: 'ตัด' }))).toBe('ส่งบริษัทนอก · ตัด')
  })
  it('จำนวนเป็น 0 ไม่หารด้วยศูนย์', () => {
    expect(job([line({})], { qty: 0 }).perPiece).toBeNull()
  })
  it('แยกหมวด: สต็อกและใบจัดซื้อตามที่มา ที่เหลือตามหมวด · ยอดหมวดรวมกันเท่ายอดงาน', () => {
    const s = job([stock('ผ้าจูติ · ขาว'), po('กระดุม'), line({ source: 'outsource', category: 'outsource', amount: null }), line({ category: 'material', amount: 50.5 })])
    expect(s.groups.map(g => [g.group, g.total, g.gaps])).toEqual([['stock', 600, 0], ['po', 900, 0], ['outsource', 0, 1], ['material', 50.5, 0]])
    expect(s.groups.reduce((n, g) => n + g.total, 0)).toBe(s.total)
  })
})

describe('งานที่แบ่งใบ', () => {
  it('ไม่คิดต่อชิ้นทั้งใบเดิมและใบที่แบ่ง และไม่เอาไปเฉลี่ย แต่ยังนับยอดรวม', () => {
    const whole = job([line({ amount: 1000 })], { id: 'w', qty: 60, split_to: ['SC1-2'] })
    const part = job([line({ amount: 100 })], { id: 'p', qty: 40, split_from: 'SC1' })
    const other = job([line({ amount: 500 })], { id: 'o', qty: 100 })
    expect([whole.perPiece, part.perPiece, other.perPiece]).toEqual([null, null, 5])
    expect(costTotals([whole, part, other])).toMatchObject({ total: 1600, average: 5, averageJobs: 1, claims: 0 })
    expect(jobsCsv([whole])).toContain('SC1-2')
  })
})

describe('รายการที่อาจนับซ้ำ', () => {
  it('ค่าวัตถุดิบที่พิมพ์เองเทียบใบจัดซื้อจากหมายเหตุหรือยอดที่เท่ากัน', () => {
    expect(repeatedLines([po('กระดุมสีทอง'), line({ category: 'material', detail: 'ร้าน ก · กระดุมสีทอง', amount: 50 })]).size).toBe(2)
    expect(repeatedLines([po('กระดุมสีทอง', 900), line({ category: 'material', detail: 'ร้าน ก', amount: 900 })]).size).toBe(2)
    expect(repeatedLines([po('กระดุมสีทอง', 900), line({ category: 'material', detail: 'ร้าน ก', amount: 50 })]).size).toBe(0)
    expect(repeatedLines([po('กระดุมสีทอง', 900), line({ category: 'shipping', amount: 900 })]).size).toBe(0)
  })
  it('ค่าฟิล์มกับฟิล์มในใบจัดซื้อ', () => {
    expect(repeatedLines([po('ฟิล์ม DTF'), line({ category: 'film', amount: 300 })]).size).toBe(2)
    expect(repeatedLines([po('กระดุม'), line({ category: 'film', amount: 300 })]).size).toBe(0)
  })
  it('ใส่ค่าจ้างให้รอบส่งแล้วใส่ซ้ำแบบไม่ผูกในวันเดียวกัน', () => {
    const linked = line({ category: 'outsource', item: 'ตัด', detail: 'บริษัท ก', amount: 2000 })
    expect(repeatedLines([linked, line({ category: 'outsource', amount: 2000, ref: 2 })]).size).toBe(2)
    expect(repeatedLines([linked, line({ category: 'outsource', amount: 500, ref: 2 })]).size).toBe(0)
    expect(repeatedLines([linked, line({ category: 'outsource', item: 'ปัก', amount: 2000, ref: 2 })]).size).toBe(0)
  })
  it('ชื่อของตรงกันแม้เว้นวรรคหรือเขียนสีไม่เหมือนกัน', () => {
    expect(sameItem('ผ้าจูติ · ขาว', 'ผ้าจูติ ขาว')).toBe(true)
    expect(sameItem('ผ้าจูติ · ขาว', 'ผ้าจูติ สีขาว 30 หลา')).toBe(true)
    expect(sameItem('ผ้าจูติ · ขาว', 'ผ้าจูติ')).toBe(true)
    expect(sameItem('ผ้าจูติ', 'ผ้าจูติ ดำ')).toBe(true)
  })
  it('คนละสี คนละของ หรือชื่อกว้างเกินไป ไม่เตือน', () => {
    expect(sameItem('ผ้าจูติ · ขาว', 'ผ้าจูติ ดำ')).toBe(false)
    expect(sameItem('ผ้าจูติ · ขาว', 'กระดุม')).toBe(false)
    expect(sameItem('ผ้าจูติ · ขาว', 'ผ้า')).toBe(false)
    expect(sameItem('ผ้าจูติ · ขาว', '')).toBe(false)
  })
  it('เตือนทั้งคู่เมื่อใบจัดซื้อกับของที่เบิกเป็นของเดียวกันและมีเงินทั้งสองฝั่ง', () => {
    const [a, b, c] = [stock('ผ้าจูติ · ขาว'), po('ผ้าจูติ ขาว'), po('กระดุม')]
    expect([...repeatedLines([a, b, c])]).toEqual([a, b])
    expect(repeatedLines([a, po('ผ้าจูติ ขาว', null)]).size).toBe(0)
    expect(repeatedLines([a, po('ผ้าจูติ ขาว', 0)]).size).toBe(0)
  })
  it('ค่าวัตถุดิบที่บันทึกเองเทียบทั้งสต็อก (จากหมายเหตุด้วย) และใบจัดซื้อ', () => {
    const typed = line({ category: 'material', detail: 'ร้าน ก · ผ้าจูติ ขาว' })
    expect(repeatedLines([stock('ผ้าจูติ · ขาว'), typed]).size).toBe(2)
    expect(repeatedLines([po('กระดุม'), line({ category: 'material', item: 'กระดุม' })]).size).toBe(2)
    expect(repeatedLines([po('กระดุม'), line({ category: 'material', item: 'ซิป' })]).size).toBe(0)
  })
  it('ค่าใช้จ่ายที่บันทึกเหมือนกันทุกช่อง 2 แถว', () => {
    expect(repeatedLines([line({ ref: 1 }), line({ ref: 2 })]).size).toBe(2)
    expect(repeatedLines([line({ ref: 1 }), line({ ref: 2, at: '2026-12-02T00:00:00+07:00' })]).size).toBe(0)
    expect(repeatedLines([line({ amount: 0 }), line({ amount: 0, ref: 2 })]).size).toBe(0)
  })
})

describe('สรุปรวมและรายการงาน', () => {
  const full = job([line({ amount: 1000 })], { id: '1', no: 'SC1' })
  const partial = job([line({ amount: 5000 }), po('ผ้า', null)], { id: '2', no: 'SC2', customer: 'ร้าน ข', qty: 10 })
  const none = job([], { id: '3', no: 'SC3' })
  const develop = job([line({ amount: 900 })], { id: '4', no: 'SC4', qty: 1, develop: true })
  const list = [full, partial, none, develop]
  it('ต่อชิ้นเฉลี่ยเฉพาะงานผลิตที่ราคาครบ · ยอดรวมนับทุกงาน', () => {
    expect(costTotals(list)).toEqual({ jobs: 4, total: 6900, partial: 1, none: 1, repeated: 0, average: 10, averageJobs: 1, claims: 0 })
    expect(costTotals([partial, none]).average).toBeNull()
  })
  it('เรียงสามแบบ', () => {
    const nos = (sort: 'total' | 'piece' | 'gaps') => sortCosts(list, sort).map(s => s.job.no)
    expect(nos('total')).toEqual(['SC2', 'SC1', 'SC4', 'SC3'])
    expect(nos('piece')).toEqual(['SC4', 'SC2', 'SC1', 'SC3'])
    expect(nos('gaps')).toEqual(['SC2', 'SC3', 'SC1', 'SC4'])
  })
  it('ค้นเลขงาน ลูกค้า ชื่องาน หลายคำพร้อมกัน', () => {
    expect(findCosts(list, 'sc2').map(s => s.job.id)).toEqual(['2'])
    expect(findCosts(list, 'ร้าน วิ่ง').map(s => s.job.id)).toEqual(['2'])
    expect(findCosts(list, '  ')).toHaveLength(4)
  })
})

describe('CSV', () => {
  it('ใส่เครื่องหมายคำพูดและกันสูตรของ Excel', () => {
    expect(csvCell('ก, "ข"')).toBe('"ก, ""ข"""')
    expect(csvCell('=1+1')).toBe("'=1+1")
    expect(csvCell(-5)).toBe('-5')
    expect(csvCell(null)).toBe('')
  })
  const s = job([stock('ผ้าจูติ · ขาว'), po('ผ้าจูติ ขาว'), line({ source: 'film', category: 'film', item: 'ฟิล์ม', amount: null })])
  it('สรุปต่องาน: หัวตารางกับแถวช่องเท่ากัน · หมวดที่ยังไม่มีราคาเว้นว่าง ไม่ใช่ 0 · วันตามเวลาไทย', () => {
    const [head, row] = jobsCsv([s]).replace('\uFEFF', '').split('\r\n').map(r => r.split(','))
    const at = (name: string) => row[head.indexOf(name)]
    expect(row).toHaveLength(head.length)
    expect([at('สต็อก (บาท)'), at('ฟิล์ม (บาท)'), at('รวมก่อน VAT (บาท)'), at('ต่อชิ้น (บาท)')]).toEqual(['600', '', '1500', '15'])
    expect([at('วันที่เสร็จ'), at('ขาดราคา (รายการ)'), at('ตรวจว่าซ้ำไหม (รายการ)')]).toEqual(['2026-12-11', '1', '2'])
    expect(jobsCsv([s]).startsWith('\uFEFF')).toBe(true)
  })
  it('รายการละเอียดบอกแถวที่ขาดราคาและแถวที่ต้องตรวจ', () => {
    const rows = linesCsv([s]).trim().split('\r\n')
    expect(rows).toHaveLength(4)
    expect(rows[1]).toContain('ตรวจว่าซ้ำไหม')
    expect(rows[3]).toMatch(/,,ยังขาดราคา$/)
  })
})
