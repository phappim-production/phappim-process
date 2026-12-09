import { thaiDay, WORK_START, type Job } from './model.ts'
import { fromBangkokInput, toBangkokInput } from '../data/materialsCheck.ts'
import type { Tone } from '../components/tone.ts'
import type { Word } from '../i18n/word.ts'

export type JobPlan = NonNullable<Job['plan']>
export type PlanState = 'none' | 'ok' | 'after_due' | 'overdue'

const PLANNED_PHASES: readonly Job['phase'][] = ['sample', 'sample_review', 'production']

export function planState(j: Job, now: Date): PlanState | null {
  if (!PLANNED_PHASES.includes(j.phase)) return null
  if (!j.plan) return 'none'
  if (j.plan.finish.getTime() < now.getTime()) return 'overdue'
  if (thaiDay(j.plan.finish) > thaiDay(j.due)) return 'after_due'
  return 'ok'
}

export function planPill(j: Job, now: Date): { tone: Tone; text: Word } | null {
  const state = planState(j, now)
  if (!state) return null
  if (state === 'none' || !j.plan) return { tone: 'warn', text: { th: 'ยังไม่นัดวันเสร็จ' } }
  const at = { at: j.plan.finish, time: true }
  if (state === 'overdue') return { tone: 'danger', text: { th: 'เลยเวลานัดเสร็จ {at} น.', vars: { at } } }
  if (state === 'after_due') return { tone: 'danger', text: { th: 'คาดว่าเสร็จ {at} น. · ไม่ทันวันส่ง', vars: { at } } }
  return { tone: 'ok', text: { th: 'คาดว่าเสร็จ {at} น.', vars: { at } } }
}

export const planInput = (at: Date) => toBangkokInput(at)
export const firstStartInput = (now: Date) => `${thaiDay(now)}T${WORK_START}`

export type PlanCheck = { error?: string; needsReason: boolean; afterDue: boolean }

export function checkPlanForm(j: Job, start: string, finish: string, reason: string, now: Date): PlanCheck {
  const from = fromBangkokInput(start), to = fromBangkokInput(finish)
  const needsReason = !!j.plan
  const afterDue = !!to && thaiDay(to) > thaiDay(j.due)
  const same = !!j.plan && !!from && !!to && from.getTime() === j.plan.start.getTime() && to.getTime() === j.plan.finish.getTime()
  const error = !from || !to ? 'เลือกวันเวลาเริ่มและวันเวลาคาดว่าเสร็จให้ครบ'
    : to.getTime() <= from.getTime() ? 'เวลาคาดว่าเสร็จต้องหลังเวลาเริ่ม'
    : to.getTime() < now.getTime() - 60_000 ? 'เวลาคาดว่าเสร็จต้องไม่ก่อนตอนนี้'
    : same ? 'วันเวลายังเหมือนเดิม · เปลี่ยนก่อนกดบันทึก'
    : needsReason && !reason.trim() ? 'เลื่อนวันต้องบอกเหตุผล (แอดมินเห็นเหตุผลนี้เพื่อแจ้งลูกค้า)'
    : undefined
  return { error, needsReason, afterDue }
}
