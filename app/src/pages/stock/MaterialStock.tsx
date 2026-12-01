import { useId, useState, type FormEvent } from 'react'
import { fieldClass, primaryBtn, secondaryBtn } from '../../components/Dialog'
import { IconIssue } from '../../components/icons'
import { UNIT, amountText, isWhole, itemLabel, parseQty, pickProblem, stockChoices, type StockItem } from '../../data/stock'

type Act = (name: string, args: Record<string, unknown>, ok: string, withJob?: boolean) => Promise<boolean>

export function StockPickFields({ stock, itemId, qtyText, keep = null, onItem, onQty }: {
  stock: readonly StockItem[]; itemId: number | null; qtyText: string; keep?: number | null
  onItem: (id: number | null) => void; onQty: (text: string) => void
}) {
  const selectId = useId()
  const qtyId = useId()
  const item = stock.find(s => s.id === itemId)
  const qty = parseQty(qtyText)
  return (
    <div className="grid gap-2">
      <label htmlFor={selectId} className="font-medium">ของในสต็อก</label>
      <select id={selectId} value={itemId ?? ''} className={fieldClass} onChange={e => onItem(e.target.value ? Number(e.target.value) : null)}>
        <option value="">เลือกของ…</option>
        {stockChoices(stock, keep).map(s => <option key={s.id} value={s.id}>{itemLabel(s)} · เหลือ {amountText(s, s.on_hand)}</option>)}
      </select>
      {item && (<>
        <label htmlFor={qtyId} className="font-medium">จำนวนที่งานนี้ใช้ ({UNIT[item.kind]})</label>
        <input id={qtyId} value={qtyText} inputMode={isWhole(item.kind) ? 'numeric' : 'decimal'} onChange={e => onQty(e.target.value)}
          placeholder={item.kind === 'fabric' ? 'เช่น 40' : item.kind === 'bag' ? 'เช่น 120' : 'เช่น 150'} className={fieldClass} />
        <StockHint item={item} qty={qty} />
      </>)}
    </div>
  )
}

function StockHint({ item, qty }: { item: StockItem; qty: number | null }) {
  const left = `ในสต็อกเหลือ ${amountText(item, item.on_hand)}`
  if (qty === null || qty <= 0) return <p className="text-sm text-muted">{left} · ระบบตัดสต็อกตอนกดปล่อยเข้าไลน์</p>
  const short = qty > item.on_hand
  return (
    <p className={`text-sm font-medium ${short ? 'text-danger' : 'text-muted'}`}>
      {item.kind !== 'fabric' && `= ${amountText(item, qty)} · `}{left}
      {short ? ' · ไม่พอ: ปล่อยเข้าไลน์ไม่ได้จนกว่าจะรับเข้าหรือนับสต็อกใหม่' : ' · ระบบตัดสต็อกตอนกดปล่อยเข้าไลน์'}
    </p>
  )
}

export function MaterialStockRow({ materialId, name, itemId, qty, stock, admin, busy, act }: {
  materialId: number; name: string; itemId: number | null; qty: number | null; stock: readonly StockItem[]
  admin: boolean; busy: boolean; act: Act
}) {
  const [editing, setEditing] = useState(false)
  const item = stock.find(s => s.id === itemId)
  const line = itemId !== null && <UsageLine item={item} qty={qty} />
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
  return <StockEditor materialId={materialId} name={name} itemId={itemId} qty={qty} stock={stock} busy={busy} act={act} onDone={() => setEditing(false)} />
}

function UsageLine({ item, qty }: { item: StockItem | undefined; qty: number | null }) {
  if (!item) return <p className="text-sm font-medium text-danger">ไม่พบของนี้ในสต็อก · โหลดหน้าใหม่</p>
  if (qty === null) return <p className="text-sm font-medium text-warn">ยังไม่ใส่จำนวนที่ตัดสต็อก ({itemLabel(item)}) · ใส่ก่อนปล่อยเข้าไลน์</p>
  const short = qty > item.on_hand
  return (
    <p className={`text-sm font-medium ${short || !item.active ? 'text-danger' : 'text-brand'}`}>
      ตัดสต็อกตอนปล่อย: {amountText(item, qty)}{item.kind !== 'fabric' && ` (${qty.toLocaleString('th-TH')} ${UNIT[item.kind]})`}
      {' · '}เหลือ {amountText(item, item.on_hand)}{!item.active ? ' · ปิดใช้แล้ว' : short ? ' · ไม่พอ' : ''}
    </p>
  )
}

function StockEditor({ materialId, name, itemId, qty, stock, busy, act, onDone }: {
  materialId: number; name: string; itemId: number | null; qty: number | null; stock: readonly StockItem[]; busy: boolean; act: Act; onDone: () => void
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
    <form onSubmit={e => void save(e)} className="grid gap-2 rounded-xl bg-paper p-2">
      <p className="text-sm font-medium">ตัดสต็อกให้ "{name}" ตอนปล่อยเข้าไลน์</p>
      <StockPickFields stock={stock} itemId={pick} qtyText={text} keep={itemId}
        onItem={id => { setPick(id); setProblem('') }} onQty={t => { setText(t); setProblem('') }} />
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={busy || pick === null || !text.trim()} className={primaryBtn}>บันทึก</button>
        {itemId !== null && <button type="button" disabled={busy} className={secondaryBtn} onClick={() => void unlink()}>ไม่ตัดสต็อก</button>}
        <button type="button" disabled={busy} className={secondaryBtn} onClick={onDone}>ยกเลิก</button>
      </div>
      {problem && <p role="alert" className="text-danger">{problem}</p>}
    </form>
  )
}
