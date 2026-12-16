import { describe, expect, it } from 'vitest'
import { SERVICE_GROUP, SERVICE_ROUTES, SERVICE_ROUTE_HINT, pickProduct, pickRoute, routeOptionLabel, customerFabric, customerFilm, cutAllFabric, serviceChoiceMissing, serviceLabel, serviceRoute, serviceUnit, specProduct, suppliedChecklist } from './service'
import { draftFromConfirmation, syncConfirmationSpec } from './confirmation'
import { ROUTES } from '../proto/model'

const spec = (product: string, part: Record<string, unknown> = {}) => ({ product, h: { doc_no: 'SC-SV-1', customer: 'ลูกค้า' }, p: { [product]: part } })

describe('ใบงานบริการกำหนดเส้นทางผลิต', () => {
  it.each([
    ['svc_cut_sew', {}, 'cut_sew'],
    ['svc_sew', {}, 'sew_only'],
    ['svc_print', { print_output: 'ส่งกระดาษให้ลูกค้า (ลูกค้ารีดเอง)' }, 'print_only'],
    ['svc_print', { print_output: 'พิมพ์แล้วรีดลงผ้าของลูกค้า' }, 'print_press_only'],
    ['svc_press', {}, 'press_only'],
    ['svc_dtf', { film_source: 'โรงงานสั่งฟิล์ม' }, 'dtf_only'],
    ['svc_uvdtf', { uv_unit: 'แผ่น' }, 'outside'],
  ])('%s %j → %s', (product, part, route) => {
    expect(serviceRoute(spec(product, part))).toBe(route)
  })
  it('สินค้าปกติ / งานบริการอื่นๆ ไม่ล็อกเส้นทาง', () => {
    expect(serviceRoute(spec('tshirt'))).toBeNull()
    expect(serviceRoute(spec('service'))).toBeNull()
  })
  it('เส้นทางสถานีเดียวแล้ว QC (ตัด + เย็บ และพิมพ์ + รีดมี 2 สถานี)', () => {
    expect(ROUTES.cut_sew.stations).toEqual(['cut', 'sew', 'qc_pack'])
    expect(ROUTES.sew_only.stations).toEqual(['sew', 'qc_pack'])
    expect(ROUTES.print_press_only.stations).toEqual(['print', 'press', 'qc_pack'])
    expect(ROUTES.dtf_only.stations).toEqual(['dtf_press', 'qc_pack'])
  })
})

describe('เย็บอย่างเดียวใช้รหัสสินค้าเสื้อผ้าที่เลือก', () => {
  it('รหัสสินค้ามาจาก garment_code · ยังไม่เลือก = null', () => {
    expect(specProduct(spec('svc_sew', { garment_code: 'polo' }))).toBe('polo')
    expect(specProduct(spec('svc_sew', { garment_code: '' }))).toBeNull()
    expect(specProduct(spec('svc_cut_sew', { garment_code: 'tshirt' }))).toBe('tshirt')
    expect(specProduct(spec('svc_cut_sew'))).toBeNull()
    expect(specProduct(spec('svc_print'))).toBe('svc_print')
  })
  it('หน้ารับงาน: สินค้า = เสื้อผ้า · เส้นทางตั้งให้ · สเปกยังเป็นใบ svc_sew (แก้ใบภายหลังได้)', () => {
    const d = draftFromConfirmation({ ...spec('svc_sew', { garment: 'เสื้อโปโล', garment_code: 'polo', sizes: [{ q: { M: 10 } }] }), h: { doc_no: 'SC-SV-1', customer: 'ลูกค้า', due_date: '2026-12-20' } })!
    expect(d.product).toBe('polo')
    expect(d.route).toBe('sew_only')
    expect(d.qty).toBe(10)
    const synced = syncConfirmationSpec({ ...d, spare: 2, needsSample: false }, 'เสื้อโปโล')
    expect(synced.product).toBe('svc_sew')
    expect(Object.keys(synced.p as object)).toEqual(['svc_sew'])
    expect((synced.p as Record<string, Record<string, unknown>>).svc_sew.spare).toBe(2)
  })
})

describe('ใบตัด + เย็บ (ลูกค้าส่งผ้ามา)', () => {
  const cutSew = (part: Record<string, unknown> = {}) => ({ ...spec('svc_cut_sew', { garment: 'เสื้อโปโล', garment_code: 'polo', supply_date: '2026-12-20', supplied: [{ item: 'ผ้าคอตตอน', qty: 80, unit: 'หลา', note: 'สีกรม' }], ...part }),
    h: { doc_no: 'SC-CS-1', customer: 'ลูกค้า', due_date: '2027-01-15' } })
  it('หน้ารับงาน: สินค้า = เสื้อผ้าที่จะเย็บ · เส้นทางตั้งให้ · สเปกยังเป็นใบ svc_cut_sew', () => {
    const d = draftFromConfirmation(cutSew({ sizes: [{ q: { M: 10 } }] }))!
    expect([d.product, d.route, d.qty]).toEqual(['polo', 'cut_sew', 10])
    const synced = syncConfirmationSpec({ ...d, spare: 2, needsSample: false }, 'เสื้อโปโล')
    expect(synced.product).toBe('svc_cut_sew')
    expect((synced.p as Record<string, Record<string, unknown>>).svc_cut_sew.garment_code).toBe('polo')
  })
  it('ผ้าของลูกค้าไปอยู่ในรายการเช็คของตอนรอผลิต พร้อมวันที่ของจะถึง', () => {
    expect(suppliedChecklist(cutSew())).toEqual([{ name: 'ผ้าคอตตอน 80 หลา (สีกรม)', eta: new Date('2026-12-20T17:00:00+07:00') }])
  })
  it('ตัดจนผ้าหมด = จำนวนรอนับ · ไม่ขึ้นคำแนะนำให้เปลี่ยนเส้นทาง', () => {
    expect(cutAllFabric(cutSew({ cut_all: ['ตัดจนผ้าลูกค้าหมด (นับจำนวนหลังตัด)'] }))).toBe(true)
    expect(customerFabric(cutSew())).toBe(false)
  })
  it('การ์ดงานบอก ตัด + เย็บ และสินค้าที่เย็บ', () => {
    expect(serviceLabel({ route: 'cut_sew', product: 'เสื้อโปโล', productCode: 'polo' })).toEqual({ service: 'ตัด + เย็บ', product: 'เสื้อโปโล' })
  })
})

describe('รายการเช็คของตั้งต้นตอนรอผลิต', () => {
  it('จากของที่ลูกค้าส่งมา + ฟิล์มของลูกค้า', () => {
    const s = spec('svc_dtf', { film_source: 'ลูกค้าส่งฟิล์มมาเอง', supply_date: '2026-11-30', supplied: [
      { item: 'เสื้อยืดสีดำ', qty: 1200, unit: 'ตัว', note: 'ไม่มีตำหนิ' }, { item: ' ', qty: 1 }, { item: 'ถุงแพ็ค', qty: '', unit: 'ชิ้น' },
    ] })
    expect(customerFilm(s)).toBe(true)
    const eta = new Date('2026-11-30T17:00:00+07:00')
    expect(suppliedChecklist(s)).toEqual([
      { name: 'เสื้อยืดสีดำ 1,200 ตัว (ไม่มีตำหนิ)', eta }, { name: 'ถุงแพ็ค', eta }, { name: 'ฟิล์ม DTF ของลูกค้า', eta },
    ])
  })
  it('วันที่ของจะถึงว่าง / ปี พ.ศ. = ยังไม่มีวันคาดว่าได้รับ (หน้ารับงานไม่ใส่ให้ แอดมินเพิ่มเอง)', () => {
    expect(suppliedChecklist(spec('svc_press', { supplied: [{ item: 'ผ้า' }] }))[0].eta).toBeNull()
    expect(suppliedChecklist(spec('svc_press', { supply_date: '2569-11-30', supplied: [{ item: 'ผ้า' }] }))[0].eta).toBeNull()
  })
  it('ใบเย็บอย่างเดียวแยกไซซ์: รายการบอกจำนวนแต่ละไซซ์ (ไซซ์ที่ว่าง/0 ไม่แสดง)', () => {
    const s = spec('svc_sew', { supplied: [{ item: 'ชกแขน', 'sz:S': '20', 'sz:M': '40', 'sz:L': '', 'sz:XL': '0', qty: '60', unit: 'ชิ้น', note: 'สีกรม' }] })
    expect(suppliedChecklist(s)[0].name).toBe('ชกแขน 60 ชิ้น · S 20 M 40 (สีกรม)')
  })
  it('สินค้าปกติไม่ใส่รายการให้', () => {
    expect(suppliedChecklist(spec('tshirt', { supplied: [{ item: 'ผ้า' }] }))).toEqual([])
  })
})


describe('ป้ายบนการ์ดงานบริการ', () => {
  it('เย็บอย่างเดียวบอกขั้น + สินค้าที่เย็บ · ใบ svc_* ใช้ชื่อขั้นอย่างเดียว · งานปกติเหมือนเดิม', () => {
    expect(serviceLabel({ route: 'sew_only', product: 'เสื้อโปโล', productCode: 'polo' })).toEqual({ service: 'เย็บอย่างเดียว', product: 'เสื้อโปโล' })
    expect(serviceLabel({ route: 'print_press_only', product: 'งานบริการ: พิมพ์อย่างเดียว', productCode: 'svc_print' })).toEqual({ service: 'พิมพ์+รีด', product: '' })
    expect(serviceLabel({ route: 'normal', product: 'เสื้อยืด', productCode: 'tshirt' })).toEqual({ service: null, product: 'เสื้อยืด' })
  })
})

describe('ใบสินค้าปกติที่ลูกค้าส่งผ้ามาเอง แนะนำเส้นทาง', () => {
  const fabric = 'ลูกค้าส่งผ้ามาเอง (ไม่มีลายที่ต้องพิมพ์ · ตัด/เย็บอย่างเดียว)'
  it('เลือกลูกค้าส่งผ้ามาเอง = แนะนำ', () => {
    expect(customerFabric(spec('tshirt', { print_method: [fabric] }))).toBe(true)
  })
  it('เทคนิคพิมพ์อื่น / ยังไม่เลือก = ไม่แนะนำ', () => {
    expect(customerFabric(spec('tshirt', { print_method: ['DTF'] }))).toBe(false)
    expect(customerFabric(spec('tshirt'))).toBe(false)
    expect(customerFabric({})).toBe(false)
  })
  it('ใบงานบริการ = ไม่แนะนำ (เส้นทางล็อกตามใบอยู่แล้ว)', () => {
    expect(customerFabric(spec('svc_sew', { print_method: [fabric] }))).toBe(false)
  })
})

describe('UV DTF อย่างเดียว', () => {
  it('หน่วยตามที่เลือกในใบ (แผ่น / ชิ้น) · ค่าอื่นใช้หน่วยของสินค้า · ใบอื่นไม่เปลี่ยน', () => {
    expect(serviceUnit(spec('svc_uvdtf', { uv_unit: 'ชิ้น' }), 'แผ่น')).toBe('ชิ้น')
    expect(serviceUnit(spec('svc_uvdtf', { uv_unit: 'แผ่น' }), 'แผ่น')).toBe('แผ่น')
    expect(serviceUnit(spec('svc_uvdtf', { uv_unit: 'ม้วน' }), 'แผ่น')).toBe('แผ่น')
    expect(serviceUnit(spec('svc_dtf', { uv_unit: 'แผ่น' }), 'ชิ้น')).toBe('ชิ้น')
  })
  it('เส้นทางผลิตข้างนอก → QC + Packing · ไม่มีรายการของที่ลูกค้าส่งมา', () => {
    expect(ROUTES.outside.stations).toEqual(['outside', 'qc_pack'])
    expect(suppliedChecklist(spec('svc_uvdtf', { uv_unit: 'แผ่น' }))).toEqual([])
  })
})

describe('งานบริการตัดจนผ้าลูกค้าหมด', () => {
  it('ติ๊กในใบ = จำนวนเป็นยอดประมาณ · ไม่ติ๊ก / ใบเก่า / ไม่มีใบ = ไม่ใช่', () => {
    expect(cutAllFabric(spec('service', { cut_all: ['ตัดจนผ้าลูกค้าหมด (นับจำนวนหลังตัด)'] }))).toBe(true)
    expect(cutAllFabric(spec('service', { cut_all: [] }))).toBe(false)
    expect(cutAllFabric(spec('service'))).toBe(false)
    expect(cutAllFabric({})).toBe(false)
  })
})

describe('เส้นทางงานบริการ', () => {
  it('ทุกเส้นทางงานบริการและตัดงานลูกค้าจบที่ QC + Packing', () => {
    for (const r of [...SERVICE_ROUTES, 'cut_only' as const]) expect(ROUTES[r].stations.at(-1)).toBe('qc_pack')
  })
  it('กลุ่มงานบริการมี ตัด / เย็บ / พิมพ์ / พิมพ์ + รีด / รีด / DTF อย่างเดียว · ตัดแสดงชื่อ ตัดอย่างเดียว', () => {
    expect(SERVICE_GROUP).toEqual(['cut_only', 'cut_sew', 'sew_only', 'print_only', 'print_press_only', 'press_only', 'dtf_only'])
    expect(routeOptionLabel('cut_only')).toBe('ตัดอย่างเดียว (ตัดงานลูกค้า)')
    expect(routeOptionLabel('print_only')).toBe(ROUTES.print_only.name)
  })
  it('เลือกเส้นทางงานบริการ = สินค้าเปลี่ยนเป็นงานบริการ · ตัดอย่างเดียวไม่เปลี่ยนสินค้า · ใบจากฟอร์มไม่เปลี่ยน', () => {
    expect(pickRoute({ product: 'tshirt', route: null }, 'print_only', false)).toEqual({ product: 'service', route: 'print_only' })
    expect(pickRoute({ product: '', route: null }, 'sew_only', false)).toEqual({ product: 'service', route: 'sew_only' })
    expect(pickRoute({ product: 'tshirt', route: null }, 'cut_only', false)).toEqual({ product: 'tshirt', route: 'cut_only' })
    expect(pickRoute({ product: 'tshirt', route: null }, 'print_only', true)).toEqual({ product: 'tshirt', route: 'print_only' })
    expect(pickRoute({ product: 'polo', route: 'normal' }, 'emb_dtf', false)).toEqual({ product: 'polo', route: 'emb_dtf' })
  })
  it('เปลี่ยนสินค้าออกจากงานบริการ = ล้างเส้นทางงานบริการที่ใช้ไม่ได้ · เส้นทางอื่นคงไว้', () => {
    expect(pickProduct({ product: 'service', route: 'press_only' }, 'tshirt')).toEqual({ product: 'tshirt', route: null })
    expect(pickProduct({ product: 'service', route: 'cut_only' }, 'tshirt')).toEqual({ product: 'tshirt', route: 'cut_only' })
    expect(pickProduct({ product: 'tshirt', route: 'normal' }, 'service')).toEqual({ product: 'service', route: 'normal' })
  })
  it('คำอธิบายบอกให้ทำใบงานบริการในฟอร์ม', () => {
    expect(SERVICE_ROUTE_HINT).toMatch(/ใบงานบริการในฟอร์มใบยืนยัน/)
  })
})

describe('ช่องที่กำหนดขั้นตอนผลิตยังไม่ได้เลือก', () => {
  it.each([
    ['svc_print', {}, 'ลูกค้าได้อะไรกลับ'],
    ['svc_print', { print_output: 'ไม่ระบุ' }, 'ลูกค้าได้อะไรกลับ'],
    ['svc_print', { print_output: 'ส่งกระดาษให้ลูกค้า (ลูกค้ารีดเอง)' }, null],
    ['svc_print', { print_output: 'พิมพ์แล้วรีดลงผ้าของลูกค้า' }, null],
    ['svc_dtf', {}, 'ฟิล์ม DTF (โรงงานสั่งหรือลูกค้าส่งมา)'],
    ['svc_dtf', { film_source: 'โรงงานสั่งฟิล์ม' }, null],
    ['svc_dtf', { film_source: 'ลูกค้าส่งฟิล์มมาเอง' }, null],
    ['svc_press', {}, null],
    ['tshirt', {}, null],
  ])('%s %o → %s', (product, part, missing) => {
    expect(serviceChoiceMissing(spec(product, part))).toBe(missing)
  })
})
