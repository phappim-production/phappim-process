import type { EmployeeRole } from './access.ts'

export type Cell = true | false | string
export type Permission = { key: string; name: string; roles: Partial<Record<EmployeeRole, Cell>> }

export const ROLE_ORDER: EmployeeRole[] = ['owner', 'manager', 'admin', 'production', 'supervisor', 'qc', 'staff', 'purchasing']

// ตรงกับ require_role / lock_job ในฐานข้อมูล · ฐานข้อมูลบังคับจริง ตารางนี้ใช้อธิบาย
export const PERMISSIONS: Permission[] = [
  { key: 'receive', name: 'รับงานใหม่ · บันทึกใบยืนยัน', roles: { owner: true, admin: true } },
  { key: 'station', name: 'เริ่ม / เสร็จ / พักงานที่สถานี', roles: {
    owner: true, production: true, supervisor: 'เฟสที่ดูแล', qc: 'QC + Packing', staff: 'สถานีที่จับคู่' } },
  { key: 'qc', name: 'บันทึกผล QC · ส่งแก้', roles: { owner: true, production: true, supervisor: 'เฟส 2', qc: true, staff: 'ถ้าจับคู่ QC' } },
  { key: 'issue', name: 'รายงานปัญหา (พักงาน)', roles: {
    owner: true, admin: true, production: true, supervisor: 'เฟสที่ดูแล', qc: 'QC + Packing', staff: 'สถานีที่จับคู่' } },
  { key: 'close', name: '"แก้แล้ว ทำต่อ"', roles: { owner: true, manager: 'ยกเว้นเย็บ', production: true, supervisor: true } },
  { key: 'insert', name: 'แทรกงานด่วนเข้าคิว', roles: { owner: true, manager: true, production: true, supervisor: true } },
  { key: 'skip', name: 'เริ่มข้ามคิว (ใส่เหตุผล)', roles: { owner: true, production: true, supervisor: true, qc: true, staff: 'สถานีที่จับคู่' } },
  { key: 'sew', name: 'เริ่มเย็บ · จัดการจักร · แจ้งจักรเสีย', roles: { owner: true, production: true, supervisor: 'เฟส 2' } },
  { key: 'outsource', name: 'ส่งออกบริษัทภายนอก · รับกลับ · แบ่งงาน', roles: { owner: true, admin: true } },
  { key: 'admin', name: 'ฟิล์ม · ผลตัวอย่าง · แนบใบที่ลูกค้าเซ็น · รูปม็อคอัพ', roles: { owner: true, admin: true } },
  { key: 'mockup_edit', name: 'ม็อคอัพกำกับสเปก: อัปโหลดภาพ · ทำร่าง · อนุมัติใช้ผลิตเอง', roles: { owner: true, admin: true } },
  { key: 'mockup_approve', name: 'ม็อคอัพกำกับสเปก: อนุมัติ · ส่งกลับแก้ (ฉบับที่ส่งมาตรวจ)', roles: { owner: true, admin: true, manager: 'งานเริ่มผลิตแล้วก็ได้', production: 'ก่อนเริ่มผลิต' } },
  { key: 'mockup_ack', name: 'ม็อคอัพกำกับสเปก: รับทราบสเปก', roles: { owner: true, production: true, supervisor: true, qc: 'QC + Packing', staff: 'สถานีที่จับคู่' } },
  { key: 'stock', name: 'สต็อกวัตถุดิบ: นับ · เบิก · คืน', roles: { owner: true, admin: 'นับ', production: true, qc: true, staff: 'คนประจำ QC + Packing' } },
  { key: 'stock_receive', name: 'สต็อกวัตถุดิบ: รับเข้า · ดูราคา', roles: { owner: true, manager: 'ดูราคา', admin: true, production: 'รับเข้า (ไม่ใส่ราคา)', qc: 'รับเข้า (ไม่ใส่ราคา)', staff: 'คนประจำ QC + Packing รับเข้า (ไม่ใส่ราคา)' } },
  { key: 'stock_manage', name: 'สต็อกวัตถุดิบ: เพิ่มชนิดของ · บันทึกสั่งซื้อ · รูปบิล', roles: { owner: true, admin: true } },
  { key: 'stock_price', name: 'สต็อกวัตถุดิบ: ใส่ราคา · แก้ราคา', roles: { owner: true, manager: true, admin: true } },
  { key: 'purchase_issue', name: 'ใบจัดซื้อ: ออกใบจากรายการวัตถุดิบ · แก้ · ยกเลิก', roles: { owner: true, admin: true, production: true } },
  { key: 'purchase_order', name: 'ใบจัดซื้อ: บันทึกสั่งซื้อแล้ว · วันของถึง · ได้รับของ', roles: { owner: true, admin: true, production: true, purchasing: true } },
  { key: 'purchase_price', name: 'ใบจัดซื้อ: ใส่ราคา · ดูราคา', roles: { owner: true, manager: true, admin: true, purchasing: true } },
  { key: 'expense', name: 'ค่าใช้จ่ายของงาน: บันทึก · ยกเลิก', roles: { owner: true, manager: true, admin: true, purchasing: true } },
  { key: 'job_costs', name: 'รายงานค่าใช้จ่ายต่องาน · ต้นทุนรวมของงาน', roles: { owner: true, manager: true } },
  { key: 'claim_report', name: 'รายงานงานเคลม', roles: { owner: true, manager: true } },
  { key: 'develop_order', name: 'งาน R&D: สั่งงาน · แก้ใบ · ยกเลิกใบของตัวเอง', roles: { owner: true, manager: 'ยกเลิกได้ทุกใบ', admin: true, production: true } },
  { key: 'develop_work', name: 'งาน R&D: รับงาน · บันทึกผล', roles: { owner: true, production: true } },
  { key: 'overview', name: 'ดูภาพรวมทั้งโรงงาน', roles: { owner: true, manager: true, admin: true } },
  { key: 'reports', name: 'ดูรายงาน', roles: { owner: true, manager: true, admin: true, production: true, supervisor: true } },
  { key: 'review', name: 'รับทราบรายการรอผู้บริหาร', roles: { owner: true, manager: true } },
  { key: 'settings', name: 'ตั้งค่าระบบ · ผู้ใช้ · จับคู่สถานี · บันทึกการเปลี่ยนแปลง', roles: { owner: true } },
]

export function cell(p: Permission, role: EmployeeRole): Cell {
  return p.roles[role] ?? false
}
