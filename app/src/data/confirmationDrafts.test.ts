import { describe, expect, it } from 'vitest'
import { CLAIM_KEY, CLAIM_MS, OUTBOX_KEY, SAVED_KEY, TAKEN_KEY, asNewDraft, claimOutbox, finishOutbox, outboxSaving, recentlyTaken, reorderFormData, tabId, textSig, type OutboxClaim } from './confirmationDrafts'

function memory(init: Record<string, string> = {}) {
  const m = new Map(Object.entries(init))
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  }
}

describe('กล่องส่งใบจากฟอร์ม', () => {
  const now = 1_800_000_000_000
  const raw = JSON.stringify({ h: { doc_no: 'SC-9' } })
  const sent = () => memory({ [OUTBOX_KEY]: raw })
  const claimed = (c: OutboxClaim) => (c && 'item' in c ? c.item : null)

  it('แท็บแรกจองใบ · แท็บที่สองระหว่างนั้นรู้ว่ากำลังบันทึกในอีกแท็บ', () => {
    const store = sent()
    expect(claimed(claimOutbox(store, 'A', now))?.no).toBe('SC-9')
    expect(claimOutbox(store, 'B', now + 500)).toEqual({ busy: 'SC-9' })
    expect(recentlyTaken(store, now + 500)).toBe('SC-9')
  })

  it('ใบยังอยู่ในกล่องจนบันทึกเสร็จ · หน้าโหลดใหม่กลางทาง แท็บเดิมบันทึกต่อได้ทันที', () => {
    const store = sent()
    claimOutbox(store, 'A', now)
    expect(store.getItem(OUTBOX_KEY)).toBe(raw)
    expect(outboxSaving(store, now + 1000)).toBe(true)
    expect(claimed(claimOutbox(store, 'A', now + 5000, true))?.no).toBe('SC-9')
  })

  it('แท็บที่จองหายไปเกิน 2 นาที แท็บอื่นที่เปิดหน้าระบบบันทึกต่อให้', () => {
    const store = sent()
    claimOutbox(store, 'A', now)
    expect(claimOutbox(store, 'B', now + CLAIM_MS - 1, true)).toEqual({ busy: 'SC-9' })
    expect(claimed(claimOutbox(store, 'B', now + CLAIM_MS, true))?.no).toBe('SC-9')
    expect(outboxSaving(store, now + 2 * CLAIM_MS)).toBe(false)
  })

  it('เปิดหน้าระบบเอง (ไม่ได้มาจากปุ่มในฟอร์ม) ไม่แย่งใบที่ยังไม่มีแท็บไหนจอง', () => {
    expect(claimOutbox(sent(), 'B', now, true)).toBeNull()
  })

  it('บันทึกสำเร็จ: ลบใบออกจากกล่องและบอกฟอร์มว่าบันทึกแล้ว', () => {
    const store = sent()
    const item = claimed(claimOutbox(store, 'A', now))
    if (!item) throw new Error('ไม่ได้จองใบ')
    finishOutbox(store, item, true, now + 3000)
    expect(store.getItem(OUTBOX_KEY)).toBeNull()
    expect(store.getItem(CLAIM_KEY)).toBeNull()
    expect(JSON.parse(store.getItem(SAVED_KEY) ?? 'null')).toEqual({ no: 'SC-9', sig: item.sig, at: now + 3000 })
    expect(claimOutbox(store, 'B', now + 4000)).toBeNull()
  })

  it('บันทึกไม่ผ่าน: ลบใบออก (ไม่วนบันทึกซ้ำ) แต่ไม่บอกฟอร์มว่าบันทึกแล้ว', () => {
    const store = sent()
    const item = claimed(claimOutbox(store, 'A', now))
    if (!item) throw new Error('ไม่ได้จองใบ')
    finishOutbox(store, item, false, now + 3000)
    expect(store.getItem(OUTBOX_KEY)).toBeNull()
    expect(store.getItem(SAVED_KEY)).toBeNull()
  })

  it('ฟอร์มส่งใบใหม่ระหว่างบันทึกใบเดิม: ใบใหม่ไม่ถูกลบ', () => {
    const store = sent()
    const item = claimed(claimOutbox(store, 'A', now))
    if (!item) throw new Error('ไม่ได้จองใบ')
    const next = JSON.stringify({ h: { doc_no: 'SC-10' } })
    store.setItem(OUTBOX_KEY, next)
    finishOutbox(store, item, true, now + 1000)
    expect(store.getItem(OUTBOX_KEY)).toBe(next)
    expect(textSig(next)).not.toBe(item.sig)
    expect(claimed(claimOutbox(store, 'B', now + 1500))?.no).toBe('SC-10')
  })

  it('เกิน 2 นาที ถือว่าไม่ใช่การกดครั้งนี้ (ให้ขึ้นว่าไม่พบใบตามเดิม)', () => {
    const store = sent()
    claimOutbox(store, 'A', now)
    expect(recentlyTaken(store, now + 2 * 60 * 1000)).toBeNull()
  })

  it('ไม่มีใบหรือข้อมูลเสีย ไม่จดว่าหยิบแล้ว · ใบเสียถูกลบทิ้ง', () => {
    const empty = memory()
    expect(claimOutbox(empty, 'A', now)).toBeNull()
    expect(recentlyTaken(empty, now)).toBeNull()
    const bad = memory({ [OUTBOX_KEY]: '{"h":{}}', [TAKEN_KEY]: 'x' })
    expect(claimOutbox(bad, 'A', now)).toBeNull()
    expect(recentlyTaken(bad, now)).toBeNull()
    expect(bad.getItem(OUTBOX_KEY)).toBeNull()
  })

  it('แท็บเดิมได้เลขแท็บเดิมหลังโหลดหน้าใหม่', () => {
    const session = memory()
    const first = tabId(session)
    expect(tabId(session)).toBe(first)
    expect(tabId(memory())).not.toBe(first)
  })
})

describe('ใบแก้ของงานที่ถูกยกเลิกแล้ว', () => {
  it('บันทึกเป็นใบใหม่เลขเดิม: เอาส่วนของใบแก้ออก ข้อมูลใบ รูป และครั้งที่แก้อยู่ครบ', () => {
    const sent = {
      h: { doc_no: 'SC-X1', customer: 'ลูกค้า', rev: '1' }, product: 'tshirt', p: { tshirt: { fabric: 'คอตตอน' } },
      mockups: [{ name: 'รูป 1', path: 'SC-X1/a.jpg' }], mockup_path: 'SC-X1/a.jpg',
      revise_job: true, changes: ['ผ้า'], base_rev: 0, base_token: 'tok', from_job: true,
    }
    const fresh = asNewDraft(sent)
    expect(fresh).toEqual({
      h: { doc_no: 'SC-X1', customer: 'ลูกค้า', rev: '1' }, product: 'tshirt', p: { tshirt: { fabric: 'คอตตอน' } },
      mockups: [{ name: 'รูป 1', path: 'SC-X1/a.jpg' }], mockup_path: 'SC-X1/a.jpg',
    })
    expect(sent.revise_job).toBe(true)
  })
})

describe('สั่งซ้ำ: รูปเดิมส่งให้ฟอร์ม', () => {
  it('รูปที่ฝาก IndexedDB ส่งเป็น ref (src ว่าง) · รูปที่ฝากไม่ได้ส่ง src แบบเดิม', () => {
    const spec = { h: { doc_no: 'SC-1' }, p: { tshirt: {} }, product: 'tshirt' }
    const out = reorderFormData(spec, { no: 'SC-1', id: 'j1', route: 'plain', develop: false }, [{ name: 'หน้า', src: '', ref: 'img-a-1' }, { name: 'หลัง', src: 'data:image/jpeg;base64,AA' }])
    expect(out?.imgs).toEqual([{ name: 'หน้า', src: '', ref: 'img-a-1' }, { name: 'หลัง', src: 'data:image/jpeg;base64,AA' }])
  })
})
