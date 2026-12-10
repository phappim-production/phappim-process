import { describe, expect, it } from 'vitest'
import { toJobs, type JobRow } from './live'

const row: JobRow = {
  id: 'j1', confirmation_no: 'SC-1', customer_name: 'ลูกค้า', job_name: null, product_type_code: 'tshirt', qty: 100, unit: 'ตัว',
  due_date: '2026-12-30', route_code: 'plain', phase: 'sample', current_station: 'cut', station_status: 'queued',
  stage_entered_at: '2026-12-10T02:00:00Z', sample_round: 1, materials_waiting_depts: null, dtf_film_eta: null,
  dtf_film_received_at: null, sew_count: 0, is_rework: false, rework_qty: null, hold_reason: null, finished_at: null,
}

describe('จำนวนตัวอย่างบนงาน', () => {
  it('งานจากใบยืนยัน: อ่านจำนวน หมายเหตุ และหักจากออร์เดอร์', () => {
    const [j] = toJobs([{ ...row, sample: 'ขึ้นตัวอย่าง (ลูกค้าจ่ายค่าตัวอย่าง)', sample_qty: '2', sample_order: 'หักจากออร์เดอร์ (ตัวอย่างที่ผ่านนับเป็นของส่งลูกค้า)', sample_note: 'ไซซ์ M' }], [], [], [])
    expect(j?.sample).toEqual({ qty: 2, inOrder: true, note: 'ไซซ์ M' })
  })
  it('ตัวอย่างจากใบ R&D: จำนวนงานคือจำนวนตัวอย่าง ไม่แสดง "ทำตัวอย่าง 1"', () => {
    const [j] = toJobs([{ ...row, develop: true, develop_order_id: 7 }], [], [], [])
    expect(j?.sample).toBeUndefined()
  })
})
