// ตารางสิทธิ์ RPC ใน schema public · gate = อาร์กิวเมนต์ของ private.require_role ตัวแรกในฟังก์ชัน (ต้องตรงกับ SQL)
// ไม่มี require_role: active = ทุกบัญชีที่เปิดอยู่ · job = ตรวจบทบาท/สถานีหลังหางาน · upload = ตรวจด้วยใบรับรองไฟล์
export const RPC_POLICY = {
  save_confirmation_draft: { gate: ['admin'] },
  cancel_confirmation_draft: { gate: ['admin'] },
  receive_job: { gate: ['admin'] },
  attach_confirmation_pdf: { gate: ['admin'] },
  set_customer_signature: { gate: ['admin'] },
  set_approver_signature: { gate: ['admin'] },
  job_customer_signature: { scope: 'active' },
  revise_job_spec: { gate: ['admin'] },
  ack_confirmation_revision: { gate: ['supervisor', 'qc'], station: true },
  confirmation_revision_flags: { scope: 'active' },
  ack_mockup_sheet: { gate: ['production', 'supervisor', 'qc'] },

  set_job_materials: { gate: ['admin', 'production'] },
  add_job_material: { gate: ['admin', 'production'] },
  set_material_eta: { gate: ['admin', 'production'] },
  check_material: { gate: ['admin', 'production'] },
  add_material_photos: { gate: ['admin'] },
  remove_material_photo: { gate: ['admin'] },
  release_job: { gate: ['admin'] },

  save_stock_item: { gate: ['admin', 'production'] },
  count_stock: { gate: ['admin', 'production', 'qc'], stock: true },
  receive_stock: { gate: ['admin', 'production', 'qc'], stock: true },
  issue_stock: { gate: ['production', 'qc'], stock: true },
  add_stock_photos: { gate: ['admin'] },
  remove_stock_photo: { gate: ['admin'] },
  set_material_stock: { gate: ['admin'] },
  add_stock_material: { gate: ['admin'] },
  return_stock: { gate: ['production', 'qc'], stock: true },
  save_stock_kind: { gate: ['admin'] },
  set_stock_cost: { gate: ['admin', 'manager'] },
  fix_stock_cost: { gate: ['admin', 'manager'] },
  mark_stock_ordered: { gate: ['admin'] },
  cancel_stock_order: { gate: ['admin'] },
  stock_count_diff: { gate: ['admin', 'manager'] },
  stock_opening_unpriced: { gate: ['admin', 'manager'] },
  stock_unpriced: { gate: ['admin', 'manager', 'production', 'qc', 'supervisor', 'purchasing'], stock: true },
  stock_usage: { gate: ['admin', 'manager'] },
  add_job_expense: { gate: ['admin', 'purchasing', 'manager'] },
  expense_receipt_uses: { gate: ['admin', 'purchasing', 'manager'] },
  void_job_expense: { gate: ['admin', 'purchasing', 'manager'] },
  job_cost_gaps: { gate: ['admin', 'purchasing', 'manager'] },
  job_costs: { gate: ['manager'] },
  claim_report: { gate: ['manager'] },

  issue_purchase_order: { gate: ['admin', 'production'] },
  update_purchase_order: { gate: ['admin', 'production'] },
  cancel_purchase_order: { gate: ['admin', 'production'] },
  mark_po_ordered: { gate: ['purchasing', 'admin', 'production'] },
  receive_po_line: { gate: ['purchasing', 'admin', 'production'] },
  set_po_price: { gate: ['purchasing', 'admin', 'manager'] },

  save_pattern: { gate: ['production', 'admin'] },
  archive_pattern: { gate: ['production', 'admin'] },
  issue_cut_order: { gate: ['production'] },

  save_develop_order: { gate: ['admin', 'manager', 'production'] },
  take_develop_order: { gate: ['production'] },
  finish_develop_order: { gate: ['production'] },
  cancel_develop_order: { gate: ['admin', 'manager', 'production'] },

  save_placement_standard: { gate: ['admin'] },
  save_job_placement: { gate: ['admin'] },
  void_stock_move: { gate: ['admin', 'production', 'qc'], stock: true },

  move_job_ahead: { gate: ['supervisor', 'manager'] },
  start_in_queue: { gate: ['supervisor', 'qc'], station: true },
  note_queue_skip: { gate: ['supervisor', 'qc'], station: true },
  add_vendor: { gate: ['admin'] },
  request_send_out: { gate: ['production'] },
  approve_send_out: { gate: ['manager'] },
  reject_send_out: { gate: ['manager'] },
  cancel_send_out_request: { gate: ['production'] },
  send_out: { gate: ['admin'] },
  forward_out: { gate: ['admin'] },
  receive_back: { gate: ['admin'] },
  update_out_plan: { gate: ['admin'] },
  split_job: { gate: ['admin'] },
  cancel_job: { gate: ['manager'] },
  mark_delivered: { gate: ['admin'] },
  open_claim: { gate: ['admin'] },
  inspect_claim: { gate: ['qc'], stock: true },
  decide_claim: { gate: ['manager'] },
  change_claim_date: { gate: ['manager'] },
  reduce_claim_job: { gate: ['manager'] },
  return_claim: { gate: ['admin'] },
  undo_claim_return: { gate: ['admin'] },
  cancel_claim: { gate: ['admin'] },
  undo_delivery: { gate: ['admin'] },

  start_station: { gate: ['supervisor', 'qc'], station: true },
  finish_station: { gate: ['supervisor', 'qc'], station: true },
  open_issue: { gate: ['supervisor', 'qc', 'admin', 'production'], station: true },
  close_issue: { gate: ['supervisor', 'production', 'manager'] },
  job_sla_flags: { scope: 'active' },
  set_station_eta: { gate: ['supervisor', 'qc'], station: true },
  set_job_plan: { gate: ['production'] },
  record_cut_count: { gate: ['supervisor', 'qc', 'admin'], station: true },
  add_station_note: { gate: ['supervisor', 'qc', 'admin', 'manager'], station: true },
  submit_delay_report: { gate: ['supervisor', 'qc', 'admin', 'production'], station: true },
  correct_event: { gate: ['supervisor'] },
  complete_substep: { gate: ['supervisor', 'qc'], station: true },
  record_sample_result: { gate: ['admin'] },
  order_film: { gate: ['admin'] },
  receive_film: { gate: ['admin'] },

  start_sewing: { scope: 'job' },
  finish_sewing: { scope: 'job' },
  report_sewing_issue: { scope: 'job' },
  resume_sewing: { scope: 'job' },
  book_machines: { gate: ['production'] },
  cancel_booking: { gate: ['production'] },
  assign_machines: { scope: 'job' },
  release_machines: { scope: 'job' },
  set_machine_status: { scope: 'job' },
  set_repair_eta: { gate: ['production'] },
  set_job_machines: { scope: 'job' },
  update_sew_count: { gate: ['supervisor'] },

  record_qc: { gate: ['supervisor', 'qc'], station: true },
  send_rework: { gate: ['supervisor', 'qc'], station: true },

  submit_first_piece: { scope: 'job' },
  add_finish_photos: { scope: 'job' },
  decide_first_piece: { gate: ['admin', 'manager'] },
  set_station_photos_enabled: { gate: ['owner'] },
  station_photo_flags: { scope: 'active' },
  split_materials: { scope: 'active' },

  start_mockup_sheet: { gate: ['admin'] },
  submit_mockup_sheet: { gate: ['admin'] },
  save_mockup_draft: { gate: ['admin'] },
  discard_mockup_draft: { gate: ['admin'] },
  return_mockup_sheet: { gate: ['manager', 'production'] },
  approve_mockup_sheet: { gate: ['admin', 'manager', 'production'] },
  set_job_mockup: { gate: ['admin'] },
  file_read_allowed: { scope: 'active' },
  file_upload_allowed: { scope: 'upload' },
  record_file_upload: { scope: 'upload' },
  inbox_scan: { scope: 'active' },
  inbox_mark_read: { scope: 'active' },
  inbox_mark_all_read: { scope: 'active' },
  inbox_unread_count: { scope: 'active' },
  ack_review: { gate: ['manager'] },
  staff_names: { scope: 'active' },
  owner_list_users: { gate: ['owner'] },
}

export const PROBE_ACCOUNTS = ['owner', 'manager', 'admin1', 'prod1', 'sup1', 'sup2', 'qc', 'staff_multi', 'staff_single', 'staff_qc', 'staff_empty', 'disabled', 'norole', 'anon']

// เลียนแบบ private.require_role: production ผ่านด่าน supervisor · staff ผ่านด่าน qc · owner ผ่านทุกด่าน
// stock = ผ่าน private.require_stock_role: พนักงานสถานีใช้สต็อกได้เฉพาะคนประจำ QC + Packing
export function passesGate(account, gate, stock = false) {
  if (!account.active || !account.role) return false
  const r = account.role
  if (r === 'owner') return true
  if (r === 'production' && gate.includes('supervisor') && !gate.includes('production')) return true
  if (r === 'staff' && gate.includes('qc')) return !stock || account.stations.includes('qc_pack')
  return gate.includes(r)
}

export function firstGate(prosrc) {
  // lock_material_job ตรวจบทบาทก่อนหางาน (แอดมิน ฝ่ายผลิต) · ก่อนปล่อยงานเหลือแอดมิน
  if (/^(?:(?!private\.require_role).)*private\.lock_material_job\(/s.test(prosrc)) return ['admin', 'production']
  const m = /private\.require_(?:stock_)?role\(([^)]*)\)/.exec(prosrc)
  if (!m) return null
  return [...m[1].matchAll(/'([a-z_]+)'/g)].map(x => x[1])
}
