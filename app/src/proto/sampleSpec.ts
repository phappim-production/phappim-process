export type SampleSpec = { qty: number; inOrder: boolean; note: string }

// อ่านแบบเดียวกับ private.sample_credit ในฐานข้อมูล · ใบเก่าไม่มีช่อง = 1 ชิ้น แยกจากออร์เดอร์
export function sampleSpec(raw: { sample?: unknown; sample_qty?: unknown; sample_order?: unknown; sample_note?: unknown }, develop = false): SampleSpec {
  const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
  const qty = /^[0-9]{1,6}$/.test(text(raw.sample_qty)) ? Math.max(1, Number(text(raw.sample_qty))) : 1
  const paid = text(raw.sample) === 'ขึ้นตัวอย่าง (ลูกค้าจ่ายค่าตัวอย่าง)'
  return { qty, inOrder: !develop && paid && text(raw.sample_order).startsWith('หักจากออร์เดอร์'), note: text(raw.sample_note) }
}

export function productionAfterSample(qty: number, sample: SampleSpec): number {
  return sample.inOrder ? Math.max(0, qty - sample.qty) : qty
}
