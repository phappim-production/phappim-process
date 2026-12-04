import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { defaultBack, outSpan } from './outsource'
import { isOutLate, stationCounts, telHref, type Job, type OutRequest, type OutRun } from './model'
import type { EmployeeRole } from '../auth/access'
import { simulate } from './capacity'
import { attachOutRequests, attachOutRuns, type OutRunRow } from '../data/live'
import { ContactLinks, OutsourcePanel, PlanForm } from '../pages/OutsourcePanel'

const now = new Date('2026-11-18T09:00:00+07:00')
const base: Job = {
  id: 'j', no: 'SC-1', customer: 'ลูกค้า', product: 'เสื้อยืด', unit: 'ตัว', qty: 500,
  due: new Date('2026-12-10T18:00:00+07:00'), since: now, route: 'normal', phase: 'production', station: 'print', status: 'queued',
  sampleRound: 1, materials: { admin: true, qc: true, production: true }, queue: 1,
}
const run = (over: Partial<OutRun> = {}): OutRun => ({
  id: 1, vendor: 'บ.A', vendorId: 1, stations: ['print', 'press', 'cut'], qty: 500, rework: false,
  sentAt: now, arriveAt: now, leadDays: 3, backAt: new Date('2026-11-22T10:00:00+07:00'), ...over,
})

// ส่ง พิมพ์-รีด-ตัด ที่ บ.A → เย็บที่ บ.B → กลับมา QC + Packing ที่โรงงาน
describe('ส่งงานออกบริษัทภายนอก', () => {
  it('ส่งได้หลายสถานีติดกัน หยุดที่สถานีที่ต้องทำในโรงงาน', () => {
    expect(outSpan(base, 'print')).toEqual(['print', 'press', 'cut', 'sew'])
    expect(outSpan({ ...base, route: 'dtf' }, 'cut')).toEqual(['cut', 'dtf_press', 'sew'])
    expect(outSpan({ ...base, route: 'dtf_only' }, 'dtf_press')).toEqual(['dtf_press'])
    expect(outSpan({ ...base, route: 'print_emb' }, 'cut')).toEqual(['cut', 'emb', 'sew'])
  })

  it('งานรอเริ่มที่รีดฟิล์ม: แอดมินเห็นปุ่มส่งออกทั้งงาน · เริ่มแล้วไม่เห็น', () => {
    const atPress: Job = { ...base, route: 'dtf', station: 'dtf_press', qty: 60 }
    const view = (job: Job, admin = true) => renderToStaticMarkup(createElement(OutsourcePanel, { job, vendors: [], role: admin ? 'admin' : 'production', now, refresh: async () => {} }))
    expect(view(atPress)).toMatch(/>ส่งออกบริษัทภายนอก<\/button>/)
    expect(view(atPress, false)).not.toMatch(/>ส่งออกบริษัทภายนอก<\/button>/)
    expect(view({ ...atPress, status: 'doing' })).not.toMatch(/>ส่งออกบริษัทภายนอก<\/button>/)
  })

  it('วันคาดว่าของถึง = ของถึงบริษัท + จำนวนวันที่ใช้', () => {
    expect(defaultBack(new Date('2026-11-19T10:00:00+07:00'), 3).toISOString()).toBe(new Date('2026-11-22T10:00:00+07:00').toISOString())
  })

  it('ผูกรอบส่งออกเข้ากับงาน และรู้ว่าเลยกำหนด', () => {
    const rows: OutRunRow[] = [{ id: 7, job_id: 'j', vendor_id: 3, stations: ['sew'], qty: 300, is_rework: false,
      sent_at: now.toISOString(), arrive_at: now.toISOString(), lead_days: '2', back_at: '2026-11-17T10:00:00+07:00', note: null }]
    const [j] = attachOutRuns([{ ...base, station: 'sew', status: 'out' }], rows, [{ id: 3, name: 'บ.B เย็บ', stations: ['sew'], kind: 'outsource', phone: '081-000-0001', mapUrl: 'https://maps.app.goo.gl/x' }])
    expect(j.out).toMatchObject({ id: 7, vendor: 'บ.B เย็บ', qty: 300, leadDays: 2 })
    expect(isOutLate(j, now)).toBe(true)
  })

  it('คาดวันเสร็จ: งานข้างนอกพร้อมเข้าสถานีถัดไปเมื่อของถึง (ไม่นับกำลังผลิตของโรงงาน)', () => {
    const out = { ...base, status: 'out' as const, out: run() }
    const later = { ...out, out: run({ backAt: new Date('2026-11-27T10:00:00+07:00') }) }
    const a = simulate([out], now).finishDay.get('j')!
    const b = simulate([{ ...later, id: 'k' }], now).finishDay.get('k')!
    expect(b).toBeGreaterThan(a)
  })

  it('สถานีตอนนี้นับงานข้างนอกแยก', () => {
    const rows = stationCounts([{ ...base, status: 'out', out: run() }, { ...base, id: 'x' }], now)
    expect(rows.find(r => r.key === 'print')).toMatchObject({ out: 1, waiting: 1 })
  })
})

describe('แผงส่งออกในรายละเอียดงาน', () => {
  const render = (job: Job, admin: boolean | EmployeeRole) =>
    renderToStaticMarkup(createElement(OutsourcePanel, { job, vendors: [], role: admin === true ? 'admin' : admin === false ? 'staff' : admin, now, refresh: async () => {} }))

  it('แอดมินเห็นปุ่มส่งออกและแบ่งจำนวน เมื่องานยังไม่เริ่มสถานี', () => {
    const html = render(base, true)
    expect(html).toContain('ส่งออกบริษัทภายนอก')
    expect(html).toContain('แบ่งจำนวน')
  })

  it('ฝ่ายอื่นไม่เห็นปุ่มส่งออก · งานที่เริ่มแล้วส่งออกไม่ได้', () => {
    expect(render(base, false)).toBe('')
    expect(render({ ...base, status: 'doing' }, true)).toBe('')
  })

  it('งานที่อยู่ข้างนอก: เห็นบริษัท กำหนด และปุ่มรับเข้า / ส่งต่อ', () => {
    const html = render({ ...base, status: 'out', out: run() }, true)
    expect(html).toContain('บ.A')
    expect(html).toContain('พิมพ์งาน → รีดงาน → ตัดงาน')
    expect(html).toContain('รับเข้า')
    expect(html).toContain('ส่งต่อบริษัทอื่น')
  })
})

describe('ฝ่ายผลิตขอส่งออก · ผู้บริหารเลือกบริษัทและอนุมัติ', () => {
  const render = (job: Job, role: EmployeeRole) =>
    renderToStaticMarkup(createElement(OutsourcePanel, { job, vendors: [], role, now, refresh: async () => {} }))
  const request: OutRequest = {
    id: 7, station: 'print', stations: ['print', 'press'], lastStation: 'press',
    arriveAt: new Date('2026-11-18T09:00:00+07:00'), leadDays: 2, backAt: new Date('2026-11-20T15:00:00+07:00'),
    note: 'รถบริษัทไปส่ง', requestedBy: 'u1', requestedAt: new Date('2026-11-18T06:00:00+07:00'),
  }
  const asked: Job = { ...base, outRequest: request }

  it('ฝ่ายผลิตเห็นปุ่มขอส่งออก ไม่เห็นปุ่มส่งออกตรง และไม่เห็นแบ่งจำนวน', () => {
    const html = render(base, 'production')
    expect(html).toMatch(/>ขอส่งออกบริษัทภายนอก<\/button>/)
    expect(html).not.toMatch(/>ส่งออกบริษัทภายนอก<\/button>/)
    expect(html).not.toContain('แบ่งจำนวน')
    expect(html).toContain('ผู้บริหารเลือกบริษัทและอนุมัติก่อน')
  })

  it('ผู้บริหารไม่มีปุ่มขอส่งออก · งานเริ่มแล้วฝ่ายผลิตขอไม่ได้', () => {
    expect(render(base, 'manager')).toBe('')
    expect(render({ ...base, status: 'doing' }, 'production')).toBe('')
  })

  it('มีคำขอรอ: ผู้บริหารเห็นรายละเอียด + บอกว่าต้องเลือกบริษัท + อนุมัติ / ไม่อนุมัติ', () => {
    const html = render(asked, 'manager')
    expect(html).toContain('รอผู้บริหารเลือกบริษัทและอนุมัติ')
    expect(html).toContain('ผู้บริหารเลือกตอนอนุมัติ')
    expect(html).toContain('พิมพ์งาน → รีดงาน')
    expect(html).toContain('รถบริษัทไปส่ง')
    expect(html).toMatch(/>อนุมัติส่งออก<\/button>/)
    expect(html).toMatch(/>ไม่อนุมัติ<\/button>/)
    expect(html).not.toContain('ยกเลิกคำขอ')
  })

  it('มีคำขอรอ: ฝ่ายผลิตยกเลิกได้ ขอซ้ำไม่ได้ · แอดมินส่งเองได้ · พนักงานไม่เห็น', () => {
    const prod = render(asked, 'production')
    expect(prod).toContain('ยกเลิกคำขอ')
    expect(prod).not.toContain('ขอส่งออกบริษัทภายนอก<')
    expect(prod).not.toContain('อนุมัติส่งออก<')
    const admin = render(asked, 'admin')
    expect(admin).toMatch(/>ส่งออกบริษัทภายนอก<\/button>/)
    expect(admin).toContain('คำขอนี้จะปิดเอง')
    expect(admin).not.toContain('อนุมัติส่งออก<')
    expect(render(asked, 'staff')).toBe('')
  })

  it('สถานีเริ่มงานแล้ว / งานย้ายสถานี: ปุ่มอนุมัติกดไม่ได้และบอกเหตุผล', () => {
    const started = render({ ...asked, status: 'doing' }, 'manager')
    expect(started).toContain('สถานีเริ่มงานแล้ว (กำลังทำ) อนุมัติไม่ได้')
    expect(started).toMatch(/disabled=""[^>]*>.*อนุมัติไม่ได้/)
    expect(render({ ...asked, station: 'press' }, 'manager')).toContain('งานไม่ได้รอที่พิมพ์งานแล้ว')
  })

  it('คำขอรุ่นแรกที่ฝ่ายผลิตเลือกบริษัทไว้: แสดงเป็นบริษัทที่เสนอ', () => {
    const html = render({ ...asked, outRequest: { ...request, vendor: 'บ.รับพิมพ์', vendorId: 3 } }, 'manager')
    expect(html).toContain('บริษัทที่ฝ่ายผลิตเสนอ')
    expect(html).toContain('บ.รับพิมพ์')
    expect(html).not.toContain('ผู้บริหารเลือกตอนอนุมัติ')
  })

  const form = (props: Partial<Parameters<typeof PlanForm>[0]>) => renderToStaticMarkup(createElement(PlanForm, {
    job: base, vendors, from: 'print', busy: false, now, refresh: async () => {}, title: 'ฟอร์ม', saveLabel: 'บันทึก',
    onSave: async () => true, onCancel: () => {}, ...props,
  }))
  const vendors = [{ id: 3, name: 'บ.รับพิมพ์', stations: ['print' as const], kind: 'outsource' as const }, { id: 4, name: 'บ.รับรีด', stations: ['press' as const], kind: 'outsource' as const }]

  it('ฟอร์มขอส่งออกของฝ่ายผลิต: ไม่มีช่องเลือกบริษัท แต่ยังเลือกสถานีและกำหนดได้', () => {
    const html = form({ vendors: [], vendorPick: 'none' })
    expect(html).not.toContain('— เลือกบริษัท —')
    expect(html).not.toContain('เพิ่มบริษัทใหม่')
    expect(html).not.toContain('กรอกให้ครบก่อน')
    expect(html).toContain('บริษัททำถึงสถานี')
    expect(html).toContain('หมายเหตุ')
  })

  it('ฟอร์มอนุมัติของผู้บริหาร: ต้องเลือกบริษัท (เพิ่มบริษัทไม่ได้) · สถานีและหมายเหตุตามคำขอ · กำหนดเริ่มจากคำขอ', () => {
    const html = form({ from: 'sew', vendorPick: 'list', fixedLast: 'sew', initial: request })
    expect(html).toContain('— เลือกบริษัท —')
    expect(html).toContain('ให้แอดมินเพิ่มบริษัทก่อน')
    expect(html).not.toContain('เพิ่มบริษัทใหม่')
    expect(html).not.toContain('บริษัททำถึงสถานี')
    expect(html).not.toContain('หมายเหตุ')
    expect(html).toMatch(/value="2"/)
    expect(html).toContain('เลือกบริษัท</p>')
    expect(html).toMatch(/disabled=""[^>]*>กรอกให้ครบก่อน/)
    expect(form({ vendorPick: 'list', fixedLast: 'press', initial: request })).toMatch(/<option value="3" selected="">บ.รับพิมพ์/)
    const preset = form({ vendorPick: 'list', fixedLast: 'press', initial: request, initialVendor: 4 })
    expect(preset).toMatch(/<option value="4" selected="">บ.รับรีด/)
    expect(preset).not.toContain('กรอกให้ครบก่อน')
  })

  it('อ่านคำขอจากฐานติดกับงาน · ชื่อบริษัทจากรายการ · คำขอใหม่ไม่มีบริษัท', () => {
    const [none] = attachOutRequests([base], [{
      id: 8, job_id: base.id, station_code: 'print', stations: ['print'], vendor_id: null, last_station: 'print',
      arrive_at: '2026-11-18T02:00:00Z', lead_days: 1, back_at: '2026-11-20T08:00:00Z', note: 'ด่วน', requested_by: null, requested_at: '2026-11-17T23:00:00Z',
    }], [{ id: 3, name: 'บ.รับพิมพ์', stations: ['print'], kind: 'outsource' }])
    expect(none.outRequest).toMatchObject({ id: 8, note: 'ด่วน' })
    expect(none.outRequest?.vendor).toBeUndefined()
    expect(none.outRequest?.vendorId).toBeUndefined()
    const [j] = attachOutRequests([base], [{
      id: 7, job_id: base.id, station_code: 'print', stations: ['print', 'press'], vendor_id: 3, last_station: 'press',
      arrive_at: '2026-11-18T02:00:00Z', lead_days: '2', back_at: '2026-11-20T08:00:00Z', note: null, requested_by: 'u1', requested_at: '2026-11-17T23:00:00Z',
    }], [{ id: 3, name: 'บ.รับพิมพ์', stations: ['print'], kind: 'outsource' }])
    expect(j.outRequest).toMatchObject({ id: 7, vendor: 'บ.รับพิมพ์', leadDays: 2, lastStation: 'press', requestedBy: 'u1' })
    expect(j.outRequest?.note).toBeUndefined()
    expect(attachOutRequests([base], [], [])[0]).toBe(base)
  })
})

// ข้อมูลจากชีต Supplier: เบอร์มีชื่อคน/ตัวอักษรปน และบางเบอร์ไม่มี 0 นำหน้า
describe('ข้อมูลติดต่อบริษัท', () => {
  it('แปลงเบอร์ในชีตเป็นลิงก์โทร', () => {
    expect(telHref('0810000002 คุณเอ')).toBe('tel:0810000002')
    expect(telHref('081-000-0003')).toBe('tel:0810000003')
    expect(telHref(' 081-0000004')).toBe('tel:0810000004')
    expect(telHref('0810000005A')).toBe('tel:0810000005')
    expect(telHref('810000006')).toBe('tel:0810000006')
    expect(telHref('020000007')).toBe('tel:020000007')
    expect(telHref('คุณบี')).toBeUndefined()
    expect(telHref(undefined)).toBeUndefined()
  })

  it('ปุ่มโทรและแผนที่ · ไม่มีข้อมูลไม่แสดง', () => {
    const html = renderToStaticMarkup(createElement(ContactLinks, { phone: '0810000001', mapUrl: 'https://maps.app.goo.gl/x' }))
    expect(html).toContain('href="tel:0810000001"')
    expect(html).toContain('เปิดแผนที่')
    expect(renderToStaticMarkup(createElement(ContactLinks, {}))).toBe('')
  })

  it('งานข้างนอกแสดงปุ่มโทรบริษัท', () => {
    const html = renderToStaticMarkup(createElement(OutsourcePanel, {
      job: { ...base, status: 'out', out: run({ phone: '0810000001', mapUrl: 'https://maps.app.goo.gl/x' }) }, vendors: [], role: 'admin', now, refresh: async () => {},
    }))
    expect(html).toContain('tel:0810000001')
  })
})

describe('เส้นทางผลิตข้างนอกทั้งหมด', () => {
  const outside: Job = { ...base, route: 'outside', station: 'outside' }

  it('ส่งออกได้แค่สั่งผลิตข้างนอก แล้วกลับมา QC + Packing ที่โรงงาน', () => {
    expect(outSpan(outside, 'outside')).toEqual(['outside'])
  })

  it('แอดมินเห็นปุ่มส่งออกที่งานรอสั่งผลิตข้างนอก', () => {
    const html = renderToStaticMarkup(createElement(OutsourcePanel, { job: outside, vendors: [], role: 'admin', now, refresh: async () => {} }))
    expect(html).toContain('ส่งออกบริษัทภายนอก')
  })

  it('รับกลับแล้วบอกว่าไปรอที่ QC + Packing', () => {
    const html = renderToStaticMarkup(createElement(OutsourcePanel, {
      job: { ...outside, status: 'out', out: run({ stations: ['outside'] }) }, vendors: [], role: 'admin', now, refresh: async () => {},
    }))
    expect(html).toContain('ของถึงโรงงานแล้ว · รับเข้า')
    expect(html).not.toContain('ส่งต่อบริษัทอื่น')
  })

  it('ประมาณวันเสร็จ: งานรอส่งออกหลายงานไม่ต่อคิวกัน และนับเวลาโรงงานนอกก่อนเข้า QC', () => {
    const jobs = [outside, { ...outside, id: 'k', queue: 2 }]
    const result = simulate(jobs, now)
    const [a, b] = [result.finishDay.get('j')!, result.finishDay.get('k')!]
    expect(a).toBeGreaterThanOrEqual(7)
    expect(b - a).toBeLessThan(1)
    expect(result.bottleneck).not.toBe('outside')
  })
})
