import { thaiDay, WORK_END, type Job } from './model.ts'
import { fromBangkokInput, toBangkokInput } from '../data/materialsCheck.ts'
import type { Tone } from '../components/tone.ts'
import type { Word } from '../i18n/word.ts'

export type EtaState = 'none' | 'ok' | 'late'

export function etaState(j: Job, now: Date): EtaState | null {
  if (j.phase !== 'sample' && j.phase !== 'production') return null
  if (!j.station || j.station === 'outside') return null
  if (j.status !== 'doing' && j.status !== 'hold') return null
  if (!j.stationEta) return 'none'
  return j.stationEta.finish.getTime() < now.getTime() ? 'late' : 'ok'
}

export function etaPill(j: Job, now: Date): { tone: Tone; text: Word } | null {
  const state = etaState(j, now)
  if (!state) return null
  if (state === 'none' || !j.stationEta) return { tone: 'warn', text: { th: 'ยังไม่ใส่เวลาคาดว่าเสร็จ' } }
  const at = { at: j.stationEta.finish, time: true }
  if (state === 'late') return { tone: 'danger', text: { th: 'เลยเวลาคาดว่าเสร็จ {at} น.', vars: { at } } }
  return { tone: 'ok', text: { th: 'คาดว่าเสร็จ {at} น.', vars: { at } } }
}

function nextWorkDay(day: string): string {
  const d = new Date(`${day}T12:00:00+07:00`)
  do d.setUTCDate(d.getUTCDate() + 1)
  while (d.getUTCDay() === 0)
  return thaiDay(d)
}

// ตั้งต้นเลิกงานวันนี้ · เลยเวลาเลิกงานแล้ว = เลิกงานวันทำงานถัดไป (ไม่นับวันอาทิตย์) · เวลาเดิมที่ยังไม่ถึงใช้ต่อ
export function firstEtaInput(j: Job, now: Date): string {
  if (j.stationEta && j.stationEta.finish.getTime() >= now.getTime() - 60_000) return toBangkokInput(j.stationEta.finish)
  const today = thaiDay(now)
  const end = fromBangkokInput(`${today}T${WORK_END}`)
  return end && end.getTime() > now.getTime() ? `${today}T${WORK_END}` : `${nextWorkDay(today)}T${WORK_END}`
}

export type EtaCheck = { error?: string; needsReason: boolean; same: boolean }

// starting = กดเริ่มงานที่กลับเข้าคิวในรอบสถานีเดิม (เครื่องเต็มหลังแก้ปัญหา) · เวลาเดิมใช้ต่อได้ ไม่ต้องบันทึกซ้ำ
export function checkEtaForm(j: Job, value: string, reason: string, now: Date, starting = false): EtaCheck {
  const at = fromBangkokInput(value)
  const same = !!j.stationEta && !!at && at.getTime() === j.stationEta.finish.getTime()
  const needsReason = !!j.stationEta && !(starting && same)
  const error = !at ? 'เลือกวันและเวลาคาดว่าเสร็จ'
    : at.getTime() < now.getTime() - 60_000 ? 'เวลาคาดว่าเสร็จต้องไม่ก่อนตอนนี้'
    : same && !starting ? 'เวลายังเหมือนเดิม · เปลี่ยนก่อนกดบันทึก'
    : needsReason && !reason.trim() ? 'เลื่อนเวลาต้องบอกเหตุผล (แอดมินเห็นเหตุผลนี้เพื่อแจ้งลูกค้า)'
    : undefined
  return { error, needsReason, same }
}
