import { expect, it } from 'vitest'
import { canOpenPage, ROLE_LABELS, type EmployeeRole } from './access'
import { bottomBar, ROUTES, roleMenu, routeOf } from './menus'

const ROLES = Object.keys(ROLE_LABELS) as EmployeeRole[]
const names = (role: EmployeeRole) => roleMenu(role).flatMap(g => g.items.map(i => i.name))

it('ทุกเมนูของทุกบทบาทมีหน้าจริงและบทบาทนั้นเปิดได้', () => {
  for (const role of ROLES) {
    for (const item of roleMenu(role).flatMap(g => g.items)) {
      expect(ROUTES[item.hash], `${role} ${item.hash}`).toBeDefined()
      expect(canOpenPage(role, routeOf(item.hash).page), `${role} ${item.name}`).toBe(true)
    }
  }
})

it('แถบเมนูล่างบนมือถือไม่เกิน 5 ช่อง · เกินแล้วรวมไว้ใน "เพิ่มเติม" · เมนูที่เปิดอยู่ต้องเห็นบนแถบ', () => {
  for (const role of ROLES) {
    const all = roleMenu(role).flatMap(g => g.items).filter(i => i.hash !== '#/inbox')
    for (const { hash } of all) {
      const { shown, more } = bottomBar(roleMenu(role), hash)
      expect(shown.length + (more.length ? 1 : 0), role).toBeLessThanOrEqual(5)
      expect([...shown, ...more].length, role).toBe(all.length)
      expect(shown.some(i => i.hash === hash), `${role} ${hash}`).toBe(true)
    }
  }
})

it('เมนูตามบทบาท', () => {
  expect(names('manager')).toEqual(['ภาพรวมการผลิต', 'ใบงานทั้งหมด', 'ทุกสถานี', 'รายการรออนุมัติ', 'งานเคลม', 'รายงาน', 'กำหนดส่งลูกค้า', 'สต็อกวัตถุดิบ', 'ใบจัดซื้อ', 'งาน R&D', 'กล่องจดหมาย'])
  expect(names('admin')).toEqual(['ภาพรวมใบงาน', 'กำหนดส่งลูกค้า', 'จัดการใบงาน', 'ติดตามสถานี', 'งานเคลม', 'คิวการผลิต', 'รายงาน', 'สต็อกวัตถุดิบ', 'ใบจัดซื้อ', 'งาน R&D', 'คลังแพทเทิร์น', 'กล่องจดหมาย'])
  expect(names('production')).toEqual(['ภาพรวมแผนก', 'คิวงาน', 'สถานีที่ดูแล', 'ปัญหา / งานแก้', 'รายงานแผนก', 'กำหนดส่งลูกค้า', 'งานเคลม', 'สต็อกวัตถุดิบ', 'ใบจัดซื้อ', 'งาน R&D', 'คลังแพทเทิร์น', 'กล่องจดหมาย'])
  expect(names('supervisor')).toEqual(names('production'))
  expect(names('qc')).toEqual(['งานของฉัน', 'คิวงานสถานี', 'งานเคลม', 'สต็อกวัตถุดิบ', 'ประวัติการทำงาน', 'รายงานปัญหา', 'กล่องจดหมาย'])
  expect(names('staff')).toEqual(['งานของฉัน', 'คิวงานสถานี', 'ประวัติการทำงาน', 'รายงานปัญหา', 'กล่องจดหมาย'])
  expect(roleMenu('owner')[0].items.map(i => i.name)).toEqual(['ภาพรวมระบบ', 'ผู้ใช้งาน', 'บทบาทและสิทธิ์', 'จับคู่สถานี', 'บันทึกการเปลี่ยนแปลง', 'ตั้งค่าระบบ'])
})

it('คลังแพทเทิร์น: ฝ่ายผลิต แอดมิน เจ้าของ เปิดจากเมนู · คนหน้างานไม่เห็น', () => {
  const has = (role: EmployeeRole) => roleMenu(role).flatMap(g => g.items).some(i => i.hash === '#/patterns')
  expect(ROLES.filter(has).sort()).toEqual(['admin', 'owner', 'production', 'supervisor'])
  expect(ROLES.filter(r => canOpenPage(r, 'patterns')).sort()).toEqual(['admin', 'owner', 'production', 'supervisor'])
  expect(routeOf('#/cut-order')).toEqual({ page: 'cutOrder' })
  expect(ROLES.filter(r => !canOpenPage(r, 'cutOrder'))).toEqual(['purchasing'])
})

it('ลิงก์ที่ไม่รู้จักไปภาพรวม · ใบงานเปิดมุมมองค้นหา · คิวงานเปิดแท็บต้องทำตอนนี้', () => {
  expect(routeOf('#/nope')).toEqual({ page: 'overview' })
  expect(routeOf('#/jobs')).toEqual({ page: 'overview', overviewView: 'find' })
  expect(routeOf('#/queue').tab).toBe('todo')
  expect(routeOf('#/board').tab).toBe('board')
  expect(routeOf('#/sewing').tab).toBe('sewing')
  expect(routeOf('#/users').settingsTab).toBe('users')
})

it('งาน R&D เปิดได้ทุกบทบาทยกเว้น QC พนักงานสถานี และจัดซื้อ', () => {
  expect(ROLES.filter(r => !canOpenPage(r, 'develop')).sort()).toEqual(['purchasing', 'qc', 'staff'])
})

it('รายงานเปิดได้ทุกบทบาทยกเว้น QC พนักงานสถานี และจัดซื้อ', () => {
  for (const role of ROLES) expect(canOpenPage(role, 'reports'), role).toBe(role !== 'qc' && role !== 'staff' && role !== 'purchasing')
})

it('หน้าปัญหา/งานแก้ เปิดได้เฉพาะคนที่กดแก้หรือคุมงาน · ภาพรวมแผนกเฉพาะฝ่ายผลิต', () => {
  expect(ROLES.filter(r => canOpenPage(r, 'issues')).sort()).toEqual(['manager', 'owner', 'production', 'supervisor'])
  expect(ROLES.filter(r => canOpenPage(r, 'dept')).sort()).toEqual(['owner', 'production', 'supervisor'])
})

it('คิวการผลิตทั้งโรงงานเปิดตรงๆ ไม่ได้สำหรับพนักงานสถานีและ QC', () => {
  expect(ROLES.filter(r => !canOpenPage(r, 'queueAll')).sort()).toEqual(['purchasing', 'qc', 'staff'])
})

it('หน้าของผู้ดูแลระบบเปิดได้เฉพาะเจ้าของ · รายการรออนุมัติเฉพาะผู้บริหาร/เจ้าของ', () => {
  for (const page of ['sysOverview', 'roles', 'audit'] as const) expect(ROLES.filter(r => canOpenPage(r, page)), page).toEqual(['owner'])
  expect(ROLES.filter(r => canOpenPage(r, 'reviews')).sort()).toEqual(['manager', 'owner'])
})

it('กำหนดส่งลูกค้า: แอดมิน ผู้บริหาร ฝ่ายผลิต เจ้าของ เปิดได้ · พนักงานสถานีและ QC ไม่เห็น', () => {
  expect(ROLES.filter(r => !canOpenPage(r, 'deliveries')).sort()).toEqual(['purchasing', 'qc', 'staff'])
  expect(routeOf('#/deliveries')).toEqual({ page: 'deliveries' })
  for (const role of ['admin', 'manager', 'production', 'owner'] as EmployeeRole[]) expect(roleMenu(role).flatMap(g => g.items).some(i => i.hash === '#/deliveries'), role).toBe(true)
})

it('แถบล่างมือถือยังเห็นหน้าหลักของแต่ละบทบาทหลังเพิ่มเมนูกำหนดส่ง', () => {
  const shown = (role: EmployeeRole) => bottomBar(roleMenu(role), '#/').shown.map(i => i.hash)
  expect(shown('manager')).toContain('#/reviews')
  expect(shown('production')).toContain('#/issues')
  expect(shown('admin')).toEqual(expect.arrayContaining(['#/deliveries', '#/board']))
})

it('สต็อกวัตถุดิบ: ทุกบทบาทยกเว้นพนักงานสถานีเปิดได้ · QC มีในเมนูและแถบล่างมือถือ', () => {
  expect(ROLES.filter(r => !canOpenPage(r, 'stock'))).toEqual(['staff'])
  expect(routeOf('#/stock')).toEqual({ page: 'stock' })
  for (const role of ['admin', 'manager', 'production', 'supervisor', 'owner', 'qc'] as EmployeeRole[]) expect(roleMenu(role).flatMap(g => g.items).some(i => i.hash === '#/stock'), role).toBe(true)
  expect(bottomBar(roleMenu('qc'), '#/mine').shown.map(i => i.hash)).toContain('#/stock')
})

it('สต็อกวัตถุดิบ: พนักงานสถานีที่จับคู่ QC + Packing มีในเมนูและแถบล่าง · สถานีอื่นไม่มี', () => {
  const hasStock = (stations: string[]) => roleMenu('staff', stations).flatMap(g => g.items).some(i => i.hash === '#/stock')
  expect(hasStock(['qc_pack'])).toBe(true)
  expect(hasStock(['cut', 'qc_pack'])).toBe(true)
  expect(hasStock(['cut', 'sew'])).toBe(false)
  expect(hasStock([])).toBe(false)
  expect(bottomBar(roleMenu('staff', ['qc_pack']), '#/mine').shown.map(i => i.hash)).toContain('#/stock')
})

it('จัดซื้อ: เมนูใบจัดซื้อ สต็อก กล่องจดหมาย · เปิดหน้าโรงงานอื่นไม่ได้ · ลิงก์ #/ ไปใบจัดซื้อ', () => {
  expect(names('purchasing')).toEqual(['ใบจัดซื้อ', 'สต็อกวัตถุดิบ', 'กล่องจดหมาย'])
  expect(routeOf('#/purchase')).toEqual({ page: 'purchase' })
  for (const page of ['overview', 'board', 'issues', 'report', 'history', 'queueAll', 'dept', 'reports', 'deliveries', 'develop', 'patterns', 'cutOrder', 'mockup', 'artwork', 'placement', 'claims'] as const) {
    expect(canOpenPage('purchasing', page), page).toBe(false)
  }
  expect(ROLES.filter(r => canOpenPage(r, 'purchase')).sort()).toEqual(['admin', 'manager', 'owner', 'production', 'purchasing', 'supervisor'])
  expect(routeOf('#/expenses')).toEqual({ page: 'expenses' })
  expect(ROLES.filter(r => canOpenPage(r, 'expenses')).sort()).toEqual(['admin', 'manager', 'owner', 'purchasing'])
})

it('งานเคลม: QC และพนักงานที่จับคู่ QC + Packing เห็นในแถบล่าง · พนักงานสถานีอื่นและจัดซื้อเปิดไม่ได้', () => {
  expect(routeOf('#/claims')).toEqual({ page: 'claims' })
  expect(ROLES.filter(r => !canOpenPage(r, 'claims')).sort()).toEqual(['purchasing', 'staff'])
  expect(canOpenPage('staff', 'claims', ['sew', 'qc_pack'])).toBe(true)
  expect(canOpenPage('staff', 'claims', ['sew'])).toBe(false)
  const shown = (role: EmployeeRole, stations: string[] = []) => bottomBar(roleMenu(role, stations), '#/mine').shown.map(i => i.hash)
  expect(shown('qc')).toContain('#/claims')
  expect(shown('staff', ['qc_pack'])).toContain('#/claims')
  expect(roleMenu('staff', ['sew']).flatMap(g => g.items).some(i => i.hash === '#/claims')).toBe(false)
})

it('ใบจัดส่งมีข้อมูลผู้รับ QC + Packing และคนวางแผนส่งของเปิดได้ · พนักงานสถานีอื่นและจัดซื้อเปิดไม่ได้', () => {
  expect(routeOf('#/delivery-note')).toEqual({ page: 'deliveryNote' })
  expect(ROLES.filter(r => canOpenPage(r, 'deliveryNote')).sort()).toEqual(['admin', 'manager', 'owner', 'production', 'qc', 'supervisor'])
  expect(canOpenPage('staff', 'deliveryNote', ['sew', 'qc_pack'])).toBe(true)
  expect(canOpenPage('staff', 'deliveryNote', ['sew'])).toBe(false)
})
