import { describe, expect, it } from 'vitest'
import { canRecordCutCount, cutCountBlocks, qtyText, qtyWord } from './cutCount'
import { translate } from '../i18n/word'
import { eventLine } from './history'

describe('จำนวนงานที่ตัดจนผ้าลูกค้าหมด', () => {
  it('ยังไม่นับ: แสดงรอนับหลังตัด (มียอดประมาณก็บอก) · นับแล้วหรืองานปกติแสดงจำนวน', () => {
    expect(qtyText({ qty: 0, unit: 'ชิ้น', countPending: true })).toBe('รอนับหลังตัด')
    expect(qtyText({ qty: 300, unit: 'ชิ้น', countPending: true })).toBe('รอนับหลังตัด (ประมาณ 300 ชิ้น)')
    expect(qtyText({ qty: 1200, unit: 'ชิ้น', countPending: false })).toBe('1,200 ชิ้น')
    expect(qtyText({ qty: 5, unit: 'ผืน' })).toBe('5 ผืน')
  })

  it('ภาษาพม่า: แปลทั้งข้อความรอนับและหน่วย', () => {
    const w = qtyWord({ qty: 300, unit: 'ชิ้น', countPending: true })
    expect(translate('my', w.th, w.vars)).toBe('ညှပ်ပြီးမှ ရေမယ် (ခန့်မှန်း 300 ခု)')
    const pending = qtyWord({ qty: 0, unit: 'ชิ้น', countPending: true })
    expect(translate('my', pending.th, pending.vars)).toBe('ညှပ်ပြီးမှ ရေမယ်')
  })

  const job = { countAfterCut: true, phase: 'production' as const, station: 'cut' as const, rework: undefined }
  it('ใครบันทึกจำนวนได้ ตรงกับฐานข้อมูล', () => {
    expect(canRecordCutCount(job, 'staff', ['cut'])).toBe(true)
    expect(canRecordCutCount(job, 'staff', ['print'])).toBe(false)
    expect(canRecordCutCount({ ...job, station: 'sew' }, 'staff', ['cut'])).toBe(false)
    expect(canRecordCutCount({ ...job, station: 'sew' }, 'production', [])).toBe(true)
    expect(canRecordCutCount({ ...job, station: 'qc_pack' }, 'admin', [])).toBe(true)
    expect(canRecordCutCount(job, 'qc', [])).toBe(false)
    expect(canRecordCutCount(job, 'manager', [])).toBe(false)
    expect(canRecordCutCount({ ...job, countAfterCut: false }, 'owner', [])).toBe(false)
    expect(canRecordCutCount({ ...job, phase: 'done' }, 'owner', [])).toBe(false)
    expect(canRecordCutCount({ ...job, rework: { qty: 2, reason: 'x' } }, 'owner', [])).toBe(false)
  })

  it('ยังไม่นับ: ตัดเสร็จและ QC เสร็จไม่ได้ (ผลิตจริง) · สถานีอื่นและขึ้นตัวอย่างกดได้', () => {
    expect(cutCountBlocks({ countPending: true, phase: 'production', station: 'cut' })).toBe(true)
    expect(cutCountBlocks({ countPending: true, phase: 'production', station: 'qc_pack' })).toBe(true)
    expect(cutCountBlocks({ countPending: true, phase: 'production', station: 'sew' })).toBe(false)
    expect(cutCountBlocks({ countPending: true, phase: 'sample', station: 'cut' })).toBe(false)
    expect(cutCountBlocks({ countPending: false, phase: 'production', station: 'cut' })).toBe(false)
  })

  it('ประวัติงาน: รับงานแบบรอนับ · นับได้ · แก้จำนวน', () => {
    const names = { station: () => 'ตัดงาน', step: () => '' }
    const row = (type: string, payload: Record<string, unknown>) => ({ id: 1, type, phase: 'production', station_code: 'cut', payload, at: '2026-12-08T03:00:00Z', by: null })
    expect(eventLine(row('received', { qty: 0, count_after_cut: true, sample: false }), names).detail).toBe('รอนับหลังตัด · ไม่ขึ้นตัวอย่าง')
    expect(eventLine(row('cut_counted', { qty: 480, from: null, estimate: 300 }), names)).toMatchObject({ title: 'นับหลังตัดได้ 480 ชิ้น', detail: 'ยอดประมาณเดิม 300 ชิ้น' })
    expect(eventLine(row('cut_counted', { qty: 482, from: 480 }), names).title).toBe('แก้จำนวนหลังตัด 480 → 482 ชิ้น')
  })
})
