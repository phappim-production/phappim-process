import { describe, expect, it } from 'vitest'
import {
  bangkokDay, cleanSpec, developSeed, isMultiPart, nextPart, splitForSet, prodKindOf, prodLine, prodUnitOf, dueTone, emptyPart, emptySpec, hasWearer, KID_SIZES, lineText, MAX_DEVELOP_ITEMS, productsText, sizesFor, SIZES, sortOrders, specProblems,
  toDevelopOrder, unitFor, lineDrafts, lineProblems, lineRequests, lineRoutes, lineJobState, lineLeftText, inLine, toLineJob, sampleNote,
  type DevelopItem, type DevelopOrder, type DevelopPart, type DevelopProduct, type DevelopSpec,
} from './develop'
import { developIdOf } from '../pages/inbox/format'

type Over = Partial<DevelopItem> & Partial<DevelopPart>
const item = ({ product = 'เสื้อยืดคอกลม', product_code = null, wearer = '', qty = null, unit = '', parts, ...part }: Over = {}): DevelopItem =>
  ({ product, product_code, wearer, qty, unit, parts: parts ?? [{ ...emptyPart(), tasks: ['ขึ้นตัวอย่าง'], ...part }] })
const first = (it: DevelopItem) => it.parts[0]
const kindOf = (it: DevelopItem, products: readonly DevelopProduct[]) => prodKindOf(first(it), it, products)
const unitOf = (it: DevelopItem, products: readonly DevelopProduct[]) => prodUnitOf(first(it), it, products)
const lineOf = (it: DevelopItem, products: readonly DevelopProduct[]) => prodLine(first(it), it, products)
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
    expect(c.items[0]).toMatchObject({ product: 'หมวกแก๊ป', unit: '' })
    expect(first(c.items[0])).toMatchObject({ base_size: '', sizes: [], seam: '' })
  })
  it('เก็บไซซ์ไว้เมื่อมีงานแพทเทิร์น', () => {
    const c = cleanSpec(spec({ items: [item({ tasks: ['ทำไซซ์ (Grading)'], base_size: ' M ', sizes: ['S', 'L'], qty: 3, unit: 'ตัว' })] }))
    expect(c.items[0].unit).toBe('ตัว')
    expect(first(c.items[0])).toMatchObject({ base_size: 'M', sizes: ['S', 'L'] })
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
    expect(o.spec.items[0]).toMatchObject({ product: 'ผ้ากันเปื้อน', qty: null })
    expect(o.spec.items[0].parts).toEqual([emptyPart()])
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
    expect(kindOf(item({ product_code: 'elephant' }), products)).toBe('pants')
    expect(kindOf(item({ product_code: 'pajama' }), products)).toBe('top')
    expect(kindOf(item({ product_code: 'tee' }), products)).toBe('top')
    expect(kindOf(item({ product_code: 'cap' }), products)).toBe('hat')
    expect(kindOf(item({ product_code: 'tote' }), products)).toBe('bag')
    expect(kindOf(item({ product_code: 'sticker' }), products)).toBe('other')
    expect(kindOf(item({ product_code: null }), products)).toBe('top')
    expect(kindOf(item({ product_code: 'tee', prod_kind: 'pants' }), products)).toBe('pants')
    expect(unitOf(item({ product_code: 'elephant' }), products)).toBe('นิ้ว')
    expect(unitOf(item({ product_code: 'cap' }), products)).toBe('ซม.')
    expect(unitOf(item({ product_code: 'cap', prod_unit: 'นิ้ว' }), products)).toBe('นิ้ว')
  })
  it('สรุปสเปกกางเกงครบทุกช่อง บอกหน่วยครั้งเดียว · ไม่มีช่องวัดไม่บอกหน่วย', () => {
    const it0 = item({ product: 'กางเกงช้าง', product_code: 'elephant', base_size: 'M', prod: pants })
    expect(lineOf(it0, products)).toBe(
      'ไซซ์ M · หน่วย นิ้ว: ขนาดเอว 28 · สะโพก 40 · ความยาว (วัดจากขอบยางเอวบน) 38 · เป้าหน้า 11 · เป้าหลัง 14.5 · ยางเอว ยางทอ 1.5 นิ้ว · สีด้าย กรม',
    )
    expect(lineOf(item({ product_code: 'elephant', prod: { waist: '26-30' } }), products)).toBe('หน่วย นิ้ว: ขนาดเอว 26-30')
    expect(lineOf(item({ product_code: 'elephant', prod: { thread: 'ตามสีผ้า' } }), products)).toBe('สีด้าย ตามสีผ้า')
    expect(lineOf(item({ product_code: 'elephant' }), products)).toBe('')
  })
  it('บันทึกเฉพาะช่องของชนิดที่เลือก ตัดช่องว่าง และล้างหน่วยเมื่อไม่มีค่า', () => {
    const c = cleanSpec(spec({ items: [
      item({ product_code: 'elephant', prod_unit: 'ซม.', prod: { waist: ' 28 ', chest: '40', thread: '', width: '3' } }),
      item({ product_code: 'cap', prod_unit: 'นิ้ว', prod: { waist: '28' } }),
    ] }), products)
    expect(first(c.items[0])).toMatchObject({ prod: { waist: '28' }, prod_unit: 'ซม.' })
    expect(first(c.items[1])).toMatchObject({ prod: {}, prod_unit: '' })
    expect(first(cleanSpec(spec({ items: [item({ product_code: 'elephant', prod: { elastic: 'ก'.repeat(80) } })] }), products).items[0]).prod.elastic).toHaveLength(60)
  })
  it('ค่าที่ไม่รู้จักจากฐานข้อมูลไม่ทำให้หน้าพัง', () => {
    const it0 = toDevelopOrder({ id: 1, spec: { items: [{ product: 'กางเกงช้าง', prod_kind: 'robot', prod_unit: 'ศอก', prod: { waist: '28', hip: 40 } }] } }).spec.items[0]
    expect(first(it0)).toMatchObject({ prod_kind: '', prod_unit: '', prod: { waist: '28' } })
    expect(first(toDevelopOrder({ id: 1, spec: { items: [{ product: 'x' }] } }).spec.items[0])).toMatchObject({ prod_kind: '', prod_unit: '', prod: {} })
  })
  it('สรุปส่งไลน์และใบยืนยันการผลิตมีสเปกผลิต', () => {
    const it0 = item({ product: 'กางเกงช้าง', product_code: 'elephant', prod: { waist: '28', thread: 'กรม' } })
    expect(lineText(order({ spec: spec({ items: [it0] }) }), '', products)).toContain('   สเปกผลิต: หน่วย นิ้ว: ขนาดเอว 28 · สีด้าย กรม')
    const seed = developSeed(order({ status: 'done', result: 'pass', spec: spec({ items: [it0] }) }), 0, products)
    expect(seed?.notes.split('\n')).toContain('สเปกผลิต: หน่วย นิ้ว: ขนาดเอว 28 · สีด้าย กรม')
  })
})

describe('ส่งตัวอย่างเข้าคิวขึ้นตัวอย่าง', () => {
  const products = [
    { code: 'tshirt', name: 'เสื้อยืด', category: 'garment', unit: 'ตัว' },
    { code: 'banner', name: 'ป้ายผ้า', category: 'flat', unit: 'ผืน' },
  ]
  it('ค่าตั้งต้น: ติ๊กทุกงาน · สินค้าที่มีรหัสเลือกให้ · จำนวนจากใบ (ไม่มี = 1)', () => {
    expect(lineDrafts([item({ product_code: 'tshirt', qty: 3 }), item({ product: 'เป้ใหม่', product_code: null }), item({ product_code: 'gone', qty: 5000 })], products)).toEqual([
      { picked: true, product: 'tshirt', route: '', qty: '3' },
      { picked: true, product: '', route: '', qty: '1' },
      { picked: true, product: '', route: '', qty: '1000' },
    ])
  })
  it('เส้นทางที่เลือกได้ไม่มีงานบริการ ผลิตข้างนอก และเส้นทางผิดหมวด', () => {
    const garment = lineRoutes('garment')
    expect(garment).toContain('normal')
    expect(garment).toContain('dtf')
    expect(garment).not.toContain('outside')
    expect(garment).not.toContain('sew_only')
    expect(garment).not.toContain('dtf_flat')
    expect(lineRoutes('flat')).toContain('dtf_flat')
    expect(lineRoutes('flat')).not.toContain('dtf')
  })
  it('บอกทุกข้อที่ขาดพร้อมเลขงาน · งานที่ไม่ติ๊กไม่ตรวจ', () => {
    const drafts = [
      { picked: true, product: '', route: '' as const, qty: '0' },
      { picked: true, product: 'banner', route: 'dtf' as const, qty: '1.5' },
      { picked: false, product: '', route: '' as const, qty: '' },
    ]
    expect(lineProblems(drafts, '', '2026-12-07', products)).toEqual([
      'งานที่ 1: เลือกชนิดสินค้าที่ใช้ในไลน์ผลิต', 'งานที่ 1: เลือกเส้นทางผลิตของตัวอย่าง', 'งานที่ 1: จำนวนตัวอย่างต้องเป็นตัวเลข 1–1,000',
      'งานที่ 2: เส้นทาง "DTF" ใช้กับสินค้านี้ไม่ได้ เลือกใหม่', 'งานที่ 2: จำนวนตัวอย่างต้องเป็นตัวเลข 1–1,000',
      'ใส่วันที่ต้องการตัวอย่าง ก่อนส่งเข้าไลน์',
    ])
    expect(lineProblems([{ picked: true, product: 'tshirt', route: 'normal', qty: '2' }], '2026-12-06', '2026-12-07', products)).toEqual(['วันที่ต้องการต้องไม่ก่อนวันนี้'])
    expect(lineProblems([{ picked: true, product: 'tshirt', route: 'normal', qty: '2' }], '2569-12-08', '2026-12-07', products)[0]).toMatch(/ปี ค\.ศ\./)
    expect(lineProblems(drafts.map(d => ({ ...d, picked: false })), '', '2026-12-07', products)).toEqual([])
  })
  it('ส่งเฉพาะงานที่ติ๊ก พร้อมเลขงานและรายละเอียดให้สถานี', () => {
    const items = [item({ product_code: 'tshirt', style: 'คอวี', material: 'ผ้า TK', detail: 'ปลายแขน\nพับ 2 ทบ' }), item()]
    const req = lineRequests(items, [{ picked: false, product: 'tshirt', route: 'normal', qty: '1' }, { picked: true, product: 'tshirt', route: 'normal', qty: '4' }], products)
    expect(req).toEqual([{ item: 2, product: 'tshirt', route: 'normal', qty: 4, note: sampleNote(items[1], products) }])
    expect(sampleNote(items[0], products)).toBe('แบบ: คอวี\nงาน: ขึ้นตัวอย่าง\nผ้า / วัสดุ: ผ้า TK\nโจทย์: ปลายแขน · พับ 2 ทบ')
  })
  it('สถานะงานในไลน์: ยังเดินอยู่ / รอบันทึกผล / ปิดแล้ว', () => {
    const at = toLineJob({ id: 'j1', confirmation_no: 'DEV-2612-001-1', job_name: 'เสื้อยืด', phase: 'sample', current_station: 'cut', station_status: 'doing' })
    expect(lineJobState(at)).toEqual({ tone: 'info', text: 'ขึ้นตัวอย่าง · สถานีตัดงาน · กำลังทำ' })
    expect(lineJobState({ ...at, status: 'hold' }).tone).toBe('danger')
    expect(lineJobState({ ...at, phase: 'sample_review', station: null }).text).toBe('เดินไลน์ครบแล้ว · รอบันทึกผลที่ใบนี้')
    expect(lineJobState(toLineJob({ id: 'x', phase: 'cancelled' })).text).toBe('ยกเลิกแล้ว')
    expect(toLineJob({ id: 'x', phase: 'weird', current_station: 'moon', station_status: 'zz' })).toMatchObject({ phase: 'sample', station: null, status: null })
    expect(inLine(at) && !inLine({ ...at, phase: 'sample_review' })).toBe(true)
    expect(lineLeftText([at, { ...at, no: 'DEV-2612-001-2', phase: 'done' }])).toBe('DEV-2612-001-1 (ตัดงาน)')
  })
})

describe('งานชุด: แยกสเปกเป็นชิ้น', () => {
  const products = [{ code: 'pajama', name: 'ชุดนอน', category: 'garment', unit: 'ชุด' }]
  const shirt = { ...emptyPart('เสื้อ'), style: 'คอวี แขนสั้น', tasks: ['แกะแพทเทิร์นจากของจริง'], base_size: 'L', sizes: ['M', 'L'], material: 'คอตตอนลาย', prod: { chest: '44' } }
  const pants = { ...emptyPart('กางเกง'), style: 'ขายาว เอวยาง', tasks: ['แก้ / ปรับแพทเทิร์นเดิม'], base_size: 'L', sizes: ['M', 'L'], material: 'คอตตอนพื้น', detail: 'เป้\nลึกขึ้น', prod: { waist: '28' } }
  const set = (parts: DevelopPart[]) => item({ product: 'ชุดนอน', product_code: 'pajama', qty: 2, unit: 'ชุด', parts })

  it('ชนิดสเปกตามชื่อชิ้น · เลือกเองได้ทับ', () => {
    const it0 = set([shirt, pants])
    expect(prodKindOf(it0.parts[0], it0, products)).toBe('top')
    expect(prodKindOf(it0.parts[1], it0, products)).toBe('pants')
    expect(prodKindOf({ name: 'กระโปรง', prod_kind: '' }, it0, products)).toBe('pants')
    expect(prodKindOf({ name: 'กางเกง', prod_kind: 'other' }, it0, products)).toBe('other')
    expect(prodLine(it0.parts[1], it0, products)).toBe('ไซซ์ L · หน่วย นิ้ว: ขนาดเอว 28')
  })
  it('แยกชิ้น: ชิ้นแรกได้ชื่อเสื้อ ชิ้นใหม่ได้ชื่อกางเกง ใช้ไซซ์และผ้าเดิม แต่ไม่เอางานและโจทย์', () => {
    const [a, b] = splitForSet([{ ...emptyPart(), tasks: ['ขึ้นตัวอย่าง'], base_size: 'M', sizes: ['S'], seam: 'รวมค่าเผื่อเย็บ', material: 'TC', detail: 'x' }])
    expect(a).toMatchObject({ name: 'เสื้อ', tasks: ['ขึ้นตัวอย่าง'], detail: 'x' })
    expect(b).toMatchObject({ name: 'กางเกง', tasks: [], detail: '', base_size: 'M', sizes: ['S'], seam: 'รวมค่าเผื่อเย็บ', material: 'TC' })
    expect(nextPart(undefined)).toEqual(emptyPart())
    expect(isMultiPart(item())).toBe(false)
    expect(isMultiPart(item({ name: 'เสื้อ' }))).toBe(true)
  })
  it('บอกชื่อชิ้นที่ขาดและงานที่ขาดรายชิ้น', () => {
    expect(specProblems(spec({ items: [set([{ ...shirt, tasks: [] }, { ...pants, name: ' ' }])] }), null, '2026-12-08')).toEqual([
      'งานที่ 1 ชิ้นเสื้อ: เลือกงานที่ต้องทำอย่างน้อย 1 อย่าง หรือพิมพ์ในช่อง "งานอื่น"',
      'งานที่ 1: ใส่ชื่อชิ้นที่ 2 (เช่น เสื้อ กางเกง)',
    ])
    expect(specProblems(spec({ items: [set(Array.from({ length: 7 }, (_, i) => ({ ...shirt, name: `ชิ้น ${i}` })))] }), null, '2026-12-08')).toEqual(['งานที่ 1: แยกได้ไม่เกิน 6 ชิ้น'])
    expect(specProblems(spec({ items: [set([shirt, pants])] }), null, '2026-12-08')).toEqual([])
  })
  it('บันทึก: ตัดช่องว่างชื่อชิ้น · ล้างไซซ์เฉพาะชิ้นที่ไม่มีงานแพทเทิร์น · เก็บสเปกตามชนิดของชิ้น', () => {
    const c = cleanSpec(spec({ items: [set([{ ...shirt, name: ' เสื้อ ', prod: { chest: '44', waist: '30' } }, { ...pants, tasks: ['ขึ้นตัวอย่าง'] }])] }), products)
    expect(c.items[0].parts[0]).toMatchObject({ name: 'เสื้อ', base_size: 'L', prod: { chest: '44' } })
    expect(c.items[0].parts[1]).toMatchObject({ base_size: '', sizes: [], prod: { waist: '28' } })
  })
  it('ใบเก่าชนิด "ชุดเซ็ต" แยกเป็นเสื้อกับกางเกงตอนเปิดใบ · ชุดที่ไม่มีสเปกผลิตคงเป็นชิ้นเดียว', () => {
    const old = { product: 'ชุดนอน', product_code: 'pajama', style: 'คอจีน', tasks: ['ขึ้นตัวอย่าง'], material: 'ซาติน', detail: 'ระวังขอบ', prod_kind: 'set', prod_unit: 'นิ้ว', prod: { chest: '44', waist: '28', thread: 'กรม' } }
    const [top, bottom] = toDevelopOrder({ id: 1, spec: { items: [old] } }).spec.items[0].parts
    expect(top).toMatchObject({ name: 'เสื้อ', style: 'คอจีน', tasks: ['ขึ้นตัวอย่าง'], material: 'ซาติน', detail: 'ระวังขอบ', prod_kind: 'top', prod: { chest: '44', thread: 'กรม' } })
    expect(bottom).toMatchObject({ name: 'กางเกง', style: '', tasks: ['ขึ้นตัวอย่าง'], material: 'ซาติน', detail: '', prod_kind: 'pants', prod: { waist: '28', thread: 'กรม' } })
    expect(toDevelopOrder({ id: 1, spec: { items: [{ product: 'ชุดนอน', product_code: 'pajama', prod: { waist: '28' } }] } }).spec.items[0].parts).toHaveLength(2)
    expect(toDevelopOrder({ id: 1, spec: { items: [{ product: 'ชุดนอน', product_code: 'pajama', tasks: ['ขึ้นตัวอย่าง'] }] } }).spec.items[0].parts).toHaveLength(1)
    const many = toDevelopOrder({ id: 1, spec: { items: [{ product: 'x', parts: Array.from({ length: 9 }, () => ({ name: 'ก' })) }] } })
    expect(many.spec.items[0].parts).toHaveLength(6)
  })
  it('สรุปส่งไลน์ ใบยืนยัน และใบงานสถานีแยกหัวข้อตามชิ้น', () => {
    const o = order({ status: 'done', result: 'pass', spec: spec({ items: [set([shirt, pants])] }) })
    const text = lineText(o, '', products).split('\n')
    expect(text).toEqual(expect.arrayContaining([
      '1) ชุดนอน', '   ตัวอย่าง: 2 ชุด', '   • เสื้อ · คอวี แขนสั้น', '      งาน: แกะแพทเทิร์นจากของจริง', '      ผ้า / วัสดุ: คอตตอนลาย',
      '   • กางเกง · ขายาว เอวยาง', '      สเปกผลิต: ไซซ์ L · หน่วย นิ้ว: ขนาดเอว 28', '      โจทย์: เป้ · ลึกขึ้น',
    ]))
    const seed = developSeed(o, 0, products)
    expect(seed?.material).toBe('เสื้อ: คอตตอนลาย · กางเกง: คอตตอนพื้น')
    expect(seed?.notes.split('\n')).toEqual(expect.arrayContaining(['[เสื้อ] แบบ: คอวี แขนสั้น', '[กางเกง] โจทย์: เป้ · ลึกขึ้น']))
    expect(developSeed(order({ spec: spec({ items: [set([shirt, { ...pants, material: 'คอตตอนลาย' }])] }) }), 0, products)?.material).toBe('คอตตอนลาย')
    expect(sampleNote(set([shirt, pants]), products).split('\n\n')).toEqual([
      '[เสื้อ]\nแบบ: คอวี แขนสั้น\nงาน: แกะแพทเทิร์นจากของจริง\nไซซ์: ต้นแบบ L → M, L\nผ้า / วัสดุ: คอตตอนลาย\nสเปกผลิต: ไซซ์ L · หน่วย นิ้ว: รอบอก 44',
      '[กางเกง]\nแบบ: ขายาว เอวยาง\nงาน: แก้ / ปรับแพทเทิร์นเดิม\nไซซ์: ต้นแบบ L → M, L\nผ้า / วัสดุ: คอตตอนพื้น\nสเปกผลิต: ไซซ์ L · หน่วย นิ้ว: ขนาดเอว 28\nโจทย์: เป้ · ลึกขึ้น',
    ])
  })
})
