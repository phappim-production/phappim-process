import { useMemo, useRef, useState, type ReactNode } from 'react'
import { fieldClass, primaryBtn, secondaryBtn, dangerBtn } from '../../components/Dialog'
import { digitsOnly, numericText } from '../../components/numericInput'
import { IconAlert, IconCheck, IconPlus, IconSearch } from '../../components/icons'
import { Card } from '../../components/ui'
import { rpc } from '../../data/useFactoryData'
import { requestSlot } from '../../data/requestId'
import {
  cleanSpec, emptyItem, emptySpec, FORMATS, hasPatternTask, isMultiPart, isSetProduct, MAX_DEVELOP_ITEMS, MAX_DEVELOP_PARTS, NEW_PRODUCT, nextPart, OUTPUTS,
  PART_NAMES, partTasks, PATTERN_FILE, PROD_KIND_KEYS, PROD_KINDS, PROD_UNITS, PRODUCT_GROUPS, PURPOSES,
  prodKindOf, prodUnitOf, SEAMS, SOURCES, hasWearer, productLabel, sizesFor, splitForSet, WEARERS,
  specProblems, TASK_GROUPS, UNITS, URGENCY, unitFor,
  type DevelopItem, type DevelopOrder, type DevelopPart, type DevelopProduct, type DevelopSpec, type DevelopUrgency,
} from '../../data/develop'
import { PhotoPicker } from './DevelopPhotos'
import { uploadDevelopPhotos } from './useDevelop'
import { DateInput } from '../../components/DateTimeInput'

const chipBase = 'min-h-12 rounded-full border px-4 text-left text-base font-medium disabled:opacity-60'
const chipOn = 'border-brand bg-brand text-white'
const chipOff = 'border-line bg-card text-ink hover:border-brand'

function Chips({ options, selected, onToggle, label, disabled }: {
  options: readonly string[]; selected: readonly string[]; onToggle: (v: string) => void; label: string; disabled?: boolean
}) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-2">
      {options.map(o => (
        <button key={o} type="button" disabled={disabled} aria-pressed={selected.includes(o)} onClick={() => onToggle(o)}
          className={`${chipBase} ${selected.includes(o) ? chipOn : chipOff}`}>{o}</button>
      ))}
    </div>
  )
}

function Field({ label, hint, children, wide }: { label: string; hint?: string; children: ReactNode; wide?: boolean }) {
  return (
    <div className={`grid min-w-0 content-start gap-2 ${wide ? 'sm:col-span-2' : ''}`}>
      <span className="font-semibold">{label}{hint && <span className="font-normal text-muted"> {hint}</span>}</span>
      {children}
    </div>
  )
}

const toggle = (xs: readonly string[], v: string) => (xs.includes(v) ? xs.filter(x => x !== v) : [...xs, v])

function ProdSpecFields({ part, item, products, onChange, disabled }: {
  part: DevelopPart; item: DevelopItem; products: readonly DevelopProduct[]; onChange: (patch: Partial<DevelopPart>) => void; disabled: boolean
}) {
  const kind = prodKindOf(part, item, products), unit = prodUnitOf(part, item, products)
  const kindLabels = PROD_KIND_KEYS.map(k => PROD_KINDS[k].label)
  return (
    <div className="grid gap-3 rounded-xl bg-paper p-3">
      <Chips label="ชนิดสเปก" options={kindLabels} selected={[PROD_KINDS[kind].label]} disabled={disabled}
        onToggle={v => onChange({ prod_kind: PROD_KIND_KEYS.find(k => PROD_KINDS[k].label === v) ?? '' })} />
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-muted">หน่วยวัด</span>
        <Chips label="หน่วยวัด" options={PROD_UNITS} selected={[unit]} disabled={disabled} onToggle={v => onChange({ prod_unit: v })} />
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {PROD_KINDS[kind].fields.map(f => (
          <label key={f.key} className={`grid min-w-0 content-end gap-1 ${f.len ? '' : 'col-span-2 sm:col-span-1'}`}>
            <span className="text-sm font-semibold">{f.label}{f.len && <span className="font-normal text-muted"> ({unit})</span>}</span>
            <input className={fieldClass} value={part.prod[f.key] ?? ''} maxLength={60} disabled={disabled} inputMode={f.len ? 'decimal' : undefined}
              placeholder={f.ph ?? (f.len ? 'เช่น 28' : '')} onChange={e => onChange({ prod: { ...part.prod, [f.key]: e.target.value } })} />
          </label>
        ))}
      </div>
    </div>
  )
}

function PartFields({ part, item, products, onChange, disabled }: {
  part: DevelopPart; item: DevelopItem; products: readonly DevelopProduct[]; onChange: (patch: Partial<DevelopPart>) => void; disabled: boolean
}) {
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <Field label="แบบ / ทรง / ชื่อรุ่น" hint="(ถ้ามี)" wide>
        <input className={fieldClass} value={part.style} maxLength={200} disabled={disabled} placeholder="เช่น โปโลปกเชิ้ต แขนสั้น ทรงผู้หญิง" onChange={e => onChange({ style: e.target.value })} />
      </Field>
      <Field label="งานที่ต้องทำ" hint="(เลือกได้หลายข้อ)" wide>
        {TASK_GROUPS.map(([title, opts]) => (
          <div key={title} className="grid gap-2">
            <span className="text-sm font-bold text-muted">{title}</span>
            <Chips label={`งานที่ต้องทำ: ${title}`} options={opts} selected={part.tasks} disabled={disabled} onToggle={v => onChange({ tasks: toggle(part.tasks, v) })} />
          </div>
        ))}
        <input className={fieldClass} value={part.task_other} maxLength={300} disabled={disabled} placeholder="งานอื่น ที่ไม่มีในปุ่ม พิมพ์ได้เลย" aria-label="งานอื่น" onChange={e => onChange({ task_other: e.target.value })} />
      </Field>
      <Field label="ข้อมูลตั้งต้นที่มี" wide>
        <Chips label="ข้อมูลตั้งต้นที่มี" options={SOURCES} selected={part.sources} disabled={disabled} onToggle={v => onChange({ sources: toggle(part.sources, v) })} />
      </Field>
      {hasPatternTask(part) && (<>
        <Field label="ไซซ์ของต้นแบบ">
          <input className={fieldClass} value={part.base_size} maxLength={40} disabled={disabled} placeholder="เช่น L" onChange={e => onChange({ base_size: e.target.value })} />
        </Field>
        <Field label="ค่าเผื่อเย็บ">
          <Chips label="ค่าเผื่อเย็บ" options={SEAMS} selected={[part.seam]} disabled={disabled} onToggle={v => onChange({ seam: part.seam === v ? '' : v })} />
        </Field>
        <Field label="ไซซ์ที่ต้องทำ" hint="(เลือกได้หลายไซซ์)" wide>
          <Chips label="ไซซ์ที่ต้องทำ" options={sizesFor(item)} selected={part.sizes} disabled={disabled} onToggle={v => onChange({ sizes: toggle(part.sizes, v) })} />
          <input className={fieldClass} value={part.size_other} maxLength={200} disabled={disabled} placeholder="ไซซ์อื่น เช่น 4 ปี, อก 46" aria-label="ไซซ์อื่น" onChange={e => onChange({ size_other: e.target.value })} />
        </Field>
      </>)}
      <Field label="ผ้า / วัสดุ" wide>
        <input className={fieldClass} value={part.material} maxLength={200} disabled={disabled} placeholder="เช่น ผ้าจูติ TC สีกรม" onChange={e => onChange({ material: e.target.value })} />
      </Field>
      <Field label="สเปกงานสำหรับผลิต" hint={`(ช่องที่ไม่รู้ เว้นว่างได้${part.base_size.trim() && hasPatternTask(part) ? ` · ของไซซ์ ${part.base_size.trim()}` : ''})`} wide>
        <ProdSpecFields part={part} item={item} products={products} onChange={onChange} disabled={disabled} />
      </Field>
      <Field label="โจทย์ / รายละเอียด" wide>
        <textarea className={`${fieldClass} min-h-28 py-2`} value={part.detail} maxLength={3000} disabled={disabled} placeholder="อยากได้อะไร ปัญหาเดิมคืออะไร จุดที่ต้องระวัง"
          onChange={e => onChange({ detail: e.target.value })} />
      </Field>
    </div>
  )
}

function PartCard({ part, index, count, item, products, onChange, onRemove, disabled }: {
  part: DevelopPart; index: number; count: number; item: DevelopItem; products: readonly DevelopProduct[]
  onChange: (patch: Partial<DevelopPart>) => void; onRemove: () => void; disabled: boolean
}) {
  const [open, setOpen] = useState(true)
  const title = `ชิ้นที่ ${index + 1}${part.name.trim() ? ` · ${part.name.trim()}` : ''}`
  return (
    <section aria-label={title} className="grid gap-4 rounded-xl border border-line bg-card p-3 sm:p-4">
      <div className="flex flex-wrap items-center gap-2">
        <h4 className="min-w-0 flex-1 text-base font-bold [overflow-wrap:anywhere]">{title}</h4>
        <button type="button" className={`${secondaryBtn} px-4`} aria-expanded={open} onClick={() => setOpen(o => !o)}>{open ? 'ย่อ' : 'แสดง'}</button>
        {count > 1 && <button type="button" className={`${dangerBtn} px-4`} onClick={onRemove} disabled={disabled}>ลบชิ้น</button>}
      </div>
      {open ? (<>
        <Field label="ชื่อชิ้น">
          <Chips label="ชื่อชิ้น" options={PART_NAMES} selected={[part.name.trim()]} disabled={disabled}
            onToggle={v => onChange({ name: part.name.trim() === v ? '' : v, prod_kind: '' })} />
          <input className={fieldClass} value={part.name} maxLength={60} disabled={disabled} placeholder="ชื่ออื่น เช่น หมวกคลุมผม" aria-label="ชื่อชิ้น"
            onChange={e => onChange({ name: e.target.value })} />
        </Field>
        <PartFields part={part} item={item} products={products} onChange={onChange} disabled={disabled} />
      </>) : (
        <p className="text-muted [overflow-wrap:anywhere]">{[part.style.trim(), partTasks(part) || 'ยังไม่เลือกงานที่ต้องทำ'].filter(Boolean).join(' · ')}</p>
      )}
    </section>
  )
}

function ProductPicker({ item, products, onPick, disabled }: {
  item: DevelopItem; products: readonly DevelopProduct[]; onPick: (p: Pick<DevelopItem, 'product' | 'product_code'>) => void; disabled: boolean
}) {
  const [q, setQ] = useState('')
  const [open, setOpen] = useState(!item.product)
  const [newName, setNewName] = useState(item.product && !item.product_code ? item.product : '')
  const known = products.some(p => p.code === item.product_code)
  if (!open && item.product) {
    return (
      <div className="flex flex-wrap items-center gap-2 rounded-xl bg-brand-soft p-2 pl-4">
        <span className="min-w-0 flex-1 font-bold text-brand [overflow-wrap:anywhere]">{item.product}{!known && <span className="font-normal text-muted"> (สินค้าใหม่)</span>}</span>
        <button type="button" className={`${secondaryBtn} px-4`} disabled={disabled} onClick={() => { setOpen(true); setQ('') }}>เปลี่ยนสินค้า</button>
      </div>
    )
  }
  const text = q.trim().toLowerCase()
  const groups = PRODUCT_GROUPS.map(([cat, title]) => [title, products.filter(p => (p.category === cat || (cat === 'other' && !PRODUCT_GROUPS.some(g => g[0] === p.category)))
    && (!text || p.name.toLowerCase().includes(text)))] as const).filter(([, list]) => list.length)
  return (
    <div className="grid gap-2">
      <label className="relative">
        <span className="sr-only">ค้นหาสินค้า</span>
        <IconSearch className="pointer-events-none absolute top-1/2 left-3 size-5 -translate-y-1/2 text-muted" />
        <input type="search" className={`${fieldClass} pl-10`} placeholder="ค้นหาสินค้า เช่น โปโล ถุง หมวก" value={q} onChange={e => setQ(e.target.value)} disabled={disabled} />
      </label>
      <div className="grid max-h-80 gap-3 overflow-y-auto rounded-xl border border-line p-3">
        {groups.length === 0 && <p className="text-muted">ไม่พบ "{q}" · ใช้ "{NEW_PRODUCT}" ด้านล่าง แล้วพิมพ์ชื่อเอง</p>}
        {groups.map(([title, list]) => (
          <div key={title} className="grid gap-2">
            <span className="text-sm font-bold text-muted">{title}</span>
            <div className="flex flex-wrap gap-2">
              {list.map(p => (
                <button key={p.code} type="button" disabled={disabled} aria-pressed={item.product_code === p.code}
                  onClick={() => { onPick({ product: p.name, product_code: p.code }); setOpen(false) }}
                  className={`${chipBase} ${item.product_code === p.code ? chipOn : chipOff}`}>{p.name}</button>
              ))}
            </div>
          </div>
        ))}
        <div className="grid gap-2 border-t border-line pt-3">
          <span className="text-sm font-bold text-muted">{NEW_PRODUCT}</span>
          <div className="flex flex-wrap gap-2">
            <input className={`${fieldClass} min-w-0 flex-1 basis-52`} placeholder="ชื่อสินค้าใหม่ เช่น เป้สะพายหลัง" value={newName} maxLength={120}
              onChange={e => setNewName(e.target.value)} disabled={disabled} />
            <button type="button" className={`${secondaryBtn} px-4`} disabled={disabled || !newName.trim()}
              onClick={() => { onPick({ product: newName.trim(), product_code: null }); setOpen(false) }}>ใช้ชื่อนี้</button>
          </div>
        </div>
      </div>
      {item.product && <button type="button" className={`${secondaryBtn} justify-self-start`} onClick={() => setOpen(false)} disabled={disabled}>ใช้ "{item.product}" ต่อ</button>}
    </div>
  )
}

function ItemCard({ item, index, count, products, onChange, onRemove, onCopy, disabled }: {
  item: DevelopItem; index: number; count: number; products: readonly DevelopProduct[]
  onChange: (patch: Partial<DevelopItem>) => void; onRemove: () => void; onCopy: () => void; disabled: boolean
}) {
  const multi = isMultiPart(item)
  const setPart = (j: number, patch: Partial<DevelopPart>) => onChange({ parts: item.parts.map((p, k) => (k === j ? { ...p, ...patch } : p)) })
  function pick(p: Pick<DevelopItem, 'product' | 'product_code'>) {
    const parts = item.parts.map(pt => ({ ...pt, sizes: [], prod_kind: '' }))
    onChange({ ...p, unit: '', wearer: '', parts: isSetProduct(p.product_code) && !multi ? splitForSet(parts) : parts })
  }
  function split() {
    const garment = hasWearer(item, products)
    onChange({ parts: garment ? splitForSet(item.parts) : [...item.parts, nextPart(item.parts[0])] })
  }
  return (
    <div className="grid gap-4 rounded-2xl border border-line border-l-4 border-l-brand p-4">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="min-w-0 flex-1 text-lg font-bold [overflow-wrap:anywhere]">งานที่ {index + 1}{item.product && ` · ${productLabel(item)}`}</h3>
        <button type="button" className={`${secondaryBtn} px-4`} onClick={onCopy} disabled={disabled || count >= MAX_DEVELOP_ITEMS}>ทำซ้ำ</button>
        {count > 1 && <button type="button" className={`${dangerBtn} px-4`} onClick={onRemove} disabled={disabled}>ลบ</button>}
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="สินค้า" wide>
          <ProductPicker item={item} products={products} disabled={disabled} onPick={pick} />
        </Field>
        {hasWearer(item, products) && (
          <Field label="สำหรับ" wide>
            <Chips label="สำหรับ" options={WEARERS} selected={[item.wearer]} disabled={disabled}
              onToggle={v => {
                const wearer = item.wearer === v ? '' : v
                onChange({ wearer, parts: item.parts.map(p => ({ ...p, sizes: p.sizes.filter(z => sizesFor({ wearer }).includes(z)) })) })
              }} />
          </Field>
        )}
        <Field label={multi ? 'จำนวนตัวอย่างที่ต้องทำ (ทั้งชุด)' : 'จำนวนตัวอย่างที่ต้องทำ'} wide>
          <div className="flex gap-2 sm:max-w-md">
            <input {...numericText} className={`${fieldClass} flex-1`} value={item.qty ?? ''} disabled={disabled} placeholder="ไม่ต้องทำตัวอย่าง เว้นว่าง"
              onChange={e => { const n = Number(digitsOnly(e.target.value)); onChange({ qty: n > 0 ? Math.min(n, 100000) : null }) }} />
            <div className="w-28 shrink-0">
              <select className={fieldClass} aria-label="หน่วย" value={unitFor(item, products)} disabled={disabled} onChange={e => onChange({ unit: e.target.value })}>
                {[...new Set([unitFor(item, products), ...UNITS])].map(u => <option key={u}>{u}</option>)}
              </select>
            </div>
          </div>
        </Field>
      </div>
      {multi ? (
        <div className="grid gap-3">
          <div>
            <h4 className="font-semibold">ชิ้นในชุด</h4>
            <p className="text-muted">แต่ละชิ้นมีสเปกของตัวเอง · พิมพ์รวมในใบเดียว</p>
          </div>
          {item.parts.map((p, j) => (
            <PartCard key={j} part={p} index={j} count={item.parts.length} item={item} products={products} disabled={disabled}
              onChange={patch => setPart(j, patch)} onRemove={() => onChange({ parts: item.parts.filter((_, k) => k !== j) })} />
          ))}
          <button type="button" className={`${secondaryBtn} border-dashed`} disabled={disabled || item.parts.length >= MAX_DEVELOP_PARTS}
            onClick={() => onChange({ parts: [...item.parts, nextPart(item.parts[item.parts.length - 1])] })}>
            <IconPlus className="size-5" />{item.parts.length >= MAX_DEVELOP_PARTS ? `ครบ ${MAX_DEVELOP_PARTS} ชิ้นแล้ว` : 'เพิ่มชิ้น (ไซซ์และผ้าตั้งต้นจากชิ้นก่อน)'}
          </button>
        </div>
      ) : (<>
        <PartFields part={item.parts[0]} item={item} products={products} disabled={disabled} onChange={patch => setPart(0, patch)} />
        <button type="button" className={`${secondaryBtn} justify-self-start border-dashed`} disabled={disabled} onClick={split}>
          <IconPlus className="size-5" />แยกสเปกเป็นหลายชิ้น (เช่น เสื้อ + กางเกง)
        </button>
      </>)}
    </div>
  )
}

export function DevelopForm({ products, base, copyFrom, today, onCancel, onSaved }: {
  products: readonly DevelopProduct[]; base: DevelopOrder | null; copyFrom: DevelopOrder | null; today: string
  onCancel: () => void; onSaved: (id: number, created: boolean) => void
}) {
  const start = base ?? copyFrom
  const [urgency, setUrgency] = useState<DevelopUrgency>(start?.urgency ?? 'normal')
  const [due, setDue] = useState(base?.due_date ?? '')
  const [spec, setSpec] = useState<DevelopSpec>(() => (start ? structuredClone(start.spec) : emptySpec()))
  const nextKey = useRef(spec.items.length)
  const [keys, setKeys] = useState(() => spec.items.map((_, i) => i))
  const [kept, setKept] = useState<string[]>(start?.photos ?? [])
  const [files, setFiles] = useState<File[]>([])
  const [busy, setBusy] = useState(false)
  const [tried, setTried] = useState(false)
  const [failed, setFailed] = useState('')
  const slot = useRef(requestSlot())
  const top = useRef<HTMLDivElement>(null)
  const set = (patch: Partial<DevelopSpec>) => setSpec(s => ({ ...s, ...patch }))
  const setItem = (i: number, patch: Partial<DevelopItem>) => setSpec(s => ({ ...s, items: s.items.map((it, j) => (j === i ? { ...it, ...patch } : it)) }))
  const live = useMemo(() => specProblems(spec, due || null, today, !base || (due || null) !== base.due_date), [spec, due, today, base])
  const problems = tried ? live : []

  async function save() {
    setFailed('')
    setTried(true)
    if (live.length) { top.current?.scrollIntoView({ block: 'start' }); return }
    setBusy(true)
    try {
      const up = files.length ? await uploadDevelopPhotos(files, 'รูปอ้างอิง') : { ok: true as const, paths: [] }
      if (!up.ok) { setFailed(up.reason); return }
      const clean = cleanSpec(spec, products)
      const photos = [...kept, ...up.paths]
      const args = { p_id: base?.id ?? null, p_urgency: urgency, p_due: due || null, p_spec: clean, p_photos: photos }
      const r = await rpc<number>('save_develop_order', { ...args, p_request: base ? null : slot.current.idFor(JSON.stringify(args)) })
      if (!r.ok) { setFailed(r.reason); return }
      slot.current.clear()
      onSaved(Number(r.data), !base)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div ref={top} data-unsaved className="mx-auto grid w-full max-w-3xl scroll-mt-4 gap-4 p-4 sm:p-6">
      <div>
        <h1 className="text-xl font-bold text-ink sm:text-2xl">{base ? `แก้ใบสั่งงาน ${base.doc_no}` : 'สั่งงาน R&D ใหม่'}</h1>
        <p className="text-muted">ใช้ภายใน ส่งให้ฝ่ายผลิตทำงาน R&amp;D · ไม่ส่งลูกค้า · ช่องที่ไม่รู้ เว้นว่างได้{copyFrom && ` · ตั้งต้นจากใบ ${copyFrom.doc_no}`}</p>
      </div>
      {problems.length > 0 && (
        <div role="alert" className="grid gap-1 rounded-xl bg-danger-soft px-4 py-3 font-medium text-danger">
          <span className="flex items-center gap-2"><IconAlert className="size-5 shrink-0" />ยังบันทึกไม่ได้ ต้องแก้ {problems.length} ข้อ</span>
          <ul className="list-disc pl-8">{problems.map(p => <li key={p}>{p}</li>)}</ul>
        </div>
      )}

      <Card className="grid gap-4 p-4 sm:p-5">
        <h2 className="text-lg font-bold">ข้อมูลใบสั่งงาน</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="ความเร่งด่วน">
            <div role="group" aria-label="ความเร่งด่วน" className="flex flex-wrap gap-2">
              {(Object.keys(URGENCY) as DevelopUrgency[]).map(u => (
                <button key={u} type="button" disabled={busy} aria-pressed={urgency === u} onClick={() => setUrgency(u)}
                  className={`${chipBase} ${urgency === u ? (u === 'very_urgent' ? 'border-danger bg-danger text-white' : u === 'urgent' ? 'border-warn bg-warn text-white' : chipOn) : chipOff}`}>{URGENCY[u].label}</button>
              ))}
            </div>
          </Field>
          <Field label="ต้องการภายใน" hint="(ถ้ามี)">
            <DateInput label="ต้องการภายใน" value={due} min={today} disabled={busy} onChange={setDue} />
          </Field>
          <Field label="ทำเพื่อ" hint="(เลือกได้หลายข้อ)" wide>
            <Chips label="ทำเพื่อ" options={PURPOSES} selected={spec.purpose} disabled={busy} onToggle={v => set({ purpose: toggle(spec.purpose, v) })} />
            <input className={fieldClass} value={spec.purpose_other} maxLength={200} disabled={busy} placeholder="อื่นๆ พิมพ์ได้เลย" aria-label="ทำเพื่อ อื่นๆ" onChange={e => set({ purpose_other: e.target.value })} />
          </Field>
          <Field label="อ้างอิง" hint="(ลูกค้า / เลขที่ใบงาน ถ้ามี)" wide>
            <input className={fieldClass} value={spec.ref} maxLength={200} disabled={busy} placeholder="เช่น เตรียมเสนอลูกค้า · งาน PP-0123" onChange={e => set({ ref: e.target.value })} />
          </Field>
        </div>
      </Card>

      <Card className="grid gap-4 p-4 sm:p-5">
        <div>
          <h2 className="text-lg font-bold">รายการงาน</h2>
          <p className="text-muted">1 ใบใส่ได้หลายงาน · ต่างสินค้ากันได้</p>
        </div>
        {spec.items.map((it, i) => (
          <ItemCard key={keys[i] ?? `x${i}`} item={it} index={i} count={spec.items.length} products={products} disabled={busy}
            onChange={patch => setItem(i, patch)}
            onRemove={() => { set({ items: spec.items.filter((_, j) => j !== i) }); setKeys(k => k.filter((_, j) => j !== i)) }}
            onCopy={() => { set({ items: [...spec.items.slice(0, i + 1), structuredClone(it), ...spec.items.slice(i + 1)] }); setKeys(k => [...k.slice(0, i + 1), nextKey.current++, ...k.slice(i + 1)]) }} />
        ))}
        <button type="button" className={`${secondaryBtn} border-dashed`} disabled={busy || spec.items.length >= MAX_DEVELOP_ITEMS}
          onClick={() => { set({ items: [...spec.items, emptyItem()] }); setKeys(k => [...k, nextKey.current++]) }}>
          <IconPlus className="size-5" />{spec.items.length >= MAX_DEVELOP_ITEMS ? `ครบ ${MAX_DEVELOP_ITEMS} งานแล้ว · แยกเป็นใบใหม่` : 'เพิ่มงาน'}
        </button>
      </Card>

      <Card className="grid gap-4 p-4 sm:p-5">
        <h2 className="text-lg font-bold">รูปอ้างอิง</h2>
        <p className="-mt-2 text-muted">รูปต้นแบบ สเก็ตช์ ตารางไซซ์ · ไม่เกิน 12 รูป</p>
        <PhotoPicker kept={kept} files={files} onKept={setKept} onFiles={setFiles} disabled={busy} label="รูปอ้างอิง" />
      </Card>

      <Card className="grid gap-4 p-4 sm:p-5">
        <h2 className="text-lg font-bold">สิ่งที่ต้องส่งคืน</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="ส่งคืน" hint="(เลือกได้หลายข้อ)" wide>
            <Chips label="ส่งคืน" options={OUTPUTS} selected={spec.outputs} disabled={busy} onToggle={v => set({ outputs: toggle(spec.outputs, v) })} />
          </Field>
          {spec.outputs.includes(PATTERN_FILE) && (
            <Field label="ชนิดไฟล์แพทเทิร์น" wide>
              <Chips label="ชนิดไฟล์แพทเทิร์น" options={FORMATS} selected={spec.formats} disabled={busy} onToggle={v => set({ formats: toggle(spec.formats, v) })} />
            </Field>
          )}
          <Field label="เก็บไฟล์ / ผลงานไว้ที่" wide>
            <input className={fieldClass} value={spec.files_at} maxLength={300} disabled={busy} placeholder="เช่น ไดรฟ์ Develop / โฟลเดอร์ 2569" onChange={e => set({ files_at: e.target.value })} />
          </Field>
          <Field label="หมายเหตุ" wide>
            <textarea className={`${fieldClass} min-h-24 py-2`} value={spec.notes} maxLength={3000} disabled={busy} onChange={e => set({ notes: e.target.value })} />
          </Field>
        </div>
      </Card>

      {failed && <p role="alert" className="flex items-center gap-2 rounded-xl bg-danger-soft px-3 py-2 font-medium text-danger"><IconAlert className="size-5 shrink-0" />{failed}</p>}
      <div className="sticky bottom-0 grid grid-cols-2 gap-2 border-t border-line bg-paper/95 py-3 sm:flex sm:justify-end">
        <button type="button" className={secondaryBtn} onClick={onCancel} disabled={busy}>ยกเลิก</button>
        <button type="button" className={primaryBtn} onClick={() => void save()} disabled={busy}>
          <IconCheck className="size-5" />{busy ? 'กำลังบันทึก…' : base ? 'บันทึกการแก้' : 'สั่งงาน'}
        </button>
      </div>
    </div>
  )
}
