import { expect, it } from 'vitest'
import { checkEtaForm, etaPill, etaState, firstEtaInput } from './stationEta'
import { attachStationEtas, type StationEtaRow } from '../data/live'
import type { Job } from './model'

const at = (s: string) => new Date(`${s}:00+07:00`)
const now = at('2026-12-10T10:00')
const base: Job = {
  id: 'j', no: 'SC-1', customer: 'ลูกค้า', product: 'เสื้อยืด', unit: 'ตัว', qty: 50, due: at('2026-12-20T17:00'), since: at('2026-12-09T17:00'),
  route: 'normal', phase: 'production', station: 'print', status: 'doing', visit: 2, sampleRound: 1, materials: { admin: true, qc: true, production: true },
}
const job = (patch: Partial<Job>): Job => ({ ...base, ...patch })
const eta = (finish: string) => ({ finish: at(finish), from: null, reason: null, at: now })

it('สถานะเวลาสถานี: นับเฉพาะงานที่กำลังทำ/พักที่สถานีในโรงงาน', () => {
  expect(etaState(job({ status: 'queued' }), now)).toBeNull()
  expect(etaState(job({ status: 'out' }), now)).toBeNull()
  expect(etaState(job({ station: 'outside' }), now)).toBeNull()
  expect(etaState(job({ phase: 'materials' }), now)).toBeNull()
  expect(etaState(job({}), now)).toBe('none')
  expect(etaState(job({ status: 'hold', stationEta: eta('2026-12-10T15:00') }), now)).toBe('ok')
  expect(etaState(job({ stationEta: eta('2026-12-10T09:59') }), now)).toBe('late')
})

it('ป้ายเวลาสถานี: ส้มยังไม่ใส่ · เขียวยังไม่ถึง · แดงเลยเวลา', () => {
  expect(etaPill(job({}), now)).toEqual({ tone: 'warn', text: { th: 'ยังไม่ใส่เวลาคาดว่าเสร็จ' } })
  expect(etaPill(job({ stationEta: eta('2026-12-10T15:00') }), now)).toMatchObject({ tone: 'ok', text: { th: 'คาดว่าเสร็จ {at} น.' } })
  expect(etaPill(job({ stationEta: eta('2026-12-10T09:00') }), now)).toMatchObject({ tone: 'danger', text: { th: 'เลยเวลาคาดว่าเสร็จ {at} น.' } })
})

it('เวลาตั้งต้น: เลิกงานวันนี้ · เลยเลิกงานแล้วเป็นวันทำงานถัดไป (ข้ามอาทิตย์) · มีเวลาเดิมใช้เวลาเดิม', () => {
  expect(firstEtaInput(job({}), now)).toBe('2026-12-10T18:00')
  expect(firstEtaInput(job({}), at('2026-12-10T18:30'))).toBe('2026-12-11T18:00')
  expect(firstEtaInput(job({}), at('2026-12-12T19:00'))).toBe('2026-12-14T18:00')
  expect(firstEtaInput(job({ stationEta: eta('2026-12-11T13:05') }), now)).toBe('2026-12-11T13:05')
})

it('ตรวจฟอร์ม: ต้องเลือกเวลา · ไม่ก่อนตอนนี้ · เลื่อนต้องมีเหตุผล · เวลาเดิมไม่บันทึก', () => {
  expect(checkEtaForm(job({}), '', '', now).error).toBe('เลือกวันและเวลาคาดว่าเสร็จ')
  expect(checkEtaForm(job({}), '2026-12-10T09:00', '', now).error).toBe('เวลาคาดว่าเสร็จต้องไม่ก่อนตอนนี้')
  expect(checkEtaForm(job({}), '2026-12-10T15:00', '', now)).toEqual({ error: undefined, needsReason: false, same: false })
  const has = job({ stationEta: eta('2026-12-10T15:00') })
  expect(checkEtaForm(has, '2026-12-10T15:00', 'x', now).error).toBe('เวลายังเหมือนเดิม · เปลี่ยนก่อนกดบันทึก')
  expect(checkEtaForm(has, '2026-12-10T17:00', '  ', now)).toEqual({ error: 'เลื่อนเวลาต้องบอกเหตุผล (แอดมินเห็นเหตุผลนี้เพื่อแจ้งลูกค้า)', needsReason: true, same: false })
  expect(checkEtaForm(has, '2026-12-10T17:00', 'หมึกหมด', now).error).toBeUndefined()
})

it('ผูกเวลาสถานีจาก events เฉพาะรอบสถานีปัจจุบัน · ใช้รายการล่าสุด', () => {
  const row = (patch: Partial<StationEtaRow>, payload: StationEtaRow['payload']): StationEtaRow =>
    ({ job_id: 'j', station_code: 'print', phase: 'production', at: '2026-12-10T03:00:00Z', ...patch, payload })
  const rows = [
    row({}, { visit: 2, finish: '2026-12-10T08:00:00Z', from: null, reason: null }),
    row({ at: '2026-12-10T03:30:00Z' }, { visit: 2, finish: '2026-12-10T10:00:00Z', from: '2026-12-10T08:00:00Z', reason: ' หมึกหมด ' }),
    row({ at: '2026-12-10T04:00:00Z' }, { visit: 1, finish: '2026-12-10T11:00:00Z' }),
    row({ at: '2026-12-10T04:00:00Z', station_code: 'cut' }, { visit: 2, finish: '2026-12-10T11:00:00Z' }),
    row({ at: '2026-12-10T04:00:00Z', phase: 'sample' }, { visit: 2, finish: '2026-12-10T11:00:00Z' }),
  ]
  const [j] = attachStationEtas([job({})], rows)
  expect(j?.stationEta?.finish.toISOString()).toBe('2026-12-10T10:00:00.000Z')
  expect(j?.stationEta?.from?.toISOString()).toBe('2026-12-10T08:00:00.000Z')
  expect(j?.stationEta?.reason).toBe('หมึกหมด')
  expect(attachStationEtas([job({ visit: 3 })], rows)[0]?.stationEta).toBeUndefined()
  expect(attachStationEtas([job({ visit: undefined })], rows)[0]?.stationEta).toBeUndefined()
})

it('งานกลับเข้าคิวในรอบสถานีเดิม (เครื่องเต็มหลังแก้ปัญหา): กดเริ่มใช้เวลาเดิมได้ไม่ต้องมีเหตุผล · เปลี่ยนเวลาต้องมีเหตุผล', () => {
  const j = job({ status: 'queued', stationEta: eta('2026-12-10T15:00') })
  expect(checkEtaForm(j, '2026-12-10T15:00', '', now, true)).toEqual({ error: undefined, needsReason: false, same: true })
  expect(checkEtaForm(j, '2026-12-10T17:00', '', now, true)).toMatchObject({ needsReason: true, same: false, error: 'เลื่อนเวลาต้องบอกเหตุผล (แอดมินเห็นเหตุผลนี้เพื่อแจ้งลูกค้า)' })
  expect(checkEtaForm(j, '2026-12-10T17:00', 'เครื่องเต็ม', now, true).error).toBeUndefined()
})

it('เวลาเดิมเลยไปแล้ว: ตั้งต้นเป็นเวลาใหม่ ไม่ใช่เวลาที่เลยไป', () => {
  expect(firstEtaInput(job({ stationEta: eta('2026-12-10T09:00') }), now)).toBe('2026-12-10T18:00')
})
