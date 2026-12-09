import { expect, it } from 'vitest'
import { checkPlanForm, firstStartInput, planInput, planPill, planState } from './jobPlan'
import type { Job } from './model'

const now = new Date('2026-12-09T09:00:00+07:00')
const at = (s: string) => new Date(`${s}:00+07:00`)
const base: Job = {
  id: 'j', no: 'SC-1', customer: 'ลูกค้า', product: 'เสื้อยืด', unit: 'ตัว', qty: 50, due: at('2026-12-20T17:00'), since: at('2026-12-01T17:00'),
  route: 'plain', phase: 'production', station: 'cut', status: 'queued', sampleRound: 1, materials: { admin: true, qc: true, production: true },
}
const plan = (start: string, finish: string, reason: string | null = null) => ({ start: at(start), finish: at(finish), reason, at: now })
const job = (patch: Partial<Job>): Job => ({ ...base, ...patch })

it('สถานะวันนัด: รอผลิต/เสร็จแล้วไม่นับ · ยังไม่นัด · ทัน · ไม่ทันวันส่ง (เทียบแค่วัน) · เลยเวลานัด', () => {
  expect(planState(job({ phase: 'materials', station: undefined }), now)).toBeNull()
  expect(planState(job({ phase: 'done', plan: plan('2026-12-01T09:00', '2026-12-05T17:00') }), now)).toBeNull()
  expect(planState(job({}), now)).toBe('none')
  expect(planState(job({ phase: 'sample_review', station: undefined }), now)).toBe('none')
  expect(planState(job({ plan: plan('2026-12-09T09:00', '2026-12-20T23:30') }), now)).toBe('ok')
  expect(planState(job({ plan: plan('2026-12-09T09:00', '2026-12-21T08:00') }), now)).toBe('after_due')
  expect(planState(job({ plan: plan('2026-12-01T09:00', '2026-12-09T08:59') }), now)).toBe('overdue')
  expect(planState(job({ plan: plan('2026-12-01T09:00', '2026-12-09T10:00') }), now)).toBe('ok')
})

it('ป้ายวันนัดมีเวลา: ส้มเมื่อยังไม่นัด · เขียวเมื่อทัน · แดงเมื่อไม่ทันวันส่งหรือเลยเวลานัด', () => {
  expect(planPill(job({}), now)).toEqual({ tone: 'warn', text: { th: 'ยังไม่นัดวันเสร็จ' } })
  const ok = planPill(job({ plan: plan('2026-12-09T09:00', '2026-12-12T15:30') }), now)
  expect(ok).toMatchObject({ tone: 'ok', text: { th: 'คาดว่าเสร็จ {at} น.', vars: { at: { time: true } } } })
  expect(planPill(job({ plan: plan('2026-12-09T09:00', '2026-12-25T10:00') }), now)).toMatchObject({ tone: 'danger', text: { th: 'คาดว่าเสร็จ {at} น. · ไม่ทันวันส่ง' } })
  expect(planPill(job({ plan: plan('2026-12-01T09:00', '2026-12-05T17:00') }), now)).toMatchObject({ tone: 'danger', text: { th: 'เลยเวลานัดเสร็จ {at} น.' } })
  expect(planPill(job({ phase: 'materials', station: undefined }), now)).toBeNull()
})

it('ช่องวันเวลา: เวลาไทยเสมอ · เริ่มครั้งแรกเป็นวันนี้เวลาเริ่มงาน', () => {
  expect(planInput(at('2026-12-12T15:30'))).toBe('2026-12-12T15:30')
  expect(planInput(new Date('2026-12-12T20:00:00Z'))).toBe('2026-12-13T03:00')
  expect(firstStartInput(new Date('2026-12-09T20:00:00Z'))).toBe('2026-12-10T09:00')
})

it('ฟอร์มนัดวัน: ตรวจวันเวลาเหมือนฐานข้อมูล · เลื่อนวันต้องมีเหตุผล · เตือนเมื่อเลยวันส่ง', () => {
  expect(checkPlanForm(job({}), '', '2026-12-12T17:00', '', now).error).toBe('เลือกวันเวลาเริ่มและวันเวลาคาดว่าเสร็จให้ครบ')
  expect(checkPlanForm(job({}), '2026-12-12T09:00', '', '', now).error).toBe('เลือกวันเวลาเริ่มและวันเวลาคาดว่าเสร็จให้ครบ')
  expect(checkPlanForm(job({}), '2026-12-12T09:00', '2026-12-10T17:00', '', now).error).toBe('เวลาคาดว่าเสร็จต้องหลังเวลาเริ่ม')
  expect(checkPlanForm(job({}), '2026-12-12T13:00', '2026-12-12T13:00', '', now).error).toBe('เวลาคาดว่าเสร็จต้องหลังเวลาเริ่ม')
  expect(checkPlanForm(job({}), '2026-12-01T09:00', '2026-12-09T08:30', '', now).error).toBe('เวลาคาดว่าเสร็จต้องไม่ก่อนตอนนี้')
  expect(checkPlanForm(job({}), '2026-12-09T08:00', '2026-12-09T09:00', '', now).error).toBeUndefined()
  expect(checkPlanForm(job({}), '2026-12-09T09:00', '2026-12-20T23:00', '', now)).toEqual({ error: undefined, needsReason: false, afterDue: false })
  expect(checkPlanForm(job({}), '2026-12-09T09:00', '2026-12-21T09:00', '', now)).toEqual({ error: undefined, needsReason: false, afterDue: true })
  const planned = job({ plan: plan('2026-12-09T09:00', '2026-12-12T17:00') })
  expect(checkPlanForm(planned, '2026-12-09T09:00', '2026-12-12T17:00', 'x', now).error).toBe('วันเวลายังเหมือนเดิม · เปลี่ยนก่อนกดบันทึก')
  expect(checkPlanForm(planned, '2026-12-09T09:00', '2026-12-12T15:00', '  ', now)).toMatchObject({ needsReason: true, error: 'เลื่อนวันต้องบอกเหตุผล (แอดมินเห็นเหตุผลนี้เพื่อแจ้งลูกค้า)' })
  expect(checkPlanForm(planned, '2026-12-09T09:00', '2026-12-14T17:00', 'จักรเสีย', now).error).toBeUndefined()
})
