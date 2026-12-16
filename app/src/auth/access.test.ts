import { expect, it } from 'vitest'
import { canCancelJob, canCloseIssue, canEditPatterns, canIssueCutOrder, canIssuePurchase, canOrderPurchase, canReportDelay, canSeePurchasePrice, canSetPurchasePrice, ROLE_CAN, ROLE_LABELS, type EmployeeRole } from './access'
import { MY } from '../i18n/my'

// ต้องตรงกับ close_issue / resume_sewing ในฐานข้อมูล
it('ปิดปัญหาได้เฉพาะฝ่ายผลิต ผู้บริหาร เจ้าของ · แอดมินกับ QC ไม่ได้', () => {
  const allowed: EmployeeRole[] = ['owner', 'production', 'supervisor', 'manager']
  for (const role of ['owner', 'production', 'supervisor', 'manager', 'admin', 'qc'] as EmployeeRole[]) {
    expect(canCloseIssue(role, 'cut'), role).toBe(allowed.includes(role))
    expect(canCloseIssue(role, 'qc_pack'), role).toBe(allowed.includes(role))
  }
})

it('งานเย็บที่พัก ต้องจ่ายจักร จึงเป็นของฝ่ายผลิตเท่านั้น', () => {
  expect(canCloseIssue('production', 'sew')).toBe(true)
  expect(canCloseIssue('owner', 'sew')).toBe(true)
  expect(canCloseIssue('manager', 'sew')).toBe(false)
  expect(canCloseIssue('admin', 'sew')).toBe(false)
})

it('ยกเลิกงานได้เฉพาะผู้บริหารและเจ้าของ', () => {
  for (const role of Object.keys(ROLE_LABELS) as EmployeeRole[]) {
    expect(canCancelJob(role), role).toBe(role === 'manager' || role === 'owner')
  }
})

it('รายงานล่าช้า: พนักงานและ QC ส่งได้เฉพาะงานที่อยู่สถานีของตัวเอง · บทบาทอื่นตาม submit_delay_report · ผู้บริหารไม่ได้', () => {
  expect(canReportDelay('staff', true)).toBe(true)
  expect(canReportDelay('staff', false)).toBe(false)
  expect(canReportDelay('qc', true)).toBe(true)
  expect(canReportDelay('qc', false)).toBe(false)
  for (const role of ['owner', 'admin', 'production', 'supervisor'] as EmployeeRole[]) expect(canReportDelay(role, false), role).toBe(true)
  expect(canReportDelay('manager', true)).toBe(false)
})

it('หน้าบัญชีของพนักงานสถานีและ QC บอกหน้าที่เป็นภาษาพม่าได้ครบ', () => {
  expect([...ROLE_CAN.staff, ...ROLE_CAN.qc].filter(th => !(th in MY))).toEqual([])
})

it('นำเข้าแพทเทิร์น = ฝ่ายผลิต แอดมิน เจ้าของ · ออกใบสั่งตัด = ฝ่ายผลิต เจ้าของ (ตรงกับฐานข้อมูล)', () => {
  const roles = Object.keys(ROLE_LABELS) as EmployeeRole[]
  expect(roles.filter(canEditPatterns).sort()).toEqual(['admin', 'owner', 'production'])
  expect(roles.filter(canIssueCutOrder).sort()).toEqual(['owner', 'production'])
})

it('สิทธิ์ใบจัดซื้อตรงกับฐานข้อมูล (issue / mark_po_ordered / set_po_price / RLS ราคา)', () => {
  const roles = Object.keys(ROLE_LABELS) as EmployeeRole[]
  expect(roles.filter(canIssuePurchase).sort()).toEqual(['admin', 'owner', 'production'])
  expect(roles.filter(canOrderPurchase).sort()).toEqual(['admin', 'owner', 'production', 'purchasing'])
  expect(roles.filter(canSetPurchasePrice).sort()).toEqual(['admin', 'manager', 'owner', 'purchasing'])
  expect(roles.filter(canSeePurchasePrice).sort()).toEqual(['admin', 'manager', 'owner', 'purchasing'])
})
