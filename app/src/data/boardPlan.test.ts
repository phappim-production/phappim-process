import { describe, expect, it } from 'vitest'
import { agedPlan, CORE, FULL_MAX_AGE_MS, isNothing, mergePlans, NOTHING, plan, planFor, returnPlan, SHORT_AWAY_MS, tickPlan, UNSIGNALLED_MAX_AGE_MS, WATCH, type Plan } from './boardPlan'
import { coveredAfter, jobsToAsk, replaceJobs } from './boardLoad'

const parts = (p: Plan) => p === 'full' ? 'full' : [...p.keys()].sort()
const scope = (p: Plan, part: Parameters<typeof plan>[0][number]) => {
  const s = p === 'full' ? 'all' : p.get(part)
  return s instanceof Set ? [...s] : s
}
const event = (type: string) => planFor('events', { new: { job_id: 'j1', type } })

describe('เลือกส่วนของบอร์ดที่ต้องโหลดใหม่', () => {
  it('กดเริ่ม/เสร็จ (jobs + events) โหลดแค่งานนั้น เวลาผลิต และรูป', () => {
    const p = mergePlans(planFor('jobs', { new: { id: 'j1' } }), event('station_start'))
    expect(parts(p)).toEqual([...CORE].sort())
    expect(scope(p, 'jobs')).toEqual(['j1'])
  })
  it('คอมเมนต์และเวลาคาดว่าเสร็จโหลดเฉพาะของงานนั้น', () => {
    expect(parts(event('station_note'))).toEqual(['notes'])
    expect(scope(event('station_note'), 'notes')).toEqual(['j1'])
    expect(parts(event('station_eta'))).toEqual(['etas'])
  })
  it('ตารางที่ไม่มี Realtime รู้จาก events', () => {
    for (const type of ['mockup_approved', 'mockup_revision']) expect(parts(event(type))).toContain('specs')
    expect(parts(event('goods_moved'))).toEqual(['materials'])
    expect(scope(event('mockup_approved'), 'specs')).toBe('all')
    expect(scope(event('mockup_revision'), 'specs')).not.toBe('all')
    for (const type of ['spec_revised', 'confirmation_ack', 'job_split', 'job_split_from']) expect(parts(event(type))).toContain('revisions')
    for (const type of ['sewing_issue_reported', 'hold']) expect(parts(event(type))).toContain('sewEvents')
    for (const type of ['first_piece_sent', 'finish_photo', 'delay_report']) expect(parts(event(type))).toEqual(['photos', 'sla'])
  })
  it('แถวที่ถูกลบหรือไม่มีเลขงาน = โหลดของทุกงานในส่วนนั้น', () => {
    expect(scope(planFor('job_materials', { old: { id: 9 } }), 'materials')).toBe('all')
    expect(scope(planFor('job_materials', { old: { id: 9 } }), 'jobs')).toBe('all')
  })
  it('ตารางหรือ event ที่อ่านไม่ออก = โหลดทั้งบอร์ด', () => {
    expect(planFor('new_table', { new: {} })).toBe('full')
    expect(planFor('events', { new: {} })).toBe('full')
    expect(planFor('events', { old: { id: 1 } })).toBe('full')
  })
  it('ทุกตารางที่ฟังอยู่มีส่วนของตัวเอง ยกเว้นรูปวัตถุดิบที่บอร์ดไม่ได้แสดง', () => {
    for (const table of WATCH) expect(isNothing(planFor(table, { new: { id: 'j1', job_id: 'j1', type: 'x' } })), table).toBe(table === 'job_material_photos')
  })
  it('รวมแผน: ทั้งหมดชนะบางงาน · ทั้งบอร์ดชนะทุกอย่าง', () => {
    const a = planFor('job_plans', { new: { job_id: 'a' } }), b = planFor('job_plans', { new: { job_id: 'b' } })
    expect(scope(mergePlans(a, b), 'plans')).toEqual(['a', 'b'])
    expect(scope(mergePlans(a, plan(['plans'])), 'plans')).toBe('all')
    expect(mergePlans(a, 'full')).toBe('full')
    expect(isNothing(mergePlans(NOTHING, NOTHING))).toBe(true)
  })
  it('ข้อมูลเก่าเกินกำหนดโหลดใหม่: ม็อคอัพ 10 นาที · ทั้งบอร์ด 1 ชั่วโมง', () => {
    const wanted = plan(CORE)
    expect(agedPlan(wanted, null, 0)).toBe('full')
    expect(agedPlan(wanted, { fullAt: 0, specsAt: 0 }, UNSIGNALLED_MAX_AGE_MS - 1)).toBe(wanted)
    expect(parts(agedPlan(wanted, { fullAt: 0, specsAt: 0 }, UNSIGNALLED_MAX_AGE_MS))).toEqual(['jobs', 'photos', 'revisions', 'sla', 'specs'])
    expect(agedPlan(wanted, { fullAt: 0, specsAt: FULL_MAX_AGE_MS }, FULL_MAX_AGE_MS)).toBe('full')
  })
  it('กลับมาที่แท็บ: ไปไม่นานและ Realtime ไม่หลุด = ตรวจสถานะงานและม็อคอัพ · นอกนั้นโหลดทั้งบอร์ด', () => {
    const near = { awayMs: SHORT_AWAY_MS - 1, live: true, loadOk: true }
    expect(parts(returnPlan(near))).toEqual([...CORE, 'specs'].sort())
    expect(returnPlan({ ...near, awayMs: SHORT_AWAY_MS })).toBe('full')
    expect(returnPlan({ ...near, live: false })).toBe('full')
    expect(returnPlan({ ...near, loadOk: false })).toBe('full')
  })
})

describe('ตรวจซ้ำทุก 5 นาที', () => {
  it('ต่ออยู่ตรวจสถานะงานซ้ำกันสัญญาณหาย · หลุดอยู่โหลดทั้งบอร์ด เวลาอัปเดตจึงเป็นของข้อมูลจริง', () => {
    expect(parts(tickPlan(true))).toEqual(['jobs', 'sla'])
    expect(scope(tickPlan(true), 'jobs')).toBe('all')
    expect(tickPlan(false)).toBe('full')
  })
})

describe('ถามเฉพาะงานที่เปลี่ยนแล้วรวมกับของเดิม', () => {
  const covered = new Set(['a', 'b'])
  it('งานที่เพิ่งขึ้นบอร์ดถูกถามเสมอ แม้ส่วนนั้นไม่เปลี่ยน', () => {
    expect(jobsToAsk(undefined, covered, ['a', 'b', 'c'])).toEqual(['c'])
    expect(jobsToAsk(new Set(['b', 'x']), covered, ['a', 'b', 'c'])).toEqual(['b', 'c'])
    expect(jobsToAsk('all', covered, ['a', 'b'])).toEqual(['a', 'b'])
  })
  it('งานที่เปลี่ยนตอนไม่ได้อยู่ที่สถานีต้องถูกถามเมื่อกลับเข้าสถานี', () => {
    const onBoard = new Set(['a', 'b'])
    const after = coveredAfter(new Set(['b']), covered, [], onBoard)
    expect([...after]).toEqual(['a'])
    expect(jobsToAsk(undefined, after, ['a', 'b'])).toEqual(['b'])
    expect([...coveredAfter('all', covered, ['a'], onBoard)]).toEqual(['a'])
    expect([...coveredAfter(undefined, new Set(['a', 'gone']), ['b'], onBoard)]).toEqual(['a', 'b'])
  })
  it('แถวเดิมของงานที่ถามใหม่ถูกแทนที่ · งานที่พ้นบอร์ดหายไป', () => {
    const row = (job_id: string, v: number) => ({ job_id, v })
    expect(replaceJobs([row('a', 1), row('b', 1), row('gone', 1)], [row('b', 2)], ['b'], new Set(['a', 'b']))).toEqual([row('a', 1), row('b', 2)])
    expect(replaceJobs([row('a', 1)], [], ['a'], new Set(['a']))).toEqual([])
  })
})
