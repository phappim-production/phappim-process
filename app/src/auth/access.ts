export const ROLE_LABELS = {
  owner: 'เจ้าของระบบ',
  supervisor: 'ผู้ควบคุมงาน',
  admin: 'แอดมิน',
  qc: 'ฝ่าย QC',
  production: 'ฝ่ายผลิต',
  manager: 'ผู้บริหาร',
  staff: 'พนักงานสถานี',
  purchasing: 'จัดซื้อ',
} as const

export type EmployeeRole = keyof typeof ROLE_LABELS
export type PageKey = 'overview' | 'board' | 'reports' | 'settings' | 'system' | 'inbox' | 'label'
  | 'issues' | 'report' | 'history' | 'queueAll' | 'dept' | 'reviews' | 'deliveries' | 'sysOverview' | 'roles' | 'audit' | 'mockup' | 'artwork' | 'words' | 'stock' | 'placement' | 'develop' | 'patterns' | 'cutOrder' | 'purchase' | 'expenses' | 'claims' | 'deliveryNote'

export type FactoryView = 'overview' | 'board' | 'issues' | 'report' | 'history' | 'queueAll' | 'dept' | 'reviews' | 'deliveries'
export const FACTORY_VIEWS: readonly PageKey[] = ['overview', 'board', 'issues', 'report', 'history', 'queueAll', 'dept', 'reviews', 'deliveries']

// ฐานข้อมูลบังคับเอง หน้าเว็บใช้แสดงและกรองงาน
export const SECTION_LABELS = {
  1: 'เฟส 1 พิมพ์-รีด-ตัด',
  2: 'เฟส 2 เย็บ-QC',
} as const

export type Section = keyof typeof SECTION_LABELS

export function toSection(value: unknown): Section | null {
  return value === 1 || value === 2 ? value : null
}

// ผู้ควบคุมงานไม่กำหนดเฟส = คุมได้ทั้ง 2 เฟส จึงบอกให้ชัด ไม่ปล่อยว่าง
export function roleLabel(role: EmployeeRole, section: Section | null): string {
  if (role !== 'supervisor') return ROLE_LABELS[role]
  return `${ROLE_LABELS.supervisor} · ${section ? SECTION_LABELS[section] : 'ทุกเฟส'}`
}

export function isEmployeeRole(role: unknown): role is EmployeeRole {
  return typeof role === 'string' && Object.hasOwn(ROLE_LABELS, role)
}

// ตรงกับ close_issue · แอดมินไม่แก้ปัญหาของสถานี · เย็บที่พักใช้ resume_sewing ซึ่งจ่ายจักร จึงเป็นของฝ่ายผลิต
export function canCloseIssue(role: EmployeeRole, station: string | null | undefined): boolean {
  const floor = role === 'production' || role === 'supervisor' || role === 'owner'
  return station === 'sew' ? floor : floor || role === 'manager'
}

// ตรงกับ submit_delay_report · พนักงานสถานีและ QC รายงานได้เฉพาะงานที่อยู่สถานีของตัวเอง (QC = QC + Packing)
export const canReportDelay = (role: EmployeeRole, atMyStation: boolean) =>
  ['owner', 'admin', 'production', 'supervisor', 'qc', 'staff'].includes(role) && ((role !== 'staff' && role !== 'qc') || atMyStation)

// ตรงกับ cancel_job · ยกเลิกออเดอร์เป็นการตัดสินใจทางธุรกิจ ฝ่ายผลิต/แอดมินไม่มีสิทธิ์
export function canCancelJob(role: EmployeeRole): boolean {
  return role === 'manager' || role === 'owner'
}

// จัดซื้อใช้แค่ใบจัดซื้อ สต็อก และกล่องจดหมาย · ไม่เห็นบอร์ด/คิว/รายงานของโรงงาน
const PURCHASING_PAGES: readonly PageKey[] = ['purchase', 'expenses', 'stock', 'inbox', 'system', 'words', 'label']

export function canOpenPage(role: EmployeeRole, page: PageKey, stations: readonly string[] = []): boolean {
  if (role === 'purchasing') return PURCHASING_PAGES.includes(page)
  switch (page) {
    case 'settings':
    case 'sysOverview':
    case 'roles':
    case 'audit':
      return role === 'owner'
    case 'reviews':
      return role === 'manager' || role === 'owner'
    case 'issues':
      return role === 'production' || role === 'supervisor' || role === 'owner' || role === 'manager'
    case 'dept':
      return role === 'production' || role === 'supervisor' || role === 'owner'
    case 'reports':
      return role !== 'qc' && role !== 'staff'
    // ภาพรวม (รับงานเพิ่มได้ไหม · งานเสี่ยงทั้งโรงงาน) เป็นข้อมูลสำหรับคนตัดสินใจ · คนหน้างานใช้บอร์ดของตัวเอง
    case 'overview':
      return role === 'owner' || role === 'admin' || role === 'manager'
    case 'artwork':
      return role !== 'staff'
    // คิวทั้งโรงงานเป็นของคนวางแผน · staff/QC เห็นแค่คิวสถานีของตัวเองที่บอร์ด
    case 'queueAll':
      return role !== 'staff' && role !== 'qc'
    // วางแผนส่งของให้ลูกค้า · คนหน้างานไม่ต้องเห็นกำหนดส่งทั้งโรงงาน
    case 'deliveries':
      return role !== 'staff' && role !== 'qc'
    // QC แพ็กของแล้วพิมพ์ใบให้คนขับ · ใบมีเบอร์และที่อยู่ลูกค้า สถานีอื่นจึงไม่เห็น
    case 'deliveryNote':
      return stockRole(role, stations) !== 'staff'
    case 'stock':
      return stockRole(role, stations) !== 'staff'
    case 'develop':
      return role !== 'staff' && role !== 'qc'
    case 'patterns':
      return role === 'owner' || role === 'admin' || role === 'production' || role === 'supervisor'
    case 'purchase':
      return canSeePurchase(role)
    case 'expenses':
      return canSeeExpenses(role)
    case 'claims':
      return stockRole(role, stations) !== 'staff'
    default:
      return true
  }
}

// ตรงกับ start/save/approve/ack_mockup_sheet ในฐานข้อมูล · แอดมินทำร่างและอนุมัติใช้ผลิตเองได้
// ตรงกับ save_job_placement / save_placement_standard · ทุกบทบาทเปิดดูและพิมพ์ใบสั่งผลิตได้
export const canEditPlacement = (role: EmployeeRole) => role === 'admin' || role === 'owner'
export const canEditMockup = (role: EmployeeRole) => role === 'admin' || role === 'owner'
export const canApproveMockup = (role: EmployeeRole) => ['owner', 'admin', 'manager', 'production'].includes(role)
// ตรงกับ return_mockup_sheet: แอดมินเป็นคนทำม็อคอัพ จึงส่งกลับให้ตัวเองแก้ไม่ได้
export const canReturnMockup = (role: EmployeeRole) => ['owner', 'manager', 'production'].includes(role)
export const canAckMockup = (role: EmployeeRole) => ['owner', 'production', 'supervisor', 'qc', 'staff'].includes(role)
export const canSeeMockupDraft = (role: EmployeeRole) => ['owner', 'manager', 'admin', 'production', 'supervisor'].includes(role)

// ตรงกับ private.staff_at_qc_pack: staff ที่จับคู่ QC + Packing ใช้สต็อกเท่าบทบาท QC
export const stockRole = (role: EmployeeRole, stations: readonly string[]): EmployeeRole =>
  role === 'staff' && stations.includes('qc_pack') ? 'qc' : role

// ตรงกับ save_stock_item / count_stock / issue_stock / receive_stock และ RLS ของ stock_costs
export const canUseStock = (role: EmployeeRole) => role === 'admin' || role === 'production' || role === 'owner'
export const canCountStock = (role: EmployeeRole) => canUseStock(role) || role === 'qc'
export const canReceiveStock = (role: EmployeeRole) => canCountStock(role)
export const canManageStock = (role: EmployeeRole) => role === 'admin' || role === 'owner'
export const canIssueStock = (role: EmployeeRole) => role === 'production' || role === 'qc' || role === 'owner'
// ตรงกับ set_stock_cost / fix_stock_cost / stock_opening_unpriced · รูปบิลยังเป็นของแอดมิน (add_stock_photos)
export const canPriceStock = (role: EmployeeRole) => role === 'admin' || role === 'manager' || role === 'owner'
export const canSeeStockPrice = (role: EmployeeRole) => role === 'admin' || role === 'manager' || role === 'owner'

// ตรงกับ save / take / finish / cancel_develop_order · ยกเลิกได้เฉพาะคนสั่งหรือผู้บริหาร
export const canOrderDevelop = (role: EmployeeRole) => ['owner', 'admin', 'manager', 'production'].includes(role)
export const canWorkDevelop = (role: EmployeeRole) => role === 'production' || role === 'owner'
export const canCancelDevelop = (role: EmployeeRole, mine: boolean) => role === 'owner' || role === 'manager' || (mine && canOrderDevelop(role))
export const canOpenProductionFromDevelop = (role: EmployeeRole) => role === 'admin' || role === 'owner'

// สิ่งที่แต่ละบทบาททำได้ในระบบ · ให้คนเพิ่งได้บัญชีรู้ทันทีว่าตัวเองมีหน้าที่อะไร (ฐานข้อมูลบังคับสิทธิ์จริงอีกชั้น)
export const ROLE_CAN: Record<EmployeeRole, string[]> = {
  owner: ['ทำได้ทุกอย่างในระบบ', 'ตั้งค่าสถานี จักร สินค้า และบัญชีพนักงาน', 'ดูรายงานทั้งโรงงาน'],
  admin: ['รับงานใหม่ และบันทึกใบยืนยันการผลิต', 'แนบใบที่ลูกค้าเซ็น (PDF / รูป) · บันทึกฟิล์ม / ผลตัวอย่าง', 'รับเคลมจากลูกค้า และบันทึกส่งคืน', 'ตามงานและตอบลูกค้าว่างานถึงไหน'],
  production: ['เริ่ม / เสร็จ / พักงาน ทุกสถานีผลิต', 'จ่ายจักร จองจักร และแจ้งจักรเสีย', 'แทรกงานด่วนเข้าคิว (ต้องใส่เหตุผล)'],
  supervisor: ['เริ่ม / เสร็จ / พักงาน ในเฟสที่ดูแล', 'แทรกงานด่วนเข้าคิว (ต้องใส่เหตุผล)'],
  qc: ['ตรวจ QC + Packing และบันทึกจำนวนผ่าน', 'ส่งชิ้นที่ไม่ผ่านกลับไปแก้', 'พิมพ์ใบจัดส่งให้คนขับ', 'ตรวจของที่ลูกค้าส่งเคลม', 'นับ เบิก คืน และรับวัตถุดิบเข้าในหน้าสต็อก'],
  manager: ['ดูภาพรวมและรายงานทั้งโรงงาน', 'ตัดสินงานเคลม: แก้ของเดิม ผลิตใหม่ หรือไม่รับเคลม', 'ใส่ราคาในใบจัดซื้อ ค่าใช้จ่ายของงาน และสต็อก', 'แทรกงานด่วนเข้าคิว (ต้องใส่เหตุผล)'],
  staff: ['เริ่ม / เสร็จ / พักงาน เฉพาะสถานีที่เจ้าของจับคู่ให้', 'รายงานปัญหาของงานที่สถานีตัวเอง'],
  purchasing: ['รับใบจัดซื้อจากแอดมิน / ฝ่ายผลิต แล้วสั่งของกับร้าน', 'บันทึกวันที่ของจะถึง และติ๊กว่าได้รับของแล้ว', 'ใส่ราคาที่ซื้อ · ดูสต็อกวัตถุดิบ'],
}

// ตรงกับ save_pattern / archive_pattern · ผู้ควบคุมงานดูคลังได้แต่ไม่นำเข้า
export const canEditPatterns = (role: EmployeeRole) => role === 'owner' || role === 'admin' || role === 'production'

// ตรงกับ issue_cut_order · ฝ่ายผลิตเป็นคนออกใบสั่งตัด
export const canIssueCutOrder = (role: EmployeeRole) => role === 'owner' || role === 'production'

// ตรงกับ RLS และ issue / update / cancel_purchase_order · mark_po_ordered / receive_po_line · set_po_price
export const canSeePurchase = (role: EmployeeRole) => ['owner', 'manager', 'admin', 'production', 'supervisor', 'purchasing'].includes(role)
export const canIssuePurchase = (role: EmployeeRole) => role === 'owner' || role === 'admin' || role === 'production'
export const canOrderPurchase = (role: EmployeeRole) => canIssuePurchase(role) || role === 'purchasing'
export const canSetPurchasePrice = (role: EmployeeRole) => ['owner', 'manager', 'admin', 'purchasing'].includes(role)
export const canSeePurchasePrice = (role: EmployeeRole) => canSetPurchasePrice(role)

// ตรงกับ add_job_expense / void_job_expense และ RLS ของ job_expenses
export const canAddExpense = (role: EmployeeRole) => ['owner', 'manager', 'admin', 'purchasing'].includes(role)
export const canSeeExpenses = (role: EmployeeRole) => canAddExpense(role)
export const canSeeJobCosts = (role: EmployeeRole) => role === 'owner' || role === 'manager'

// ตรงกับ open / return / cancel_claim · inspect_claim (ส่งบทบาทที่ผ่าน stockRole แล้ว) · decide_claim
export const canReceiveClaim = (role: EmployeeRole) => role === 'admin' || role === 'owner'
export const canInspectClaim = (role: EmployeeRole) => role === 'qc' || role === 'owner'
export const canDecideClaim = (role: EmployeeRole) => role === 'manager' || role === 'owner'
