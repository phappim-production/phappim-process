import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { OUTSOURCEABLE, ROUTES, STATION_NAME, type Job } from '../proto/model'
import { MAX_MATERIAL_NAME, MAX_MATERIAL_PHOTOS, addProblem, cleanName, arrival, isFilmItem, fromBangkokInput, materialsOutlook, releaseBlocker, stockNeeds, toBangkokInput, toLine, withoutItem, type Arrival, type MaterialItem, type MaterialPhoto, type StockNeed } from '../data/materialsCheck'
import { yearOutOfRange } from '../proto/format'
import { mockupProblem, mockupThumbUrl, shrinkImage, signMockups, uploadMockup } from '../data/mockups'
import { leadTimeFor } from '../proto/leadTime'
import { fieldClass, okBtn, primaryBtn, secondaryBtn } from '../components/Dialog'
import { IconCamera, IconCheck, IconClock, IconIssue, IconPackage, IconPlus, IconX } from '../components/icons'
import { Tr } from '../i18n/Tr'
import { MaterialStockRow, StockPickFields } from './stock/MaterialStock'
import { amountText, fabricSuggestions, itemLabel, parseQty, pickProblem, stockChoices, type SpecFabric, type StockItem } from '../data/stock'
import { useT, type Word } from '../i18n/lang'
import { DateTimeInput } from '../components/DateTimeInput'

type Act = (name: string, args: Record<string, unknown>, ok: Word | string, withJob?: boolean) => Promise<boolean>

export function MaterialsCheck({ job, items, photos, stock, issued, checkOn, fabric = null, admin, busy, now, act }: {
  job: Job; items: MaterialItem[]; photos: MaterialPhoto[]; stock: StockItem[]; issued: ReadonlyMap<number, number>; checkOn: boolean; fabric?: SpecFabric | null
  admin: boolean; busy: boolean; now: Date; act: Act
}) {
  const urls = usePhotoUrls(photos)
  const [opened, setOpened] = useState(false)
  const released = job.phase !== 'materials'
  const done = items.filter(m => m.checked_at).length
  const outlook = materialsOutlook(items.map(toLine), now)
  const blocker = releaseBlocker(items, stock, issued, checkOn)
  const needs = stockNeeds(items, stock, issued)
  if (released && !items.length) {
    if (!admin) return null
    if (!opened) return <button type="button" className={`${secondaryBtn} justify-self-start`} onClick={() => setOpened(true)}><IconPlus className="size-5" />เพิ่มรายการของที่สั่ง</button>
  }
  return (
    <section className={`grid gap-3 rounded-2xl border bg-card p-4 shadow-card ${released && !outlook.late.length ? 'border-line' : released ? 'border-danger/40' : 'border-warn/40'}`}>
      <div className="grid gap-1">
        {released ? (<>
          <h3 className="flex items-center gap-2 font-semibold"><IconPackage className="size-5 text-brand" /><Tr inline th="ของที่สั่ง · ได้รับแล้ว {done}/{n} รายการ" vars={{ done, n: items.length }} /></h3>
          <p className="text-muted"><Tr th="ทุกสถานีเห็นรายการนี้ · ของมาถึงแล้วติ๊ก หรือเลื่อนวันที่ถ้าของจะมาช้า" /></p>
        </>) : (<>
          <h3 className="flex items-center gap-2 font-semibold"><IconClock className="size-5 text-warn" /><Tr inline th="รอผลิต · เช็ควัตถุดิบ" /></h3>
          <p className="text-muted">
            <Tr th="งานยังไม่เข้าคิวสถานี · ใส่รายการวัตถุดิบพร้อมวันที่ของจะมา แล้วกดปล่อยเข้าไลน์ได้เลย ไม่ต้องรอของครบ" />
          </p>
          {admin && OUTSOURCEABLE.includes(ROUTES[job.route].stations[0]) && <p className="text-sm text-muted">ส่งออกบริษัทภายนอก (บริษัทจัดหาวัตถุดิบเอง) ไม่ต้องเช็ค และไม่ตัดสต็อก · กด "ส่งออกบริษัทภายนอก" ด้านบน</p>}
          <p className="font-medium"><Tr th="ติ๊กแล้ว {done}/{n} รายการ · รูป {m} รูป" vars={{ done, n: items.length, m: photos.length }} /></p>
        </>)}
        {outlook.unset > 0 && (
          <p className="rounded-xl bg-warn-soft px-3 py-2 font-medium text-warn"><Tr th={'ยังไม่ใส่วันคาดว่าได้รับ {n} รายการ · กด "ใส่วันที่คาดว่าได้รับ" ใต้รายการ'} vars={{ n: outlook.unset }} /></p>
        )}
        {outlook.late.length > 0 && (
          <p role="alert" className="rounded-xl bg-danger-soft px-3 py-2 font-semibold text-danger">
            <Tr th="วัตถุดิบเลยกำหนดรับ {n} รายการ: {names} · ตามของ แล้วติ๊กเมื่อได้รับ หรือเลื่อนวันที่" vars={{ n: outlook.late.length, names: outlook.late.map(l => l.name).join(', ') }} />
          </p>
        )}
      </div>
      <Checklist items={items} stock={released ? [] : stock} issued={issued} fabric={fabric} admin={admin} released={released} busy={busy} now={now} act={act} />
      {(!released || photos.length > 0) && <Photos job={job} photos={photos} urls={urls} admin={admin && !released} busy={busy} act={act} />}
      {admin && !released && <Release key={blocker ?? 'ready'} job={job} items={items} blocker={blocker} needs={needs} busy={busy} now={now} act={act} />}
    </section>
  )
}

const ARRIVAL_STYLE: Record<Arrival, string> = {
  received: 'text-ok', late: 'font-semibold text-danger', today: 'font-semibold text-warn', later: 'text-muted', unset: 'font-medium text-warn',
}

function ArrivalNote({ item, now }: { item: MaterialItem; now: Date }) {
  const line = toLine(item)
  const state = arrival(line, now)
  const at = { at: line.eta ? { at: line.eta, time: true } : '' }
  return (
    <span className={`text-sm ${ARRIVAL_STYLE[state]}`}>
      {state === 'received' && item.checked_at && <Tr inline th="ได้รับแล้ว {at} น." vars={{ at: { at: new Date(item.checked_at), time: true } }} />}
      {state === 'late' && <Tr inline th="เลยกำหนดรับ {at} น." vars={at} />}
      {state === 'today' && <Tr inline th="ถึงวันนี้ {at} น." vars={at} />}
      {state === 'later' && <Tr inline th="คาดว่าได้รับ {at} น." vars={at} />}
      {state === 'unset' && <Tr inline th="ยังไม่ใส่วันคาดว่าได้รับ" />}
    </span>
  )
}

function EtaEditor({ item, busy, act, onDone }: { item: MaterialItem; busy: boolean; act: Act; onDone: () => void }) {
  const [value, setValue] = useState(item.eta ? toBangkokInput(new Date(item.eta)) : '')
  const [problem, setProblem] = useState('')
  const inputId = useId()
  async function save(e: FormEvent) {
    e.preventDefault()
    const eta = fromBangkokInput(value)
    if (!eta) { setProblem(`เลือกวันเวลาที่คาดว่าจะได้รับ "${item.name}"`); return }
    if (yearOutOfRange(value)) { setProblem('ปีไม่ถูกต้อง · ระบบใช้ปี ค.ศ. (พ.ศ. 2569 = ค.ศ. 2026) เลือกจากปฏิทินใหม่'); return }
    if (await act('set_material_eta', { p_material_id: item.id, p_eta: eta.toISOString() }, `บันทึกวันที่คาดว่าได้รับ "${item.name}" แล้ว`, false)) onDone()
  }
  return (
    <form onSubmit={e => void save(e)} data-unsaved className="grid gap-2 rounded-xl bg-paper p-2">
      <label htmlFor={inputId} className="text-sm font-medium">วันเวลาที่คาดว่าจะได้รับ "{item.name}" (เวลาไทย)</label>
      <DateTimeInput id={inputId} label="วันเวลาที่คาดว่าจะได้รับ" value={value} onChange={v => { setValue(v); setProblem('') }} />
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={busy || !value} className={primaryBtn}>บันทึกวันที่</button>
        <button type="button" disabled={busy} className={secondaryBtn} onClick={onDone}>ยกเลิก</button>
      </div>
      {problem && <p role="alert" className="text-danger">{problem}</p>}
    </form>
  )
}

function Checklist({ items, stock, issued, fabric, admin, released, busy, now, act }: {
  items: MaterialItem[]; stock: StockItem[]; issued: ReadonlyMap<number, number>; fabric: SpecFabric | null; admin: boolean; released: boolean; busy: boolean; now: Date; act: Act
}) {
  const [typed, setTyped] = useState('')
  const [eta, setEta] = useState('')
  const [problem, setProblem] = useState('')
  const [editing, setEditing] = useState<number | null>(null)
  const canPick = stockChoices(stock).length > 0
  const [fromStock, setFromStock] = useState(true)
  const picking = canPick && fromStock
  // ของในสต็อกส่วนใหญ่อยู่ในโรงงานแล้ว จึงติ๊ก "มีของแล้ว" ไว้ก่อน · ของพิมพ์เองตั้งต้นยังไม่มี
  const [haveStock, setHaveStock] = useState(true)
  const [haveTyped, setHaveTyped] = useState(false)
  const have = picking ? haveStock : haveTyped
  const setHave = picking ? setHaveStock : setHaveTyped
  const [pick, setPick] = useState<number | null>(null)
  const [pickQty, setPickQty] = useState('')
  const inputId = useId()
  const etaId = useId()
  const [saved, setSaved] = useState<{ from: string; names: string[] } | null>(null)
  const suggest = fabricSuggestions(fabric, stock, new Set(items.flatMap(m => m.stock_item_id ? [m.stock_item_id] : [])))
  // busy จากหน้าแม่ยังไม่ทันเปลี่ยนตอนกด Enter รัว จึงกันด้วย ref ในตัวเอง
  const adding = useRef(false)
  const loaded = items.map(m => m.name)
  const loadedKey = loaded.join('\n')
  // บันทึกแล้วแต่รายการยังโหลดไม่ทัน → แก้ครั้งถัดไปต้องอิงรายการที่เพิ่งบันทึก ไม่งั้นฐานข้อมูลเข้าใจว่าเครื่องอื่นแก้
  const names = saved && saved.from === loadedKey ? saved.names : loaded

  async function remove(name: string) {
    const next = withoutItem(names, name)
    if (await act('set_job_materials', { p_items: next, p_base: names }, `ลบ "${name}" ออกจากรายการแล้ว`)) setSaved({ from: loadedKey, names: next })
  }

  async function add(e: FormEvent) {
    e.preventDefault()
    if (busy || adding.current) return
    if (picking) { await addFromStock(); return }
    const bad = addProblem(names, typed, have ? '' : eta, have)
    if (bad) { setProblem(bad); return }
    setProblem('')
    const name = cleanName(typed)
    const when = have ? null : fromBangkokInput(eta)
    adding.current = true
    try {
      if (await act('add_job_material', { p_name: name, p_eta: when?.toISOString() ?? null, p_have: have }, have ? `เพิ่ม "${name}" (มีของแล้ว) แล้ว` : `เพิ่ม "${name}" แล้ว`)) {
        setSaved({ from: loadedKey, names: [...names, name] })
        setTyped(''); setEta(''); setHaveTyped(false)
      }
    } finally {
      adding.current = false
    }
  }

  async function addFromStock() {
    const item = stock.find(s => s.id === pick)
    const bad = pickProblem(item, pickQty) ?? (item ? addProblem(names, itemLabel(item), have ? '' : eta, have) : null)
    if (bad || !item) { setProblem(bad ?? 'เลือกของจากสต็อกก่อน'); return }
    if (items.some(m => m.stock_item_id === item.id)) { setProblem(`มี "${itemLabel(item)}" ในรายการแล้ว · แก้จำนวนที่รายการเดิม`); return }
    setProblem('')
    const qty = parseQty(pickQty) ?? 0
    const when = have ? null : fromBangkokInput(eta)
    adding.current = true
    try {
      if (await act('add_stock_material', { p_item: item.id, p_qty: qty, p_eta: when?.toISOString() ?? null, p_have: have },
        `เพิ่ม "${itemLabel(item)}" ${amountText(item, qty)} แล้ว · ตัดสต็อกตอนปล่อยเข้าไลน์`)) {
        setSaved({ from: loadedKey, names: [...names, itemLabel(item).slice(0, MAX_MATERIAL_NAME)] })
        setPick(null); setPickQty(''); setEta(''); setHaveStock(true)
      }
    } finally {
      adding.current = false
    }
  }

  return (
    <div className="grid gap-2">
      {items.length === 0 && (
        <p className="rounded-xl bg-warn-soft px-3 py-2 font-medium text-warn">
          <Tr th={admin ? 'ยังไม่มีรายการ · เพิ่มวัตถุดิบที่ต้องเช็คของงานนี้ทีละรายการ พร้อมวันเวลาที่คาดว่าจะได้รับ' : 'แอดมินยังไม่ได้ใส่รายการวัตถุดิบ'} />
        </p>
      )}
      {items.length > 0 && (
        <ul className="grid gap-2">
          {items.map(m => {
            const checked = !!m.checked_at
            // ได้รับฟิล์มแล้วหลังปล่อย = รีดฟิล์มเริ่มได้แล้ว ฐานข้อมูลไม่ให้ยกเลิก
            const locked = released && checked && isFilmItem(m)
            const removable = admin && !isFilmItem(m) && !(released && m.stock_item_id && (issued.get(m.stock_item_id) ?? 0) > 0)
            return (
              <li key={m.id} className="grid gap-1">
                <div className="flex items-center gap-2">
                  {admin && !locked ? (
                    <button type="button" role="checkbox" aria-checked={checked} disabled={busy}
                      onClick={() => void act('check_material', { p_material_id: m.id, p_checked: !checked }, checked ? `ยกเลิกติ๊ก "${m.name}" แล้ว${m.eta ? '' : ' · กด "เลื่อนวันที่คาดว่าได้รับ" ใส่วันที่ของจะมา'}` : `ติ๊ก "${m.name}" แล้ว (ได้รับของแล้ว)`, false)}
                      className={`flex min-h-12 min-w-0 flex-1 items-center gap-3 rounded-xl border px-3 py-2 text-left disabled:opacity-60 ${checked ? 'border-ok/40 bg-ok-soft' : 'border-line bg-card hover:bg-brand-soft'}`}>
                      <span aria-hidden className={`grid size-7 shrink-0 place-items-center rounded-md border-2 ${checked ? 'border-ok bg-ok text-white' : 'border-line'}`}>
                        {checked && <IconCheck className="size-5" />}
                      </span>
                      <span className="grid min-w-0 flex-1">
                        <span className="break-words">{m.name}</span>
                        <ArrivalNote item={m} now={now} />
                      </span>
                    </button>
                  ) : (
                    <p className="flex min-h-12 min-w-0 flex-1 items-center gap-3 rounded-xl border border-line px-3 py-2">
                      {checked ? <IconCheck className="size-5 shrink-0 text-ok" /> : <IconClock className="size-5 shrink-0 text-warn" />}
                      <span className="grid min-w-0 flex-1">
                        <span className="break-words">{m.name}</span>
                        <ArrivalNote item={m} now={now} />
                      </span>
                    </p>
                  )}
                  {removable && (
                    <button type="button" disabled={busy} aria-label={`ลบ "${m.name}" ออกจากรายการ`}
                      onClick={() => void remove(m.name)}
                      className="grid size-12 shrink-0 place-items-center rounded-xl border border-line text-danger hover:bg-danger-soft disabled:opacity-60">
                      <IconX className="size-5" />
                    </button>
                  )}
                </div>
                {admin && isFilmItem(m) && !locked && (
                  <p className="text-sm text-muted">{released ? 'ติ๊กเมื่อได้รับของ = บันทึกได้รับฟิล์ม รีดฟิล์มเริ่มได้ · รายการนี้ลบไม่ได้' : 'ติ๊กเมื่อได้รับของ · ปล่อยเข้าไลน์แล้วรีดฟิล์มเริ่มได้เลย ไม่ต้องกดได้รับซ้ำ · รายการนี้ลบไม่ได้'}</p>
                )}
                {admin && !checked && editing !== m.id && (
                  <button type="button" disabled={busy} className={`${secondaryBtn} justify-self-start`} onClick={() => setEditing(m.id)}>
                    <IconClock className="size-5" />{m.eta ? 'เลื่อนวันที่คาดว่าได้รับ' : 'ใส่วันที่คาดว่าได้รับ'}
                  </button>
                )}
                {admin && !checked && editing === m.id && <EtaEditor item={m} busy={busy} act={act} onDone={() => setEditing(null)} />}
                {!released && <MaterialStockRow materialId={m.id} name={m.name} itemId={m.stock_item_id ?? null} qty={m.stock_qty ?? null} stock={stock} issued={issued} admin={admin} busy={busy} act={act} />}
              </li>
            )
          })}
        </ul>
      )}
      {admin && (
        <form onSubmit={e => void add(e)} className="grid gap-2 rounded-xl border border-line p-3">
          <p className="font-medium">{released ? 'เพิ่มรายการของที่สั่ง' : 'เพิ่มรายการวัตถุดิบ'}</p>
          {canPick && fabric && suggest.length > 0 && (
            <div className="grid gap-2 rounded-xl bg-brand-soft p-3">
              <p className="font-medium text-brand">ใบยืนยันใช้ {itemLabel({ name: fabric.name, variant: fabric.color })} · มีในสต็อก</p>
              {suggest.map(s => (
                <button key={s.id} type="button" disabled={busy} aria-pressed={picking && pick === s.id}
                  onClick={() => { setFromStock(true); setPick(s.id); setProblem('') }}
                  className={`${secondaryBtn} justify-self-start text-left`}>
                  <IconIssue className="size-5 shrink-0" />ตัดจากสต็อก: {itemLabel(s)} (เหลือ {amountText(s, s.on_hand)})
                </button>
              ))}
              <p className="text-sm text-muted">กดแล้วใส่จำนวนหลาที่งานนี้ใช้ · ระบบตัดสต็อกตอนปล่อยเข้าไลน์</p>
            </div>
          )}
          {canPick && (
            <div role="group" aria-label="ที่มาของวัตถุดิบ" className="grid grid-cols-2 gap-2">
              {([[true, 'เลือกจากสต็อก'], [false, 'พิมพ์ชื่อเอง']] as const).map(([value, label]) => (
                <button key={label} type="button" aria-pressed={fromStock === value}
                  onClick={() => { setFromStock(value); setProblem('') }}
                  className={`min-h-12 whitespace-nowrap rounded-xl border px-2 font-semibold ${fromStock === value ? 'border-brand bg-brand-soft text-brand' : 'border-line bg-card text-muted hover:bg-brand-soft'}`}>
                  {label}
                </button>
              ))}
            </div>
          )}
          {picking ? (
            <StockPickFields stock={stock} itemId={pick} qtyText={pickQty} issued={issued}
              onItem={id => { setPick(id); setProblem('') }} onQty={t => { setPickQty(t); setProblem('') }} />
          ) : (<>
            <label htmlFor={inputId} className="font-medium">{canPick ? 'ชื่อวัตถุดิบ (ของที่ไม่มีในสต็อก เช่น ผ้าที่ลูกค้าส่งมา)' : 'ชื่อวัตถุดิบ'}</label>
            <input id={inputId} value={typed} maxLength={MAX_MATERIAL_NAME} onChange={e => { setTyped(e.target.value); setProblem('') }}
              placeholder="เช่น ผ้าคอตตอน 32 สีขาว 150 หลา" className={fieldClass} enterKeyHint="next" />
          </>)}
          <label htmlFor={etaId} className={`font-medium ${have ? 'text-muted' : ''}`}>วันเวลาที่คาดว่าจะได้รับ (เวลาไทย)</label>
          <DateTimeInput id={etaId} label="วันเวลาที่คาดว่าจะได้รับ" value={have ? '' : eta} disabled={have} onChange={v => { setEta(v); setProblem('') }} />
          <label className="flex min-h-12 items-center gap-3 font-medium">
            <input type="checkbox" checked={have} onChange={e => { setHave(e.target.checked); setProblem('') }} className="size-6 accent-ok" />
            มีของแล้ว (ติ๊กว่าได้รับเลย ไม่ต้องใส่วันที่)
          </label>
          <button type="submit" disabled={busy} className={secondaryBtn}>เพิ่ม</button>
          {problem && <p role="alert" className="text-danger">{problem}</p>}
        </form>
      )}
    </div>
  )
}

function usePhotoUrls(photos: MaterialPhoto[]) {
  const [urls, setUrls] = useState<ReadonlyMap<string, string>>(new Map())
  const key = photos.map(p => p.path).join('|')
  useEffect(() => {
    let alive = true
    const paths = key ? key.split('|') : []
    if (paths.length) void signMockups(paths).then(u => { if (alive) setUrls(u) })
    return () => { alive = false }
  }, [key])
  return urls
}

function Photos({ job, photos, urls, admin, busy, act }: {
  job: Job; photos: MaterialPhoto[]; urls: ReadonlyMap<string, string>; admin: boolean; busy: boolean; act: Act
}) {
  const [uploading, setUploading] = useState(false)
  const [problem, setProblem] = useState('')
  const inputId = useId()
  const t = useT()
  const room = MAX_MATERIAL_PHOTOS - photos.length

  async function upload(files: File[]) {
    setProblem('')
    const picked = files.slice(0, Math.max(0, room))
    if (!picked.length) { setProblem(`รูปวัตถุดิบไม่เกิน ${MAX_MATERIAL_PHOTOS} รูปต่องาน · ลบรูปที่ซ้ำออกก่อน`); return }
    setUploading(true)
    const paths: string[] = []
    for (const [i, file] of picked.entries()) {
      const bad = mockupProblem(file)
      if (bad) { setUploading(false); setProblem(`รูปที่ ${i + 1}: ${bad}`); return }
      const up = await uploadMockup(job.no, await shrinkImage(file))
      if (!up.ok) { setUploading(false); setProblem(`รูปที่ ${i + 1}: ${up.reason}`); return }
      paths.push(up.path)
    }
    setUploading(false)
    await act('add_material_photos', { p_paths: paths },
      files.length > picked.length ? `เพิ่มรูปวัตถุดิบ ${paths.length} รูป · ไม่ได้ใส่อีก ${files.length - picked.length} รูปที่เกิน ${MAX_MATERIAL_PHOTOS} รูป` : `เพิ่มรูปวัตถุดิบ ${paths.length} รูปแล้ว`)
  }

  return (
    <div className="grid gap-2">
      <h4 className="font-semibold"><Tr inline th="รูปวัตถุดิบ (ไม่บังคับ)" /></h4>
      {photos.length === 0 && !admin && <p className="text-muted"><Tr th="ยังไม่มีรูปวัตถุดิบ" /></p>}
      {photos.length > 0 && (
        <ul className="flex flex-wrap gap-5 pt-2">
          {photos.map((p, i) => {
            const url = urls.get(p.path)
            return (
              <li key={p.id} className="relative">
                {url
                  ? <a href={url} target="_blank" rel="noreferrer"><img src={mockupThumbUrl(url)} alt={t('รูปที่ {n}', { n: i + 1 })} className="size-24 rounded-lg border border-line object-cover" /></a>
                  : <span className="grid size-24 place-items-center rounded-lg border border-line bg-paper text-sm text-muted"><Tr th="รูปที่ {n}" vars={{ n: i + 1 }} /></span>}
                {admin && (
                  <button type="button" disabled={busy || uploading} aria-label={`ลบรูปที่ ${i + 1}`}
                    onClick={() => void act('remove_material_photo', { p_id: p.id }, `ลบรูปที่ ${i + 1} แล้ว`, false)}
                    className="absolute -top-4 -right-4 grid size-12 place-items-center text-danger disabled:opacity-60">
                    <span className="grid size-8 place-items-center rounded-full border border-line bg-card"><IconX className="size-4" /></span>
                  </button>
                )}
              </li>
            )
          })}
        </ul>
      )}
      {admin && (<>
        {/* ไม่ใส่ capture: มือถือให้เลือกถ่ายใหม่หรือเลือกจากคลังรูปได้ */}
        <input id={inputId} type="file" accept="image/jpeg,image/png,image/webp" multiple className="sr-only" disabled={busy || uploading || room <= 0}
          onChange={e => { const picked = [...(e.target.files ?? [])]; e.target.value = ''; if (picked.length) void upload(picked) }} />
        <label htmlFor={inputId} aria-disabled={busy || uploading || room <= 0}
          className={`${secondaryBtn} ${busy || uploading || room <= 0 ? 'pointer-events-none opacity-60' : 'cursor-pointer'}`}>
          <IconCamera className="size-5 shrink-0" />
          {uploading ? 'กำลังอัปโหลดรูป…' : room <= 0 ? `ครบ ${MAX_MATERIAL_PHOTOS} รูปแล้ว` : photos.length ? 'ถ่าย / เลือกรูปเพิ่ม' : 'ถ่าย / เลือกรูปวัตถุดิบ'}
        </label>
        {problem && <p role="alert" className="rounded-xl bg-danger-soft px-3 py-2 font-medium text-danger">{problem}</p>}
      </>)}
    </div>
  )
}

function Release({ job, items, blocker, needs, busy, now, act }: { job: Job; items: readonly MaterialItem[]; blocker: string | null; needs: readonly StockNeed[]; busy: boolean; now: Date; act: Act }) {
  const [confirm, setConfirm] = useState(false)
  const first = STATION_NAME[ROUTES[job.route].stations[0]]
  const where = job.needsSample === false ? `เข้าคิวสถานี${first}` : 'ไปขึ้นตัวอย่างที่สถานีแรก'
  const lead = leadTimeFor(now, job.qty)
  const reasonId = useId()
  const pending = items.filter(m => !m.checked_at).map(m => m.name)

  if (blocker) {
    return (
      <div className="grid gap-1">
        <button type="button" disabled aria-describedby={reasonId} className={okBtn}>ปล่อยเข้าไลน์การผลิต</button>
        <p id={reasonId} className="text-warn">{blocker}</p>
      </div>
    )
  }
  if (!confirm) return <button type="button" disabled={busy} className={okBtn} onClick={() => setConfirm(true)}><IconCheck className="size-5" />ปล่อยเข้าไลน์การผลิต</button>
  return (
    <div className="grid gap-2 rounded-xl bg-ok-soft p-3">
      <p className="font-medium">ปล่อย {job.no} เข้าไลน์การผลิต: {where}</p>
      <p className="text-muted">งานต่อท้ายคิว · เวลาผลิต {lead.days} วันทำงานเริ่มนับวันนี้</p>
      {pending.length > 0 && <p className="font-medium text-warn">ของยังไม่ได้รับ {pending.length} รายการ: {pending.join(', ')}</p>}
      <p className="text-sm text-muted">ทุกสถานีเห็นรายการของที่สั่งพร้อมวันที่ของจะมา · ปล่อยแล้วแอดมินและฝ่ายผลิตยังติ๊กของที่มาถึง เลื่อนวันที่ และเพิ่มรายการได้ · รูปวัตถุดิบเพิ่มไม่ได้แล้ว</p>
      {needs.length > 0 && (
        <div className="grid gap-1">
          <p className="font-medium">ตัดสต็อกให้งานนี้ทันที:</p>
          <ul className="grid gap-0.5 pl-1">
            {needs.map(n => <li key={n.itemId}>• {!n.item ? n.names.join(', ')
              : n.cut <= 0 ? `${itemLabel(n.item)} · เบิกให้งานนี้ครบแล้ว (${amountText(n.item, n.done)}) ไม่ตัดเพิ่ม`
              : `${itemLabel(n.item)} ${amountText(n.item, n.cut)}${n.done > 0 ? ` (งานนี้ใช้ ${amountText(n.item, n.qty)} · เบิกไปแล้ว ${amountText(n.item, n.done)})` : ''}`}</li>)}
          </ul>
          <p className="text-sm text-muted">ใช้ไม่หมด / เบิกผิด ให้ฝ่ายผลิตกดคืนของหรือยกเลิกที่หน้าสต็อก</p>
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={busy} className={okBtn}
          onClick={() => void act('release_job', {}, `ปล่อย ${job.no} เข้าไลน์การผลิตแล้ว · ${where}${needs.some(n => n.cut > 0) ? ` · ตัดสต็อก ${needs.filter(n => n.cut > 0).length} รายการ` : ''}`).then(ok => { if (!ok) setConfirm(false) })}>
          <IconCheck className="size-5" />ยืนยันปล่อยเข้าไลน์
        </button>
        <button type="button" disabled={busy} className={secondaryBtn} onClick={() => setConfirm(false)}>ยังไม่ปล่อย</button>
      </div>
    </div>
  )
}
