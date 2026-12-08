import type { EmployeeRole } from '../auth/access.ts'
import { translate, type Word } from '../i18n/word.ts'
import type { Job, StationCode } from '../proto/model.ts'

export const COUNT_PENDING = 'รอนับหลังตัด'
// ข้อความเดียวกับ private.missing_substeps ในฐานข้อมูล
export const CUT_COUNT_BLOCK = 'ยังไม่ได้บันทึกจำนวนที่นับได้หลังตัด (กด "บันทึกจำนวนที่นับได้")'

type QtyJob = Pick<Job, 'qty' | 'unit' | 'countPending'>

export function qtyWord(j: QtyJob): Word {
  const vars = { qty: j.qty.toLocaleString('th-TH'), unit: { th: j.unit } }
  if (!j.countPending) return { th: '{qty} {unit}', vars }
  return j.qty > 0 ? { th: 'รอนับหลังตัด (ประมาณ {qty} {unit})', vars } : { th: COUNT_PENDING }
}

export function qtyText(j: QtyJob): string {
  const w = qtyWord(j)
  return translate('th', w.th, w.vars)
}

// ตรงกับ public.record_cut_count: พนักงานบันทึกได้เฉพาะตอนงานอยู่สถานีตัด · ฝ่าย QC / ผู้จัดการบันทึกไม่ได้
export function canRecordCutCount(j: Pick<Job, 'countAfterCut' | 'phase' | 'station' | 'rework'>, role: EmployeeRole, myStations: StationCode[]): boolean {
  if (!j.countAfterCut || j.rework || !['materials', 'sample', 'production'].includes(j.phase)) return false
  if (role === 'owner' || role === 'admin' || role === 'production' || role === 'supervisor') return true
  return role === 'staff' && j.station === 'cut' && myStations.includes('cut')
}

export function cutCountBlocks(j: Pick<Job, 'countPending' | 'phase' | 'station'>): boolean {
  return !!j.countPending && j.phase === 'production' && (j.station === 'cut' || j.station === 'qc_pack')
}
