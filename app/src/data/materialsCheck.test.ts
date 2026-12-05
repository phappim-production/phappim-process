import { describe, expect, it } from 'vitest'
import { MAX_MATERIAL_ITEMS, addProblem, arrival, fromBangkokInput, isFilmItem, materialsOutlook, releaseBlocker, stockNeeds, toBangkokInput, toMaterialItem, withItem, withoutItem, type MaterialItem } from './materialsCheck'
import type { StockItem } from './stock'

const item = (id: number, name: string, checked = false): MaterialItem => ({ id, name, checked_at: checked ? '2026-11-26T03:00:00Z' : null, eta: null })

describe('รายการวัตถุดิบที่แอดมินพิมพ์', () => {
  it('เพิ่มต่อท้ายตามลำดับที่พิมพ์ ตัดช่องว่างหัวท้าย', () => {
    expect(withItem(['ผ้า'], '  ด้ายสีดำ ')).toEqual({ ok: true, names: ['ผ้า', 'ด้ายสีดำ'] })
  })
  it('ชื่อว่างหรือซ้ำ (ไม่สนตัวพิมพ์เล็กใหญ่) ไม่เพิ่ม', () => {
    expect(withItem(['ผ้า'], '   ')).toEqual({ ok: false, reason: 'พิมพ์ชื่อวัตถุดิบก่อนกดเพิ่ม' })
    expect(withItem(['Label A'], 'label a ')).toEqual({ ok: false, reason: 'มี "label a" ในรายการแล้ว' })
  })
  it('เกิน 30 รายการไม่เพิ่ม · ชื่อยาวตัดที่ 80 ตัวอักษรเหมือนฐานข้อมูล', () => {
    const full = Array.from({ length: MAX_MATERIAL_ITEMS }, (_, i) => `ของ ${i}`)
    expect(withItem(full, 'ใหม่').ok).toBe(false)
    const long = withItem([], 'ก'.repeat(100))
    expect(long.ok && long.names[0].length).toBe(80)
  })
  it('ลบเฉพาะรายการที่เลือก', () => {
    expect(withoutItem(['ผ้า', 'ด้าย', 'ป้าย'], 'ด้าย')).toEqual(['ผ้า', 'ป้าย'])
  })
})

describe('ปล่อยเข้าไลน์การผลิตได้เมื่อ', () => {
  it('ยังไม่มีรายการ = ปล่อยไม่ได้', () => {
    expect(releaseBlocker([], 3)).toMatch(/เพิ่มรายการวัตถุดิบ/)
  })
  it('บอกชื่อรายการที่ยังไม่ติ๊ก', () => {
    expect(releaseBlocker([item(1, 'ผ้า', true), item(2, 'ด้าย'), item(3, 'ป้ายคอ')], 1))
      .toBe('ยังไม่ได้ติ๊กวัตถุดิบ: ด้าย, ป้ายคอ · เช็คของให้ครบก่อนปล่อยเข้าไลน์')
  })
  it('ติ๊กครบแต่ยังไม่มีรูป = ปล่อยไม่ได้', () => {
    expect(releaseBlocker([item(1, 'ผ้า', true)], 0)).toBe('ถ่ายรูปวัตถุดิบอย่างน้อย 1 รูปก่อนปล่อยเข้าไลน์')
  })
  it('ติ๊กครบ + มีรูปอย่างน้อย 1 รูป = ปล่อยได้', () => {
    expect(releaseBlocker([item(1, 'ผ้า', true), item(2, 'ด้าย', true)], 1)).toBeNull()
  })
})

describe('วันเวลาที่คาดว่าได้รับ', () => {
  const now = new Date('2026-11-26T10:00:00+07:00')
  const line = (eta: string | null, checked = false) => ({ name: 'ผ้า', eta: eta ? new Date(eta) : null, checked })

  it('ช่องวันเวลาเป็นเวลาไทยเสมอ แม้เครื่องตั้งเขตเวลาอื่น', () => {
    expect(fromBangkokInput('2026-11-28T14:30')?.toISOString()).toBe('2026-11-28T07:30:00.000Z')
    expect(toBangkokInput(new Date('2026-11-28T07:30:00Z'))).toBe('2026-11-28T14:30')
    expect(toBangkokInput(new Date('2026-11-27T18:00:00Z'))).toBe('2026-11-28T01:00')
    expect(fromBangkokInput('')).toBeNull()
  })
  it('สถานะของแต่ละรายการ: ได้รับแล้ว / เลยกำหนด / วันนี้ / วันอื่น / ยังไม่ใส่วัน', () => {
    expect(arrival(line('2026-11-25T09:00:00+07:00', true), now)).toBe('received')
    expect(arrival(line('2026-11-26T09:59:00+07:00'), now)).toBe('late')
    expect(arrival(line('2026-11-26T23:30:00+07:00'), now)).toBe('today')
    expect(arrival(line('2026-11-27T00:10:00+07:00'), now)).toBe('later')
    expect(arrival(line(null), now)).toBe('unset')
  })
  it('สรุปบนการ์ด: เลยกำหนดเรียงเก่าก่อน · ของถึงครั้งถัดไป · ชิ้นสุดท้าย · ไม่นับของที่ได้รับแล้ว', () => {
    const o = materialsOutlook([
      { name: 'ด้าย', eta: new Date('2026-11-26T08:00:00+07:00'), checked: false },
      { name: 'ผ้า', eta: new Date('2026-11-25T08:00:00+07:00'), checked: false },
      { name: 'ป้าย', eta: new Date('2026-11-30T08:00:00+07:00'), checked: false },
      { name: 'หมึก', eta: new Date('2026-12-20T08:00:00+07:00'), checked: true },
      { name: 'ถุง', eta: null, checked: false },
      { name: 'กล่อง', eta: new Date('2026-11-28T08:00:00+07:00'), checked: false },
    ], now)
    expect(o.late.map(l => l.name)).toEqual(['ผ้า', 'ด้าย'])
    expect(o.next?.toISOString()).toBe(new Date('2026-11-28T08:00:00+07:00').toISOString())
    expect(o.last?.toISOString()).toBe(new Date('2026-11-30T08:00:00+07:00').toISOString())
    expect(o.unset).toBe(1)
  })
  it('เพิ่มรายการต้องมีวันคาดว่าได้รับหรือมีของแล้ว · ปี พ.ศ. ไม่รับ (ตรงกับฐานข้อมูล)', () => {
    expect(addProblem([], 'ผ้า', '', false)).toBe('ใส่วันเวลาที่คาดว่าจะได้รับ "ผ้า" หรือติ๊ก "มีของแล้ว"')
    expect(addProblem([], 'ผ้า', '', true)).toBeNull()
    expect(addProblem([], 'ผ้า', '2026-11-28T10:00', false)).toBeNull()
    expect(addProblem([], 'ผ้า', '2569-11-28T10:00', false)).toMatch(/ปี ค\.ศ\./)
    expect(addProblem(['ผ้า'], ' ผ้า ', '2026-11-28T10:00', false)).toBe('มี "ผ้า" ในรายการแล้ว')
  })
})

describe('ของจากสต็อกที่จะตัดตอนปล่อยเข้าไลน์', () => {
  const fabric: StockItem = { id: 7, kind: 'fabric', name: 'ผ้าไมโคร', variant: 'ขาว', roll_m: null, reorder_at: 0, on_hand: 100, counted_at: null, moved_at: '2026-12-01T00:00:00Z', active: true, ordered_at: null, order_eta: null, order_note: null }
  const bag: StockItem = { id: 3, kind: 'bag', name: 'ถุงแพ็ค', variant: '20×30', roll_m: 100, reorder_at: 0, on_hand: 250, counted_at: null, moved_at: '2026-12-01T00:00:00Z', active: true, ordered_at: null, order_eta: null, order_note: null }
  const fromStock = (id: number, name: string, stockId: number, qty: number | null): MaterialItem => ({ ...item(id, name, true), stock_item_id: stockId, stock_qty: qty })

  it('รวมจำนวนตามของ เรียงตามรหัสของเหมือนฐานข้อมูล · รายการพิมพ์เองไม่นับ', () => {
    const needs = stockNeeds([fromStock(1, 'ผ้า ก', 7, 40), item(2, 'ด้าย', true), fromStock(3, 'ถุง', 3, 120), fromStock(4, 'ผ้า ข', 7, 0.5)], [fabric, bag])
    expect(needs.map(n => [n.itemId, n.qty, n.names])).toEqual([[3, 120, ['ถุง']], [7, 40.5, ['ผ้า ก', 'ผ้า ข']]])
  })
  it('ยอดไม่พอ บอกยอดที่เหลือและจำนวนที่ใช้ (ข้อความเดียวกับฐานข้อมูล)', () => {
    expect(releaseBlocker([fromStock(1, 'ถุง', 3, 300)], 1, [bag]))
      .toBe('สต็อก "ถุงแพ็ค · 20×30" เหลือ 250 ใบ ไม่พอ (งานนี้ใช้ 300) · รับเข้า หรือนับสต็อกใหม่ หรือแก้จำนวนก่อนปล่อยเข้าไลน์')
    expect(releaseBlocker([fromStock(1, 'ถุง', 3, 250)], 1, [bag])).toBeNull()
  })
  it('ไม่มีจำนวน หรือของปิดใช้ / ไม่อยู่ในสต็อกแล้ว ปล่อยไม่ได้', () => {
    expect(releaseBlocker([fromStock(1, 'ผ้า', 7, null)], 1, [fabric])).toMatch(/^ใส่จำนวนที่งานนี้ใช้ของ "ผ้า"/)
    expect(releaseBlocker([fromStock(1, 'ผ้า', 7, 1)], 1, [{ ...fabric, active: false }])).toMatch(/ปิดใช้ในสต็อกแล้ว/)
    expect(releaseBlocker([fromStock(1, 'ผ้า', 99, 1)], 1, [fabric])).toBe('ไม่พบ "ผ้า" ในสต็อก · โหลดหน้าใหม่')
  })
  it('หักที่ฝ่ายผลิตเบิกให้งานนี้ไปแล้ว ตัดเฉพาะส่วนที่ขาด (ตรงกับ release_job)', () => {
    const issued = new Map([[3, 100]])
    const [n] = stockNeeds([fromStock(1, 'ถุง', 3, 300)], [bag], issued)
    expect([n.qty, n.done, n.cut]).toEqual([300, 100, 200])
    expect(releaseBlocker([fromStock(1, 'ถุง', 3, 300)], 1, [bag], issued)).toBeNull()
    expect(releaseBlocker([fromStock(1, 'ถุง', 3, 400)], 1, [bag], issued))
      .toBe('สต็อก "ถุงแพ็ค · 20×30" เหลือ 250 ใบ ไม่พอ (งานนี้ใช้ 400 · เบิกไปแล้ว 100 · ต้องตัดอีก 300) · รับเข้า หรือนับสต็อกใหม่ หรือแก้จำนวนก่อนปล่อยเข้าไลน์')
    const over = stockNeeds([fromStock(1, 'ถุง', 3, 50)], [{ ...bag, on_hand: 0 }], issued)
    expect(over[0].cut).toBe(0)
    expect(releaseBlocker([fromStock(1, 'ถุง', 3, 50)], 1, [{ ...bag, on_hand: 0 }], issued)).toBeNull()
  })
  it('ของปิดใช้แต่เบิกให้งานครบแล้ว ไม่กันการปล่อย (ตรงกับ release_job)', () => {
    const closed = { ...bag, active: false, on_hand: 0 }
    expect(releaseBlocker([fromStock(1, 'ถุง', 3, 50)], 1, [closed], new Map([[3, 50]]))).toBeNull()
    expect(releaseBlocker([fromStock(1, 'ถุง', 3, 60)], 1, [closed], new Map([[3, 50]]))).toMatch(/ปิดใช้ในสต็อกแล้ว/)
  })
  it('ปิดขั้นเช็ควัตถุดิบ: ไม่ต้องมีรายการ/ติ๊ก/รูป แต่ของจากสต็อกยังตรวจ', () => {
    expect(releaseBlocker([], 0, [], new Map(), false)).toBeNull()
    expect(releaseBlocker([item(1, 'ผ้า')], 0, [], new Map(), false)).toBeNull()
    expect(releaseBlocker([{ ...fromStock(1, 'ถุง', 3, 300), checked_at: null }], 0, [bag], new Map(), false)).toMatch(/^สต็อก "ถุงแพ็ค · 20×30" เหลือ 250 ใบ ไม่พอ/)
  })
  it('ติ๊กไม่ครบบอกก่อนเรื่องสต็อก', () => {
    expect(releaseBlocker([{ ...fromStock(1, 'ถุง', 3, 999), checked_at: null }], 1, [bag])).toMatch(/^ยังไม่ได้ติ๊ก/)
  })
  it('แปลงแถวจากฐานข้อมูล (numeric เป็นข้อความได้)', () => {
    expect(toMaterialItem({ id: 5, name: 'ผ้า', checked_at: null, eta: null, stock_item_id: '7', stock_qty: '12.5' }))
      .toEqual({ id: 5, name: 'ผ้า', checked_at: null, eta: null, stock_item_id: 7, stock_qty: 12.5, from_stock: false, key: null })
    expect(toMaterialItem({ id: 6, name: 'ด้าย', checked_at: null, eta: null, stock_item_id: null, stock_qty: null }).stock_qty).toBeNull()
  })
})

describe('รายการฟิล์มที่ระบบใส่ให้', () => {
  it('รู้จากรหัสรายการ ไม่ใช่ชื่อ (ชื่อที่แอดมินพิมพ์ว่าฟิล์มเองไม่นับ)', () => {
    expect(isFilmItem({ key: 'dtf_film' })).toBe(true)
    expect(isFilmItem({ key: 'dtg_film' })).toBe(true)
    expect(isFilmItem({ key: 'screen_film' })).toBe(true)
    expect(isFilmItem({ key: null })).toBe(false)
    expect(isFilmItem({})).toBe(false)
    expect(isFilmItem(toMaterialItem({ id: 1, name: 'ฟิล์ม DTF', key: 'dtf_film' }))).toBe(true)
    expect(isFilmItem(toMaterialItem({ id: 2, name: 'ฟิล์ม DTF' }))).toBe(false)
  })
})
