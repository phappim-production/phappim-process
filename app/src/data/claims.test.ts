import { describe, expect, it } from 'vitest'
import { ADVICE_NAME, claimBase, claimedQty, claimMatches, claimStage, claimStations, claimSteps, daysLate, DECISION_NAME, decideProblem, decisionBlock, GOODS, GOODS_NAME, inspectProblem, inTab, isClaimNo, joinClaims, leftOut,
  nextClaimNo, returnCounts, sentBackByQc, sortClaims, stageWord, STEPS, SYMPTOM_NAME, toClaimJob, toClaimRow, toJobClaim, whenWord, type Claim, type ClaimJob } from './claims'
import { toJobs, type JobRow } from './live'
import { eventLine, type EventRow, type Names } from './history'
import { claimIdOf } from '../pages/inbox/format'
import { MY } from '../i18n/my'
import { STATION_NAME, type Job, type StationCode } from '../proto/model'

const today = '2026-12-16'
const part = (over: Partial<ClaimJob> = {}): ClaimJob => ({ id: 'm1', no: 'SC1-C1', customer: 'ร้าน ก', jobName: 'เสื้อวิ่ง', product: 'เสื้อยืด', qty: 3, unit: 'ตัว', route: 'normal', phase: 'production', station: 'sew', deliveredAt: null, claimId: 1, ...over })
const base = toClaimRow({ id: 1, claim_no: 'SC1-C1', job_id: 'j1', status: 'received', reported_on: '2026-12-14', delivered_on: '2026-12-10', qty: 5, unit: 'ตัว', symptoms: ['seam'], goods: 'here', opened_at: '2026-12-14T03:00:00Z' })
const claim = (over: Partial<Claim> = {}): Claim => ({ ...base, job: part({ id: 'j1', no: 'SC1', qty: 100, phase: 'done', station: null, claimId: null }), made: [], madeIds: [], ...over })
const decided = (decision: Claim['decision'], over: Partial<Claim> = {}) => claim({ status: 'decided', decision, received: 5, defective: 3, inspectedAt: '2026-12-15T03:00:00Z', promisedOn: '2026-12-20', ...over })

describe('ขั้นของใบเคลม', () => {
  it('ขั้นตามสถานะและงานผลิตที่เปิด', () => {
    expect(claimStage(claim())).toBe('inspect')
    expect(claimStage(claim({ status: 'inspected' }))).toBe('decide')
    expect(claimStage(decided('fix', { made: [part()] }))).toBe('making')
    expect(claimStage(decided('fix', { made: [part({ phase: 'done' }), part({ id: 'm2' })] }))).toBe('making')
    expect(claimStage(decided('fix', { made: [part({ phase: 'done' })] }))).toBe('return')
    expect(claimStage(decided('reject'))).toBe('return')
    expect(claimStage(claim({ status: 'closed' }))).toBe('closed')
  })
  it('แถบขั้นข้ามการผลิตเมื่อไม่รับเคลม และข้ามขั้นที่ไม่ได้ทำเมื่อยกเลิก', () => {
    expect(claimSteps(claim())).toEqual(['done', 'wait', 'todo', 'todo', 'todo'])
    expect(claimSteps(decided('fix', { made: [part()] }))).toEqual(['done', 'done', 'done', 'doing', 'todo'])
    expect(claimSteps(decided('reject'))).toEqual(['done', 'done', 'done', 'skip', 'wait'])
    expect(claimSteps(claim({ status: 'cancelled' }))).toEqual(['done', 'skip', 'skip', 'skip', 'skip'])
  })
  it('เลยวันรับปากเป็นสีแดงเฉพาะใบที่ยังไม่ส่งคืน', () => {
    const late = decided('fix', { promisedOn: '2026-12-14', made: [part()] })
    expect(daysLate(late, today)).toBe(2)
    expect(whenWord(late, today).tone).toBe('danger')
    expect(whenWord({ ...late, status: 'closed', returnedAt: '2026-12-18T03:00:00Z' }, today)).toMatchObject({ tone: 'neutral', text: { th: 'ส่งคืนแล้ว {at}' } })
    expect(whenWord(claim({ reportedOn: today }), today).text.th).toBe('แจ้งวันนี้')
  })
  it('ใบเลยกำหนดขึ้นก่อน ใบที่ปิดอยู่ท้าย · ค้นได้จากเลข ลูกค้า ชื่องาน', () => {
    const list = [claim({ id: 1, status: 'closed', returnedAt: '2026-12-15' }), claim({ id: 2 }), decided('fix', { id: 3, promisedOn: '2026-12-10', made: [part()] })]
    expect(sortClaims(list, today).map(c => c.id)).toEqual([3, 2, 1])
    expect(list.filter(c => inTab(c, 'open')).map(c => c.id)).toEqual([2, 3])
    expect([claimMatches(claim(), 'sc1-c1 วิ่ง'), claimMatches(claim(), 'ร้าน ข')]).toEqual([true, false])
  })
})

describe('จำนวนและเลขใบ', () => {
  it('ยอดที่เคลมไปแล้วไม่นับใบยกเลิกและใบที่ไม่รับ · หลังตัดสินนับเฉพาะตัวที่เสียจริง', () => {
    expect(claimedQty([claim(), decided('fix', { made: [part()] }), decided('reject'), claim({ status: 'cancelled' })])).toBe(8)
  })
  it('ลดจำนวนหรือยกเลิกบางส่วน = ส่วนที่เหลือเคลมใหม่ได้', () => {
    const cut = decided('fix', { made: [part({ qty: 2 })] })
    expect([claimedQty([cut]), leftOut(cut), leftOut(decided('fix', { made: [part()] })), leftOut(decided('reject'))]).toEqual([2, 1, 0, 0])
  })
  it('เลขถัดไปนับจากใบแรกเสมอ', () => {
    expect([nextClaimNo('SC1', []), nextClaimNo('SC1-C1', ['SC1-C1']), nextClaimNo('SC1-C1-2', ['SC1-C1', 'SC1-C2'])]).toEqual(['SC1-C1', 'SC1-C2', 'SC1-C3'])
    expect([claimBase('SC1-C2-1'), claimBase('SC1-2')]).toEqual(['SC1', 'SC1-2'])
    expect(['SC1-C1', 'SC1-C1-2', 'SC1-2', 'SC1-CX'].map(isClaimNo)).toEqual([true, true, false, false])
  })
  it('ส่งคืนรวมตัวที่ทำใหม่กับตัวที่ตรวจแล้วไม่เสีย · ไม่รับเคลมคืนของทั้งหมดที่ได้รับ', () => {
    expect(returnCounts(decided('fix', { made: [part()] }))).toEqual({ made: 3, fine: 2, total: 5 })
    expect(returnCounts(decided('reject'))).toEqual({ made: 0, fine: 5, total: 5 })
    expect(returnCounts(decided('remake', { received: 0, made: [part()] }))).toEqual({ made: 3, fine: 0, total: 3 })
  })
  it('งานที่ยกเลิกไม่นับว่ากำลังทำ แต่ยังอ่านประวัติได้', () => {
    const [c] = joinClaims([base], [part(), part({ id: 'm2', phase: 'cancelled' }), part({ id: 'j1', claimId: null })])
    expect([c.made.map(j => j.id), c.madeIds, c.job?.id]).toEqual([['m1'], ['m1', 'm2'], 'j1'])
  })
})

describe('ตรวจก่อนบันทึก', () => {
  const draft = { received: 5, defective: 3, advice: 'fix' as const, station: 'sew' as StationCode, finding: 'ฝีเข็มห่าง' }
  const noGoods = claim({ goods: 'none' })
  it('ผลตรวจ QC', () => {
    expect(inspectProblem(draft, claim())).toBeNull()
    expect(inspectProblem({ ...draft, received: 0, defective: 0 }, claim())).toMatch(/ยังไม่ได้รับของ/)
    expect(inspectProblem({ ...draft, received: 6 }, claim())).toMatch(/มากกว่า/)
    expect(inspectProblem({ ...draft, received: 2 }, claim())).toMatch(/ไม่เกิน/)
    expect(inspectProblem({ ...draft, defective: 0 }, claim())).toMatch(/ไม่พบของเสีย/)
    expect(inspectProblem({ ...draft, received: 0 }, noGoods)).toMatch(/ไม่มีของให้แก้/)
    expect(inspectProblem({ ...draft, received: 0, advice: 'remake' }, noGoods)).toBeNull()
    expect(inspectProblem({ ...draft, station: null }, claim())).toBe('เลือกสถานีต้นเหตุ')
    expect(inspectProblem({ ...draft, advice: 'not_fault', station: null }, claim())).toBeNull()
    expect(inspectProblem({ ...draft, finding: '  ' }, claim())).toBe('เขียนสิ่งที่ตรวจพบ')
  })
  it('ผลตัดสิน', () => {
    const d = { decision: 'fix' as const, station: 'sew' as StationCode, promisedOn: today, reason: '' }
    const c = { goods: 'here' as const, defective: 3, late: false }
    expect(decideProblem(d, c, today)).toBeNull()
    expect(decideProblem({ ...d, station: null }, c, today)).toBe('เลือกสถานีที่เริ่มแก้')
    expect(decideProblem({ ...d, promisedOn: '2026-12-15' }, c, today)).toMatch(/ไม่ก่อนวันนี้/)
    expect(decideProblem(d, { ...c, late: true }, today)).toMatch(/เกิน 7 วัน/)
    expect(decideProblem({ ...d, decision: 'reject' }, c, today)).toMatch(/ใส่เหตุผล/)
    expect([decisionBlock('fix', { ...c, goods: 'none' }), decisionBlock('remake', { ...c, defective: 0 }), decisionBlock('reject', { ...c, defective: 0 })]).toEqual([expect.any(String), expect.any(String), null])
  })
})

describe('ข้อมูลเคลมบนงาน', () => {
  const row: JobRow = {
    id: 'm1', confirmation_no: 'SC1-C1', customer_name: 'ร้าน ก', product_type_code: 'tshirt', job_name: 'เสื้อวิ่ง', qty: 3, unit: 'ตัว', due_date: '2026-12-20',
    phase: 'production', route_code: 'normal', current_station: 'sew', station_status: 'queued', sample_round: 0, is_rework: true, rework_qty: 3, hold_reason: null, finished_at: null,
    stage_entered_at: '2026-12-16T03:00:00Z', materials_waiting_depts: null, dtf_film_eta: null, dtf_film_received_at: null, sew_count: 0,
  }
  it('งานเคลมไม่แสดงเงื่อนไขตัวอย่างของใบเดิม และรู้ว่าม็อคอัพอยู่งานแรก', () => {
    const payload = { id: 7, no: 'SC1-C2', job_id: 'm0', job_no: 'SC1-C1', sheet_id: 'j1', decision: 'fix', symptoms: ['peel', 'ไม่รู้จัก'], photos: ['a.jpg', 3] }
    const [j] = toJobs([{ ...row, sample: 'ขึ้นตัวอย่าง', claim: payload }], [], [], [])
    expect(j.claim).toMatchObject({ id: 7, sheetId: 'j1', symptoms: ['peel'], photos: ['a.jpg'] })
    expect(j.sample).toBeUndefined()
    expect(toJobClaim({ id: 7, job_id: 'm0' })?.sheetId).toBe('m0')
    expect(toJobs([{ ...row, claim: null }], [], [], [])[0].claim).toBeUndefined()
  })
  it('งานเคลมที่เพิ่งเปิดไม่ใช่งานที่ QC ส่งกลับ จนกว่าจะมีเหตุผลส่งแก้', () => {
    const job = (reason: string, isClaim: boolean) => ({ rework: { qty: 3, reason }, claim: isClaim ? toJobClaim({ id: 1 }) : undefined }) as unknown as Pick<Job, 'rework' | 'claim'>
    expect([sentBackByQc(job('', true)), sentBackByQc(job('ด้ายหลุด', true)), sentBackByQc(job('', false))]).toEqual([false, true, true])
  })
  it('งานของใบเคลมอ่านจำนวนและสถานี', () => {
    expect(toClaimJob({ id: 'm1', confirmation_no: 'SC1-C1', product_type_code: 'tshirt', qty: '3', current_station: 'ไม่รู้จัก', claim_id: 1 }, new Map([['tshirt', 'เสื้อยืด']])))
      .toMatchObject({ qty: 3, product: 'เสื้อยืด', station: null, claimId: 1 })
  })
})

describe('ประวัติและกล่องจดหมาย', () => {
  const names: Names = { station: c => c, step: (_s, k) => k }
  const line = (type: string, payload: Record<string, unknown>, station: string | null = null) =>
    eventLine({ id: 1, type, phase: 'done', station_code: station, payload, by: null, at: '2026-12-16T03:00:00Z' } satisfies EventRow, names, 'ตัว')
  it('ทุกเหตุการณ์ของเคลมเป็นข้อความไทย', () => {
    expect(line('claim_opened', { claim: 'SC1-C1', qty: 5, symptoms: ['seam'], goods: 'here' })).toEqual({ title: 'รับเคลม SC1-C1', detail: '5 ตัว · ตะเข็บหลุด · ของคืนถึงโรงงานแล้ว', tone: 'warn' })
    expect(line('claim_inspected', { claim: 'SC1-C1', defective: 3, advice: 'fix', source: 'sew' }).detail).toBe('เสียจริง 3 ตัว · แก้ของเดิมได้ · สถานีต้นเหตุ: sew')
    expect(line('claim_decided', { claim: 'SC1-C1', decision: 'reject', qty: 0, reason: 'ซักผิดวิธี' })).toEqual({ title: 'ตัดสินงานเคลม SC1-C1: ไม่รับเคลม', detail: 'ซักผิดวิธี', tone: 'warn' })
    expect(line('claim_returned', { claim: 'SC1-C1', qty: 0, note: null }).title).toBe('ส่งคืนลูกค้าแล้ว SC1-C1')
    expect(line('claim_return_undone', { claim: 'SC1-C1', reason: 'กดผิด' }).detail).toBe('กดผิด')
    expect(line('claim_cancelled', { claim: 'SC1-C1', reason: 'แจ้งผิดงาน' }).title).toBe('ยกเลิกใบเคลม SC1-C1')
    expect(line('received', { claim: 'SC1-C1', claim_of: 'SC1', qty: 3 })).toMatchObject({ title: 'เปิดงานผลิตจากใบเคลม SC1-C1', detail: 'งานเดิม SC1 · 3 ตัว' })
    expect(line('released', { claim: 'SC1-C1' }, 'sew').title).toBe('เข้าคิวแก้ที่สถานีsew')
  })
  it('กดแจ้งเตือนเปิดใบเคลมที่ถูกใบ', () => {
    expect(['claim:new:12', 'claim:inspected:3:99', 'develop:4', null].map(claimIdOf)).toEqual([12, 3, null, null])
  })
})

it('ชื่ออาการ ผลตรวจ ผลตัดสิน และขั้นทุกตัวมีคำแปลพม่า', () => {
  const names = [...Object.values(SYMPTOM_NAME), ...Object.values(GOODS_NAME), ...GOODS.map(g => g[1]), ...Object.values(ADVICE_NAME), ...Object.values(DECISION_NAME), ...STEPS]
  const words = [claim(), claim({ goods: 'coming' }), claim({ status: 'inspected' }), decided('fix'), decided('remake'), decided('reject'), claim({ status: 'closed' }), claim({ status: 'closed', decision: 'reject' }), claim({ status: 'cancelled' })].map(c => stageWord(c).text.th)
  expect([...names, ...words, STATION_NAME.sew].filter(th => !(th in MY))).toEqual([])
})

it('งานแก้ของเดิมแสดงเฉพาะสถานีที่แก้กับ QC · ผลิตใหม่แสดงครบ', () => {
  const all = ['print', 'press', 'cut', 'sew', 'qc_pack']
  expect(claimStations({ decision: 'fix', start: 'sew' }, all)).toEqual(['sew', 'qc_pack'])
  expect(claimStations({ decision: 'fix', start: 'sew' }, all, 'cut')).toEqual(['cut', 'sew', 'qc_pack'])
  expect(claimStations({ decision: 'remake', start: null }, all)).toEqual(all)
  expect(claimStations(null, all)).toEqual(all)
})
