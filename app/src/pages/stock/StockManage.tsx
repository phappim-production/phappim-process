import { useId, useState, type FormEvent } from 'react'
import { Dialog, dangerBtn, fieldClass, secondaryBtn } from '../../components/Dialog'
import { Pill } from '../../components/ui'
import { IconCalculator, IconCalendar, IconLayers, IconPencil, IconPlus } from '../../components/icons'
import {
  fmtQty, itemLabel, orderState, parseQty, qtyProblem, receiveUnit, stockKinds, unitOf,
  type StockItem, type StockKindInfo, type StockMove,
} from '../../data/stock'
import { uploadBills } from '../../data/stockBills'
import { PickBills } from './BillPhotos'
import { Actions, Current, Field, Problem, type Run } from './StockDialogs'
import { KindIcon } from './KindIcon'
import type { Supplier, Unpriced } from './useStock'
import { DateInput } from '../../components/DateTimeInput'

const MAX_ACTIVE_KINDS = 12

export function KindsDialog({ items, busy, run, onClose }: { items: StockItem[]; busy: boolean; run: Run; onClose: () => void }) {
  const [editing, setEditing] = useState<StockKindInfo | 'new' | null>(null)
  const kinds = stockKinds({ withInactive: true })
  const full = kinds.filter(k => k.active).length >= MAX_ACTIVE_KINDS
  if (editing) return <KindForm kind={editing === 'new' ? null : editing} used={editing === 'new' ? 0 : items.filter(i => i.kind === editing.code).length}
    busy={busy} run={run} onBack={() => setEditing(null)} onClose={onClose} />
  return (
    <Dialog title="ชนิดของในสต็อก" icon={IconLayers} busy={busy} onClose={onClose}>
      <div className="mt-4 grid gap-3">
        <p className="text-sm text-muted">ชนิดใหม่ได้แท็บของตัวเอง · ตั้งหน่วยที่นับ และหน่วยที่รับเข้า (เช่น นับเป็นม้วน รับเป็นลัง) · ชนิดตั้งต้นของระบบแก้ไม่ได้</p>
        <ul className="grid gap-2">
          {kinds.map(k => {
            const count = items.filter(i => i.kind === k.code).length
            return (
              <li key={k.code} className={`flex min-h-14 items-center gap-3 rounded-xl border border-line px-3 py-2 ${k.active ? '' : 'opacity-60'}`}>
                <KindIcon kind={k.code} className="size-6 shrink-0 text-brand" />
                <span className="grid min-w-0 flex-1">
                  <span className="font-semibold break-words">{k.name}</span>
                  <span className="text-sm text-muted">นับเป็น{k.unit}{k.pack_unit ? ` · รับเป็น${k.pack_unit}` : ''}{k.whole ? ' · จำนวนเต็ม' : ''} · {count} รายการ</span>
                </span>
                {k.built_in ? <Pill tone="neutral">ตั้งต้น</Pill> : !k.active ? <Pill tone="neutral">ปิดใช้</Pill> : null}
                {!k.built_in && (
                  <button type="button" aria-label={`แก้ไขชนิด ${k.name}`} onClick={() => setEditing(k)}
                    className="grid min-h-12 min-w-12 place-items-center rounded-xl border border-line bg-card text-brand hover:bg-brand-soft">
                    <IconPencil className="size-5" />
                  </button>
                )}
              </li>
            )
          })}
        </ul>
        <button type="button" className={secondaryBtn} disabled={full} onClick={() => setEditing('new')}><IconPlus className="size-5" />เพิ่มชนิดของ</button>
        {full && <p className="text-sm text-muted">เปิดใช้ได้สูงสุด {MAX_ACTIVE_KINDS} ชนิด · ปิดใช้ชนิดที่ไม่ใช้ก่อน</p>}
        <button type="button" className={secondaryBtn} onClick={onClose} disabled={busy}>ปิด</button>
      </div>
    </Dialog>
  )
}

function KindForm({ kind, used, busy, run, onBack, onClose }: {
  kind: StockKindInfo | null; used: number; busy: boolean; run: Run; onBack: () => void; onClose: () => void
}) {
  const [name, setName] = useState(kind?.name ?? '')
  const [unit, setUnit] = useState(kind?.unit ?? '')
  const [packed, setPacked] = useState(!!kind?.pack_unit)
  const [pack, setPack] = useState(kind?.pack_unit ?? '')
  const [whole, setWhole] = useState(kind?.whole ?? true)
  const [label, setLabel] = useState(kind?.variant_label ?? 'ขนาด')
  const [active, setActive] = useState(kind?.active ?? true)
  const [problem, setProblem] = useState('')
  const locked = used > 0

  async function save(e: FormEvent) {
    e.preventDefault()
    const bad = !name.trim() ? 'ใส่ชื่อชนิดของ เช่น หมึก เทปกาว'
      : !unit.trim() ? 'ใส่หน่วยที่นับ เช่น ขวด ชิ้น กิโลกรัม'
      : packed && !pack.trim() ? 'ใส่หน่วยที่รับเข้า เช่น ลัง แพ็ค · ถ้ารับเป็นหน่วยเดียวกับที่นับ ให้เลือก "รับเป็นหน่วยเดียวกัน"'
      : packed && pack.trim() === unit.trim() ? 'หน่วยที่รับเข้าต้องต่างจากหน่วยที่นับ' : null
    if (bad) { setProblem(bad); return }
    if (await run('save_stock_kind', {
      p_code: kind?.code ?? null, p_name: name, p_unit: unit, p_pack_unit: packed ? pack : null, p_whole: whole, p_variant_label: label, p_active: active,
    }, kind ? `บันทึกชนิด "${name.trim()}" แล้ว` : `เพิ่มชนิด "${name.trim()}" แล้ว · กด "เพิ่มรายการ" ในแท็บใหม่`, setProblem)) onClose()
  }

  return (
    <Dialog title={kind ? `แก้ไขชนิด ${kind.name}` : 'เพิ่มชนิดของ'} icon={IconLayers} busy={busy} onClose={onClose}>
      <form onSubmit={e => void save(e)} className="mt-4 grid gap-3">
        <Field label="ชื่อชนิด" hint="ชื่อแท็บในหน้าสต็อก เช่น หมึก เทปกาว ไหมเย็บ">
          {id => <input id={id} value={name} onChange={e => setName(e.target.value)} maxLength={40} className={fieldClass} />}
        </Field>
        {locked && <p className="rounded-xl bg-paper px-3 py-2 text-sm text-muted">มี {used} รายการในชนิดนี้แล้ว · เปลี่ยนหน่วยไม่ได้ (ถ้าหน่วยผิดให้เพิ่มเป็นชนิดใหม่)</p>}
        <Field label="นับเป็น (หน่วย)" hint="หน่วยตอนนับและตอนเบิก เช่น ขวด ม้วน ชิ้น กิโลกรัม">
          {id => <input id={id} value={unit} onChange={e => setUnit(e.target.value)} maxLength={12} disabled={locked} className={fieldClass} />}
        </Field>
        <div role="group" aria-label="รับเข้าเป็น" className="grid grid-cols-2 gap-2">
          {([[false, 'รับเป็นหน่วยเดียวกัน'], [true, 'รับเป็นแพ็ค/ลัง']] as const).map(([v, text]) => (
            <button key={text} type="button" aria-pressed={packed === v} disabled={locked} onClick={() => setPacked(v)}
              className={`min-h-12 rounded-xl border px-3 font-semibold disabled:opacity-60 ${packed === v ? 'border-brand bg-brand text-white' : 'border-line bg-card hover:bg-paper'}`}>
              {text}
            </button>
          ))}
        </div>
        {packed && (
          <Field label="รับเข้าเป็น (หน่วย)" hint="แต่ละรายการใส่จำนวนต่อแพ็ค/ลังเอง เช่น 1 ลัง = 72 ม้วน">
            {id => <input id={id} value={pack} onChange={e => setPack(e.target.value)} maxLength={12} disabled={locked} placeholder="เช่น ลัง" className={fieldClass} />}
          </Field>
        )}
        <label className="flex min-h-12 items-center gap-3 rounded-xl border border-line px-3">
          <input type="checkbox" checked={whole} disabled={locked} onChange={e => setWhole(e.target.checked)} className="size-5" />
          <span>นับเป็นจำนวนเต็มเท่านั้น <span className="text-sm text-muted">(เอาออกถ้าใช้ทศนิยม เช่น กิโลกรัม เมตร)</span></span>
        </label>
        <Field label="แยกรายการตาม" hint="ชื่อช่องรองของแต่ละรายการ เช่น สี ขนาด รุ่น">
          {id => <input id={id} value={label} onChange={e => setLabel(e.target.value)} maxLength={20} className={fieldClass} />}
        </Field>
        {kind && (
          <label className="flex min-h-12 items-center gap-3 rounded-xl border border-line px-3">
            <input type="checkbox" checked={active} onChange={e => setActive(e.target.checked)} className="size-5" />
            <span>เปิดใช้ชนิดนี้ <span className="text-sm text-muted">(ปิดได้เมื่อปิดทุกรายการในชนิดนี้แล้ว)</span></span>
          </label>
        )}
        <Problem text={problem} />
        <Actions busy={busy} label={kind ? 'บันทึก' : 'เพิ่มชนิด'} onClose={onBack} />
      </form>
    </Dialog>
  )
}

export function PriceDialog({ entry, item, suppliers, bills: canAttach, receiver, busy, run, onClose, onWarn }: {
  entry: Unpriced; item: StockItem; suppliers: Supplier[]; bills: boolean; receiver: string; busy: boolean; run: Run; onClose: () => void; onWarn: (text: string) => void
}) {
  const [price, setPrice] = useState('')
  const [supplier, setSupplier] = useState('')
  const [bills, setBills] = useState<File[]>([])
  const [uploading, setUploading] = useState(false)
  const [problem, setProblem] = useState('')
  const listId = useId()
  const unit = entry.opening ? unitOf(item.kind) : receiveUnit(item.kind)
  const per = entry.rolls ?? entry.qty
  const p = parseQty(price)
  const known = [...suppliers].sort((a, b) => Number(b.supplier) - Number(a.supplier) || a.name.localeCompare(b.name, 'th'))

  async function save(e: FormEvent) {
    e.preventDefault()
    const bad = qtyProblem(price, `ราคาต่อ${unit}ก่อน VAT (บาท)`, { zero: true }) ?? (!entry.supplied && !supplier.trim() ? 'ใส่ชื่อร้านที่ซื้อ' : null)
    if (bad) { setProblem(bad); return }
    setProblem('')
    let paths: string[] = []
    if (bills.length) {
      setUploading(true)
      const up = await uploadBills(bills)
      setUploading(false)
      if (!up.ok) { setProblem(up.reason); return }
      paths = up.paths
    }
    const done = `ใส่ราคา ${itemLabel(item)} แล้ว`
    if (!await run('set_stock_cost', { p_move: entry.move_id, p_unit_price: p, p_supplier: entry.supplied ? null : supplier }, done, setProblem)) return
    onClose()
    if (paths.length) {
      await run('add_stock_photos', { p_move: entry.move_id, p_paths: paths }, `${done} · แนบรูปบิล ${paths.length} รูป`,
        reason => onWarn(`${done} แต่แนบรูปบิลไม่สำเร็จ: ${reason} · แนบใหม่ได้ที่แท็บประวัติ`))
    }
  }

  return (
    <Dialog title={entry.opening ? 'ใส่ราคายอดตั้งต้น' : 'ใส่ราคารับเข้า'} icon={IconCalculator} busy={busy || uploading} onClose={onClose}>
      <form onSubmit={e => void save(e)} className="mt-4 grid gap-3">
        <Current item={item} />
        <p className="rounded-xl bg-paper px-3 py-2">
          {entry.opening ? 'ยอดตั้งต้นที่นับได้' : 'รับ'} <span className="font-bold tabular-nums">{fmtQty(per)} {unit}</span>
          {entry.rolls !== null && ` (${fmtQty(entry.qty)} ${unitOf(item.kind)})`} · โดย {receiver} · {stamp(entry.at)} น.
        </p>
        <Field label={`ราคาต่อ${unit}ก่อน VAT (บาท)`} hint={p !== null ? `รวม ${fmtQty(Math.round(per * p * 100) / 100)} บาท · ใช้คิดต้นทุนของงานที่เบิก` : entry.opening ? 'ใส่ราคาที่ซื้อมา ถ้าจำไม่ได้ใช้ราคาล่าสุดของร้าน · ใช้คิดต้นทุนของงานที่เบิก' : 'ใช้คิดต้นทุนของงานที่เบิก'}>
          {id => <input id={id} value={price} onChange={e => setPrice(e.target.value)} inputMode="decimal" autoComplete="off" className={`${fieldClass} tabular-nums`} />}
        </Field>
        {!entry.supplied && (
          <Field label="ร้านที่ซื้อ" hint="คนรับของไม่ได้ใส่ร้าน · เลือกร้านเดิม หรือพิมพ์ชื่อร้านใหม่">
            {id => (
              <>
                <input id={id} value={supplier} onChange={e => setSupplier(e.target.value)} list={listId} maxLength={100} autoComplete="off" className={fieldClass} />
                <datalist id={listId}>{known.map(s => <option key={s.id} value={s.name} />)}</datalist>
              </>
            )}
          </Field>
        )}
        {canAttach && !entry.opening && <PickBills files={bills} onChange={setBills} disabled={busy || uploading} />}
        <Problem text={problem} />
        <Actions busy={busy || uploading} busyLabel={uploading ? 'กำลังอัปโหลดรูป…' : 'กำลังบันทึก…'} label="บันทึกราคา" onClose={onClose} />
      </form>
    </Dialog>
  )
}

export function FixPriceDialog({ move, item, price, busy, run, onClose }: {
  move: StockMove; item: StockItem; price: number; busy: boolean; run: Run; onClose: () => void
}) {
  const [next, setNext] = useState('')
  const [reason, setReason] = useState('')
  const [problem, setProblem] = useState('')
  const unit = move.type === 'receive' ? receiveUnit(item.kind) : unitOf(item.kind)
  const per = move.rolls ?? move.qty
  const p = parseQty(next)

  async function save(e: FormEvent) {
    e.preventDefault()
    const bad = qtyProblem(next, `ราคาใหม่ต่อ${unit}ก่อน VAT (บาท)`, { zero: true })
      ?? (p === price ? 'ราคานี้เท่าเดิมอยู่แล้ว' : !reason.trim() ? 'ใส่เหตุผลที่แก้ราคา' : null)
    if (bad) { setProblem(bad); return }
    setProblem('')
    if (await run('fix_stock_cost', { p_move: move.id, p_unit_price: p, p_reason: reason }, `แก้ราคา ${itemLabel(item)} เป็น ${fmtQty(p ?? 0)} บาท/${unit} แล้ว`, setProblem)) onClose()
  }

  return (
    <Dialog title="แก้ราคา" icon={IconPencil} busy={busy} onClose={onClose}>
      <form onSubmit={e => void save(e)} className="mt-4 grid gap-3">
        <Current item={item} />
        <p className="rounded-xl bg-paper px-3 py-2">
          {move.type === 'receive' ? 'รับ' : 'ยอดตั้งต้น'} {fmtQty(per)} {unit} · {stamp(move.at)} น. · ราคาเดิม <span className="font-bold tabular-nums">{fmtQty(price)} บาท/{unit}</span>
        </p>
        <Field label={`ราคาใหม่ต่อ${unit}ก่อน VAT (บาท)`} hint={`${p !== null ? `รวม ${fmtQty(Math.round(per * p * 100) / 100)} บาท · ` : ''}ต้นทุนของงานที่เบิกของรอบนี้ไปแล้วเปลี่ยนตาม · ระบบเก็บราคาเดิมไว้`}>
          {id => <input id={id} value={next} onChange={e => setNext(e.target.value)} inputMode="decimal" autoComplete="off" className={`${fieldClass} tabular-nums`} />}
        </Field>
        <Field label="เหตุผลที่แก้" hint="เช่น พิมพ์ผิด · ร้านแก้บิล">
          {id => <input id={id} value={reason} onChange={e => setReason(e.target.value)} maxLength={200} className={fieldClass} />}
        </Field>
        <Problem text={problem} />
        <Actions busy={busy} label="บันทึกราคาใหม่" onClose={onClose} />
      </form>
    </Dialog>
  )
}

export function OrderDialog({ item, today, busy, run, onClose }: { item: StockItem; today: string; busy: boolean; run: Run; onClose: () => void }) {
  const [eta, setEta] = useState(item.order_eta ?? '')
  const [note, setNote] = useState(item.order_note ?? '')
  const [problem, setProblem] = useState('')
  const state = orderState(item, today)

  async function save(e: FormEvent) {
    e.preventDefault()
    const bad = !eta ? 'ใส่วันที่คาดว่าของจะถึง' : eta < today ? 'วันที่คาดว่าของจะถึงต้องไม่ก่อนวันนี้' : null
    if (bad) { setProblem(bad); return }
    if (await run('mark_stock_ordered', { p_item: item.id, p_eta: eta, p_note: note }, `บันทึกว่าสั่ง ${itemLabel(item)} แล้ว · รอของ`, setProblem)) onClose()
  }

  async function cancel() {
    if (await run('cancel_stock_order', { p_item: item.id }, `ยกเลิกสถานะสั่งแล้วของ ${itemLabel(item)}`, setProblem)) onClose()
  }

  return (
    <Dialog title={state ? 'แก้สถานะสั่งซื้อ' : 'บันทึกว่าสั่งซื้อแล้ว'} icon={IconCalendar} busy={busy} onClose={onClose}>
      <form onSubmit={e => void save(e)} className="mt-4 grid gap-3">
        <Current item={item} />
        <p className="text-sm text-muted">ทุกคนเห็นว่าสั่งแล้ว ไม่ต้องสั่งซ้ำ · รับของเข้าแล้วสถานะหายเอง</p>
        <Field label="คาดว่าของจะถึงวันที่">
          {id => <DateInput id={id} label="คาดว่าของจะถึงวันที่" value={eta} min={today} onChange={setEta} />}
        </Field>
        <Field label="หมายเหตุ (ไม่บังคับ)" hint="เช่น สั่งร้านไหน กี่ม้วน">
          {id => <input id={id} value={note} onChange={e => setNote(e.target.value)} maxLength={120} className={fieldClass} />}
        </Field>
        <Problem text={problem} />
        <Actions busy={busy} label="บันทึก" onClose={onClose} />
        {state && <button type="button" className={dangerBtn} disabled={busy} onClick={() => void cancel()}>ยกเลิกสถานะสั่งแล้ว (ยังไม่ได้สั่ง)</button>}
      </form>
    </Dialog>
  )
}

export function UnpricedBar({ list, items, names, onPick }: {
  list: Unpriced[]; items: StockItem[]; names: Map<string, string>; onPick: (entry: Unpriced) => void
}) {
  if (!list.length) return null
  return (
    <section aria-label="รับของแล้ว รอใส่ราคา" className="grid gap-2 rounded-2xl border-2 border-warn bg-warn-soft p-3 sm:p-4">
      <h2 className="flex items-center gap-2 text-lg font-bold text-warn"><IconCalculator className="size-6 shrink-0" />รับของแล้ว รอใส่ราคา {list.length} รายการ</h2>
      <ul className="grid gap-1.5">
        {list.map(u => {
          const item = items.find(i => i.id === u.item_id)
          if (!item) return null
          return (
            <li key={u.move_id}>
              <button type="button" onClick={() => onPick(u)} className="flex min-h-12 w-full items-center gap-3 rounded-xl bg-card/80 px-3 py-2 text-left hover:bg-card">
                <span className="grid min-w-0 flex-1">
                  <span className="font-semibold break-words">{itemLabel(item)}</span>
                  <span className="text-sm text-muted">{u.opening ? `ยอดตั้งต้น ${fmtQty(u.qty)} ${unitOf(item.kind)}` : `รับ ${fmtQty(u.rolls ?? u.qty)} ${receiveUnit(item.kind)}`} · {u.by ? names.get(u.by) ?? 'ไม่ทราบชื่อ' : 'ระบบ'} · {stamp(u.at)} น.</span>
                </span>
                <span className="shrink-0 font-semibold text-brand underline">ใส่ราคา</span>
              </button>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

const stamp = (iso: string) => new Date(iso).toLocaleString('th-TH', { timeZone: 'Asia/Bangkok', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
