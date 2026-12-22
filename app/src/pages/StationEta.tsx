import { useId, useState } from 'react'
import { thaiDay, WORK_END, type Job } from '../proto/model'
import { checkEtaForm, etaPill, firstEtaInput } from '../proto/stationEta'
import { fromBangkokInput } from '../data/materialsCheck'
import { DateTimeInput } from '../components/DateTimeInput'
import { Pill } from '../components/ui'
import { fieldClass, okBtn, primaryBtn, secondaryBtn } from '../components/Dialog'
import { IconAlertCircle, IconCheck, IconClock } from '../components/icons'
import { Tr } from '../i18n/Tr'
import { useT, type Word } from '../i18n/lang'

export type SaveEta = (finishIso: string, reason: string | null, unchanged: boolean) => Promise<boolean>

const QUICK_TIMES = ['12:00', '15:00', WORK_END] as const

export function StationEtaForm({ job: j, now, busy, head, confirm, onSave, onCancel, starting = false }: {
  job: Job; now: Date; busy: boolean; head: Word; confirm: Word; onSave: SaveEta; onCancel: () => void; starting?: boolean
}) {
  const t = useT()
  const [value, setValue] = useState(() => firstEtaInput(j, now))
  const [reason, setReason] = useState('')
  const hintId = useId()
  const check = checkEtaForm(j, value, reason, now, starting)
  const day = value.split('T')[0] ?? ''
  const save = async () => {
    const at = fromBangkokInput(value)
    if (check.error || !at) return
    if (await onSave(at.toISOString(), check.needsReason ? reason.trim() || null : null, check.same)) setReason('')
  }
  return (
    <div data-station-eta="form" data-unsaved className="grid gap-3 rounded-xl border border-line bg-paper p-3">
      <p className="flex items-center gap-2 font-semibold"><IconClock className="size-5 shrink-0 text-brand" /><Tr th={head.th} vars={head.vars} /></p>
      {j.stationEta && (
        <p className="text-sm text-muted"><Tr inline th="เดิม: คาดว่าเสร็จ {at} น." vars={{ at: { at: j.stationEta.finish, time: true } }} /></p>
      )}
      <DateTimeInput label={t('คาดว่าเสร็จ')} value={value} min={thaiDay(now)} onChange={setValue} disabled={busy} />
      <span role="group" aria-label={t('เลือกเวลาเร็ว')} className="grid grid-cols-3 gap-2">
        {QUICK_TIMES.map(q => {
          const picked = value === `${day}T${q}`
          return (
            <button key={q} type="button" disabled={busy || !day} aria-pressed={picked} onClick={() => setValue(`${day}T${q}`)}
              className={`min-h-12 rounded-xl border text-base font-semibold ${picked ? 'border-brand bg-brand text-white' : 'border-line bg-card text-ink hover:bg-brand-soft'}`}>
              {q} <span className="text-sm font-normal">{t('น.')}</span>
            </button>
          )
        })}
      </span>
      {check.needsReason && (
        <label className="grid gap-1 font-semibold"><Tr th="เหตุผลที่เลื่อน" />
          <textarea rows={2} maxLength={300} disabled={busy} value={reason} onChange={e => setReason(e.target.value)} placeholder={t('เช่น หมึกหมด รอเติม · เครื่องเสีย')} className={`${fieldClass} py-2 font-normal`} />
          <span className="text-sm font-normal text-muted"><Tr th="แอดมินเห็นเหตุผลนี้เพื่อแจ้งลูกค้า" /></span>
        </label>
      )}
      {check.error && <p id={hintId} className="flex items-start gap-2 text-sm text-muted"><IconAlertCircle className="mt-0.5 size-4 shrink-0" /><Tr inline th={check.error} /></p>}
      <div className="grid grid-cols-[1fr_2fr] gap-2">
        <button type="button" disabled={busy} className={secondaryBtn} onClick={onCancel}><Tr th="ยกเลิก" /></button>
        <button type="button" disabled={busy || !!check.error} aria-describedby={check.error ? hintId : undefined} className={okBtn} onClick={() => void save()}>
          <IconCheck className="size-5 shrink-0" />{busy ? <Tr th="กำลังบันทึก…" /> : <Tr th={confirm.th} vars={confirm.vars} />}
        </button>
      </div>
    </div>
  )
}

// ป้ายเวลาคาดเสร็จของสถานีที่งานอยู่ + ปุ่มใส่/เลื่อนสำหรับคนที่กดสถานีนี้ได้
export function StationEtaLine({ job: j, now, canEdit, busy, onSave }: { job: Job; now: Date; canEdit: boolean; busy: boolean; onSave: SaveEta }) {
  const [editing, setEditing] = useState(false)
  const pill = etaPill(j, now)
  if (!pill) return null
  if (canEdit && editing) {
    return (
      <StationEtaForm job={j} now={now} busy={busy}
        head={{ th: j.stationEta ? 'เลื่อนเวลาคาดว่าสถานีนี้จะเสร็จ' : 'สถานีนี้คาดว่าจะเสร็จเมื่อไร' }}
        confirm={{ th: j.stationEta ? 'บันทึกเวลาใหม่' : 'บันทึกเวลา' }}
        onCancel={() => setEditing(false)}
        onSave={async (finish, reason, unchanged) => { const ok = await onSave(finish, reason, unchanged); if (ok) setEditing(false); return ok }} />
    )
  }
  const missing = !j.stationEta
  return (
    <div data-station-eta="line" className="grid gap-2">
      <p className="flex flex-wrap items-center gap-2">
        <Pill tone={pill.tone} wrap><IconClock className="size-4 shrink-0" /><Tr inline th={pill.text.th} vars={pill.text.vars} /></Pill>
        {j.stationEta?.reason && <span className="text-sm break-words text-muted"><Tr inline th="เหตุผลที่เลื่อนล่าสุด: {reason}" vars={{ reason: j.stationEta.reason }} /></span>}
      </p>
      {canEdit && (
        <button type="button" disabled={busy} className={missing ? primaryBtn : secondaryBtn} onClick={() => setEditing(true)}>
          <IconClock className="size-5 shrink-0" /><Tr th={missing ? 'ใส่เวลาคาดว่าเสร็จ' : 'เลื่อนเวลาคาดว่าเสร็จ'} />
        </button>
      )}
    </div>
  )
}
