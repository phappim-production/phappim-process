import { expect, it } from 'vitest'
import { canAckMockup, canAddExpense, canSeeExpenses, canSeeJobCosts, canApproveMockup, canCloseIssue, canCountStock, canEditMockup, canIssueStock, canManageStock, canPriceStock, canOpenPage, canReceiveStock, canSeeStockPrice, ROLE_LABELS, stockRole, type EmployeeRole } from './access'
import { cell, PERMISSIONS, ROLE_ORDER } from './permissions'

const row = (key: string) => PERMISSIONS.find(p => p.key === key)!

it('ตารางสิทธิ์ครบทุกบทบาท', () => {
  expect([...ROLE_ORDER].sort()).toEqual((Object.keys(ROLE_LABELS) as EmployeeRole[]).sort())
})

it('ตารางสิทธิ์ตรงกับที่หน้าเว็บใช้ (ปิดปัญหา · รายงาน · ภาพรวม · ตั้งค่า)', () => {
  for (const role of ROLE_ORDER) {
    expect(cell(row('close'), role) !== false, role).toBe(canCloseIssue(role, 'cut'))
    expect(cell(row('reports'), role) !== false, role).toBe(canOpenPage(role, 'reports'))
    expect(cell(row('overview'), role) !== false, role).toBe(canOpenPage(role, 'overview'))
    expect(cell(row('settings'), role) !== false, role).toBe(canOpenPage(role, 'settings'))
  }
})

it('ตารางสิทธิ์ค่าใช้จ่ายตรงกับที่หน้าเว็บใช้ · รายงานต้นทุนเห็นเฉพาะผู้บริหารและเจ้าของ', () => {
  for (const role of ROLE_ORDER) {
    expect(cell(row('expense'), role) === true, role).toBe(canAddExpense(role))
    expect(cell(row('expense'), role) !== false, role).toBe(canSeeExpenses(role))
    expect(cell(row('job_costs'), role) !== false, role).toBe(canSeeJobCosts(role))
  }
  expect(ROLE_ORDER.filter(canSeeJobCosts)).toEqual(['owner', 'manager'])
  expect(ROLE_ORDER.filter(canAddExpense)).toEqual(['owner', 'manager', 'admin', 'purchasing'])
})

it('ตารางสิทธิ์ม็อคอัพตรงกับที่หน้าเว็บใช้ · แอดมินอนุมัติใช้ผลิตเองได้', () => {
  for (const role of ROLE_ORDER) {
    expect(cell(row('mockup_edit'), role) !== false, role).toBe(canEditMockup(role))
    expect(cell(row('mockup_approve'), role) !== false, role).toBe(canApproveMockup(role))
    expect(cell(row('mockup_ack'), role) !== false, role).toBe(canAckMockup(role))
  }
  expect(canApproveMockup('admin')).toBe(true)
  expect(canApproveMockup('supervisor')).toBe(false)
  expect(canOpenPage('staff', 'artwork')).toBe(false)
})

it('ตารางสิทธิ์สต็อกตรงกับที่หน้าเว็บใช้ · QC และคนประจำ QC + Packing นับ เบิก คืน รับเข้าได้ · พนักงานสถานีอื่นไม่ได้', () => {
  for (const role of ROLE_ORDER.filter(r => r !== 'staff')) {
    expect(cell(row('stock'), role) !== false, role).toBe(canCountStock(role))
    expect(cell(row('stock'), role) === true, role).toBe(canIssueStock(role))
    expect(cell(row('stock_receive'), role) !== false, role).toBe(canReceiveStock(role) || canSeeStockPrice(role))
    expect(cell(row('stock_manage'), role) === true, role).toBe(canManageStock(role))
    expect(cell(row('stock_price'), role) === true, role).toBe(canPriceStock(role))
  }
  expect(ROLE_ORDER.filter(canPriceStock)).toEqual(['owner', 'manager', 'admin'])
  expect(canManageStock('manager') || canReceiveStock('manager') || canIssueStock('manager')).toBe(false)
  expect(canIssueStock('qc')).toBe(true)
  expect(canCountStock('staff') || canIssueStock('staff') || canOpenPage('staff', 'stock') || canOpenPage('staff', 'stock', ['cut', 'sew'])).toBe(false)
  expect(cell(row('stock'), 'staff')).toBe('คนประจำ QC + Packing')
  expect(stockRole('staff', ['cut', 'qc_pack'])).toBe('qc')
  expect(stockRole('staff', ['cut'])).toBe('staff')
  expect(stockRole('production', ['qc_pack'])).toBe('production')
  expect(canOpenPage('staff', 'stock', ['qc_pack'])).toBe(true)
  expect(canReceiveStock('qc') && canReceiveStock('production')).toBe(true)
  expect(canSeeStockPrice('qc') || canManageStock('qc') || canManageStock('production') || canReceiveStock('staff')).toBe(false)
})
