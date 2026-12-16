import { invalidateStatic } from '../data/staticCache'
import { useState } from 'react'
import { rpc } from '../data/useFactoryData'
import { requestSlot } from '../data/requestId'
import { OUTSOURCEABLE, ROUTES, STATION_NAME, isOutLate, telHref, type Job, type OutRequest, type StationCode, type Vendor } from '../proto/model'
import type { EmployeeRole } from '../auth/access'
import { defaultBack, outSpan } from '../proto/outsource'
import { wholeCount } from '../proto/format'
import { Tr } from '../i18n/Tr'
import { useLang, useT, type Word } from '../i18n/lang'
import { dangerBtn, fieldClass, okBtn, primaryBtn, secondaryBtn } from '../components/Dialog'
import { IconAlert, IconCheck, IconPackage } from '../components/icons'
import { DateTimeInput } from '../components/DateTimeInput'
import { qtyText } from '../data/cutCount'

// ถาม 3 อย่างตามที่หน้างานใช้จริง: ของถึงบริษัทเมื่อไร · บริษัทใช้กี่วัน · ของถึงที่ต่อไปเมื่อไร

const pad = (n: number) => String(n).padStart(2, '0')
/** ค่า input datetime-local ตามเวลาเครื่อง */
const toLocal = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
const fromLocal = (s: string) => (s ? new Date(s) : null)
const stationList = (s: StationCode[]) => s.map(x => STATION_NAME[x]).join(' → ')
const stationWords = (s: StationCode[]): Word => ({ th: s.map((_, i) => `{s${i}}`).join(' → '), vars: Object.fromEntries(s.map((x, i) => [`s${i}`, { th: STATION_NAME[x] }])) })

export function OutsourcePanel({ job: j, vendors, role, now, refresh, onDone }: {
  job: Job; vendors: Vendor[]; role: EmployeeRole; now: Date; refresh: () => Promise<void>; onDone?: (text: string) => void
}) {
  const admin = role === 'admin' || role === 'owner'
  const [mode, setMode] = useState<'send' | 'ask' | 'forward' | 'plan' | 'receive' | 'split' | null>(null)
  const [splitRequest] = useState(requestSlot)
  const [askRequest] = useState(requestSlot)
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const t = useT()
  const lang = useLang()
  async function act(name: string, args: Record<string, unknown>, ok: string) {
    setBusy(true); setNotice(null)
    const r = await rpc(name, args)
    if (r.ok) await refresh()
    setBusy(false)
    // ส่งออก/อนุมัติแล้วสถานะงานเปลี่ยน แผงรายละเอียดโหลดใหม่และแผงนี้ถูกสร้างใหม่ ข้อความสำเร็จจึงฝากแผงแม่แสดง
    setNotice(r.ok ? (onDone ? null : { ok: true, text: ok }) : { ok: false, text: r.reason })
    if (r.ok) { setMode(null); onDone?.(ok) }
    return r.ok
  }

  const st = j.station
  const inStation = (j.phase === 'sample' || j.phase === 'production') && !!st
  // รอผลิต: ส่งออกจากสถานีแรกได้เลย ไม่ต้องเช็ควัตถุดิบ (บริษัทจัดหาเอง)
  const waiting = j.phase === 'materials'
  const sendFrom = waiting ? ROUTES[j.route].stations[0] : st
  const sendable = !!sendFrom && OUTSOURCEABLE.includes(sendFrom) && (waiting || (inStation && j.status === 'queued'))
  const canSend = admin && sendable
  const pending = j.out ? undefined : j.outRequest
  const canAsk = role === 'production' && sendable && !pending
  const seesPending = !!pending && (admin || role === 'production' || role === 'manager')
  const canSplit = admin && j.phase === 'production' && j.status === 'queued' && !j.rework && st !== 'qc_pack' && !j.countPending && j.qty > 1
  // ผู้บริหารอนุมัติ/ไม่อนุมัติแล้วแผงไม่มีปุ่มเหลือ แต่ต้องยังเห็นผลที่เพิ่งกด
  if (!j.out && !canSend && !canSplit && !canAsk && !seesPending && !notice) return null

  const out = j.out
  const late = isOutLate(j, now)
  const route = ROUTES[j.route].stations
  const nextAfterOut = out ? route[route.indexOf(out.stations[out.stations.length - 1]) + 1] : undefined
  const canForward = !!out && !out.rework && !!nextAfterOut && OUTSOURCEABLE.includes(nextAfterOut)

  return (
    <section className={`rounded-2xl border bg-card p-4 shadow-card ${late ? 'border-danger/50' : 'border-line'}`}>
      <h3 className="mb-3 flex items-center gap-2 font-semibold"><IconPackage className="size-5 shrink-0" /><Tr inline th={out ? 'อยู่ที่บริษัทภายนอก' : canSplit ? 'ส่งออกบริษัทภายนอก / แบ่งงาน' : 'ส่งออกบริษัทภายนอก'} /></h3>
      {notice && <p role={notice.ok ? 'status' : 'alert'} className={`mb-3 rounded-xl px-3 py-2 font-medium ${notice.ok ? 'bg-ok-soft text-ok' : 'bg-danger-soft text-danger'}`}>{notice.text}</p>}

      {out && (
        <div className="grid gap-3">
          <dl className={`grid gap-1 rounded-xl px-3 py-2 ${late ? 'bg-danger-soft' : 'bg-info-soft'}`}>
            <div className="flex flex-wrap gap-x-2"><dt className="text-muted">{t('บริษัท')}</dt><dd className="font-bold">{out.vendor}</dd></div>
            <div className="flex flex-wrap gap-x-2"><dt className="text-muted">{t('ทำ')}</dt><dd className="font-semibold">{lang === 'my' ? t(stationWords(out.stations).th, stationWords(out.stations).vars) : stationList(out.stations)}{out.rework ? t(' (งานแก้)') : ''} · {out.qty.toLocaleString('th-TH')} {t(j.unit)}</dd></div>
            <div className="flex flex-wrap gap-x-2"><dt className="text-muted">{t('ของถึงบริษัท')}</dt><dd>{t('{at} น. · ใช้ {n} วัน', { at: { at: out.arriveAt, time: true }, n: out.leadDays })}</dd></div>
            <div className="flex flex-wrap gap-x-2"><dt className="text-muted">{t(canForward ? 'คาดว่าของถึงที่ต่อไป' : 'คาดว่าของถึงโรงงาน')}</dt>
              <dd className={late ? 'font-bold text-danger' : 'font-semibold'}>{t(late ? '{at} น. · เลยกำหนดแล้ว ตามบริษัท' : '{at} น.', { at: { at: out.backAt, time: true } })}</dd></div>
            {out.note && <div className="flex flex-wrap gap-x-2"><dt className="text-muted">{t('หมายเหตุ')}</dt><dd>{out.note}</dd></div>}
          </dl>
          <ContactLinks phone={out.phone} mapUrl={out.mapUrl} />
          {!admin && <p className="text-muted"><Tr th="แอดมินเป็นคนบันทึกรับของกลับ · ระหว่างนี้กดเริ่มงานที่โรงงานไม่ได้" /></p>}
          {admin && mode === null && (
            <div className="grid gap-2 sm:grid-cols-2">
              <button type="button" className={`${okBtn} sm:col-span-2`} onClick={() => setMode('receive')}><IconCheck className="size-5" />ของถึงโรงงานแล้ว · รับเข้า</button>
              {canForward && <button type="button" className={secondaryBtn} onClick={() => setMode('forward')}>ส่งต่อบริษัทอื่น ({STATION_NAME[nextAfterOut!]})</button>}
              <button type="button" className={secondaryBtn} onClick={() => setMode('plan')}>แก้กำหนด</button>
            </div>
          )}
          {admin && mode === 'receive' && (
            <ReceiveForm busy={busy} next={out.rework ? 'QC + Packing (ตรวจงานแก้)' : nextAfterOut ? STATION_NAME[nextAfterOut] : '-'}
              onCancel={() => setMode(null)}
              onSave={note => act('receive_back', { p_run: out.id, p_note: note || null }, `รับ ${j.no} เข้าโรงงานแล้ว · ไปรอที่${out.rework ? ' QC + Packing' : nextAfterOut ? STATION_NAME[nextAfterOut] : ''}`)} />
          )}
          {admin && mode === 'forward' && nextAfterOut && (
            <PlanForm job={j} vendors={vendors.filter(v => v.id !== out.vendorId)} from={nextAfterOut} busy={busy} now={now} refresh={refresh}
              title={`ส่งต่อจาก ${out.vendor} ไปบริษัทอื่น (ไม่ผ่านโรงงาน)`} saveLabel="บันทึกส่งต่อ" onCancel={() => setMode(null)}
              onSave={p => act('forward_out', { p_run: out.id, p_vendor: p.vendor, p_last_station: p.last, p_arrive_at: p.arrive, p_lead_days: p.days, p_back_at: p.back, p_note: p.note || null },
                `ส่งต่อ ${j.no} แล้ว`)} />
          )}
          {admin && mode === 'plan' && (
            <PlanForm job={j} vendors={[]} from={out.stations[0]} busy={busy} now={now} refresh={refresh} planOnly initial={out}
              title="แก้กำหนด (บริษัทเลื่อน / ของถึงไม่ตรงที่คาด)" saveLabel="บันทึกกำหนดใหม่" onCancel={() => setMode(null)}
              onSave={p => act('update_out_plan', { p_run: out.id, p_arrive_at: p.arrive, p_lead_days: p.days, p_back_at: p.back }, 'บันทึกกำหนดใหม่แล้ว')} />
          )}
        </div>
      )}

      {seesPending && pending && (
        <PendingRequest job={j} request={pending} role={role} vendors={vendors} busy={busy} now={now} refresh={refresh}
          onApprove={p => act('approve_send_out', { p_req: pending.id, p_vendor: p.vendor, p_arrive_at: p.arrive, p_lead_days: p.days, p_back_at: p.back },
            `อนุมัติแล้ว · ส่ง ${j.no} ออก ${vendors.find(v => v.id === p.vendor)?.name ?? 'บริษัทภายนอก'} · ปุ่มเริ่มงานที่โรงงานจะกดไม่ได้จนกว่ารับของกลับ`)}
          onReject={reason => act('reject_send_out', { p_req: pending.id, p_reason: reason }, `ไม่อนุมัติส่งออก ${j.no} · แจ้งฝ่ายผลิตพร้อมเหตุผลแล้ว`)}
          onCancel={() => act('cancel_send_out_request', { p_req: pending.id }, `ยกเลิกคำขอส่งออก ${j.no} แล้ว`)} />
      )}
      {!out && mode === null && (canSend || canSplit || canAsk) && (
        <div className="grid gap-2 sm:grid-cols-2">
          {canSend && <button type="button" className={primaryBtn} onClick={() => setMode('send')}>ส่งออกบริษัทภายนอก</button>}
          {canAsk && <button type="button" className={primaryBtn} onClick={() => setMode('ask')}>ขอส่งออกบริษัทภายนอก</button>}
          {canSplit && <button type="button" className={secondaryBtn} onClick={() => setMode('split')}>แบ่งจำนวน (ส่งออกบางส่วน)</button>}
          <p className="text-sm text-muted sm:col-span-2">{canAsk
            ? 'ผู้บริหารเลือกบริษัทและอนุมัติก่อน งานจึงออกจริง · ระหว่างรอ สถานียังกดเริ่มงานได้ตามปกติ (เริ่มแล้วจะอนุมัติไม่ได้)'
            : waiting
            ? 'งานยังรอผลิต: ส่งออกได้เลยไม่ต้องเช็ควัตถุดิบ (บริษัทจัดหาเอง) · ระบบปล่อยเข้าไลน์ให้ เวลาผลิตเริ่มนับวันนี้'
            : 'ส่งออกได้ตอนงานยังไม่เริ่มสถานีนี้ · ส่งบางส่วน ให้กด "แบ่งจำนวน" ก่อน แล้วส่งออกงานที่แบ่ง'}</p>
        </div>
      )}
      {!out && mode === 'send' && sendFrom && (
        <PlanForm job={j} vendors={vendors} from={sendFrom} busy={busy} now={now} refresh={refresh}
          title={`ส่ง ${j.no} ออกบริษัทภายนอก`} saveLabel="บันทึกส่งออก" onCancel={() => setMode(null)}
          onSave={p => act('send_out', { p_job: j.id, p_vendor: p.vendor, p_last_station: p.last, p_arrive_at: p.arrive, p_lead_days: p.days, p_back_at: p.back, p_note: p.note || null },
            `ส่ง ${j.no} ออกแล้ว${waiting ? ' (ไม่ต้องเช็ควัตถุดิบ · เวลาผลิตเริ่มนับวันนี้)' : ''} · ปุ่มเริ่มงานที่โรงงานจะกดไม่ได้จนกว่ารับของกลับ`)} />
      )}
      {!out && mode === 'ask' && sendFrom && (
        <PlanForm job={j} vendors={[]} from={sendFrom} busy={busy} now={now} refresh={refresh} vendorPick="none"
          title={`ขอส่ง ${j.no} ออกบริษัทภายนอก (ผู้บริหารเลือกบริษัทและอนุมัติ)`} saveLabel="ส่งคำขอให้ผู้บริหาร" onCancel={() => setMode(null)}
          onSave={async p => {
            // รหัสคำขอเดิมจนกว่าส่งสำเร็จ กดซ้ำตอนเน็ตช้าจึงไม่เกิดคำขอซ้ำ
            const ok = await act('request_send_out', { p_job: j.id, p_last_station: p.last, p_arrive_at: p.arrive, p_lead_days: p.days, p_back_at: p.back, p_note: p.note || null, p_request: askRequest.idFor(JSON.stringify(p)) },
              `ส่งคำขอส่งออก ${j.no} แล้ว · รอผู้บริหารอนุมัติ (แจ้งในกล่องจดหมาย)`)
            if (ok) askRequest.clear()
            return ok
          }} />
      )}
      {!out && mode === 'split' && (
        <SplitForm job={j} busy={busy} onCancel={() => setMode(null)}
          onSave={async qty => {
            // ใช้รหัสคำขอเดิมจนกว่าแบ่งสำเร็จ กดซ้ำตอนเน็ตช้าจึงไม่ได้ใบลูกเพิ่ม
            const ok = await act('split_job', { p_job: j.id, p_qty: qty, p_request: splitRequest.idFor(String(qty)) }, `แบ่ง ${qty.toLocaleString('th-TH')} ${j.unit} เป็นงานใหม่ ${j.no}-… แล้ว · เปิดงานใหม่เพื่อส่งออก`)
            if (ok) splitRequest.clear()
            return ok
          }} />
      )}
    </section>
  )
}

type Plan = { vendor: number | null; last: StationCode; arrive: string; days: number; back: string; note: string }

export function PlanForm({ job: j, vendors, from, busy, now, refresh, title, saveLabel, planOnly, vendorPick = 'add', fixedLast, initialVendor, initial, backFollowsDays, onSave, onCancel }: {
  job: Job; vendors: Vendor[]; from: StationCode; busy: boolean; now: Date; refresh: () => Promise<void>
  title: string; saveLabel: string; planOnly?: boolean; vendorPick?: 'add' | 'list' | 'none'; fixedLast?: StationCode; initialVendor?: number
  initial?: { arriveAt: Date; leadDays: number; backAt: Date }; backFollowsDays?: boolean
  onSave: (p: Plan) => Promise<boolean>; onCancel: () => void
}) {
  // งานแก้ทำเฉพาะสถานีต้นเหตุ
  const span = j.rework ? [from] : outSpan(j, from)
  // รายการส่งออกมีเฉพาะบริษัทที่รับงานไปทำ (ร้านขายวัตถุดิบไม่ขึ้น) · ที่รับงานสถานีนี้ขึ้นก่อน
  const outsourcers = vendors.filter(v => v.kind === 'outsource')
  const matching = outsourcers.filter(v => v.stations.includes(from))
  const others = outsourcers.filter(v => !v.stations.includes(from))
  const pick = planOnly ? 'none' : vendorPick
  const [vendor, setVendor] = useState<number | ''>(outsourcers.some(v => v.id === initialVendor) ? initialVendor ?? '' : matching.length === 1 ? matching[0].id : '')
  const chosen = outsourcers.find(v => v.id === vendor)
  const [last, setLast] = useState<StationCode>(fixedLast ?? span[0])
  const start = initial?.arriveAt ?? new Date(Math.ceil(now.getTime() / 1_800_000) * 1_800_000)
  const [arrive, setArrive] = useState(toLocal(start))
  const [days, setDays] = useState(String(initial?.leadDays ?? 1))
  const [back, setBack] = useState(toLocal(initial?.backAt ?? defaultBack(start, 1)))
  const [backTouched, setBackTouched] = useState(!!initial && !backFollowsDays)
  const [note, setNote] = useState('')
  const [adding, setAdding] = useState(false)
  const [newName, setNewName] = useState('')
  const [addError, setAddError] = useState('')
  const [reloading, setReloading] = useState(false)

  const syncBack = (a: string, d: string) => {
    const ad = fromLocal(a)
    if (!backTouched && ad && Number.isFinite(Number(d))) setBack(toLocal(defaultBack(ad, Number(d))))
  }
  const a = fromLocal(arrive), b = fromLocal(back), n = Number(days)
  const problem = pick !== 'none' && vendor === '' ? 'เลือกบริษัท'
    : !a ? 'ใส่วันเวลาที่ของถึงบริษัท'
    : !(n >= 0 && n <= 60) ? 'จำนวนวันที่บริษัทใช้ 0–60 วัน'
    : !b ? 'ใส่วันเวลาที่คาดว่าของถึงที่ต่อไป'
    : b < a ? 'วันของถึงที่ต่อไป ต้องไม่ก่อนวันของถึงบริษัท' : null

  async function reloadVendors() {
    setReloading(true)
    invalidateStatic()
    try { await refresh() } finally { setReloading(false) }
  }
  async function addVendor() {
    const r = await rpc<number>('add_vendor', { p_name: newName.trim(), p_stations: span, p_contact: null })
    if (!r.ok) { setAddError(r.reason); return }
    invalidateStatic()
    await refresh()
    setVendor(Number(r.data)); setAdding(false); setNewName(''); setAddError('')
  }

  return (
    <div className="grid gap-3 rounded-xl bg-paper p-3">
      <p className="font-semibold">{title}</p>
      {pick !== 'none' && (
        <>
          <label className="grid gap-1 font-medium">บริษัท
            <select value={vendor} onChange={e => setVendor(e.target.value ? Number(e.target.value) : '')} className={fieldClass}>
              <option value="">— เลือกบริษัท —</option>
              {matching.length > 0 && (
                <optgroup label={`บริษัทที่รับ: ${STATION_NAME[from]}`}>
                  {matching.map(v => <option key={v.id} value={v.id}>{v.name}{v.specialty ? ` · ${v.specialty}` : ''}</option>)}
                </optgroup>
              )}
              {others.length > 0 && (
                <optgroup label="บริษัทอื่น">
                  {others.map(v => <option key={v.id} value={v.id}>{v.name}{v.specialty ? ` · ${v.specialty}` : ''}</option>)}
                </optgroup>
              )}
            </select>
          </label>
          {chosen && (chosen.specialty || chosen.address || chosen.contact || chosen.phone || chosen.mapUrl) && (
            <div className="grid gap-1 rounded-xl border border-line bg-card px-3 py-2 text-sm">
              {chosen.specialty && <p><span className="text-muted">รับงาน </span>{chosen.specialty}</p>}
              {chosen.address && <p className="text-muted">{chosen.address}</p>}
              {chosen.contact && <p><span className="text-muted">ติดต่อ </span>{chosen.contact}</p>}
              <ContactLinks phone={chosen.phone} mapUrl={chosen.mapUrl} />
            </div>
          )}
          {pick === 'list' ? (
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-sm text-muted">ไม่มีบริษัทที่ต้องการ ให้แอดมินเพิ่มบริษัทก่อน แล้วกดโหลดรายชื่อใหม่</p>
              <button type="button" className={secondaryBtn} disabled={reloading} onClick={() => void reloadVendors()}>{reloading ? 'กำลังโหลด…' : 'โหลดรายชื่อใหม่'}</button>
            </div>
          ) : adding ? (
            <div className="grid gap-2">
              <div className="flex gap-2">
                <input value={newName} onChange={e => setNewName(e.target.value)} placeholder="ชื่อบริษัทใหม่" aria-label="ชื่อบริษัทใหม่" className={fieldClass} />
                <button type="button" disabled={!newName.trim()} className={secondaryBtn} onClick={() => void addVendor()}>เพิ่ม</button>
              </div>
              {addError && <p role="alert" className="text-danger">{addError}</p>}
            </div>
          ) : <button type="button" className="min-h-11 justify-self-start font-semibold text-brand underline" onClick={() => setAdding(true)}>+ เพิ่มบริษัทใหม่</button>}
        </>
      )}
      {!planOnly && !fixedLast && (
        <label className="grid gap-1 font-medium">บริษัททำถึงสถานี
          <select value={last} onChange={e => setLast(e.target.value as StationCode)} className={fieldClass} disabled={span.length < 2}>
            {span.map((s, i) => <option key={s} value={s}>{span.slice(0, i + 1).map(x => STATION_NAME[x]).join(' → ')}</option>)}
          </select>
        </label>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="grid gap-1 font-medium">ของถึงบริษัท (วัน เวลา)
          <DateTimeInput label="ของถึงบริษัท" value={arrive} onChange={v => { setArrive(v); syncBack(v, days) }} />
        </label>
        <label className="grid gap-1 font-medium">บริษัทใช้เวลาทำ (วัน)
          <input type="number" min={0} max={60} step={0.5} inputMode="decimal" value={days} onChange={e => { setDays(e.target.value); syncBack(arrive, e.target.value) }} className={fieldClass} />
        </label>
      </div>
      <label className="grid gap-1 font-medium">คาดว่าของถึง{planOnly ? 'ที่ต่อไป' : ' โรงงาน / บริษัทถัดไป'} (วัน เวลา)
        <DateTimeInput label="คาดว่าของถึง" value={back} onChange={v => { setBack(v); setBackTouched(true) }} />
      </label>
      {!planOnly && !fixedLast && (
        <label className="grid gap-1 font-medium">หมายเหตุ (ไม่บังคับ)
          <input value={note} onChange={e => setNote(e.target.value)} placeholder="เช่น ส่งรถบริษัท · คนรับของ" className={fieldClass} />
        </label>
      )}
      {problem && <p className="flex items-center gap-2 text-sm font-medium text-warn"><IconAlert className="size-4" />{problem}</p>}
      <div className="grid grid-cols-2 gap-2">
        <button type="button" disabled={busy || !!problem} className={primaryBtn}
          onClick={() => a && b && void onSave({ vendor: vendor === '' ? null : vendor, last, arrive: a.toISOString(), days: n, back: b.toISOString(), note: note.trim() })}>
          {busy ? 'กำลังบันทึก…' : problem ? 'กรอกให้ครบก่อน' : saveLabel}
        </button>
        <button type="button" disabled={busy} className={secondaryBtn} onClick={onCancel}>ยกเลิก</button>
      </div>
    </div>
  )
}

function PendingRequest({ job: j, request: r, role, vendors, busy, now, refresh, onApprove, onReject, onCancel }: {
  job: Job; request: OutRequest; role: EmployeeRole; vendors: Vendor[]; busy: boolean; now: Date; refresh: () => Promise<void>
  onApprove: (p: Plan) => Promise<boolean>; onReject: (reason: string) => Promise<boolean>; onCancel: () => Promise<boolean>
}) {
  const t = useT()
  const [approving, setApproving] = useState(false)
  const [rejecting, setRejecting] = useState(false)
  const [reason, setReason] = useState('')
  const decider = role === 'manager' || role === 'owner'
  const moved = r.station !== (j.phase === 'materials' ? ROUTES[j.route].stations[0] : j.station)
  const started = !moved && j.phase !== 'materials' && j.status !== 'queued'
  const blocked = moved ? `งานไม่ได้รอที่${STATION_NAME[r.station]}แล้ว อนุมัติไม่ได้ · กด "ไม่อนุมัติ" แล้วให้ฝ่ายผลิตขอใหม่`
    : started ? `สถานีเริ่มงานแล้ว (${j.status === 'hold' ? 'พักงาน' : 'กำลังทำ'}) อนุมัติไม่ได้ · กด "ไม่อนุมัติ" ถ้าไม่ต้องส่งแล้ว` : null
  const waitedHours = Math.floor((now.getTime() - r.requestedAt.getTime()) / 3_600_000)
  return (
    <div className="mb-3 grid gap-3 rounded-xl border border-warn/40 bg-warn-soft p-3">
      <p className="flex items-center gap-2 font-semibold text-warn"><IconAlert className="size-5 shrink-0" />ฝ่ายผลิตขอส่งออก · รอผู้บริหารเลือกบริษัทและอนุมัติ</p>
      <dl className="grid gap-1">
        {r.vendor
          ? <div className="flex flex-wrap gap-x-2"><dt className="text-muted">บริษัทที่ฝ่ายผลิตเสนอ</dt><dd className="font-bold">{r.vendor}</dd></div>
          : <div className="flex flex-wrap gap-x-2"><dt className="text-muted">บริษัท</dt><dd className="font-semibold text-warn">ผู้บริหารเลือกตอนอนุมัติ</dd></div>}
        <div className="flex flex-wrap gap-x-2"><dt className="text-muted">ทำ</dt><dd className="font-semibold">{stationList(r.stations)} · {qtyText(j)}</dd></div>
        <div className="flex flex-wrap gap-x-2"><dt className="text-muted">ของถึงบริษัท</dt><dd>{t('{at} น. · ใช้ {n} วัน', { at: { at: r.arriveAt, time: true }, n: r.leadDays })}</dd></div>
        <div className="flex flex-wrap gap-x-2"><dt className="text-muted">คาดว่าของกลับ</dt><dd className="font-semibold">{t('{at} น.', { at: { at: r.backAt, time: true } })}</dd></div>
        {r.note && <div className="flex flex-wrap gap-x-2"><dt className="text-muted">หมายเหตุ</dt><dd>{r.note}</dd></div>}
        <div className="flex flex-wrap gap-x-2"><dt className="text-muted">ขอเมื่อ</dt><dd>{t('{at} น.', { at: { at: r.requestedAt, time: true } })}{waitedHours >= 1 ? ` · รอมา ${waitedHours} ชม.` : ''}</dd></div>
      </dl>
      {decider && blocked && <p role="alert" className="font-medium text-danger">{blocked}</p>}
      {decider && approving && !blocked && (
        <PlanForm job={j} vendors={vendors} from={r.station} busy={busy} now={now} refresh={refresh} vendorPick="list"
          fixedLast={r.lastStation} initialVendor={r.vendorId} initial={r} backFollowsDays
          title="เลือกบริษัท แล้วอนุมัติส่งออก (ปรับกำหนดได้)" saveLabel="อนุมัติส่งออก" onCancel={() => setApproving(false)}
          onSave={async p => { const ok = await onApprove(p); if (ok) setApproving(false); return ok }} />
      )}
      {decider && !rejecting && !(approving && !blocked) && (
        <div className="grid grid-cols-2 gap-2">
          <button type="button" disabled={busy || !!blocked} className={okBtn} onClick={() => setApproving(true)}>
            <IconCheck className="size-5" />{busy ? 'กำลังบันทึก…' : blocked ? 'อนุมัติไม่ได้' : 'อนุมัติส่งออก'}
          </button>
          <button type="button" disabled={busy} className={dangerBtn} onClick={() => setRejecting(true)}>ไม่อนุมัติ</button>
        </div>
      )}
      {decider && rejecting && (
        <div className="grid gap-2">
          <label className="grid gap-1 font-medium">เหตุผลที่ไม่อนุมัติ (ฝ่ายผลิตจะเห็น)
            <input value={reason} onChange={e => setReason(e.target.value)} placeholder="เช่น ตัดในโรงงานทัน ไม่ต้องส่ง" className={fieldClass} />
          </label>
          <div className="grid grid-cols-2 gap-2">
            <button type="button" disabled={busy || !reason.trim()} className={dangerBtn}
              onClick={() => void onReject(reason.trim()).then(ok => { if (ok) { setRejecting(false); setReason('') } })}>
              {busy ? 'กำลังบันทึก…' : reason.trim() ? 'ยืนยันไม่อนุมัติ' : 'ใส่เหตุผลก่อน'}
            </button>
            <button type="button" disabled={busy} className={secondaryBtn} onClick={() => setRejecting(false)}>กลับ</button>
          </div>
        </div>
      )}
      {role === 'production' && (
        <button type="button" disabled={busy} className={secondaryBtn} onClick={() => void onCancel()}>{busy ? 'กำลังบันทึก…' : 'ยกเลิกคำขอ'}</button>
      )}
      {role === 'admin' && <p className="text-sm text-muted">แอดมินกด "ส่งออกบริษัทภายนอก" เองได้เลย · คำขอนี้จะปิดเอง</p>}
    </div>
  )
}

function ReceiveForm({ busy, next, onSave, onCancel }: { busy: boolean; next: string; onSave: (note: string) => Promise<boolean>; onCancel: () => void }) {
  const [note, setNote] = useState('')
  return (
    <div className="grid gap-2 rounded-xl bg-ok-soft p-3">
      <p className="font-semibold">ยืนยันของถึงโรงงานแล้ว? งานจะไปรอที่ {next}</p>
      <input value={note} onChange={e => setNote(e.target.value)} placeholder="หมายเหตุ เช่น ได้ครบ / ขาด 2 ตัว (ไม่บังคับ)" aria-label="หมายเหตุรับของ" className={fieldClass} />
      <div className="grid grid-cols-2 gap-2">
        <button type="button" disabled={busy} className={okBtn} onClick={() => void onSave(note.trim())}>{busy ? 'กำลังบันทึก…' : 'ยืนยันรับของ'}</button>
        <button type="button" disabled={busy} className={secondaryBtn} onClick={onCancel}>ยกเลิก</button>
      </div>
    </div>
  )
}

function SplitForm({ job: j, busy, onSave, onCancel }: { job: Job; busy: boolean; onSave: (qty: number) => Promise<boolean>; onCancel: () => void }) {
  const [qty, setQty] = useState('')
  const n = wholeCount(qty) ?? 0
  const valid = n >= 1 && n < j.qty
  return (
    <div className="grid gap-2 rounded-xl bg-paper p-3">
      <p className="font-semibold">แบ่ง {j.no} ({j.qty.toLocaleString('th-TH')} {j.unit}) เป็น 2 งาน</p>
      <label className="grid gap-1 font-medium">จำนวนที่แยกเป็นงานใหม่ ({j.unit})
        <input type="number" min={1} max={j.qty - 1} inputMode="numeric" value={qty} onChange={e => setQty(e.target.value)} className={fieldClass} />
      </label>
      {valid && <p className="text-sm text-muted">งานเดิมเหลือ {(j.qty - n).toLocaleString('th-TH')} · งานใหม่ {n.toLocaleString('th-TH')} {j.unit} อยู่สถานีเดียวกัน คิวถัดจากงานเดิม</p>}
      <div className="grid grid-cols-2 gap-2">
        <button type="button" disabled={busy || !valid} className={valid ? primaryBtn : dangerBtn} onClick={() => void onSave(n)}>
          {busy ? 'กำลังบันทึก…' : valid ? 'บันทึกแบ่งงาน' : `ใส่ 1–${(j.qty - 1).toLocaleString('th-TH')}`}
        </button>
        <button type="button" disabled={busy} className={secondaryBtn} onClick={onCancel}>ยกเลิก</button>
      </div>
    </div>
  )
}

export function ContactLinks({ phone, mapUrl }: { phone?: string; mapUrl?: string }) {
  const tel = telHref(phone)
  if (!tel && !mapUrl) return null
  return (
    <div className="flex flex-wrap gap-2">
      {tel && <a href={tel} className="inline-flex min-h-11 items-center gap-1 rounded-xl border border-line bg-card px-3 font-semibold text-brand hover:bg-brand-soft">โทร {phone}</a>}
      {mapUrl && <a href={mapUrl} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center rounded-xl border border-line bg-card px-3 font-semibold text-brand hover:bg-brand-soft">เปิดแผนที่</a>}
    </div>
  )
}
