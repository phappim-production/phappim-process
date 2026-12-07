import { describe, expect, it } from 'vitest'
import {
  bangkokDay, cleanSpec, developSeed, prodKindOf, prodLine, prodUnitOf, dueTone, emptyItem, emptySpec, hasWearer, KID_SIZES, lineText, MAX_DEVELOP_ITEMS, productsText, sizesFor, SIZES, sortOrders, specProblems,
  toDevelopOrder, unitFor,
  type DevelopItem, type DevelopOrder, type DevelopSpec,
} from './develop'
import { developIdOf } from '../pages/inbox/format'

const item = (over: Partial<DevelopItem> = {}): DevelopItem => ({ ...emptyItem(), product: 'เสื้อยืดคอกลม', tasks: ['ขึ้นตัวอย่าง'], ...over })
const spec = (over: Partial<DevelopSpec> = {}): DevelopSpec => ({ ...emptySpec(), items: [item()], ...over })
const order = (over: Partial<DevelopOrder> = {}): DevelopOrder => ({
  ...toDevelopOrder({ id: 1, doc_no: 'DEV-2612-001', status: 'open', urgency: 'normal', created_at: '2026-12-01T03:00:00Z', updated_at: '2026-12-01T03:00:00Z' }),
  spec: spec(), ...over,
})

describe('specProblems', () => {
  it('ใบที่กรอกครบไม่มีปัญหา', () => {
    expect(specProblems(spec(), '2026-12-10', '2026-12-07')).toEqual([])
  })
  it('บอกทุกข้อที่ขาดพร้อมเลขงาน', () => {
    const p = specProblems(spec({ items: [item(), item({ product: ' ', tasks: [], task_other: '  ' })] }), null, '2026-12-07')
    expect(p).toHaveLength(2)
    expect(p.every(x => x.startsWith('งานที่ 2'))).toBe(true)
  })
  it('รับงานอื่นที่พิมพ์เองแทนการเลือก', () => {
    expect(specProblems(spec({ items: [item({ tasks: [], task_other: 'ทำแม่แบบปัก' })] }), null, '2026-12-07')).toEqual([])
  })
  it('ปฏิเสธใบว่างและใบที่งานเกินจำนวน', () => {
    expect(specProblems(spec({ items: [] }), null, '2026-12-07')).toEqual(['ใส่งานอย่างน้อย 1 งาน'])
    const many = Array.from({ length: MAX_DEVELOP_ITEMS + 1 }, () => item())
    expect(specProblems(spec({ items: many }), null, '2026-12-07')[0]).toContain(`${MAX_DEVELOP_ITEMS} งาน`)
  })
  it('ปฏิเสธชื่อสินค้ายาวเกิน 120 ตัวอักษร', () => {
    expect(specProblems(spec({ items: [item({ product: 'ก'.repeat(121) })] }), null, '2026-12-07')[0]).toContain('120')
  })
  it('ปฏิเสธวันที่ย้อนหลังและปี พ.ศ.', () => {
    expect(specProblems(spec(), '2026-12-06', '2026-12-07')).toEqual(['วันที่ต้องการต้องไม่ก่อนวันนี้'])
    expect(specProblems(spec(), '2569-12-20', '2026-12-07')[0]).toContain('ค.ศ.')
  })
  it('แก้ใบโดยไม่เปลี่ยนวันที่เดิมที่ผ่านไปแล้วได้', () => {
    expect(specProblems(spec(), '2026-12-01', '2026-12-07', false)).toEqual([])
  })
})

describe('cleanSpec', () => {
  it('ตัดช่องว่างและล้างข้อมูลไซซ์ของงานที่ไม่ใช่แพทเทิร์น', () => {
    const c = cleanSpec(spec({ notes: '  ส่งก่อนเที่ยง ', items: [item({ product: ' หมวกแก๊ป ', base_size: 'M', sizes: ['L'], seam: 'รวมค่าเผื่อเย็บ', unit: 'ใบ' })] }))
    expect(c.notes).toBe('ส่งก่อนเที่ยง')
    expect(c.items[0]).toMatchObject({ product: 'หมวกแก๊ป', base_size: '', sizes: [], seam: '', unit: '' })
  })
  it('เก็บไซซ์ไว้เมื่อมีงานแพทเทิร์น', () => {
    const c = cleanSpec(spec({ items: [item({ tasks: ['ทำไซซ์ (Grading)'], base_size: ' M ', sizes: ['S', 'L'], qty: 3, unit: 'ตัว' })] }))
    expect(c.items[0]).toMatchObject({ base_size: 'M', sizes: ['S', 'L'], unit: 'ตัว' })
  })
  it('ล้างนามสกุลไฟล์เมื่อไม่ได้ขอไฟล์แพทเทิร์น', () => {
    expect(cleanSpec(spec({ outputs: ['ชิ้นตัวอย่าง'], formats: ['DXF'] })).formats).toEqual([])
    expect(cleanSpec(spec({ outputs: ['ไฟล์แพทเทิร์น'], formats: ['DXF'] })).formats).toEqual(['DXF'])
  })
})

describe('dueTone', () => {
  it('แดงเมื่อเลยวันที่ต้องการ · ส้มเมื่อเหลือไม่เกิน 2 วัน', () => {
    expect(dueTone({ due_date: '2026-12-05', status: 'open' }, '2026-12-07')).toMatchObject({ tone: 'danger', text: expect.stringContaining('2 วัน') })
    expect(dueTone({ due_date: '2026-12-07', status: 'doing' }, '2026-12-07')?.tone).toBe('warn')
    expect(dueTone({ due_date: '2026-12-09', status: 'open' }, '2026-12-07')?.tone).toBe('warn')
    expect(dueTone({ due_date: '2026-12-10', status: 'open' }, '2026-12-07')?.tone).toBe('neutral')
  })
  it('งานที่ปิดแล้วไม่เตือน และไม่มีวันที่ไม่แสดง', () => {
    expect(dueTone({ due_date: '2026-12-01', status: 'done' }, '2026-12-07')?.tone).toBe('neutral')
    expect(dueTone({ due_date: null, status: 'open' }, '2026-12-07')).toBeNull()
  })
})

describe('sortOrders', () => {
  it('งานค้างเรียงด่วนก่อน แล้ววันที่ใกล้สุด · งานปิดอยู่ท้าย', () => {
    const list = [
      order({ id: 1, status: 'done', finished_at: '2026-12-05T00:00:00Z' }),
      order({ id: 2, due_date: '2026-12-20' }),
      order({ id: 3, due_date: '2026-12-09' }),
      order({ id: 4, urgency: 'very_urgent', due_date: '2026-12-30' }),
      order({ id: 5, due_date: null }),
    ]
    expect(sortOrders(list).map(o => o.id)).toEqual([4, 3, 2, 5, 1])
  })
})

describe('toDevelopOrder', () => {
  it('ค่าที่ไม่รู้จักจากฐานข้อมูลไม่ทำให้หน้าพัง', () => {
    const o = toDevelopOrder({ id: '7', status: 'weird', urgency: 9, spec: { items: [{ product: 'ผ้ากันเปื้อน', qty: '0' }] }, photos: ['a', 3], result: 'x' })
    expect(o).toMatchObject({ id: 7, status: 'open', urgency: 'normal', photos: ['a'], result: null })
    expect(o.spec.items[0]).toMatchObject({ product: 'ผ้ากันเปื้อน', qty: null, tasks: [] })
  })
})

describe('unitFor / lineText', () => {
  it('ใช้หน่วยที่เลือก ไม่งั้นใช้หน่วยของสินค้า', () => {
    const products = [{ code: 'CAP', name: 'หมวกแก๊ป', category: 'hat', unit: 'ใบ' }]
    expect(unitFor(item({ product_code: 'CAP' }), products)).toBe('ใบ')
    expect(unitFor(item({ product_code: 'CAP', unit: 'หลา' }), products)).toBe('หลา')
    expect(unitFor(item(), [])).toBe('ชิ้น')
  })
  it('สรุปส่งไลน์มีเลขใบ ความด่วน งาน และสิ่งที่ส่งคืน', () => {
    const text = lineText(order({ urgency: 'urgent', due_date: '2026-12-10', spec: spec({ outputs: ['ไฟล์แพทเทิร์น'], formats: ['DXF'], items: [item({ tasks: ['แกะแพทเทิร์นจากของจริง'], base_size: 'M', sizes: ['L'], detail: 'บรรทัด 1\nบรรทัด 2' })] }) }), 'สมชาย', [])
    expect(text).toContain('DEV-2612-001')
    expect(text).toContain('ด่วน · ต้องการภายใน')
    expect(text).toContain('ผู้สั่ง: สมชาย')
    expect(text).toContain('ไซซ์: ต้นแบบ M → L')
    expect(text).toContain('โจทย์: บรรทัด 1 · บรรทัด 2')
    expect(text).toContain('ส่งคืน: ไฟล์แพทเทิร์น (DXF)')
  })
})

describe('bangkokDay', () => {
  it('ใช้วันตามเวลาไทย', () => {
    expect(bangkokDay(new Date('2026-12-06T18:30:00Z'))).toBe('2026-12-07')
  })
})

describe('developIdOf', () => {
  it('แจ้งเตือนงาน R&D เปิดใบที่แจ้งได้ตรงใบ', () => {
    expect(developIdOf('dev:new:12')).toBe(12)
    expect(developIdOf('dev:done:3')).toBe(3)
    expect(developIdOf('stock_low:5')).toBeNull()
    expect(developIdOf(null)).toBeNull()
  })
})

describe('ผู้ใหญ่ / เด็ก', () => {
  const products = [{ code: 'pajama', name: 'ชุดนอน', category: 'garment', unit: 'ชุด' }, { code: 'cap', name: 'หมวกแก๊ป', category: 'hat', unit: 'ใบ' }]
  it('เลือกได้เฉพาะเสื้อผ้าและสินค้าใหม่', () => {
    expect(hasWearer(item({ product: 'ชุดนอน', product_code: 'pajama' }), products)).toBe(true)
    expect(hasWearer(item({ product: 'หมวกแก๊ป', product_code: 'cap' }), products)).toBe(false)
    expect(hasWearer(item({ product: 'ชุดนอนลายการ์ตูน', product_code: null }), products)).toBe(true)
    expect(hasWearer(item({ product: '', product_code: null }), products)).toBe(false)
  })
  it('เด็กใช้ไซซ์เด็ก · ชื่อสินค้าบอกว่าเป็นของเด็กในใบและสรุปส่งไลน์', () => {
    expect(sizesFor({ wearer: 'เด็ก' })).toBe(KID_SIZES)
    expect(sizesFor({ wearer: '' })).toBe(SIZES)
    const kid = item({ product: 'ชุดนอน', product_code: 'pajama', wearer: 'เด็ก' })
    expect(productsText(spec({ items: [kid, item({ product: 'ชุดนอน', wearer: 'ผู้ใหญ่' })] }))).toBe('ชุดนอน (เด็ก), ชุดนอน (ผู้ใหญ่)')
    expect(lineText(order({ spec: spec({ items: [kid] }) }), '', products)).toContain('1) ชุดนอน (เด็ก)')
  })
  it('ค่าที่ไม่รู้จักจากฐานข้อมูลไม่แสดง', () => {
    expect(toDevelopOrder({ id: 1, spec: { items: [{ product: 'ชุดนอน', wearer: 'วัยรุ่น' }] } }).spec.items[0].wearer).toBe('')
  })
})

describe('developSeed', () => {
  const done = (over: Partial<DevelopOrder> = {}) => order({ status: 'done', result: 'pass', result_note: 'ทรงดี\nเย็บง่าย', result_where: 'ไดรฟ์ R&D', ...over })
  it('ใช้รหัสสินค้า ชื่องานบอกผู้ใหญ่/เด็ก และหมายเหตุอ้างเลขใบ R&D พร้อมผลงาน', () => {
    const it0 = item({ product: 'ชุดนอน', product_code: 'pajama', wearer: 'เด็ก', style: 'ชุดหมี', material: ' ผ้าซาติน ', tasks: ['ทำไซซ์ (Grading)'], base_size: 'M', sizes: ['L'], detail: 'ขาจั๊ม' })
    const seed = developSeed(done({ spec: spec({ items: [it0] }) }), 0)
    expect(seed).toMatchObject({ no: 'DEV-2612-001', product: 'pajama', job_name: 'ชุดนอน (เด็ก)', wearer: 'เด็ก', material: 'ผ้าซาติน' })
    expect(seed?.notes.split('\n')).toEqual([
      'จากงาน R&D DEV-2612-001 · ผลตัวอย่าง: ผ่าน ใช้ได้', 'แบบ: ชุดหมี', 'ไซซ์ที่ทำแพทเทิร์น: ต้นแบบ M → L', 'โจทย์: ขาจั๊ม', 'ผลงาน: ทรงดี · เย็บง่าย', 'ไฟล์ / ตัวอย่างอยู่ที่: ไดรฟ์ R&D',
    ])
  })
  it('ใบหลายงานบอกงานที่ · สินค้าใหม่ไม่มีรหัส · เลขงานเกินคืน null', () => {
    const o = done({ result_note: null, result_where: null, spec: spec({ items: [item(), item({ product: 'เป้สะพายหลัง', product_code: null })] }) })
    expect(developSeed(o, 1)).toMatchObject({ product: '', job_name: 'เป้สะพายหลัง', notes: 'จากงาน R&D DEV-2612-001 งานที่ 2 · ผลตัวอย่าง: ผ่าน ใช้ได้' })
    expect(developSeed(o, 2)).toBeNull()
  })
})

describe('สเปกงานสำหรับผลิต', () => {
  const products = [
    { code: 'elephant', name: 'กางเกงช้าง', category: 'garment', unit: 'ตัว' }, { code: 'tee', name: 'เสื้อยืด', category: 'garment', unit: 'ตัว' },
    { code: 'pajama', name: 'ชุดนอน', category: 'garment', unit: 'ชุด' }, { code: 'cap', name: 'หมวกแก๊ป', category: 'hat', unit: 'ใบ' },
    { code: 'tote', name: 'ถุงผ้า', category: 'bag', unit: 'ใบ' }, { code: 'sticker', name: 'สติกเกอร์', category: 'other', unit: 'แผ่น' },
  ]
  const pants = { waist: '28', hip: '40', pants_len: '38', front_rise: '11', back_rise: '14.5', elastic: 'ยางทอ 1.5 นิ้ว', thread: 'กรม' }
  it('เลือกชุดช่องตามสินค้า · เลือกเองได้ทับค่าเริ่มต้น', () => {
    expect(prodKindOf(item({ product_code: 'elephant' }), products)).toBe('pants')
    expect(prodKindOf(item({ product_code: 'pajama' }), products)).toBe('set')
    expect(prodKindOf(item({ product_code: 'tee' }), products)).toBe('top')
    expect(prodKindOf(item({ product_code: 'cap' }), products)).toBe('hat')
    expect(prodKindOf(item({ product_code: 'tote' }), products)).toBe('bag')
    expect(prodKindOf(item({ product_code: 'sticker' }), products)).toBe('other')
    expect(prodKindOf(item({ product_code: null }), products)).toBe('top')
    expect(prodKindOf(item({ product_code: 'tee', prod_kind: 'pants' }), products)).toBe('pants')
    expect(prodUnitOf(item({ product_code: 'elephant' }), products)).toBe('นิ้ว')
    expect(prodUnitOf(item({ product_code: 'cap' }), products)).toBe('ซม.')
    expect(prodUnitOf(item({ product_code: 'cap', prod_unit: 'นิ้ว' }), products)).toBe('นิ้ว')
  })
  it('สรุปสเปกกางเกงครบทุกช่อง บอกหน่วยครั้งเดียว · ไม่มีช่องวัดไม่บอกหน่วย', () => {
    const it0 = item({ product: 'กางเกงช้าง', product_code: 'elephant', base_size: 'M', prod: pants })
    expect(prodLine(it0, products)).toBe(
      'ไซซ์ M · หน่วย นิ้ว: ขนาดเอว 28 · สะโพก 40 · ความยาว (วัดจากขอบยางเอวบน) 38 · เป้าหน้า 11 · เป้าหลัง 14.5 · ยางเอว ยางทอ 1.5 นิ้ว · สีด้าย กรม',
    )
    expect(prodLine(item({ product_code: 'elephant', prod: { waist: '26-30' } }), products)).toBe('หน่วย นิ้ว: ขนาดเอว 26-30')
    expect(prodLine(item({ product_code: 'elephant', prod: { thread: 'ตามสีผ้า' } }), products)).toBe('สีด้าย ตามสีผ้า')
    expect(prodLine(item({ product_code: 'elephant' }), products)).toBe('')
  })
  it('บันทึกเฉพาะช่องของชนิดที่เลือก ตัดช่องว่าง และล้างหน่วยเมื่อไม่มีค่า', () => {
    const c = cleanSpec(spec({ items: [
      item({ product_code: 'elephant', prod_unit: 'ซม.', prod: { waist: ' 28 ', chest: '40', thread: '', width: '3' } }),
      item({ product_code: 'cap', prod_unit: 'นิ้ว', prod: { waist: '28' } }),
    ] }), products)
    expect(c.items[0]).toMatchObject({ prod: { waist: '28' }, prod_unit: 'ซม.' })
    expect(c.items[1]).toMatchObject({ prod: {}, prod_unit: '' })
    expect(cleanSpec(spec({ items: [item({ product_code: 'elephant', prod: { elastic: 'ก'.repeat(80) } })] }), products).items[0].prod.elastic).toHaveLength(60)
  })
  it('ค่าที่ไม่รู้จักจากฐานข้อมูลไม่ทำให้หน้าพัง', () => {
    const it0 = toDevelopOrder({ id: 1, spec: { items: [{ product: 'กางเกงช้าง', prod_kind: 'robot', prod_unit: 'ศอก', prod: { waist: '28', hip: 40 } }] } }).spec.items[0]
    expect(it0).toMatchObject({ prod_kind: '', prod_unit: '', prod: { waist: '28' } })
    expect(toDevelopOrder({ id: 1, spec: { items: [{ product: 'x' }] } }).spec.items[0]).toMatchObject({ prod_kind: '', prod_unit: '', prod: {} })
  })
  it('สรุปส่งไลน์และใบยืนยันการผลิตมีสเปกผลิต', () => {
    const it0 = item({ product: 'กางเกงช้าง', product_code: 'elephant', prod: { waist: '28', thread: 'กรม' } })
    expect(lineText(order({ spec: spec({ items: [it0] }) }), '', products)).toContain('   สเปกผลิต: หน่วย นิ้ว: ขนาดเอว 28 · สีด้าย กรม')
    const seed = developSeed(order({ status: 'done', result: 'pass', spec: spec({ items: [it0] }) }), 0, products)
    expect(seed?.notes.split('\n')).toContain('สเปกผลิต: หน่วย นิ้ว: ขนาดเอว 28 · สีด้าย กรม')
  })
})
