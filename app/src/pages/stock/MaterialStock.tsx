import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { fieldClass, primaryBtn, secondaryBtn } from '../../components/Dialog'
import { IconIssue } from '../../components/icons'
import { unitOf, amountText, fmtQty, isWhole, itemLabel, parseQty, pickProblem, stockChoices, type StockItem } from '../../data/stock'

type Act = (name: string, args: Record<string, unknown>, ok: string, withJob?: boolean) => Promise<boolean>

export function StockPickFields({ stock, itemId, qtyText, keep = null, issued, onItem, onQty }: {
  stock: readonly StockItem[]; itemId: number | null; qtyText: string; keep?: number | null; issued: ReadonlyMap<number, number>
  onItem: (id: number | null) => void; onQty: (text: string) => void
}) {
  const selectId = useId()
  const qtyId = useId()
  const item = stock.find(s => s.id === itemId)
  const qty = parseQty(qtyText)
  const qtyRef = useRef<HTMLInputElement>(null)
  const shown = useRef(itemId)
  useEffect(() => {
    if (itemId !== null && itemId !== shown.current) qtyRef.current?.focus()
    shown.current = itemId
  }, [itemId])
  return (
    <div className="grid gap-2">
      <label htmlFor={selectId} className="font-medium">ของในสต็อก</label>
      <select id={selectId} value={itemId ?? ''} className={fieldClass} onChange={e => onItem(e.target.value ? Number(e.target.value) : null)}>
        <option value="">เลือกของ…</option>
        {stockChoices(stock, keep).map(s => <option key={s.id} value={s.id}>{itemLabel(s)} · เหลือ {amountText(s, s.on_hand)}</option>)}
      </select>
      {item && (<>
        <label htmlFor={qtyId} className="font-medium">จำนวนที่งานนี้ใช้ ({unitOf(item.kind)})</label>
        <input ref={qtyRef} id={qtyId} value={qtyText} inputMode={isWhole(item.kind) ? 'numeric' : 'decimal'} onChange={e => onQty(e.target.value)}
          placeholder={item.kind === 'fabric' ? 'เช่น 40' : item.kind === 'bag' ? 'เช่น 120' : item.kind === 'sack' ? 'เช่น 10' : 'เช่น 150'} className={fieldClass} />
        <StockHint item={item} qty={qty} done={Math.max(0, issued.get(item.id) ?? 0)} />
      </>)}
    </div>
  )
}

function StockHint({ item, qty, done }: { item: StockItem; qty: number | null; done: number }) {
  const left = `ในสต็อกเหลือ ${amountText(item, item.on_hand)}`
  const already = done > 0 ? ` · ฝ่ายผลิตเบิกให้งานนี้ไปแล้ว ${amountText(item, done)} (ตัดเฉพาะส่วนที่ขาด)` : ''
  if (qty === null || qty <= 0) return <p className="text-sm text-muted">{left}{already} · ระบบตัดสต็อกตอนกดปล่อยเข้าไลน์</p>
  const short = cutOf(qty, done) > item.on_hand
  return (
    <p className={`text-sm font-medium ${short ? 'text-danger' : 'text-muted'}`}>
      {packedText(item, qty) && `= ${packedText(item, qty)} · `}{left}{already}
      {short ? ' · ไม่พอ: ปล่อยเข้าไลน์ไม่ได้จนกว่าจะรับเข้าหรือนับสต็อกใหม่' : ' · ระบบตัดสต็อกตอนกดปล่อยเข้าไลน์'}
    </p>
  )
}

const cutOf = (qty: number, done: number) => Math.max(0, Math.round((qty - done) * 100) / 100)
// แสดงเป็นม้วน/แพ็คเฉพาะเมื่อต่างจากหน่วยฐาน ("40 เมตร (40 เมตร)" ไม่ต้องซ้ำ)
const packedText = (item: StockItem, qty: number) => {
  const text = amountText(item, qty)
  return text === `${fmtQty(qty)} ${unitOf(item.kind)}` ? null : text
}

export function MaterialStockRow({ materialId, name, itemId, qty, stock, issued, admin, busy, act }: {
  materialId: number; name: string; itemId: number | null; qty: number | null; stock: readonly StockItem[]
  issued: ReadonlyMap<number, number>; admin: boolean; busy: boolean; act: Act
}) {
  const [editing, setEditing] = useState(false)
  const item = stock.find(s => s.id === itemId)
  const done = itemId === null ? 0 : Math.max(0, issued.get(itemId) ?? 0)
  const line = itemId !== null && <UsageLine item={item} qty={qty} done={done} name={name} />
  if (!admin) return line || null
  if (!editing) {
    if (itemId === null && !stockChoices(stock).length) return null
    return (
      <div className="grid gap-1 pl-1">
        {line}
        <button type="button" disabled={busy} className={`${secondaryBtn} justify-self-start`} onClick={() => setEditing(true)}>
          <IconIssue className="size-5" />{itemId === null ? 'ตัดจากสต็อก' : 'แก้ของ / จำนวนที่ตัดสต็อก'}
        </button>
      </div>
    )
  }
  return <StockEditor materialId={materialId} name={name} itemId={itemId} qty={qty} stock={stock} issued={issued} busy={busy} act={act} onDone={() => setEditing(false)} />
}

function UsageLine({ item, qty, done, name }: { item: StockItem | undefined; qty: number | null; done: number; name: string }) {
  if (!item) return <p className="text-sm font-medium text-danger">ไม่พบของนี้ในสต็อก · โหลดหน้าใหม่</p>
  if (qty === null) return <p className="text-sm font-medium text-warn">ยังไม่ใส่จำนวนที่ตัดสต็อก ({itemLabel(item)}) · ใส่ก่อนปล่อยเข้าไลน์</p>
  const cut = cutOf(qty, done)
  const short = cut > item.on_hand
  const blocked = short || (cut > 0 && !item.active)
  const of = itemLabel(item) === name ? '' : `${itemLabel(item)} `
  const amount = (n: number) => `${amountText(item, n)}${packedText(item, n) ? ` (${fmtQty(n)} ${unitOf(item.kind)})` : ''}`
  return (
    <p className={`text-sm font-medium ${blocked ? 'text-danger' : 'text-brand'}`}>
      {cut <= 0 ? `ฝ่ายผลิตเบิก${of}ให้งานนี้ครบแล้ว (${amount(done)}) · ปล่อยแล้วไม่ตัดเพิ่ม`
        : `ตัดสต็อกตอนปล่อย: ${of}${amount(cut)}${done > 0 ? ` (งานนี้ใช้ ${amountText(item, qty)} · เบิกไปแล้ว ${amountText(item, done)})` : ''}`}
      {cut > 0 && ` · เหลือ ${amountText(item, item.on_hand)}${!item.active ? ' · ปิดใช้แล้ว' : short ? ' · ไม่พอ' : ''}`}
    </p>
  )
}

function StockEditor({ materialId, name, itemId, qty, stock, issued, busy, act, onDone }: {
  materialId: number; name: string; itemId: number | null; qty: number | null; stock: readonly StockItem[]
  issued: ReadonlyMap<number, number>; busy: boolean; act: Act; onDone: () => void
}) {
  const [pick, setPick] = useState<number | null>(itemId)
  const [text, setText] = useState(qty === null ? '' : String(qty))
  const [problem, setProblem] = useState('')
  async function save(e: FormEvent) {
    e.preventDefault()
    const item = stock.find(s => s.id === pick)
    const bad = pickProblem(item, text)
    if (bad || !item) { setProblem(bad ?? 'เลือกของจากสต็อกก่อน'); return }
    const n = parseQty(text)
    if (await act('set_material_stock', { p_material_id: materialId, p_item: item.id, p_qty: n },
      `"${name}" ตัดสต็อก ${itemLabel(item)} ${amountText(item, n ?? 0)} ตอนปล่อยเข้าไลน์`, false)) onDone()
  }
  async function unlink() {
    if (await act('set_material_stock', { p_material_id: materialId, p_item: null, p_qty: null }, `"${name}" ไม่ตัดสต็อกแล้ว`, false)) onDone()
  }
  return (
    <form onSubmit={e => void save(e)} data-unsaved className="grid gap-2 rounded-xl bg-paper p-2">
      <p className="text-sm font-medium">ตัดสต็อกให้ "{name}" ตอนปล่อยเข้าไลน์</p>
      <StockPickFields stock={stock} itemId={pick} qtyText={text} keep={itemId} issued={issued}
        onItem={id => { setPick(id); setProblem('') }} onQty={t => { setText(t); setProblem('') }} />
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={busy} className={primaryBtn}>บันทึก</button>
        {itemId !== null && <button type="button" disabled={busy} className={secondaryBtn} onClick={() => void unlink()}>ไม่ตัดสต็อก</button>}
        <button type="button" disabled={busy} className={secondaryBtn} onClick={onDone}>ยกเลิก</button>
      </div>
      {problem && <p role="alert" className="text-danger">{problem}</p>}
    </form>
  )
}
