import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Dialog, dangerBtn, fieldClass, primaryBtn, secondaryBtn } from '../../components/Dialog'
import { IconCircleX, IconClipboardCheck, IconIssue, IconMinus, IconPackage, IconPlus, IconReturn, IconTruck } from '../../components/icons'
import { KindIcon } from './KindIcon'
import {
  ISSUE_REASONS, kindName, kindShort, amountText, packParts, MAX_QTY, MAX_ROLL_M, MAX_ROLLS, MOVE_NAME, receiveUnit, stockKinds, unitOf, variantLabel, fmtQty, isPacked, isWhole,
  itemLabel, openPack, packSizeText, paperTotal, parseQty, qtyProblem, signedQty, type StockItem, type StockKind, type StockMove,
} from '../../data/stock'
import { findJobs, type StockJob, type Supplier } from './useStock'
import { PickBills } from './BillPhotos'
import { uploadBills } from '../../data/stockBills'

export type Run = (name: string, args: Record<string, unknown>, done: string, onFail: (reason: string) => void) => Promise<{ data: unknown } | null>

export function Field({ label, hint, children }: { label: string; hint?: string; children: (id: string) => ReactNode }) {
  const id = useId()
  return (
    <div className="grid gap-1">
      <label htmlFor={id} className="font-medium">{label}</label>
      {children(id)}
      {hint && <p className="text-sm text-muted">{hint}</p>}
    </div>
  )
}

export function Problem({ text }: { text: string }) {
  return text ? <p role="alert" className="rounded-xl bg-danger-soft px-3 py-2 font-medium text-danger">{text}</p> : null
}

export function Actions({ busy, label, onClose, disabled, busyLabel = 'กำลังบันทึก…' }: {
  busy: boolean; label: string; onClose: () => void; disabled?: boolean; busyLabel?: string
}) {
  return (
    <div className="grid grid-cols-2 gap-2">
      <button type="button" className={secondaryBtn} onClick={onClose} disabled={busy}>ยกเลิก</button>
      <button type="submit" className={primaryBtn} disabled={busy || disabled}>{busy ? busyLabel : label}</button>
    </div>
  )
}

export function Current({ item }: { item: StockItem }) {
  return (
    <div className="flex items-center gap-3 rounded-xl bg-paper px-3 py-2">
      <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-card text-brand"><KindIcon kind={item.kind} className="size-6" /></span>
      <div className="min-w-0 flex-1">
        <p className="font-semibold break-words">{itemLabel(item)}</p>
        <p className="text-sm text-muted">เหลือในระบบ <span className="font-bold text-ink tabular-nums">{amountText(item, item.on_hand)}</span>
          {(packParts(item, item.on_hand)?.full ?? 0) > 0 && ` (${fmtQty(item.on_hand)} ${unitOf(item.kind)})`}</p>
      </div>
    </div>
  )
}

const numberInput = (id: string, value: string, set: (v: string) => void, decimal = true, placeholder?: string) => (
  <input id={id} value={value} onChange={e => set(e.target.value)} inputMode={decimal ? 'decimal' : 'numeric'} autoComplete="off"
    placeholder={placeholder} className={`${fieldClass} tabular-nums`} />
)

// ม้วน/แพ็คนับทีละ 1 · กด − / + ได้โดยไม่ต้องเปิดแป้นพิมพ์
const stepInput = (id: string, value: string, set: (v: string) => void, what: string, min = 0, max = MAX_ROLLS) => {
  const n = parseQty(value) ?? 0
  const step = (d: number) => set(String(Math.min(max, Math.max(min, Math.floor(n) + d))))
  return (
    <div className="grid grid-cols-[3rem_1fr_3rem] gap-2">
      <button type="button" aria-label={`ลด${what} 1`} onClick={() => step(-1)} className="grid min-h-12 place-items-center rounded-xl border border-line bg-card text-brand hover:bg-brand-soft"><IconMinus className="size-6" /></button>
      <input id={id} value={value} onChange={e => set(e.target.value)} inputMode="numeric" autoComplete="off" placeholder="0" className={`${fieldClass} text-center text-lg font-bold tabular-nums`} />
      <button type="button" aria-label={`เพิ่ม${what} 1`} onClick={() => step(1)} className="grid min-h-12 place-items-center rounded-xl border border-line bg-card text-brand hover:bg-brand-soft"><IconPlus className="size-6" /></button>
    </div>
  )
}

function QuickPacks({ item, max, onPick }: { item: StockItem; max: number; onPick: (qty: number) => void }) {
  if (!isPacked(item.kind) || !item.roll_m) return null
  const roll = item.roll_m
  const picks = [1, 2, 5, 10].map(n => Math.round(n * roll * 100) / 100).filter(q => q <= max)
  if (!picks.length) return null
  return (
    <div className="flex flex-wrap gap-2" role="group" aria-label="เลือกจำนวนเร็ว">
      {picks.map(q => (
        <button key={q} type="button" onClick={() => onPick(q)} className="min-h-12 rounded-full border border-line bg-card px-3 text-sm font-semibold text-brand hover:bg-brand-soft">
          {amountText(item, q)} ({fmtQty(q)} {unitOf(item.kind)})
        </button>
      ))}
    </div>
  )
}

type ItemText = { name: string; nameHint: string; variantHint: string; pack: string }
const ITEM_TEXT: Record<string, ItemText> = {
  fabric: { name: 'ชื่อผ้า', nameHint: 'เช่น ไมโครเรียบ ไมโครสปอร์ต (ใช้ชื่อเดียวกับในใบยืนยัน)', variantHint: 'สีเดียวกันรวมเป็นรายการเดียว เช่น ขาว ดำ', pack: '' },
  paper: { name: 'ชื่อกระดาษ', nameHint: 'เช่น กระดาษซับลิเมชั่น 100 แกรม', variantHint: 'เช่น 44 นิ้ว · 64 นิ้ว', pack: 'ความยาวต่อม้วน (เมตร)' },
  bag: { name: 'ชื่อถุง', nameHint: 'เช่น ถุงแพ็ค 1:1', variantHint: 'ขนาดละรายการ เช่น 17×25 ซม.', pack: 'จำนวนใบต่อแพ็ค' },
  sack: { name: 'ชื่อกระสอบ', nameHint: 'เช่น ถุงกระสอบ', variantHint: 'ขนาดละรายการ เช่น 55×94 ซม.', pack: '' },
}
const itemText = (kind: StockKind): ItemText => ITEM_TEXT[kind] ?? {
  name: `ชื่อ${kindName(kind)}`, nameHint: '', variantHint: `แยกรายการตาม${variantLabel(kind)}`, pack: `จำนวน${unitOf(kind)}ต่อ${receiveUnit(kind)}`,
}

export function ItemDialog({ item, kind: initialKind, busy, run, onClose }: {
  item: StockItem | null; kind: StockKind; busy: boolean; run: Run; onClose: () => void
}) {
  const [kind, setKind] = useState<StockKind>(item?.kind ?? initialKind)
  const [name, setName] = useState(item?.name ?? '')
  const [variant, setVariant] = useState(item?.variant ?? '')
  const [roll, setRoll] = useState(item?.roll_m ? String(item.roll_m) : '')
  const [reorder, setReorder] = useState(item ? String(item.reorder_at) : '')
  const [active, setActive] = useState(item?.active ?? true)
  const [problem, setProblem] = useState('')
  const unit = unitOf(kind)
  const text = itemText(kind)

  async function save(e: FormEvent) {
    e.preventDefault()
    const bad = !name.trim() ? `ใส่${text.name}${text.nameHint ? ` ${text.nameHint}` : ''}`
      : isPacked(kind) ? qtyProblem(roll, text.pack, { max: MAX_ROLL_M, whole: isWhole(kind) }) : null
    const badReorder = reorder.trim() ? qtyProblem(reorder, 'จุดสั่งซื้อ', { zero: true, whole: isWhole(kind) }) : null
    if (bad || badReorder) { setProblem(bad ?? badReorder ?? ''); return }
    const label = itemLabel({ name: name.trim(), variant: variant.trim() })
    if (await run('save_stock_item', {
      p_id: item?.id ?? null, p_kind: kind, p_name: name, p_variant: variant,
      p_roll_m: isPacked(kind) ? parseQty(roll) : null, p_reorder_at: parseQty(reorder) ?? 0, p_active: active,
    }, item ? `บันทึก "${label}" แล้ว` : `เพิ่ม "${label}" แล้ว · กด "นับ" เพื่อใส่ยอดตั้งต้น`, setProblem)) onClose()
  }

  return (
    <Dialog title={item ? `แก้ไข ${itemLabel(item)}` : 'เพิ่มรายการสต็อก'} icon={IconPackage} busy={busy} onClose={onClose}>
      <form onSubmit={e => void save(e)} className="mt-4 grid gap-3">
        {!item && (
          <div role="group" aria-label="ชนิดของ" className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {stockKinds().map(({ code }) => (
              <button key={code} type="button" aria-pressed={kind === code} onClick={() => { setKind(code); setProblem('') }}
                className={`min-h-12 rounded-xl border px-3 font-semibold break-words ${kind === code ? 'border-brand bg-brand text-white' : 'border-line bg-card text-ink hover:bg-paper'}`}>
                {kindShort(code)}
              </button>
            ))}
          </div>
        )}
        <Field label={text.name} hint={text.nameHint || undefined}>
          {id => <input id={id} value={name} onChange={e => setName(e.target.value)} maxLength={80} className={fieldClass} />}
        </Field>
        <Field label={`${variantLabel(kind)} (ไม่บังคับ)`} hint={text.variantHint}>
          {id => <input id={id} value={variant} onChange={e => setVariant(e.target.value)} maxLength={40} className={fieldClass} />}
        </Field>
        {isPacked(kind) && (
          <Field label={text.pack} hint={`ใช้คำนวณตอนรับเข้าเป็น${receiveUnit(kind)}`}>
            {id => numberInput(id, roll, setRoll, !isWhole(kind), 'เช่น 100')}
          </Field>
        )}
        <Field label={`จุดสั่งซื้อ (${unit})`} hint="เหลือเท่านี้หรือน้อยกว่า = ขึ้นสีส้ม และแจ้งแอดมิน ฝ่ายผลิต ผู้บริหาร · 0 = แจ้งเฉพาะตอนหมด">
          {id => numberInput(id, reorder, setReorder, !isWhole(kind), '0')}
        </Field>
        {item && (
          <label className="flex min-h-12 items-center gap-3 rounded-xl border border-line px-3">
            <input type="checkbox" checked={active} onChange={e => setActive(e.target.checked)} className="size-5" />
            <span>เปิดใช้รายการนี้ <span className="text-sm text-muted">(ปิดได้เมื่อของเหลือ 0)</span></span>
          </label>
        )}
        <Problem text={problem} />
        <Actions busy={busy} label={item ? 'บันทึก' : 'เพิ่มรายการ'} onClose={onClose} />
      </form>
    </Dialog>
  )
}

export function CountDialog({ item, busy, run, onClose }: { item: StockItem; busy: boolean; run: Run; onClose: () => void }) {
  const [qty, setQty] = useState('')
  const [rolls, setRolls] = useState('')
  const [meters, setMeters] = useState('')
  const [note, setNote] = useState('')
  const [problem, setProblem] = useState('')
  const packed = isPacked(item.kind) && !!item.roll_m
  const whole = isWhole(item.kind)
  const pack = receiveUnit(item.kind)
  const unit = unitOf(item.kind)
  const total = packed ? paperTotal(parseQty(rolls) ?? 0, parseQty(meters) ?? 0, item.roll_m ?? 0) : parseQty(qty)
  const diff = total === null ? null : Math.round((total - item.on_hand) * 100) / 100
  const fullLabel = item.kind === 'bag' ? 'แพ็คเต็ม (ยังไม่แกะ)' : 'ม้วนเต็ม (ยังไม่เปิด)'
  const looseLabel = item.kind === 'bag' ? 'ใบที่เหลือในแพ็คที่แกะ' : 'เมตรที่เหลือในม้วนที่เปิด'

  async function save(e: FormEvent) {
    e.preventDefault()
    const bad = packed
      ? (!rolls.trim() && !meters.trim() ? `ใส่จำนวน${pack}เต็ม หรือ${unit}ที่เหลือ (ไม่มีของ = ใส่ 0)`
        : (rolls.trim() ? qtyProblem(rolls, `จำนวน${pack}เต็ม`, { zero: true, whole: true, max: MAX_ROLLS }) : null)
          ?? (meters.trim() ? qtyProblem(meters, `${unit}ที่เหลือ`, { zero: true, whole }) : null))
      : qtyProblem(qty, 'ยอดที่นับได้', { zero: true, whole })
    if (bad || total === null) { setProblem(bad ?? 'ใส่ยอดที่นับได้'); return }
    if (total > MAX_QTY) { setProblem('ยอดรวมมากเกินไป · ตรวจตัวเลขอีกครั้ง'); return }
    if (await run('count_stock', { p_item: item.id, p_qty: total, p_note: note }, `บันทึกการนับ ${itemLabel(item)} = ${fmtQty(total)} ${unitOf(item.kind)} แล้ว`, setProblem)) onClose()
  }

  return (
    <Dialog title="นับสต็อก" icon={IconClipboardCheck} busy={busy} onClose={onClose}>
      <form onSubmit={e => void save(e)} className="mt-4 grid gap-3">
        <Current item={item} />
        <p className="text-muted">ใส่ยอดที่นับได้จริง · ระบบจะตั้งยอดคงเหลือเป็นตัวเลขนี้</p>
        {packed ? (
          <div className="grid grid-cols-2 gap-2">
            <Field label={fullLabel}>{id => stepInput(id, rolls, setRolls, pack)}</Field>
            <Field label={looseLabel}>{id => numberInput(id, meters, setMeters, !whole, '0')}</Field>
          </div>
        ) : (
          <Field label={`ยอดที่นับได้ (${unit})`}>{id => numberInput(id, qty, setQty, !whole)}</Field>
        )}
        {total !== null && diff !== null && (
          <p className="font-medium" role="status">
            รวม <span className="tabular-nums">{fmtQty(total)} {unitOf(item.kind)}</span>
            {diff !== 0 && <span className={diff < 0 ? 'text-danger' : 'text-ok'}> (ต่างจากในระบบ {signedQty(diff)})</span>}
          </p>
        )}
        <Field label="หมายเหตุ (ไม่บังคับ)">{id => <input id={id} value={note} onChange={e => setNote(e.target.value)} maxLength={300} className={fieldClass} />}</Field>
        <Problem text={problem} />
        <Actions busy={busy} label="บันทึกการนับ" onClose={onClose} />
      </form>
    </Dialog>
  )
}

export function ReceiveDialog({ item, suppliers, pricing, busy, run, onClose, onWarn }: {
  item: StockItem; suppliers: Supplier[]; pricing: boolean; busy: boolean; run: Run; onClose: () => void; onWarn: (text: string) => void
}) {
  const [qty, setQty] = useState('')
  const [bills, setBills] = useState<File[]>([])
  const [uploading, setUploading] = useState(false)
  const [supplier, setSupplier] = useState('')
  const [price, setPrice] = useState('')
  const [note, setNote] = useState('')
  const [problem, setProblem] = useState('')
  const listId = useId()
  const paper = isPacked(item.kind)
  const unit = receiveUnit(item.kind)
  const n = parseQty(qty)
  const meters = paper && n !== null && item.roll_m ? paperTotal(n, 0, item.roll_m) : null
  const p = parseQty(price)
  const known = [...suppliers].sort((a, b) => Number(b.supplier) - Number(a.supplier) || a.name.localeCompare(b.name, 'th'))

  async function save(e: FormEvent) {
    e.preventDefault()
    const bad = qtyProblem(qty, `จำนวน${unit}ที่รับ`, { whole: paper || isWhole(item.kind), max: paper ? MAX_ROLLS : MAX_QTY })
      ?? (pricing && !supplier.trim() ? 'ใส่ชื่อร้านที่ซื้อ' : null)
      ?? (pricing ? qtyProblem(price, `ราคาต่อ${unit}ก่อน VAT (บาท)`, { zero: true }) : null)
    if (bad || n === null) { setProblem(bad ?? ''); return }
    const got = paper ? `${fmtQty(n)} ${unit} (${fmtQty(meters ?? 0)} ${unitOf(item.kind)})` : `${fmtQty(n)} ${unit}`
    setProblem('')
    // อัปโหลดรูปก่อน: อัปโหลดไม่ผ่าน = ยังไม่บันทึกรับเข้า ลองใหม่ได้ทั้งชุด
    let paths: string[] = []
    if (bills.length) {
      setUploading(true)
      const up = await uploadBills(bills)
      setUploading(false)
      if (!up.ok) { setProblem(up.reason); return }
      paths = up.paths
    }
    const done = `รับ ${itemLabel(item)} ${got} เข้าสต็อกแล้ว${pricing ? '' : ' · รอใส่ราคา'}`
    const r = await run('receive_stock', {
      p_item: item.id, p_qty: paper ? null : n, p_rolls: paper ? n : null, p_supplier: supplier.trim() || null, p_unit_price: pricing ? p : null, p_note: note,
    }, done, setProblem)
    if (!r) return
    onClose()
    if (paths.length) {
      await run('add_stock_photos', { p_move: r.data, p_paths: paths }, `${done} · แนบรูปบิล ${paths.length} รูป`,
        reason => onWarn(`${done} แต่แนบรูปบิลไม่สำเร็จ: ${reason} · แนบใหม่ได้ที่แท็บประวัติ`))
    }
  }

  return (
    // ปิดกล่องระหว่างอัปโหลด/บันทึกไม่ได้ ไม่งั้นรับเข้าเกิดขึ้นหลังปิด แล้วกดซ้ำได้ของเข้า 2 รอบ
    <Dialog title="รับของเข้า" icon={IconTruck} busy={busy || uploading} onClose={onClose}>
      <form onSubmit={e => void save(e)} className="mt-4 grid gap-3">
        <Current item={item} />
        <Field label={`จำนวนที่รับ (${unit})`} hint={paper && item.roll_m ? `${packSizeText(item)}${meters !== null ? ` · รวม ${fmtQty(meters)} ${unitOf(item.kind)}` : ''}` : undefined}>
          {id => paper ? stepInput(id, qty, setQty, unit, 1) : numberInput(id, qty, setQty, !isWhole(item.kind))}
        </Field>
        <Field label={pricing ? 'ร้านที่ซื้อ' : 'ร้านที่ส่งของ (ไม่บังคับ)'} hint={pricing ? 'เลือกร้านเดิม หรือพิมพ์ชื่อร้านใหม่ (ระบบเพิ่มให้)' : 'ไม่รู้ชื่อร้าน เว้นไว้ได้ · แอดมินใส่ทีหลัง'}>
          {id => (
            <>
              <input id={id} value={supplier} onChange={e => setSupplier(e.target.value)} list={listId} maxLength={100} autoComplete="off" className={fieldClass} />
              <datalist id={listId}>{known.map(s => <option key={s.id} value={s.name} />)}</datalist>
            </>
          )}
        </Field>
        {pricing ? (
          <Field label={`ราคาต่อ${unit}ก่อน VAT (บาท)`} hint={n !== null && p !== null ? `รวม ${fmtQty(Math.round(n * p * 100) / 100)} บาท · ฝ่ายผลิตไม่เห็นราคา` : 'ฝ่ายผลิตไม่เห็นราคา'}>
            {id => numberInput(id, price, setPrice)}
          </Field>
        ) : (
          <p className="rounded-xl bg-warn-soft px-3 py-2 text-sm font-medium text-warn">ไม่ต้องใส่ราคา · แอดมินใส่ราคาและรูปบิลทีหลัง · เก็บบิลส่งของไว้ให้แอดมิน</p>
        )}
        <Field label="หมายเหตุ (ไม่บังคับ)" hint="เช่น เลขที่บิล">{id => <input id={id} value={note} onChange={e => setNote(e.target.value)} maxLength={300} className={fieldClass} />}</Field>
        {pricing && <PickBills files={bills} onChange={setBills} disabled={busy || uploading} />}
        <Problem text={problem} />
        <Actions busy={busy || uploading} busyLabel={uploading ? 'กำลังอัปโหลดรูป…' : 'กำลังบันทึก…'} label="บันทึกรับเข้า" onClose={onClose} />
      </form>
    </Dialog>
  )
}

function JobSearch({ picked, onPick }: { picked: StockJob | null; onPick: (job: StockJob | null) => void }) {
  const [q, setQ] = useState('')
  const [result, setResult] = useState<{ q: string; jobs: StockJob[] | null }>({ q: '', jobs: [] })
  const seq = useRef(0)
  const typed = q.trim()
  const short = typed.length < 2
  useEffect(() => {
    const mine = ++seq.current
    if (typed.length < 2) return
    const t = setTimeout(() => {
      findJobs(typed).then(jobs => { if (mine === seq.current) setResult({ q: typed, jobs }) })
        .catch(() => { if (mine === seq.current) setResult({ q: typed, jobs: null }) })
    }, 250)
    return () => clearTimeout(t)
  }, [typed])
  const fresh = !short && result.q === typed
  const state = short ? 'idle' : !fresh ? 'loading' : result.jobs === null ? 'error' : 'idle'
  const found = fresh ? result.jobs ?? [] : []

  if (picked) {
    return (
      <div className="flex items-center gap-2 rounded-xl border border-brand bg-brand-soft px-3 py-2">
        <span className="min-w-0 flex-1">
          <span className="block font-semibold">{picked.no}</span>
          <span className="block truncate text-sm text-muted">{picked.customer} · {picked.name}</span>
        </span>
        <button type="button" className={secondaryBtn} onClick={() => onPick(null)}>เปลี่ยน</button>
      </div>
    )
  }
  return (
    <Field label="เลขงาน" hint="พิมพ์เลขที่ใบยืนยันหรือชื่อลูกค้า อย่างน้อย 2 ตัว">
      {id => (
        <div className="grid gap-1">
          <input id={id} value={q} onChange={e => setQ(e.target.value)} autoComplete="off" inputMode="search" placeholder="เช่น SC691520" className={fieldClass} />
          {state === 'loading' && <p role="status" className="text-sm text-muted">กำลังค้นหา…</p>}
          {state === 'error' && <p role="alert" className="text-sm text-danger">ค้นหางานไม่สำเร็จ ตรวจอินเทอร์เน็ตแล้วพิมพ์ใหม่</p>}
          {state === 'idle' && fresh && found.length === 0 && <p className="text-sm text-muted">ไม่พบงาน (งานที่ยกเลิกแล้วเลือกไม่ได้)</p>}
          {found.length > 0 && (
            <ul className="grid gap-1">
              {found.map(j => (
                <li key={j.id}>
                  <button type="button" onClick={() => onPick(j)} className="w-full min-h-12 rounded-xl border border-line px-3 py-1.5 text-left hover:bg-paper">
                    <span className="block font-semibold">{j.no}</span>
                    <span className="block truncate text-sm text-muted">{j.customer} · {j.name}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </Field>
  )
}

export function IssueDialog({ item, busy, run, onClose }: { item: StockItem; busy: boolean; run: Run; onClose: () => void }) {
  const [qty, setQty] = useState('')
  const [forJob, setForJob] = useState(true)
  const [job, setJob] = useState<StockJob | null>(null)
  const [reason, setReason] = useState('')
  const [note, setNote] = useState('')
  const [problem, setProblem] = useState('')
  const unit = unitOf(item.kind)
  const n = parseQty(qty)
  const after = n === null ? null : Math.round((item.on_hand - n) * 100) / 100

  async function save(e: FormEvent) {
    e.preventDefault()
    const bad = qtyProblem(qty, `จำนวน${unit}ที่เบิก`, { whole: isWhole(item.kind) })
      ?? (n !== null && n > item.on_hand ? `ยอดคงเหลือไม่พอ: เหลือ ${fmtQty(item.on_hand)} ${unit} · ถ้าของจริงมีมากกว่านี้ ให้กด "นับ" ก่อน` : null)
      ?? (forJob && !job ? 'เลือกเลขงานที่ใช้ของนี้ หรือกด "ไม่ระบุงาน"' : null)
      ?? (!forJob && !reason.trim() ? 'ใส่เหตุผลที่เบิก (เช่น ทดสอบเครื่อง ของเสีย)' : null)
    if (bad || n === null) { setProblem(bad ?? ''); return }
    if (await run('issue_stock', {
      p_item: item.id, p_qty: n, p_job: forJob ? job?.id ?? null : null, p_reason: forJob ? null : reason, p_note: note,
    }, `เบิก ${itemLabel(item)} ${fmtQty(n)} ${unit}${forJob && job ? ` ให้งาน ${job.no}` : ''} แล้ว`, setProblem)) onClose()
  }

  return (
    <Dialog title="เบิกของ" icon={IconIssue} busy={busy} onClose={onClose}>
      <form onSubmit={e => void save(e)} className="mt-4 grid gap-3">
        <Current item={item} />
        <Field label={`จำนวนที่เบิก (${unit})`} hint={after !== null && after >= 0 ? `เหลือหลังเบิก ${fmtQty(after)} ${unit}` : packSizeText(item) ?? undefined}>
          {id => numberInput(id, qty, setQty, !isWhole(item.kind))}
        </Field>
        <QuickPacks item={item} max={item.on_hand} onPick={q => setQty(String(q))} />
        <div role="group" aria-label="เบิกให้" className="grid grid-cols-2 gap-2">
          {([[true, 'ระบุงาน'], [false, 'ไม่ระบุงาน']] as const).map(([v, label]) => (
            <button key={label} type="button" aria-pressed={forJob === v} onClick={() => { setForJob(v); setProblem('') }}
              className={`min-h-12 rounded-xl border px-3 font-semibold ${forJob === v ? 'border-brand bg-brand text-white' : 'border-line bg-card hover:bg-paper'}`}>
              {label}
            </button>
          ))}
        </div>
        {forJob ? <JobSearch picked={job} onPick={j => { setJob(j); setProblem('') }} /> : (
          <Field label="เหตุผลที่เบิก">
            {id => (
              <div className="grid gap-2">
                <div className="flex flex-wrap gap-2">
                  {ISSUE_REASONS.map(r => (
                    <button key={r} type="button" aria-pressed={reason === r} onClick={() => setReason(r)}
                      className={`min-h-12 rounded-xl border px-3 ${reason === r ? 'border-brand bg-brand-soft font-semibold text-brand' : 'border-line hover:bg-paper'}`}>{r}</button>
                  ))}
                </div>
                <input id={id} value={reason} onChange={e => setReason(e.target.value)} maxLength={120} placeholder="หรือพิมพ์เหตุผลเอง" className={fieldClass} />
              </div>
            )}
          </Field>
        )}
        <Field label="หมายเหตุ (ไม่บังคับ)">{id => <input id={id} value={note} onChange={e => setNote(e.target.value)} maxLength={300} className={fieldClass} />}</Field>
        <Problem text={problem} />
        <Actions busy={busy} label="บันทึกเบิก" onClose={onClose} />
      </form>
    </Dialog>
  )
}

export function OpenPackDialog({ item, busy, run, onClose }: { item: StockItem; busy: boolean; run: Run; onClose: () => void }) {
  const [note, setNote] = useState('')
  const [problem, setProblem] = useState('')
  const pack = openPack(item)
  if (!pack) return null
  const unit = unitOf(item.kind)
  const after = Math.round((item.on_hand - pack.qty) * 100) / 100

  async function save(e: FormEvent) {
    e.preventDefault()
    if (!pack) return
    if (pack.short) { setProblem(pack.short); return }
    if (await run('issue_stock', { p_item: item.id, p_qty: pack.qty, p_job: null, p_reason: pack.label, p_note: note },
      `${pack.label}: ${itemLabel(item)} ${fmtQty(pack.qty)} ${unit} แล้ว`, setProblem)) onClose()
  }

  return (
    <Dialog title={pack.label} icon={IconPackage} busy={busy} onClose={onClose}>
      <form onSubmit={e => void save(e)} className="mt-4 grid gap-3">
        <Current item={item} />
        <div className="rounded-xl bg-brand-soft px-3 py-3">
          <p className="text-lg font-bold text-brand">เบิก 1 {receiveUnit(item.kind)} = {fmtQty(pack.qty)} {unit}</p>
          <p className="text-sm text-muted">{pack.short ?? `เหลือหลังเบิก ${amountText(item, after)}`}</p>
        </div>
        <p className="text-sm text-muted">ใช้ตอนแกะ{receiveUnit(item.kind)}ใหม่ขึ้นใช้งาน ไม่ต้องแยกว่างานไหนใช้เท่าไร · ถ้ากดผิด ยกเลิกได้ในประวัติ</p>
        <Field label="หมายเหตุ (ไม่บังคับ)">{id => <input id={id} value={note} onChange={e => setNote(e.target.value)} maxLength={300} placeholder="เช่น เครื่องพิมพ์ 1" className={fieldClass} />}</Field>
        <Problem text={problem} />
        <Actions busy={busy} label={`บันทึก${pack.label}`} onClose={onClose} disabled={!!pack.short} />
      </form>
    </Dialog>
  )
}

export function VoidDialog({ move, item, busy, run, onClose }: { move: StockMove; item: StockItem | undefined; busy: boolean; run: Run; onClose: () => void }) {
  const [reason, setReason] = useState('')
  const [problem, setProblem] = useState('')
  const unit = item ? unitOf(item.kind) : ''
  async function save(e: FormEvent) {
    e.preventDefault()
    if (!reason.trim()) { setProblem('ใส่เหตุผลที่ยกเลิก เช่น ใส่จำนวนผิด'); return }
    if (await run('void_stock_move', { p_move: move.id, p_reason: reason }, 'ยกเลิกรายการแล้ว · ยอดคงเหลือกลับคืน', setProblem)) onClose()
  }
  return (
    <Dialog title="ยกเลิกรายการ" icon={IconCircleX} busy={busy} onClose={onClose}>
      <form onSubmit={e => void save(e)} className="mt-4 grid gap-3">
        <p className="rounded-xl bg-warn-soft px-3 py-2 font-medium text-warn">
          ยกเลิก{MOVE_NAME[move.type].label} {item ? itemLabel(item) : ''} · ยอดคงเหลือจะเปลี่ยน {signedQty(-move.qty)} {unit}
        </p>
        <p className="text-muted">รายการเดิมไม่ถูกลบ ระบบเพิ่มรายการยกเลิกไว้ในประวัติ · ถ้าจำนวนถูกแต่ผิดงาน ให้ยกเลิกแล้วบันทึกใหม่</p>
        <Field label="เหตุผลที่ยกเลิก">{id => <input id={id} value={reason} onChange={e => setReason(e.target.value)} maxLength={120} className={fieldClass} />}</Field>
        <Problem text={problem} />
        <div className="grid grid-cols-2 gap-2">
          <button type="button" className={secondaryBtn} onClick={onClose} disabled={busy}>ไม่ยกเลิก</button>
          <button type="submit" className={dangerBtn} disabled={busy}>{busy ? 'กำลังบันทึก…' : 'ยืนยันยกเลิก'}</button>
        </div>
      </form>
    </Dialog>
  )
}

export function ReturnDialog({ move, item, job, left, busy, run, onClose }: {
  move: StockMove; item: StockItem; job: StockJob | undefined; left: number; busy: boolean; run: Run; onClose: () => void
}) {
  const [qty, setQty] = useState('')
  const [note, setNote] = useState('')
  const [problem, setProblem] = useState('')
  const unit = unitOf(item.kind)
  const whole = isWhole(item.kind)
  const n = parseQty(qty)

  async function save(e: FormEvent) {
    e.preventDefault()
    const bad = qtyProblem(qty, `จำนวน${unit}ที่คืน`, { whole })
      ?? (n !== null && n > left ? `คืนได้ไม่เกิน ${fmtQty(left)} ${unit} (ที่เบิกครั้งนี้หักที่คืนแล้ว)` : null)
    if (bad || n === null) { setProblem(bad ?? ''); return }
    if (await run('return_stock', { p_issue: move.id, p_qty: n, p_note: note },
      `คืน ${itemLabel(item)} ${fmtQty(n)} ${unit}${job ? ` จากงาน ${job.no}` : ''} เข้าสต็อกแล้ว`, setProblem)) onClose()
  }

  return (
    <Dialog title="คืนของเข้าสต็อก" icon={IconReturn} busy={busy} onClose={onClose}>
      <form onSubmit={e => void save(e)} className="mt-4 grid gap-3">
        <Current item={item} />
        <p className="text-muted">
          เบิกไป {fmtQty(-move.qty)} {unit}{job ? ` ให้งาน ${job.no}` : ''} · คืนได้อีก <span className="font-semibold text-ink">{fmtQty(left)} {unit}</span>
          {job ? ' · ยอดที่ใช้กับงานนี้จะลดตาม' : ''}
        </p>
        <Field label={`จำนวนที่คืน (${unit})`} hint={n !== null && n <= left ? `เหลือในระบบหลังคืน ${fmtQty(Math.round((item.on_hand + n) * 100) / 100)} ${unit}` : undefined}>
          {id => numberInput(id, qty, setQty, !whole)}
        </Field>
        <QuickPacks item={item} max={left} onPick={q => setQty(String(q))} />
        <Field label="หมายเหตุ (ไม่บังคับ)" hint="เช่น ใช้ไม่หมด เหลือครึ่งม้วน">{id => <input id={id} value={note} onChange={e => setNote(e.target.value)} maxLength={300} className={fieldClass} />}</Field>
        <Problem text={problem} />
        <Actions busy={busy} label="บันทึกคืนของ" onClose={onClose} />
      </form>
    </Dialog>
  )
}
