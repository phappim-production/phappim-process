import { expect, it } from 'vitest'
import { checkPlanForm, planPill, planState } from './jobPlan'
import type { Job } from './model'

const now = new Date('2026-12-09T09:00:00+07:00')
const day = (d: string) => new Date(`${d}T17:00:00+07:00`)
const base: Job = {
  id: 'j', no: 'SC-1', customer: 'ลูกค้า', product: 'เสื้อยืด', unit: 'ตัว', qty: 50, due: day('2026-12-20'), since: day('2026-12-01'),
  route: 'plain', phase: 'production', station: 'cut', status: 'queued', sampleRound: 1, materials: { admin: true, qc: true, production: true },
}
const plan = (start: string, finish: string, reason: string | null = null) => ({ start, finish, reason, at: now })
const job = (patch: Partial<Job>): Job => ({ ...base, ...patch })

it('สถานะวันนัด: รอผลิต/เสร็จแล้วไม่นับ · ยังไม่นัด · ทัน · ไม่ทันวันส่ง · เลยวันที่นัด', () => {
  expect(planState(job({ phase: 'materials', station: undefined }), now)).toBeNull()
  expect(planState(job({ phase: 'done', plan: plan('2026-12-01', '2026-12-05') }), now)).toBeNull()
  expect(planState(job({}), now)).toBe('none')
  expect(planState(job({ phase: 'sample_review', station: undefined }), now)).toBe('none')
  expect(planState(job({ plan: plan('2026-12-09', '2026-12-20') }), now)).toBe('ok')
  expect(planState(job({ plan: plan('2026-12-09', '2026-12-21') }), now)).toBe('after_due')
  expect(planState(job({ plan: plan('2026-12-01', '2026-12-08') }), now)).toBe('overdue')
  expect(planState(job({ plan: plan('2026-12-01', '2026-12-09') }), now)).toBe('ok')
})

it('ป้ายวันนัด: ส้มเมื่อยังไม่นัด · เขียวเมื่อทัน · แดงเมื่อไม่ทันวันส่งหรือเลยวันที่นัด', () => {
  expect(planPill(job({}), now)).toEqual({ tone: 'warn', text: { th: 'ยังไม่นัดวันเสร็จ' } })
  expect(planPill(job({ plan: plan('2026-12-09', '2026-12-12') }), now)?.tone).toBe('ok')
  expect(planPill(job({ plan: plan('2026-12-09', '2026-12-12') }), now)?.text.th).toBe('คาดว่าเสร็จ {at}')
  expect(planPill(job({ plan: plan('2026-12-09', '2026-12-25') }), now)).toMatchObject({ tone: 'danger', text: { th: 'คาดว่าเสร็จ {at} · ไม่ทันวันส่ง' } })
  expect(planPill(job({ plan: plan('2026-12-01', '2026-12-05') }), now)).toMatchObject({ tone: 'danger', text: { th: 'เลยวันที่นัดเสร็จ {at}' } })
  expect(planPill(job({ phase: 'materials', station: undefined }), now)).toBeNull()
})

it('ฟอร์มนัดวัน: ตรวจวันที่เหมือนฐานข้อมูล · เลื่อนวันต้องมีเหตุผล · เตือนเมื่อเลยวันส่ง', () => {
  expect(checkPlanForm(job({}), '', '2026-12-12', '', now).error).toBe('เลือกวันเริ่มและวันคาดว่าเสร็จให้ครบ')
  expect(checkPlanForm(job({}), '2026-12-12', '2026-12-10', '', now).error).toBe('วันคาดว่าเสร็จต้องไม่ก่อนวันเริ่ม')
  expect(checkPlanForm(job({}), '2026-12-01', '2026-12-08', '', now).error).toBe('วันคาดว่าเสร็จต้องไม่ก่อนวันนี้')
  expect(checkPlanForm(job({}), '2026-12-09', '2026-12-12', '', now)).toEqual({ error: undefined, needsReason: false, afterDue: false })
  expect(checkPlanForm(job({}), '2026-12-09', '2026-12-25', '', now)).toEqual({ error: undefined, needsReason: false, afterDue: true })
  const planned = job({ plan: plan('2026-12-09', '2026-12-12') })
  expect(checkPlanForm(planned, '2026-12-09', '2026-12-12', 'x', now).error).toBe('วันที่ยังเหมือนเดิม · เปลี่ยนวันก่อนกดบันทึก')
  expect(checkPlanForm(planned, '2026-12-09', '2026-12-14', '  ', now)).toMatchObject({ needsReason: true, error: 'เลื่อนวันต้องบอกเหตุผล (แอดมินเห็นเหตุผลนี้เพื่อแจ้งลูกค้า)' })
  expect(checkPlanForm(planned, '2026-12-09', '2026-12-14', 'จักรเสีย', now).error).toBeUndefined()
})
