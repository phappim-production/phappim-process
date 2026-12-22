import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Card, pillGroup, pillItem, pillOff, pillOn } from '../../components/ui'
import { primaryBtn, secondaryBtn, dangerBtn } from '../../components/Dialog'
import { IconAlert, IconCheck, IconPrinter } from '../../components/icons'
import { canEditPlacement, type EmployeeRole } from '../../auth/access'
import { printWhenFontsReady } from '../../lib/printFonts'
import { isJobId } from '../../data/useFactoryData'
import { thaiError } from '../../data/live'
import { loadPlacement, saveJobPlacement, signLogos, uploadLogo, type PlacementData, type PlacementJob } from '../../data/placement'
import {
  applyToAll, aspectOf, cxText, effective, geom, mainSize, MODE_LABEL, newPlacement, placementFromSpec, PRESET_ORDER, PRESETS, presetFits, presetPosLabel, presetRefText,
  setOverride, setWidth, SIZE_IDS, sizeRow, SLEEVE_SWAP, SLEEVES_LABEL, TYPE_LABEL, VIEW_LABEL, warnings,
  type Layout, type Logo, type Mode, type Placement, type ShirtType, type Sleeves, type SizeId, type Standard, type View,
} from '../../proto/placement'
import { ShirtStage } from './ShirtStage'
import { cm, SHIRT_COLORS } from './format'
import { PlacementSheet } from './PlacementSheet'
import { StandardEditor } from './StandardEditor'
import { FlatEditor } from './FlatEditor'
import { newPiece, type FlatLogo, type Piece } from '../../proto/flatPiece'
import './placement.css'

type Tab = 'layout' | 'sheet' | 'standard'
type Work = { type: ShirtType; sleeves: Sleeves; color: string; placements: Placement[]; logos: Record<string, Logo>; std: Standard; refSize: SizeId; pieces: Piece[]; flatLogos: FlatLogo[] }
type Load = { status: 'loading' } | { status: 'error'; message: string } | { status: 'ready'; data: PlacementData; round: number }
const uid = () => `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
const f1 = (v: number) => (Math.round(v * 10) / 10).toFixed(1)
const sameStandard = (a: Standard, b: Standard) => JSON.stringify(a) === JSON.stringify(b)
const MAX_PLACEMENTS = 12

function startWork(data: PlacementData): Work | null {
  const { job, saved, standard } = data
  if (!job) return null
  if (saved) {
    const pieces = saved.pieces.length ? saved.pieces : job.spec.pieces
    return { type: saved.type, sleeves: saved.sleeves, color: saved.color, placements: saved.placements, logos: saved.logos, std: saved.standard, refSize: saved.refSize, pieces, flatLogos: saved.flatLogos }
  }
  return {
    type: job.spec.type, sleeves: job.spec.sleeves, color: '#ffffff', logos: {}, std: standard.data, refSize: mainSize(job.spec.qty),
    placements: job.spec.type === 'flat' ? [] : job.spec.placements.map((sp, i) => placementFromSpec(sp, `p${i + 1}`)),
    pieces: job.spec.pieces, flatLogos: [],
  }
}

export default function PlacementPage({ jobId, role }: { jobId: string; role: EmployeeRole }) {
  const hasJob = isJobId(jobId)
  const [load, setLoad] = useState<Load>({ status: 'loading' })
  const [tab, setTab] = useState<Tab>(hasJob ? 'layout' : 'standard')
  const [nonce, setNonce] = useState(0)
  const reload = useCallback(() => setNonce(n => n + 1), [])
  useEffect(() => {
    let live = true
    void (async () => {
      try {
        const data = await loadPlacement(hasJob ? jobId.toLowerCase() : null)
        if (live) setLoad({ status: 'ready', data, round: nonce })
      } catch (e) {
        if (live) setLoad({ status: 'error', message: e instanceof Error ? e.message : thaiError(undefined) })
      }
    })()
    return () => { live = false }
  }, [hasJob, jobId, nonce])

  if (load.status !== 'ready') {
    return (
      <div className="mx-auto max-w-xl p-4 sm:p-6">
        <Card className="grid gap-2 p-5">
          <h1 className="text-xl font-bold">ผังวางโลโก้ DTF</h1>
          {load.status === 'loading' && <p role="status" className="text-muted">กำลังโหลด…</p>}
          {load.status === 'error' && <><p role="alert" className="text-danger">โหลดไม่สำเร็จ · {load.message}</p>
            <button type="button" className={secondaryBtn} onClick={() => { setLoad({ status: 'loading' }); reload() }}>ลองอีกครั้ง</button></>}
        </Card>
      </div>
    )
  }
  const { data } = load
  if (hasJob && !data.job) {
    return <div className="mx-auto max-w-xl p-4 sm:p-6"><Card className="p-5"><p role="alert" className="text-danger">ไม่พบงานนี้ หรือบทบาทของคุณเปิดงานนี้ไม่ได้</p></Card></div>
  }
  return (
    <div className="mx-auto grid max-w-[1480px] grid-cols-[minmax(0,1fr)] gap-3 p-3 sm:p-5">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="mr-auto text-xl font-bold">{data.job ? `ผังวางโลโก้ · ${data.job.no}` : 'มาตรฐานวางโลโก้ DTF'}</h1>
        {data.job && (
          <span className={`${pillGroup} w-full sm:w-auto`} role="tablist" aria-label="ส่วนของหน้า">
            {([['layout', 'ผังวาง'], ['sheet', 'ใบสั่งผลิต PDF'], ['standard', 'มาตรฐาน']] as const).map(([k, label]) => (
              <button key={k} type="button" role="tab" aria-selected={tab === k} className={`${pillItem} ${tab === k ? pillOn : pillOff}`} onClick={() => setTab(k)}>{label}</button>
            ))}
          </span>
        )}
      </div>
      {data.job
        ? <JobPlacement key={data.saved?.version ?? 0} data={data} job={data.job} role={role} tab={tab} onReload={reload} />
        : <p className="text-muted">เปิดผังวางโลโก้ของแต่ละงานได้จากรายละเอียดงาน (ปุ่ม "ผังวางโลโก้ DTF")</p>}
      {tab === 'standard' && <StandardEditor key={load.round} row={data.standard} canEdit={canEditPlacement(role)}
        onSaved={standard => setLoad(prev => prev.status === 'ready' ? { ...prev, data: { ...prev.data, standard } } : prev)} />}
    </div>
  )
}

function JobPlacement({ data, job, role, tab, onReload }: { data: PlacementData; job: PlacementJob; role: EmployeeRole; tab: Tab; onReload: () => void }) {
  const canEdit = canEditPlacement(role) && job.phase !== 'cancelled'
  const [work, setWork] = useState<Work>(() => startWork(data) as Work)
  const [version, setVersion] = useState(data.saved?.version ?? 0)
  const [savedAt, setSavedAt] = useState<string | null>(data.saved?.updatedAt ?? null)
  const [dirty, setDirty] = useState(canEdit && !data.saved && (work.placements.length > 0 || work.pieces.length > 0))
  const [savedRev, setSavedRev] = useState(data.saved?.confirmationRev ?? null)
  const [sel, setSel] = useState<string | null>(work.placements[0]?.id ?? null)
  const [size, setSize] = useState<SizeId>(work.refSize)
  const [view, setView] = useState<View>(work.placements[0] ? PRESETS[work.placements[0].preset].view : 'front')
  const [overlay, setOverlay] = useState(false)
  const [urls, setUrls] = useState<ReadonlyMap<string, string>>(new Map())
  const [busy, setBusy] = useState<'save' | 'upload' | null>(null)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [printedOn, setPrintedOn] = useState(() => new Date().toISOString())
  const edits = useRef(0)

  const layout: Layout = useMemo(() => ({ type: work.type, sleeves: work.sleeves, std: work.std, logos: work.logos, placements: work.placements }), [work])
  const p = work.placements.find(x => x.id === sel) ?? null
  const flat = work.type === 'flat'
  const total = flat ? work.pieces.reduce((a, pc) => a + pc.qty, 0) : SIZE_IDS.reduce((a, s) => a + (job.spec.qty[s] ?? 0), 0)
  const logoKey = Object.values(work.logos).map(l => l.path).join('|')

  useEffect(() => {
    let live = true
    void signLogos(logoKey ? logoKey.split('|') : []).then(u => { if (live) setUrls(u) }).catch(() => undefined)
    return () => { live = false }
  }, [logoKey])
  useEffect(() => {
    if (!dirty) return
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault() }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])

  const touch = () => { edits.current++; setDirty(true) }
  const edit = (next: Partial<Work>) => { setWork(w => ({ ...w, ...next })); touch(); setMsg(null) }
  const replace = (q: Placement) => edit({ placements: work.placements.map(x => (x.id === q.id ? q : x)) })
  const add = (preset: Placement['preset']) => {
    const q = newPlacement(preset, uid(), p?.logoId ?? '')
    edit({ placements: [...work.placements, q] })
    setSel(q.id)
    setView(PRESETS[preset].view)
  }
  const save = async () => {
    setBusy('save')
    const sent = edits.current
    const r = await saveJobPlacement(job.id, version, { ...work, standard: work.std, refSize: size })
    setBusy(null)
    if (!r.ok) { setMsg({ ok: false, text: r.reason }); return }
    setVersion(r.data)
    setSavedRev(job.confirmationRev)
    setSavedAt(new Date().toISOString())
    if (edits.current !== sent) { setMsg({ ok: true, text: 'บันทึกผังแล้ว · ที่แก้หลังกดบันทึกยังไม่ได้บันทึก กดบันทึกผังอีกครั้ง' }); return }
    setDirty(false)
    setMsg({ ok: true, text: 'บันทึกผังแล้ว ฝ่ายผลิตเปิดดูและพิมพ์ใบสั่งผลิตได้' })
  }
  const addLogo = async (file: File): Promise<string | null> => {
    setBusy('upload')
    const r = await uploadLogo(job.no, file)
    setBusy(null)
    if (!r.ok) { setMsg({ ok: false, text: r.reason }); return null }
    const id = r.logo.path.split('/').pop()?.split('.')[0] ?? uid()
    setWork(w => ({ ...w, logos: { ...w.logos, [id]: r.logo } }))
    touch()
    setMsg({ ok: true, text: r.logo.opaque ? 'ใส่โลโก้แล้ว · ไฟล์นี้มีพื้นหลังทึบ ฟิล์ม DTF จะพิมพ์พื้นหลังออกมาด้วย ควรใช้ PNG พื้นใส' : 'ใส่โลโก้แล้ว ตัดขอบใสออกให้อัตโนมัติ' })
    return id
  }
  const upload = async (file: File) => {
    if (!p) return
    const id = await addLogo(file)
    if (id) setWork(w => ({ ...w, placements: w.placements.map(x => (x.id === p.id ? { ...x, logoId: id } : x)) }))
  }
  const setSleeves = (sl: Sleeves) => {
    if (sl === work.sleeves) return
    const placements = work.placements.map(q => {
      const to = SLEEVE_SWAP[q.preset]
      return to && PRESETS[to].sleeves === sl ? { ...q, preset: to, ov: Object.fromEntries(Object.entries(q.ov).map(([k, o]) => [k, { w: o?.w }])) } : q
    })
    edit({ sleeves: sl, placements })
  }
  const setType = (t: ShirtType) => {
    if (t === 'flat' && !work.pieces.length) edit({ type: t, pieces: [newPiece('pc1', 100, 60, job.qty)] })
    else edit({ type: t })
  }
  const printSheet = () => { setPrintedOn(new Date().toISOString()); requestAnimationFrame(() => void printWhenFontsReady()) }

  const newerConfirmation = savedRev !== null && job.confirmationRev > savedRev
  const oldStandard = data.standard.saved && !sameStandard(work.std, data.standard.data)
  const sheet = <PlacementSheet job={job} layout={layout} color={work.color} urls={urls} refSize={size} printedOn={printedOn} savedAt={savedAt} draft={dirty || !savedAt}
    pieces={work.pieces} flatLogos={work.flatLogos} />
  const hasContent = flat ? work.flatLogos.length > 0 : work.placements.length > 0

  const banners = (
    <div className="grid gap-2">
      {job.phase === 'cancelled' && <Banner tone="danger">งานนี้ถูกยกเลิกแล้ว ดูได้อย่างเดียว</Banner>}
      {job.spec.unsupported && <Banner tone="warn">สินค้านี้ยังไม่มีรูปทรงในผังวางโลโก้ จึงเปิดเป็นโหมดผ้าผืน ให้กำหนดขนาดพื้นที่รีดเอง (เช่น หน้าอก / หลัง / หน้าหมวก) · อย่าใช้ภาพเสื้อคอกลม/โปโลกับสินค้านี้</Banner>}
      {newerConfirmation && <Banner tone="warn">ใบยืนยันฉบับ {job.confirmationRev} ใหม่กว่าผังนี้ (บันทึกตอนฉบับ {savedRev}) ตรวจตำแหน่งและจำนวนอีกครั้งก่อนพิมพ์</Banner>}
      {oldStandard && (
        <Banner tone="warn">
          ผังนี้ใช้มาตรฐานฉบับที่บันทึกไว้ตอนทำผัง ซึ่งต่างจากมาตรฐานโรงงานปัจจุบัน
          {canEdit && <button type="button" className={`${secondaryBtn} ml-2 min-h-10`} onClick={() => edit({ std: data.standard.data })}>ใช้มาตรฐานล่าสุด</button>}
        </Banner>
      )}
      {!data.standard.saved && <Banner tone="info">โรงงานยังไม่ได้บันทึกมาตรฐานวางโลโก้ ผังนี้ใช้ค่าเริ่มต้น (ตรวจได้ที่แท็บ "มาตรฐานโรงงาน")</Banner>}
      {!flat && job.spec.otherSizes.length > 0 && <Banner tone="warn">ไซซ์ที่ไม่มีในมาตรฐาน SS–8XL ต้องวางเอง: {job.spec.otherSizes.map(s => `${s.name} ${s.qty} ตัว`).join(' · ')}</Banner>}
      {!flat && job.spec.mappedSizes.length > 0 && <Banner tone="info">ไซซ์ตามรอบอกเทียบกับตารางไซซ์: {job.spec.mappedSizes.map(m => `${m.name} → ${m.to} (${m.qty} ตัว)`).join(' · ')}</Banner>}
      {!flat && job.spec.placements.some(sp => sp.ambiguous) && <Banner tone="warn">ขนาดลายในใบยืนยันเขียนหลายแบบในช่องเดียว ระบบไม่เดาให้ ใส่ความกว้างเอง: {job.spec.placements.filter(sp => sp.ambiguous).map(sp => `${sp.position} "${sp.sizeText}"`).join(' · ')}</Banner>}
      {!flat && work.sleeves === 'long' && !work.std.measured.longSleeve && <Banner tone="info">ความยาวแขนยาวในภาพเป็นค่าประมาณ (ฐาน 23" ที่อก 42) · ระยะที่วัดจากปลายแขนและตะเข็บไหล่ไม่ขึ้นกับค่านี้</Banner>}
      {!flat && job.spec.skipped.length > 0 && <Banner tone="info">ตำแหน่งในใบยืนยันที่ผังนี้ไม่รองรับ: {job.spec.skipped.join(', ')}</Banner>}
      {!flat && !savedAt && job.spec.placements.length > 0 && <Banner tone="info">ดึงตำแหน่งและขนาดลายจากใบยืนยันฉบับ {job.confirmationRev} มาให้แล้ว · ตรวจแล้วกด "บันทึกผัง"</Banner>}
      {flat && !savedAt && job.spec.pieces.length > 0 && <Banner tone="info">ดึงขนาดผืนและจำนวนจากใบยืนยันฉบับ {job.confirmationRev} มาให้แล้ว · ตั้งค่าผ้าต่อ แล้วเพิ่มโลโก้</Banner>}
      {flat && job.spec.fabric && <Banner tone="info">ผ้า: {job.spec.fabric}</Banner>}
      {total === 0 && <Banner tone="warn">{flat ? 'ยังไม่ได้ใส่จำนวนผืน ใบสั่งผลิตจะไม่มียอดฟิล์ม' : 'ใบยืนยันของงานนี้ไม่มีจำนวนในไซซ์ SS–8XL ใบสั่งผลิตจะไม่มียอดฟิล์ม'}</Banner>}
    </div>
  )

  const head = (
    <Card data-unsaved={dirty || undefined} className="flex flex-wrap items-center gap-x-5 gap-y-3 p-4">
      <div className="min-w-0 basis-full sm:basis-0 sm:flex-1">
        <p className="font-bold">{job.customer} · {job.jobName}</p>
        <p className="text-sm text-muted">ใบยืนยันฉบับ {job.confirmationRev} · {total.toLocaleString('th-TH')} {flat ? 'ผืน' : 'ตัวตามไซซ์'} · {savedAt ? `บันทึกผังล่าสุด ${new Date(savedAt).toLocaleString('th-TH', { timeZone: 'Asia/Bangkok' })}` : 'ยังไม่ได้บันทึกผัง'}</p>
      </div>
      <span className={`${pillGroup} w-full flex-wrap sm:w-auto`} role="radiogroup" aria-label="ชนิดสินค้า">
        {(['tee', 'polo', 'flat'] as const).map(t => (
          <button key={t} type="button" role="radio" aria-checked={work.type === t} disabled={!canEdit}
            className={`${pillItem} ${work.type === t ? pillOn : pillOff}`} onClick={() => setType(t)}>{TYPE_LABEL[t]}</button>
        ))}
      </span>
      <span className="flex items-center gap-2" role="radiogroup" aria-label={flat ? 'สีผ้า' : 'สีเสื้อ'}>
        {SHIRT_COLORS.map(([c, name]) => (
          <button key={c} type="button" role="radio" aria-checked={work.color === c} aria-label={`${flat ? 'สีผ้า' : 'สีเสื้อ'}${name}`} title={name} disabled={!canEdit}
            className={`size-9 rounded-full border border-line ${work.color === c ? 'outline-3 outline-offset-2 outline-brand' : ''}`} style={{ background: c }} onClick={() => edit({ color: c })} />
        ))}
        <input type="color" aria-label="เลือกสีเสื้ออื่น" disabled={!canEdit} value={work.color} onChange={e => edit({ color: e.target.value.toLowerCase() })} className="size-10 cursor-pointer" />
      </span>
      {!flat && (
        <span className={`${pillGroup} w-full sm:w-auto`} role="radiogroup" aria-label="แขนเสื้อ">
          {(['short', 'long'] as const).map(sl => (
            <button key={sl} type="button" role="radio" aria-checked={work.sleeves === sl} disabled={!canEdit}
              className={`${pillItem} ${work.sleeves === sl ? pillOn : pillOff}`} onClick={() => setSleeves(sl)}>{SLEEVES_LABEL[sl]}</button>
          ))}
        </span>
      )}
      {canEdit && (
        <button type="button" className={primaryBtn} disabled={busy !== null || !dirty} onClick={() => void save()}>
          {busy === 'save' ? 'กำลังบันทึก…' : dirty ? 'บันทึกผัง' : 'บันทึกแล้ว'}
        </button>
      )}
      {msg && (
        <p role={msg.ok ? 'status' : 'alert'} className={`flex w-full items-center gap-2 ${msg.ok ? 'text-ok' : 'text-danger'}`}>
          {msg.ok ? <IconCheck className="size-5" /> : <IconAlert className="size-5" />}{msg.text}
          {!msg.ok && /มีคนบันทึก/.test(msg.text) && <button type="button" className={secondaryBtn} onClick={onReload}>โหลดฉบับล่าสุด</button>}
        </p>
      )}
    </Card>
  )

  if (tab === 'standard') return <>{head}</>
  if (tab === 'sheet') {
    return (
      <>
        {head}
        {banners}
        <style>{'@page { size: A4 portrait; margin: 8mm; }'}</style>
        <div className="flex flex-wrap items-center gap-2">
          {!flat && <label className="flex items-center gap-2 font-semibold">ภาพอ้างอิงไซซ์
            <select className="min-h-12 rounded-xl border border-line bg-card px-3" value={size} onChange={e => setSize(e.target.value as SizeId)}>
              {SIZE_IDS.map(s => <option key={s}>{s}</option>)}
            </select>
          </label>}
          <button type="button" className={`${primaryBtn} ml-auto`} onClick={printSheet} disabled={!hasContent}><IconPrinter className="size-5" />พิมพ์ / บันทึก PDF</button>
        </div>
        <p className="text-sm text-muted">ในหน้าพิมพ์เลือก "บันทึกเป็น PDF" เพื่อได้ไฟล์ PDF ขนาด A4 · ภาพและเส้นวัดเป็นเวกเตอร์ ซูมได้ไม่แตก{dirty ? ' · ผังยังไม่ได้บันทึก ใบจะขึ้นคำว่า "ร่าง"' : ''}</p>
        <div className="overflow-x-auto rounded-2xl border border-line bg-white shadow-card">{hasContent ? sheet : <p className="p-6 text-muted">ยังไม่มีตำแหน่งโลโก้</p>}</div>
        {createPortal(<div className="placement-print">{sheet}</div>, document.body)}
      </>
    )
  }

  if (flat) {
    return (
      <>
        {head}
        {banners}
        <FlatEditor pieces={work.pieces} list={work.flatLogos} logos={work.logos} urls={urls} color={work.color} canEdit={canEdit} busy={busy === 'upload'}
          onChange={(pieces, flatLogos) => { setWork(w => ({ ...w, pieces, flatLogos })); touch() }} onUpload={addLogo}
          onAssignLogo={(fid, logoId) => setWork(w => ({ ...w, flatLogos: w.flatLogos.map(l => (l.id === fid ? { ...l, logoId } : l)) }))} />
      </>
    )
  }

  const e = p ? effective(layout, p, size) : null
  const pv = p ? PRESETS[p.preset].view : view
  const w = p ? warnings(layout, p, size) : []
  const R = sizeRow(work.std, size)
  // ค่าที่ใช้ไม่ได้ (ว่าง · ศูนย์ · ติดลบสำหรับขนาด) เด้งกลับเป็นค่าจริง ช่องจะไม่แสดงตัวเลขที่ไม่ได้บันทึก
  const commit = (field: 'w' | 'h' | 'pos' | 'cx', el: HTMLInputElement, current: number) => {
    const raw = el.value, v = Number(raw)
    const ok = !!p && !!e && raw.trim() !== '' && Number.isFinite(v) && (field === 'pos' || field === 'cx' || v > 0)
    if (!ok || !p || !e) { el.value = f1(current); return }
    if (field === 'w') replace(setWidth(layout, p, size, v))
    else if (field === 'h') replace(setWidth(layout, p, size, v * aspectOf(layout, p)))
    else if (field === 'pos') replace(setOverride(p, size, { pos: Math.round(v * 10) / 10 }))
    else replace(setOverride(p, size, { cx: Math.round(v * 10) / 10 }))
  }
  const numField = (field: 'w' | 'h' | 'pos' | 'cx', label: string, value: number, manual = false) => (
    <label className="grid gap-1 text-sm font-semibold text-muted">
      <span className="flex justify-between gap-2">{label}{manual && <span className="text-brand">ปรับเอง</span>}</span>
      <span className="flex items-center rounded-xl border border-line bg-card">
        <input key={`${p?.id}-${size}-${field}-${value}`} type="number" step="0.1" inputMode="decimal" defaultValue={f1(value)} disabled={!canEdit}
          className="min-h-12 w-full min-w-0 rounded-xl bg-transparent px-3 text-base font-semibold text-ink tabular-nums disabled:text-muted"
          onBlur={ev => commit(field, ev.target, value)} onKeyDown={ev => { if (ev.key === 'Enter') commit(field, ev.currentTarget, value) }} />
        <span className="px-3 text-sm">ซม.</span>
      </span>
    </label>
  )

  return (
    <>
      {head}
      {banners}
      <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_380px]">
        <div className="grid min-w-0 content-start gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className={pillGroup} role="radiogroup" aria-label="มุมมอง">
              {(['front', 'back', 'sleeve'] as const).map(v => (
                <button key={v} type="button" role="radio" aria-checked={view === v} className={`${pillItem} ${view === v ? pillOn : pillOff}`}
                  onClick={() => { setView(v); const q = work.placements.find(x => PRESETS[x.preset].view === v); if (q) setSel(q.id) }}>{VIEW_LABEL[v]}</button>
              ))}
            </span>
            <label className="inline-flex min-h-12 items-center gap-2 px-2"><input type="checkbox" className="size-5" checked={overlay} onChange={ev => setOverlay(ev.target.checked)} />ซ้อนเส้นทุกไซซ์</label>
          </div>
          <div className="flex flex-wrap gap-1" role="radiogroup" aria-label="ไซซ์">
            {SIZE_IDS.map(s => {
              const warn = p ? warnings(layout, p, s).length > 0 : false, q = job.spec.qty[s] ?? 0
              return (
                <button key={s} type="button" role="radio" aria-checked={size === s} onClick={() => setSize(s)}
                  className={`relative grid min-h-12 min-w-14 place-items-center rounded-xl border px-2 leading-tight ${size === s ? 'border-ink bg-ink text-white' : 'border-line bg-card'}`}>
                  <span className="font-bold">{s}</span><span className={`text-xs ${size === s ? 'text-white/80' : 'text-muted'}`}>{q ? `${q} ตัว` : '–'}</span>
                  {warn && <span className="absolute -right-1 -top-1 size-3 rounded-full border-2 border-card bg-warn" aria-label="มีคำเตือน" />}
                </button>
              )
            })}
          </div>
          <div className="relative overflow-hidden rounded-2xl">
            <ShirtStage layout={layout} color={work.color} view={view} size={size} selected={sel} overlay={overlay} urls={urls} dimsFor="selected"
              onSelect={setSel} onChange={canEdit ? replace : undefined} />
            <p className="pointer-events-none absolute right-3 top-2 rounded-lg bg-ink/40 px-3 py-1 text-sm font-semibold text-white">
              {TYPE_LABEL[work.type]} · {VIEW_LABEL[view]} · {size} · อก {f1(R.chest)} ยาว {f1(R.length)} ซม.
            </p>
            <p className="pointer-events-none absolute bottom-2 left-3 text-xs text-white/70">1 ช่องเล็ก = 1 ซม. · ทุกไซซ์วาดด้วยสเกลเดียวกัน{canEdit ? ' · ลากโลโก้เพื่อย้าย ลากมุมเพื่อย่อ/ขยาย' : ''}</p>
          </div>
          {p && <SizeRun layout={layout} p={p} size={size} onPick={setSize} qty={job.spec.qty} />}
        </div>

        <div className="grid min-w-0 content-start gap-3">
          <Card className="grid gap-3 p-4">
            <h2 className="text-lg font-bold">ตำแหน่งโลโก้ในงานนี้</h2>
            <div className="grid gap-2">
              {work.placements.map((q, i) => {
                const qe = effective(layout, q, size), nW = SIZE_IDS.filter(s => warnings(layout, q, s).length).length
                const url = work.logos[q.logoId] ? urls.get(work.logos[q.logoId].path) : undefined
                return (
                  <button key={q.id} type="button" aria-pressed={q.id === sel} onClick={() => { setSel(q.id); setView(PRESETS[q.preset].view) }}
                    className={`flex min-h-14 items-center gap-3 rounded-xl border px-3 text-left ${q.id === sel ? 'border-brand bg-brand-soft' : 'border-line bg-card'}`}>
                    <span className="grid size-7 shrink-0 place-items-center rounded-full bg-st-print text-sm font-bold text-white">{i + 1}</span>
                    {url ? <img src={url} alt="" className="h-8 w-10 shrink-0 object-contain" /> : <span className="h-8 w-10 shrink-0 rounded border border-dashed border-st-print" />}
                    <span className="min-w-0 flex-1"><b className="block">{PRESETS[q.preset].label}</b><span className="text-sm text-muted">{f1(qe.w)} × {f1(qe.h)} ซม. · {VIEW_LABEL[PRESETS[q.preset].view]}</span></span>
                    {nW > 0 && <span className="text-sm font-semibold text-warn">⚠ {nW} ไซซ์</span>}
                  </button>
                )
              })}
              {!work.placements.length && <p className="text-muted">ยังไม่มีตำแหน่ง{canEdit ? ' กดปุ่มด้านล่างเพื่อเพิ่ม' : ''}</p>}
            </div>
            {canEdit && (
              <div className="flex flex-wrap gap-2">
                {work.placements.length >= MAX_PLACEMENTS && <p className="w-full text-sm text-muted">ครบ {MAX_PLACEMENTS} ตำแหน่งต่องานแล้ว ลบตำแหน่งที่ไม่ใช้ก่อนเพิ่มใหม่</p>}
                {PRESET_ORDER.filter(k => presetFits(k, work.sleeves)).map(k => <button disabled={work.placements.length >= MAX_PLACEMENTS} key={k} type="button" className={`${secondaryBtn} min-h-11 px-3 text-sm`} onClick={() => add(k)}>+ {PRESETS[k].label}</button>)}
              </div>
            )}
          </Card>

          {p && e && (
            <Card className="grid gap-3 p-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-lg font-bold">{work.placements.indexOf(p) + 1} · {PRESETS[p.preset].label} <span className="text-sm font-normal text-muted">ไซซ์ {size}</span></h2>
                {canEdit && <button type="button" className={`${dangerBtn} min-h-11 px-4`} onClick={() => { edit({ placements: work.placements.filter(x => x.id !== p.id) }); setSel(null) }}>ลบ</button>}
              </div>
              {p.note && <p className="text-sm text-muted">จากใบยืนยัน: {p.note}</p>}
              {!work.logos[p.logoId] && <p className="rounded-lg bg-info-soft px-3 py-1.5 text-sm text-info">ยังไม่ได้แนบโลโก้ · {p.aspect > 0 ? 'ความสูงคิดจากขนาดในใบยืนยัน' : 'ความสูงฟิล์มเป็นค่าประมาณ (สัดส่วน 1.6 : 1) จนกว่าจะแนบโลโก้'}</p>}
              {canEdit && (
                <div className="flex flex-wrap items-center gap-2">
                  <label className={`${secondaryBtn} cursor-pointer`}>
                    {busy === 'upload' ? 'กำลังอัปโหลด…' : work.logos[p.logoId] ? 'เปลี่ยนโลโก้' : 'อัปโหลดโลโก้'}
                    <input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" disabled={busy !== null}
                      onChange={ev => { const f = ev.target.files?.[0]; ev.target.value = ''; if (f) void upload(f) }} />
                  </label>
                  {Object.keys(work.logos).length > 0 && (
                    <select aria-label="ใช้โลโก้ที่อัปโหลดแล้ว" className="min-h-12 min-w-0 flex-1 rounded-xl border border-line bg-card px-3" value={p.logoId}
                      onChange={ev => replace({ ...p, logoId: ev.target.value })}>
                      <option value="">ยังไม่เลือกโลโก้</option>
                      {Object.entries(work.logos).map(([id, l]) => <option key={id} value={id}>{l.name || id}</option>)}
                    </select>
                  )}
                </div>
              )}
              <div className="grid grid-cols-2 gap-2">
                {numField('w', 'กว้าง', e.w, e.manual.w)}
                {numField('h', 'สูง', e.h)}
                {numField('pos', presetPosLabel(p.preset), e.pos, e.manual.pos)}
                {numField('cx', 'จากกึ่งกลาง', e.cx, e.manual.cx)}
              </div>
              <p className="text-sm text-muted">{pv === 'front' ? 'จากกึ่งกลาง: ค่าบวก = ไปทางซ้ายผู้สวม (ขวาของภาพ)' : pv === 'back' ? 'จากกึ่งกลาง: ค่าบวก = ไปทางขวาผู้สวม (ขวาของภาพ)' : 'จากกึ่งกลาง: ค่าบวก = เยื้องไปด้านหลังแขน'}</p>
              <div className="grid gap-1">
                <span className="text-sm font-semibold text-muted">ขนาดลายระหว่างไซซ์</span>
                <span className={`${pillGroup} flex-wrap`} role="radiogroup" aria-label="ขนาดลายระหว่างไซซ์">
                  {(Object.keys(MODE_LABEL) as Mode[]).map(m => (
                    <button key={m} type="button" role="radio" aria-checked={p.mode === m} disabled={!canEdit}
                      className={`${pillItem} text-sm ${p.mode === m ? pillOn : pillOff}`}
                      onClick={() => replace({ ...p, mode: m, ov: Object.fromEntries(Object.entries(p.ov).map(([k, o]) => [k, { ...o, w: undefined }])) })}>{MODE_LABEL[m]}</button>
                  ))}
                </span>
              </div>
              {canEdit && (
                <div className="flex flex-wrap gap-2">
                  <button type="button" className={`${secondaryBtn} min-h-11 px-4 text-sm`} onClick={() => replace(applyToAll(layout, p, size))}>ใช้ระยะนี้กับทุกไซซ์</button>
                  <button type="button" className={`${secondaryBtn} min-h-11 px-4 text-sm`} onClick={() => replace({ ...p, ov: {} })}>คืนค่ามาตรฐาน</button>
                </div>
              )}
              <dl className="grid gap-1 rounded-xl bg-paper p-3 text-sm">
                <div className="flex justify-between gap-3"><dt className="text-muted">ฟิล์ม DTF</dt><dd className="font-semibold tabular-nums">{cm(e.w)} × {cm(e.h)}</dd></div>
                <div className="flex justify-between gap-3"><dt className="text-muted">{presetPosLabel(p.preset)}</dt><dd className="font-semibold tabular-nums">{cm(e.pos)}</dd></div>
                <div className="flex justify-between gap-3"><dt className="text-muted">แนวนอน</dt><dd className="text-right font-semibold">{cxText(pv, e.cx, cm)}</dd></div>
                {pv !== 'sleeve' && <div className="flex justify-between gap-3"><dt className="text-muted">จากยอดไหล่ (HPS)</dt><dd className="font-semibold tabular-nums">{cm(e.pos + (pv === 'back' ? geom(R, work.sleeves).BND : work.type === 'polo' ? geom(R, work.sleeves).FNDp : geom(R, work.sleeves).FND))}</dd></div>}
                <div className="flex justify-between gap-3"><dt className="text-muted">จุดวัด</dt><dd className="text-right">{presetRefText(p.preset, work.type)}</dd></div>
              </dl>
              <div className="grid gap-1" aria-live="polite">
                {w.length ? w.map(x => <p key={x} className="rounded-lg bg-warn-soft px-3 py-1.5 text-sm text-warn">⚠ {x}</p>)
                  : <p className="text-sm text-ok">✓ ไซซ์นี้วางได้ ไม่ชนตะเข็บ</p>}
              </div>
            </Card>
          )}
        </div>
      </div>
    </>
  )
}

function Banner({ tone, children }: { tone: 'warn' | 'info' | 'danger'; children: ReactNode }) {
  const cls = tone === 'warn' ? 'bg-warn-soft text-warn' : tone === 'danger' ? 'bg-danger-soft text-danger' : 'bg-info-soft text-info'
  return <p className={`flex flex-wrap items-center gap-1 rounded-xl px-4 py-2 ${cls}`}>{children}</p>
}

function SizeRun({ layout, p, size, onPick, qty }: { layout: Layout; p: Placement; size: SizeId; onPick: (s: SizeId) => void; qty: Partial<Record<SizeId, number>> }) {
  const cells = SIZE_IDS.map(id => ({ id, e: effective(layout, p, id), w: warnings(layout, p, id) }))
  const row = (label: string, fn: (c: typeof cells[number]) => ReactNode, manual?: 'w' | 'pos' | 'cx') => (
    <tr className="border-t border-line">
      <th scope="row" className="sticky left-0 bg-card px-3 py-2 text-left text-sm font-medium text-muted">{label}</th>
      {cells.map(c => <td key={c.id} className={`px-2 py-2 text-center tabular-nums ${c.id === size ? 'bg-brand-soft' : ''} ${manual && c.e.manual[manual] ? 'font-bold text-brand' : ''}`}>{fn(c)}</td>)}
    </tr>
  )
  return (
    <Card className="min-w-0 overflow-hidden">
      <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-line px-4 py-3">
        <h3 className="font-bold">{layout.placements.indexOf(p) + 1} · {PRESETS[p.preset].label} — ค่าทุกไซซ์ (ซม.)</h3>
        <span className="text-sm text-muted">ตัวหนาสีเขียว = ปรับเองจากมาตรฐาน · กดหัวคอลัมน์เพื่อดูไซซ์นั้น</span>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead><tr><th className="sticky left-0 bg-card" />{cells.map(c => (
            <th key={c.id} className={`px-2 py-2 ${c.id === size ? 'bg-brand-soft' : ''}`}><button type="button" className="min-h-10 min-w-10 font-bold" onClick={() => onPick(c.id)}>{c.id}</button></th>
          ))}</tr></thead>
          <tbody>
            {row('จำนวน', c => qty[c.id] ?? 0)}
            {row('กว้าง', c => f1(c.e.w), 'w')}
            {row('สูง', c => f1(c.e.h))}
            {row(presetPosLabel(p.preset), c => f1(c.e.pos), 'pos')}
            {row('จากกึ่งกลาง', c => f1(Math.abs(c.e.cx)), 'cx')}
            {row('กลุ่ม', c => sizeRow(layout.std, c.id).group)}
            {row('คำเตือน', c => (c.w.length ? <span className="font-bold text-warn" title={c.w.join(' · ')}>⚠ {c.w.length}</span> : '–'))}
          </tbody>
        </table>
      </div>
    </Card>
  )
}
