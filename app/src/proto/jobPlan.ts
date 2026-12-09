import { thaiDay, thaiWorkEnd, type Job } from './model.ts'
import type { Tone } from '../components/tone.ts'
import type { Word } from '../i18n/word.ts'

export type JobPlan = NonNullable<Job['plan']>
export type PlanState = 'none' | 'ok' | 'after_due' | 'overdue'

const PLANNED_PHASES: readonly Job['phase'][] = ['sample', 'sample_review', 'production']

export function planState(j: Job, now: Date): PlanState | null {
  if (!PLANNED_PHASES.includes(j.phase)) return null
  if (!j.plan) return 'none'
  if (j.plan.finish < thaiDay(now)) return 'overdue'
  if (j.plan.finish > thaiDay(j.due)) return 'after_due'
  return 'ok'
}

export const planDate = (day: string) => thaiWorkEnd(day)

export function planPill(j: Job, now: Date): { tone: Tone; text: Word } | null {
  const state = planState(j, now)
  if (!state) return null
  if (state === 'none' || !j.plan) return { tone: 'warn', text: { th: 'ยังไม่นัดวันเสร็จ' } }
  const at = { at: planDate(j.plan.finish) }
  if (state === 'overdue') return { tone: 'danger', text: { th: 'เลยวันที่นัดเสร็จ {at}', vars: { at } } }
  if (state === 'after_due') return { tone: 'danger', text: { th: 'คาดว่าเสร็จ {at} · ไม่ทันวันส่ง', vars: { at } } }
  return { tone: 'ok', text: { th: 'คาดว่าเสร็จ {at}', vars: { at } } }
}

export type PlanCheck = { error?: string; needsReason: boolean; afterDue: boolean }

export function checkPlanForm(j: Job, start: string, finish: string, reason: string, now: Date): PlanCheck {
  const changed = !!j.plan && (j.plan.start !== start || j.plan.finish !== finish)
  const needsReason = !!j.plan
  const afterDue = !!finish && finish > thaiDay(j.due)
  const error = !start || !finish ? 'เลือกวันเริ่มและวันคาดว่าเสร็จให้ครบ'
    : finish < start ? 'วันคาดว่าเสร็จต้องไม่ก่อนวันเริ่ม'
    : finish < thaiDay(now) ? 'วันคาดว่าเสร็จต้องไม่ก่อนวันนี้'
    : j.plan && !changed ? 'วันที่ยังเหมือนเดิม · เปลี่ยนวันก่อนกดบันทึก'
    : needsReason && !reason.trim() ? 'เลื่อนวันต้องบอกเหตุผล (แอดมินเห็นเหตุผลนี้เพื่อแจ้งลูกค้า)'
    : undefined
  return { error, needsReason, afterDue }
}
