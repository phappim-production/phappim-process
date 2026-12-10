import { describe, expect, it } from 'vitest'
import { reorderFormData, reorderOf } from './confirmationDrafts'
import { draftFromConfirmation, specDueTime, syncConfirmationSpec } from './confirmation'

const oldSpec = {
  h: {
    doc_no: 'SC690100', rev: 2, job_name: 'เสื้อทีม', customer: 'ร้าน ก', issue_date: '2026-11-02',
    due_date: '2026-11-20', due_time: '10:30', sample: 'ขึ้นตัวอย่าง (ลูกค้าจ่ายค่าตัวอย่าง)', sample_date: '2026-11-08', sample_qty: '2', sample_order: 'หักจากออร์เดอร์ (ตัวอย่างที่ผ่านนับเป็นของส่งลูกค้า)', sample_note: 'ไซซ์ M',
  },
  product: 'tshirt',
  p: { tshirt: { sizes: [{ label: 'แบบ 1', q: { M: 30, L: 20 }, img: 1 }], spare: 3 } },
  callouts: [{ img: 0, x: 0.5, y: 0.5, text: 'โลโก้' }],
  mockups: [{ name: 'หน้า', path: 'SC690100/a.jpg' }],
  mockup_path: 'SC690100/a.jpg',
  rev_token: 'tok',
}

describe('สั่งซ้ำจากงานเดิม', () => {
  const data = reorderFormData(oldSpec, { no: 'SC690100', id: 'job-old', route: 'print_dtf', develop: false }, [{ name: 'หน้า', src: 'data:image/jpeg;base64,AAAA' }])

  it('ล้างเลขที่ใบ แก้ไขครั้งที่ วันที่ และตั้งไม่ขึ้นตัวอย่าง', () => {
    const h = data?.h as Record<string, unknown>
    expect(h.doc_no).toBe('')
    expect(h.rev).toBe('')
    expect(h.due_date).toBe('')
    expect(h.due_time).toBe('')
    expect(h.sample).toBe('ไม่ขึ้นตัวอย่าง')
    expect('issue_date' in h).toBe(false)
    expect('sample_date' in h).toBe(false)
    expect(['sample_qty', 'sample_order', 'sample_note'].filter(k => k in h)).toEqual([])
    expect(h.customer).toBe('ร้าน ก')
  })

  it('เก็บสเปกสินค้าและจุดกำกับเดิม', () => {
    expect(data?.p).toEqual(oldSpec.p)
    expect(data?.callouts).toEqual(oldSpec.callouts)
    expect(data?.product).toBe('tshirt')
  })

  it('รูปเดิมส่งเป็นรูปใหม่ ไม่มี path ของใบเดิม', () => {
    expect(data?.imgs).toEqual([{ name: 'หน้า', src: 'data:image/jpeg;base64,AAAA' }])
    for (const k of ['mockups', 'mockup_path', 'rev_token', 'from_job']) expect(data && k in data).toBe(false)
  })

  it('จำเลขงานเดิมและเส้นทางเดิม', () => {
    expect(reorderOf(data)).toEqual({ no: 'SC690100', id: 'job-old', route: 'print_dtf', develop: false })
  })

  it('สเปกที่ไม่ได้มาจากฟอร์ม = null', () => {
    expect(reorderFormData({}, { no: 'X', id: 'x', route: 'plain', develop: false }, [])).toBeNull()
    expect(reorderFormData(null, { no: 'X', id: 'x', route: 'plain', develop: false }, [])).toBeNull()
  })

  it('หน้ารับงานเลือกเส้นทางเดิมไว้ให้ และขึ้นตัวอย่าง = ไม่ขึ้น', () => {
    const d = draftFromConfirmation({ ...data, h: { ...(data?.h as object), doc_no: 'SC690200', due_date: '2026-12-20' } })
    expect(d?.route).toBe('print_dtf')
    expect(d?.needsSample).toBe(false)
    expect(d?.no).toBe('SC690200')
    expect(d?.qty).toBe(50)
  })

  it('เส้นทางเดิมที่ไม่มีแล้ว = ให้แอดมินเลือกเอง', () => {
    const d = draftFromConfirmation({ ...data, reorder: { no: 'SC690100', route: 'gone', develop: false } })
    expect(d?.route).toBeNull()
  })

  it('สเปกของงานใหม่ยังจำงานเดิม', () => {
    const d = draftFromConfirmation({ ...data, h: { ...(data?.h as object), doc_no: 'SC690200', due_date: '2026-12-20' } })
    expect(d && reorderOf(syncConfirmationSpec(d, 'เสื้อยืด'))).toEqual({ no: 'SC690100', id: 'job-old', route: 'print_dtf', develop: false })
  })

  it('ใบงานบริการ: วันที่ของลูกค้าจะถึงโรงงานของรอบเดิมไม่ติดมา · รายการของยังอยู่', () => {
    const svc = { h: { doc_no: 'SC1' }, product: 'svc_sew', p: { svc_sew: { garment: 'เสื้อโปโล', supply_date: '2026-11-03', supplied: [{ item: 'ผ้าลูกค้า', qty: 20, unit: 'หลา' }] } } }
    const d = reorderFormData(svc, { no: 'SC1', id: 'j1', route: 'sew_only', develop: false }, [])
    expect(d).not.toBeNull()
    const part = (d as { p: Record<string, Record<string, unknown>> }).p.svc_sew
    expect('supply_date' in part).toBe(false)
    expect(part.supplied).toEqual(svc.p.svc_sew.supplied)
    expect(svc.p.svc_sew.supply_date).toBe('2026-11-03')
  })

  it('reorderOf อ่านเฉพาะค่าที่ถูกต้อง', () => {
    expect(reorderOf({ reorder: { no: '  ' } })).toBeNull()
    expect(reorderOf({ reorder: 'SC1' })).toBeNull()
    expect(reorderOf({ reorder: { no: 'SC1' } })).toEqual({ no: 'SC1', id: '', route: '', develop: false })
  })
})

describe('ผลิตจริงจากตัวอย่าง (งาน Develop)', () => {
  const dev = {
    h: { doc_no: 'SC690300', customer: 'ร้าน ข', sample: 'ขึ้นตัวอย่าง (งาน Develop · จบที่ตัวอย่าง ไม่ผลิตจริง)', sample_date: '2026-11-10', due_date: '2026-11-15' },
    product: 'tshirt', p: { tshirt: { sizes: [{ label: 'ตัวอย่าง', q: { M: 2 } }], spare: 1 } },
  }
  const data = reorderFormData(dev, { no: 'SC690300', id: 'job-dev', route: 'normal', develop: true, qty: 2 }, [])

  it('เผื่อเสียของตัวอย่างไม่ติดมา · จำจำนวนตัวอย่างไว้เตือนตอนบันทึก', () => {
    expect(data).not.toBeNull()
    const d = data as { p: { tshirt: Record<string, unknown> }; reorder: Record<string, unknown> }
    expect(d.p.tshirt.spare).toBeUndefined()
    expect(d.reorder.qty).toBe(2)
  })

  it('สั่งซ้ำงานปกติยังเก็บเผื่อเสีย และไม่มีจำนวนตัวอย่าง', () => {
    const r = reorderFormData(dev, { no: 'SC690300', id: 'job-dev', route: 'normal', develop: false }, []) as { p: { tshirt: Record<string, unknown> }; reorder: Record<string, unknown> }
    expect(r.p.tshirt.spare).toBe(1)
    expect('qty' in r.reorder).toBe(false)
  })

  it('ใบใหม่เป็นผลิตจริง ไม่ขึ้นตัวอย่าง · จำงานตัวอย่างไว้', () => {
    expect(data).not.toBeNull()
    expect((data as { h: Record<string, unknown> }).h.sample).toBe('ไม่ขึ้นตัวอย่าง')
    expect(reorderOf(data)).toEqual({ no: 'SC690300', id: 'job-dev', route: 'normal', develop: true })
  })

  it('หน้ารับงาน: ผลิตจริงทันที ไม่ใช่งาน Develop · เส้นทางเดิม', () => {
    const d = draftFromConfirmation({ ...data, h: { ...(data?.h as object), doc_no: 'SC690301', due_date: '2026-12-30' } })
    expect(d?.needsSample).toBe(false)
    expect(d?.develop).toBe(false)
    expect(d?.route).toBe('normal')
  })
})

describe('เวลานัดส่งจากใบยืนยัน', () => {
  it('อ่านเวลา HH:MM จากหัวใบ · ไม่มีหรือผิดรูปแบบ = ไม่มีเวลา', () => {
    expect(specDueTime({ h: { due_time: '09:30' } })).toBe('09:30')
    expect(specDueTime({ h: { due_time: ' 14:05:00 ' } })).toBe('14:05')
    expect(specDueTime({ h: { due_time: '' } })).toBeUndefined()
    expect(specDueTime({ h: { due_time: '25:00' } })).toBeUndefined()
    expect(specDueTime({ h: {} })).toBeUndefined()
    expect(specDueTime(null)).toBeUndefined()
  })
})
