import { afterEach, describe, expect, it } from 'vitest'
import { BUILT_IN_KINDS, amountText, fabricKey, groupDiffs, isPacked, isWhole, kindShort, openPack, orderState, receiveUnit, setStockKinds, stockKinds, toDiffRow, toStockKind, unitOf, fabricSuggestions, specFabric, pickProblem, stockChoices, gauge, levelText, needsOrder, packParts, qtyView, bangkokDate, groupUsage, packSizeText, returnable, toUsageRow, usedByItem, fmtQty, itemLabel, paperTotal, parseQty, qtyProblem, rollsText, signedQty, sortItems, stockLevel, toStockItem, toStockMove, voidBlocker, type StockItem, type StockMove } from './stock'

const item = (over: Partial<StockItem> = {}): StockItem => ({
  id: 1, kind: 'fabric', name: 'ไมโครเรียบ', variant: 'ขาว', roll_m: null, reorder_at: 50, on_hand: 100, counted_at: '2026-11-30T03:00:00Z', moved_at: '2026-11-30T03:00:00Z', active: true,
  ordered_at: null, order_eta: null, order_note: null, ...over,
})
const move = (over: Partial<StockMove> = {}): StockMove => ({
  id: 10, item_id: 1, type: 'issue', qty: -10, balance: 90, rolls: null, job_id: null, reason: 'ทดสอบเครื่อง', supplier_id: null,
  note: null, void_of: null, return_of: null, by: null, at: '2026-11-30T04:00:00Z', ...over,
})

describe('ระดับสต็อก', () => {
  it('หมด = 0 · ใกล้หมด = ไม่เกินจุดสั่งซื้อ · พอใช้ = เกินจุดสั่งซื้อ', () => {
    expect(stockLevel(item({ on_hand: 0 }))).toBe('out')
    expect(stockLevel(item({ on_hand: 50 }))).toBe('low')
    expect(stockLevel(item({ on_hand: 50.01 }))).toBe('ok')
  })
  it('จุดสั่งซื้อ 0 = ไม่เตือนใกล้หมด แต่ยังบอกว่าหมด', () => {
    expect(stockLevel(item({ reorder_at: 0, on_hand: 1 }))).toBe('ok')
    expect(stockLevel(item({ reorder_at: 0, on_hand: 0 }))).toBe('out')
  })
  it('ยังไม่เคยมีรายการ = ยังไม่ได้นับ · รับเข้าแล้วเบิกหมดโดยไม่เคยนับ = หมด', () => {
    expect(stockLevel(item({ counted_at: null, moved_at: null, on_hand: 0 }))).toBe('uncounted')
    expect(stockLevel(item({ counted_at: null, on_hand: 0 }))).toBe('out')
    expect(stockLevel(item({ counted_at: null, on_hand: 20 }))).toBe('low')
  })
  it('เรียงของหมด → ใกล้หมด → ยังไม่นับ → พอใช้ · รายการที่ปิดใช้ไว้ท้าย', () => {
    const list = sortItems([
      item({ id: 1, name: 'ข', on_hand: 100 }), item({ id: 2, name: 'ก', on_hand: 100, active: false, }), item({ id: 3, on_hand: 0 }),
      item({ id: 4, on_hand: 10 }), item({ id: 5, counted_at: null, moved_at: null, on_hand: 0 }),
    ])
    expect(list.map(i => i.id)).toEqual([3, 4, 5, 1, 2])
  })
})

describe('ตัวเลข', () => {
  it('แสดงทศนิยมไม่เกิน 2 ตำแหน่ง มีจุลภาค', () => {
    expect(fmtQty(1234.5)).toBe('1,234.5')
    expect(fmtQty(120)).toBe('120')
    expect(signedQty(30.25)).toBe('+30.25')
    expect(signedQty(-5)).toBe('−5')
  })
  it('อ่านตัวเลขที่พิมพ์ (มีจุลภาค/ช่องว่างได้) · ติดลบหรือมีตัวอักษร = ไม่ใช่ตัวเลข', () => {
    expect(parseQty(' 1,234.5 ')).toBe(1234.5)
    expect(parseQty('-3')).toBeNull()
    expect(parseQty('12หลา')).toBeNull()
    expect(parseQty('')).toBeNull()
  })
  it('ตรวจจำนวนก่อนส่ง: ว่าง · 0 · ทศนิยม 3 ตำแหน่ง · ม้วนต้องเป็นจำนวนเต็ม · มากเกิน', () => {
    expect(qtyProblem('', 'จำนวนหลา')).toBe('ใส่จำนวนหลา')
    expect(qtyProblem('0', 'จำนวนหลา')).toBe('จำนวนหลาต้องมากกว่า 0')
    expect(qtyProblem('0', 'ยอดที่นับได้', { zero: true })).toBeNull()
    expect(qtyProblem('1.234', 'จำนวนหลา')).toBe('จำนวนหลาใส่ทศนิยมได้ไม่เกิน 2 ตำแหน่ง')
    expect(qtyProblem('1.5', 'จำนวนม้วน', { whole: true })).toBe('จำนวนม้วนต้องเป็นจำนวนเต็ม')
    expect(qtyProblem('10000000', 'จำนวนหลา')).toBe('จำนวนหลามากเกินไป · ตรวจตัวเลขอีกครั้ง')
    expect(qtyProblem('10001', 'จำนวนม้วน', { whole: true, max: 10_000 })).toBe('จำนวนม้วนมากเกินไป · ตรวจตัวเลขอีกครั้ง')
    expect(qtyProblem('abc', 'จำนวนหลา')).toBe('จำนวนหลาต้องเป็นตัวเลข เช่น 12.5 (ทศนิยมใช้จุด)')
  })
  it('กระดาษ: ม้วนเต็ม × เมตรต่อม้วน + เมตรเศษ ไม่มีทศนิยมลอย', () => {
    expect(paperTotal(3, 12.3, 100)).toBe(312.3)
    expect(paperTotal(0, 0.1 + 0.2, 100)).toBe(0.3)
    expect(rollsText(item({ kind: 'paper', roll_m: 100, on_hand: 250 }))).toBe('ประมาณ 2.5 ม้วน')
    expect(rollsText(item())).toBeNull()
  })
  it('ชื่อรายการ = ชื่อ · สี/หน้ากว้าง', () => {
    expect(itemLabel(item())).toBe('ไมโครเรียบ · ขาว')
    expect(itemLabel(item({ variant: '' }))).toBe('ไมโครเรียบ')
  })
})

describe('แปลงแถวจากฐานข้อมูล', () => {
  it('numeric ที่มาเป็นข้อความกลายเป็นตัวเลข · กระดาษเก็บเมตรต่อม้วน', () => {
    const i = toStockItem({ id: 3, kind: 'paper', name: 'กระดาษ', variant: '44 นิ้ว', roll_m: '100.00', reorder_at: '150', on_hand: '287.50', counted_at: null, moved_at: 'x', active: true })
    expect(i).toEqual({ id: 3, kind: 'paper', name: 'กระดาษ', variant: '44 นิ้ว', roll_m: 100, reorder_at: 150, on_hand: 287.5, counted_at: null, moved_at: 'x', active: true,
      ordered_at: null, order_eta: null, order_note: null })
    expect(toStockItem({ id: 4, kind: 'fabric', ordered_at: 'x', order_eta: '2026-12-08', order_note: '' })).toMatchObject({ ordered_at: 'x', order_eta: '2026-12-08', order_note: null })
    const m = toStockMove({ id: 9, item_id: 3, type: 'receive', qty: '300', balance: '300', rolls: 3, job_id: null, reason: null, supplier_id: 4, note: '', void_of: null, by: 'u', at: 'x' })
    expect(m.qty).toBe(300)
    expect(m.note).toBeNull()
    expect(m.supplier_id).toBe(4)
  })
})

describe('ยกเลิกรายการได้ไหม (ตรงกับฐานข้อมูล)', () => {
  const both = { receive: true, issue: true }
  it('ยกเลิกการเบิกได้เฉพาะฝ่ายผลิต', () => {
    expect(voidBlocker(move(), [], item({ on_hand: 90 }), { receive: true, issue: false })).toBe('ยกเลิกการเบิกได้เฉพาะฝ่ายผลิต')
  })
  const it1 = item({ on_hand: 90 })
  it('การนับ / รายการยกเลิก / ยกเลิกแล้ว ยกเลิกไม่ได้', () => {
    expect(voidBlocker(move({ type: 'count' }), [], it1, both)).toMatch(/นับใหม่อีกครั้งแทน/)
    expect(voidBlocker(move({ type: 'void' }), [], it1, both)).toMatch(/เป็นการยกเลิกอยู่แล้ว/)
    expect(voidBlocker(move(), [move({ id: 11, type: 'void', void_of: 10 })], it1, both)).toBe('ยกเลิกไปแล้ว')
  })
  it('รับเข้ายกเลิกได้เฉพาะแอดมิน · ของถูกเบิกไปแล้วยกเลิกรับเข้าไม่ได้', () => {
    const recv = move({ type: 'receive', qty: 100 })
    expect(voidBlocker(recv, [], it1, { receive: false, issue: true })).toMatch(/เฉพาะแอดมิน/)
    expect(voidBlocker(recv, [], it1, both)).toMatch(/ของถูกเบิกไปแล้ว เหลือ 90 หลา/)
    expect(voidBlocker(recv, [], item({ on_hand: 100 }), both)).toBeNull()
  })
  it('มีการนับหลังรายการนี้ = ยกเลิกไม่ได้', () => {
    expect(voidBlocker(move(), [move({ id: 12, type: 'count' })], it1, both)).toMatch(/นับสต็อกหลังรายการนี้แล้ว/)
    expect(voidBlocker(move(), [move({ id: 9, type: 'count' })], it1, both)).toBeNull()
  })
})

describe('สุทธิที่เบิกให้งาน', () => {
  it('เบิก − ยกเลิก ต่อรายการ · ยกเลิกหมด = ไม่แสดง · ไม่นับรับเข้า/นับ', () => {
    const used = usedByItem([
      { item_id: 1, type: 'issue', qty: -30.25 }, { item_id: 1, type: 'issue', qty: -10 }, { item_id: 1, type: 'void', qty: 10 },
      { item_id: 2, type: 'issue', qty: -5 }, { item_id: 2, type: 'void', qty: 5 }, { item_id: 3, type: 'receive', qty: 50 }, { item_id: 3, type: 'count', qty: -1 },
    ])
    expect([...used]).toEqual([[1, 30.25]])
  })
})

describe('ถุงแพ็ค', () => {
  const bag = item({ kind: 'bag', name: 'ถุงแพ็ค 1:1', variant: '17×25 ซม.', roll_m: 100, on_hand: 250 })
  it('นับเป็นใบ · บอกแพ็คละกี่ใบ และประมาณกี่แพ็ค', () => {
    expect(packSizeText(bag)).toBe('แพ็คละ 100 ใบ')
    expect(rollsText(bag)).toBe('ประมาณ 2.5 แพ็ค')
    expect(packSizeText(item())).toBeNull()
  })
  it('อ่านชนิดจากฐานตามจริง · ชนิดที่แอดมินเพิ่มก็เก็บรหัสไว้', () => {
    expect(toStockItem({ id: 1, kind: 'bag', roll_m: 100 }).kind).toBe('bag')
    expect(toStockItem({ id: 1, kind: 'k3' }).kind).toBe('k3')
  })
})

describe('ถุงกระสอบ', () => {
  const sack = item({ kind: 'sack', name: 'ถุงกระสอบ', variant: '55×94 ซม.', roll_m: null, on_hand: 10 })
  it('นับเป็นใบ ไม่มีแพ็ค', () => {
    expect(packSizeText(sack)).toBeNull()
    expect(rollsText(sack)).toBeNull()
    expect(packParts(sack, 10)).toBeNull()
    expect(amountText(sack, 10)).toBe('10 ใบ')
    expect(qtyView(sack)).toMatchObject({ main: '10', unit: 'ใบ', sub: null })
  })
  it('จำนวนเบิกให้งานต้องเป็นจำนวนเต็ม', () => {
    expect(pickProblem(sack, '1.5')).toMatch(/จำนวนเต็ม/)
    expect(pickProblem(sack, '3')).toBeNull()
  })
  it('อ่านชนิด sack จากฐาน', () => {
    expect(toStockItem({ id: 1, kind: 'sack', roll_m: null }).kind).toBe('sack')
  })
})

describe('ชนิดของที่แอดมินเพิ่มเอง', () => {
  afterEach(() => setStockKinds(BUILT_IN_KINDS))
  const tape = toStockKind({ code: 'k1', name: 'เทปกาว', short: null, unit: 'ม้วน', pack_unit: 'ลัง', whole: true, variant_label: 'หน้ากว้าง', built_in: false, active: true })
  const ink = toStockKind({ code: 'k2', name: 'หมึก', short: '', unit: 'ขวด', pack_unit: '', whole: false, variant_label: null, built_in: false, active: false })
  it('อ่านแถวจากฐาน · ช่องว่างเป็นไม่มี · ชื่อช่องแยกตั้งต้นเป็นขนาด', () => {
    expect(ink).toEqual({ code: 'k2', name: 'หมึก', short: null, unit: 'ขวด', pack_unit: null, whole: false, variant_label: 'ขนาด', built_in: false, active: false })
  })
  it('หน่วยมาจากชนิดในฐาน', () => {
    setStockKinds([...BUILT_IN_KINDS, tape, ink])
    expect([unitOf('k1'), receiveUnit('k1'), isPacked('k1'), isWhole('k1'), kindShort('k1')]).toEqual(['ม้วน', 'ลัง', true, true, 'เทปกาว'])
    expect([receiveUnit('k2'), isPacked('k2')]).toEqual(['ขวด', false])
    expect(kindShort('paper')).toBe('กระดาษ')
    expect(amountText(item({ kind: 'k1', roll_m: 72 }), 150)).toBe('2 ลัง + 6 ม้วน')
  })
  it('แท็บแสดงเฉพาะชนิดที่เปิดใช้ ตามลำดับจากฐาน', () => {
    setStockKinds([...BUILT_IN_KINDS, tape, ink])
    expect(stockKinds().map(k => k.code)).toEqual(['fabric', 'paper', 'bag', 'sack', 'k1'])
    expect(stockKinds({ withInactive: true }).map(k => k.code)).toContain('k2')
  })
  it('ยังโหลดไม่เสร็จใช้ชนิดตั้งต้น · ชนิดที่ไม่รู้จักไม่มีหน่วย', () => {
    setStockKinds([])
    expect(unitOf('fabric')).toBe('หลา')
    expect([unitOf('k9'), isPacked('k9')]).toEqual(['', false])
  })
})

describe('สั่งแล้ว รอของ', () => {
  it('ยังไม่สั่ง = ไม่มีสถานะ', () => {
    expect(orderState({ ordered_at: null, order_eta: null }, '2026-12-05')).toBeNull()
  })
  it('บอกวันที่คาดว่าถึง · วันนี้ · เลยวันแล้วเป็นสีแดง', () => {
    const at = '2026-12-04T03:00:00Z'
    expect(orderState({ ordered_at: at, order_eta: '2026-12-08' }, '2026-12-05')).toEqual({ text: 'สั่งแล้ว รอของ · คาดว่าถึง 8 ธ.ค.', late: false })
    expect(orderState({ ordered_at: at, order_eta: '2026-12-05' }, '2026-12-05')?.text).toBe('สั่งแล้ว รอของ · คาดว่าถึงวันนี้')
    expect(orderState({ ordered_at: at, order_eta: '2026-12-03' }, '2026-12-05')).toEqual({ text: 'สั่งแล้ว · เลยวันที่คาดว่าของถึง (3 ธ.ค.)', late: true })
  })
})

describe('ยกเลิกรับเข้าที่ยังไม่มีราคา', () => {
  const recv = move({ type: 'receive', qty: 10, reason: null })
  const prod = { receive: false, issue: true, receiveUnpriced: true }
  it('ฝ่ายผลิตยกเลิกรับเข้าที่ยังไม่มีราคาได้', () => {
    expect(voidBlocker(recv, [], item({ on_hand: 100 }), prod, true)).toBeNull()
  })
  it('ใส่ราคาแล้วต้องให้แอดมินยกเลิก', () => {
    expect(voidBlocker(recv, [], item({ on_hand: 100 }), prod, false)).toBe('ยกเลิกรับเข้าที่ใส่ราคาแล้วได้เฉพาะแอดมิน')
  })
})

describe('รายงานส่วนต่างตอนนับ', () => {
  const row = (month: string, item_id: number, lost: number, lost_cost: number | null) => toDiffRow({
    month: `${month}-01`, item_id, item: `ของ ${item_id}`, unit: 'เมตร', counts: 1, lost, found: 0, unit_cost: lost_cost === null ? null : 10, lost_cost,
  })
  it('อ่านเดือนเป็น ปี-เดือน', () => {
    expect(row('2026-12', 1, 5, 50).month).toBe('2026-12')
  })
  it('รวมมูลค่าของหายต่อเดือน เดือนใหม่ก่อน · ของหายที่ไม่มีราคาเตือน', () => {
    const out = groupDiffs([row('2026-11', 1, 5, 50), row('2026-12', 1, 2, 20), row('2026-12', 2, 3, null), row('2026-12', 3, 0, 0)])
    expect(out.map(m => [m.month, m.lostCost, m.missingCost])).toEqual([['2026-12', 20, true], ['2026-11', 50, false]])
  })
})

describe('เปิดม้วน/แพ็คใหม่', () => {
  it('กระดาษเบิกทั้งม้วนตามความยาวต่อม้วน', () => {
    expect(openPack(item({ kind: 'paper', roll_m: 100, on_hand: 250 }))).toEqual({ label: 'เปิดม้วนใหม่', qty: 100, short: null })
  })
  it('ถุงแพ็คเบิกทั้งแพ็ค', () => {
    expect(openPack(item({ kind: 'bag', roll_m: 50, on_hand: 50 }))?.label).toBe('เปิดแพ็คใหม่')
  })
  it('เหลือไม่ถึงม้วนบอกให้นับก่อน', () => {
    expect(openPack(item({ kind: 'paper', roll_m: 100, on_hand: 40 }))?.short).toMatch(/เหลือไม่ถึง 1 ม้วน.*นับ/)
  })
  it('ผ้า กระสอบ ของที่ไม่มีขนาดม้วน หรือปิดใช้ ไม่มีปุ่มนี้', () => {
    expect(openPack(item({ kind: 'fabric', roll_m: null, on_hand: 100 }))).toBeNull()
    expect(openPack(item({ kind: 'sack', roll_m: null, on_hand: 10 }))).toBeNull()
    expect(openPack(item({ kind: 'paper', roll_m: null, on_hand: 100 }))).toBeNull()
    expect(openPack(item({ kind: 'paper', roll_m: 100, on_hand: 300, active: false }))).toBeNull()
  })
})

describe('เสนอผ้าจากสต็อกตามใบยืนยัน', () => {
  it('ชื่อผ้าเขียนต่างกันได้: คำว่าผ้า วรรณยุกต์ วงเล็บ ช่องว่าง', () => {
    expect(fabricKey('ผ้าโซลอน')).toBe(fabricKey('โซล่อน'))
    expect(fabricKey('ไมโครเรียบ (พิมพ์ลาย)')).toBe(fabricKey('ผ้า ไมโครเรียบ'))
    expect(fabricKey('ผ้าไหมอิตาลี')).not.toBe(fabricKey('ไมโครเรียบ'))
  })
  it('อ่านผ้าของสินค้าที่เลือกในใบ', () => {
    expect(specFabric({ product: 'tshirt', p: { tshirt: { fabric: ' ผ้าไหมอิตาลี ', fabric_color: 'ขาว' }, polo: { fabric: 'ไมโครเรียบ' } } }))
      .toEqual({ name: 'ผ้าไหมอิตาลี', color: 'ขาว' })
    expect(specFabric({ product: 'tshirt', p: { tshirt: { fabric: 'อื่นๆ', fabric__other: 'โซล่อน' } } })).toEqual({ name: 'โซล่อน', color: '' })
    expect(specFabric({ product: 'tshirt', p: { tshirt: { fabric: 'อื่นๆ' } } })).toBeNull()
    expect(specFabric({ product: 'tshirt', p: { tshirt: {} } })).toBeNull()
    expect(specFabric(null)).toBeNull()
  })
  const silkWhite = item({ id: 11, kind: 'fabric', name: 'ไหมอิตาลี', variant: 'ขาว', on_hand: 100 })
  const silkBlack = item({ id: 12, kind: 'fabric', name: 'ผ้าไหมอิตาลี', variant: 'ดำ', on_hand: 100 })
  const micro = item({ id: 13, kind: 'fabric', name: 'ไมโครเรียบ', on_hand: 100 })
  const off = item({ id: 14, kind: 'fabric', name: 'ไหมอิตาลี', variant: 'แดง', active: false })
  const stock = [silkBlack, micro, off, silkWhite]
  it('เสนอเฉพาะผ้าชื่อเดียวกันที่เปิดใช้ · สีตรงใบขึ้นก่อน', () => {
    expect(fabricSuggestions({ name: 'ผ้าไหมอิตาลี', color: 'ขาว' }, stock, new Set()).map(i => i.id)).toEqual([11, 12])
  })
  it('ไม่เสนอผ้าที่อยู่ในรายการแล้ว หรือใบไม่มีผ้า', () => {
    expect(fabricSuggestions({ name: 'ผ้าไหมอิตาลี', color: '' }, stock, new Set([11, 12]))).toEqual([])
    expect(fabricSuggestions(null, stock, new Set())).toEqual([])
    expect(fabricSuggestions({ name: 'ผ้าคอตตอน', color: '' }, stock, new Set())).toEqual([])
  })
})

describe('คืนของ', () => {
  const issue = move({ id: 20, qty: -30, job_id: 'j1' })
  const back = move({ id: 21, type: 'return', qty: 10, job_id: 'j1', return_of: 20, reason: null })
  it('คืนได้ = เบิก − คืนแล้วที่ไม่ยกเลิก', () => {
    expect(returnable(issue, [issue])).toBe(30)
    expect(returnable(issue, [issue, back])).toBe(20)
    expect(returnable(issue, [issue, back, move({ id: 22, type: 'void', qty: -10, void_of: 21 })])).toBe(30)
  })
  it('การเบิกที่ยกเลิกแล้ว / รายการที่ไม่ใช่เบิก คืนไม่ได้', () => {
    expect(returnable(issue, [issue, move({ id: 23, type: 'void', qty: 30, void_of: 20 })])).toBe(0)
    expect(returnable(back, [issue, back])).toBe(0)
  })
  it('ยอดใช้กับงานหักการคืน', () => {
    expect(usedByItem([issue, back]).get(1)).toBe(20)
  })
  it('ยกเลิกการเบิกที่มีการคืนแล้วไม่ได้ · ยกเลิกการคืนได้เฉพาะคนเบิก', () => {
    const can = { receive: false, issue: true }
    expect(voidBlocker(issue, [issue, back], item(), can)).toMatch(/ยกเลิกรายการคืนก่อน/)
    expect(voidBlocker(back, [issue, back], item(), can)).toBeNull()
    expect(voidBlocker(back, [issue, back], item(), { receive: true, issue: false })).toMatch(/เฉพาะฝ่ายผลิต/)
  })
})

describe('รายงานใช้ต่องาน', () => {
  it('รวมต้นทุนต่องาน · รายการไม่มีราคาบอกว่าขาด', () => {
    const rows = [
      { job_id: 'a', confirmation_no: 'SC1', customer_name: 'ก', job_name: 'เสื้อ', item_id: 1, item: 'ผ้า', kind: 'fabric', unit: 'หลา', qty: '20', unit_cost: '90', cost: '1800' },
      { job_id: 'a', confirmation_no: 'SC1', customer_name: 'ก', job_name: 'เสื้อ', item_id: 2, item: 'ถุง', kind: 'bag', unit: 'ใบ', qty: 100, unit_cost: 1.5, cost: 150 },
      { job_id: 'b', confirmation_no: 'SC2', customer_name: 'ข', job_name: 'หมวก', item_id: 3, item: 'กระดาษ', kind: 'paper', unit: 'เมตร', qty: 5, unit_cost: null, cost: null },
    ].map(toUsageRow)
    const jobs = groupUsage(rows)
    expect(jobs.map(j => [j.no, j.cost, j.missingCost])).toEqual([['SC1', 1950, false], ['SC2', 0, true]])
    expect(rows[0].qty).toBe(20)
  })
  it('วันที่ไทย: 17:30 UTC = วันถัดไปในไทย', () => {
    expect(bangkokDate(new Date('2026-11-30T17:30:00Z'))).toBe('2026-12-01')
    expect(bangkokDate(new Date('2026-11-30T16:59:00Z'))).toBe('2026-11-30')
  })
})

describe('แสดงยอดเป็นแพ็ค/ม้วน', () => {
  const bag = (on_hand: number, reorder_at = 1000) => item({ kind: 'bag', roll_m: 100, on_hand, reorder_at })
  const paper = (on_hand: number) => item({ kind: 'paper', roll_m: 500, on_hand, reorder_at: 500 })
  it('แพ็คเต็ม + เศษ', () => {
    expect(packParts(bag(2350), 2350)).toEqual({ full: 23, loose: 50 })
    expect(packParts(item(), 30)).toBeNull()
    expect(amountText(bag(0), 1000)).toBe('10 แพ็ค')
    expect(amountText(bag(0), 950)).toBe('9 แพ็ค + 50 ใบ')
    expect(amountText(bag(0), 80)).toBe('80 ใบ')
    expect(amountText(item(), 12.5)).toBe('12.5 หลา')
    expect(amountText(paper(0), 0)).toBe('0 ม้วน')
    expect(amountText(item(), 0)).toBe('0 หลา')
  })
  it('ยอดตัวใหญ่ใช้หน่วยที่หน้างานนับ', () => {
    expect(qtyView(bag(2300))).toEqual({ main: '23', unit: 'แพ็ค', sub: '2,300 ใบ' })
    expect(qtyView(bag(2350)).sub).toBe('+ 50 ใบ · รวม 2,350 ใบ')
    expect(qtyView(bag(80))).toEqual({ main: '80', unit: 'ใบ', sub: 'ไม่ถึง 1 แพ็ค' })
    expect(qtyView(paper(0))).toEqual({ main: '0', unit: 'ม้วน', sub: '0 เมตร' })
    expect(qtyView(item({ on_hand: 30 }))).toEqual({ main: '30', unit: 'หลา', sub: null })
  })
  it('หลอดระดับ: ขั้นต่ำกลางหลอดเมื่อของน้อย · ของมากหลอดเต็ม', () => {
    expect(gauge(bag(100))).toEqual({ fill: 5, marker: 50 })
    expect(gauge(bag(2300))).toEqual({ fill: 100, marker: 43.5 })
    expect(gauge(bag(0))).toEqual({ fill: 0, marker: 50 })
    expect(gauge(item({ reorder_at: 0, on_hand: 5 }))).toEqual({ fill: 100, marker: null })
  })
  it('ข้อความสถานะบอกว่าขาดอีกเท่าไร', () => {
    expect(levelText(bag(100))).toBe('ขาดอีก 9 แพ็ค ถึงขั้นต่ำ')
    expect(levelText(paper(500))).toBe('เหลือเท่าขั้นต่ำ · ควรสั่ง')
    expect(levelText(paper(0))).toBe('หมด · ต้องสั่งด่วน')
    expect(levelText(bag(2300))).toBe('พอใช้')
    expect(levelText(item({ moved_at: null }))).toMatch(/ยังไม่ได้นับ/)
  })
  it('รายการต้องสั่งซื้อ: หมดก่อน ใกล้หมดตาม · ไม่รวมที่ปิดใช้และยังไม่นับ', () => {
    const list = needsOrder([
      bag(2300), { ...bag(100), id: 2 }, { ...paper(0), id: 3 }, { ...bag(0), id: 4, active: false }, { ...bag(0), id: 5, moved_at: null },
    ])
    expect(list.map(i => i.id)).toEqual([3, 2])
  })
})

describe('เลือกของจากสต็อกในเช็คลิสต์รอผลิต', () => {
  const base = { variant: '', roll_m: null, reorder_at: 0, on_hand: 10, counted_at: null, moved_at: '2026-12-01T00:00:00Z', ordered_at: null, order_eta: null, order_note: null }
  const open: StockItem = { ...base, id: 1, kind: 'fabric', name: 'ผ้า ก', active: true }
  const closed: StockItem = { ...base, id: 2, kind: 'fabric', name: 'ผ้า ข', active: false }
  const bagItem: StockItem = { ...base, id: 3, kind: 'bag', name: 'ถุง', roll_m: 100, active: true }
  it('รายการที่ปิดใช้ไม่ขึ้น ยกเว้นรายการที่ผูกอยู่เดิม', () => {
    expect(stockChoices([open, closed]).map(s => s.id)).toEqual([1])
    expect(stockChoices([open, closed], 2).map(s => s.id)).toEqual([1, 2])
  })
  it('ต้องเลือกของ + จำนวนมากกว่า 0 · ถุงเป็นจำนวนเต็ม', () => {
    expect(pickProblem(undefined, '5')).toBe('เลือกของจากสต็อกก่อน')
    expect(pickProblem(open, '')).toBe('ใส่จำนวนหลาที่งานนี้ใช้')
    expect(pickProblem(open, '0')).toBe('จำนวนหลาที่งานนี้ใช้ต้องมากกว่า 0')
    expect(pickProblem(open, '12.5')).toBeNull()
    expect(pickProblem(bagItem, '1.5')).toBe('จำนวนใบที่งานนี้ใช้ต้องเป็นจำนวนเต็ม')
    expect(pickProblem(bagItem, '120')).toBeNull()
    expect(pickProblem(closed, '1')).toBe('"ผ้า ข" ปิดใช้ในสต็อกแล้ว · เลือกรายการอื่น')
  })
  it('จุลภาคใช้คั่นหลักพันเท่านั้น · ทศนิยมต้องใช้จุด · เลขไทยใช้ได้', () => {
    expect(parseQty('1,5')).toBeNull()
    expect(qtyProblem('1,5', 'จำนวน')).toBe('จำนวนต้องเป็นตัวเลข เช่น 12.5 (ทศนิยมใช้จุด)')
    expect(qtyProblem('1,5', 'จำนวน', { whole: true })).toBe('จำนวนต้องเป็นตัวเลขจำนวนเต็ม เช่น 120')
    expect(parseQty('1,500')).toBe(1500)
    expect(parseQty('12,345.5')).toBe(12345.5)
    expect(parseQty('1,50')).toBeNull()
    expect(parseQty('๑๒.๕')).toBe(12.5)
    expect(qtyProblem('๑๒.๕๕๕', 'จำนวน')).toBe('จำนวนใส่ทศนิยมได้ไม่เกิน 2 ตำแหน่ง')
    expect(parseQty(' 40 ')).toBe(40)
  })
})
