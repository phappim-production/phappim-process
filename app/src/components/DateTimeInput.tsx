import { useState } from 'react'
import { useLang, useT } from '../i18n/lang'
import {
  buddhistYear, dayAllowed, daysInMonth, fitDay, HOURS, inRange, joinDate, joinTime, minuteOptions, monthAllowed, MONTHS_TH,
  splitDate, splitTime, yearOptions, type DateParts,
} from '../proto/dateParts'

const selectClass = 'min-h-12 w-full min-w-0 rounded-xl border border-line bg-card px-2 text-base focus-visible:outline-2 focus-visible:outline-brand disabled:bg-paper disabled:text-muted'
const bangkokToday = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Bangkok' })
const pad = (n: number) => String(n).padStart(2, '0')

type DateProps = {
  value: string; onChange: (value: string) => void; min?: string; max?: string; disabled?: boolean; id?: string; label?: string; invalid?: boolean
}

// ช่องวันที่ของเบราว์เซอร์แสดงตามภาษาเครื่อง (เดือน/วัน/ปี ค.ศ.) จึงให้เลือกวัน · เดือน · ปี เอง และเก็บค่าเป็น YYYY-MM-DD
export function DateInput({ value, onChange, min, max, disabled, id, label = 'วันที่', invalid }: DateProps) {
  const t = useT(), lang = useLang()
  const [parts, setParts] = useState<DateParts>(() => splitDate(value))
  const [seen, setSeen] = useState(value)
  if (value !== seen) {
    setSeen(value)
    if (value !== joinDate(parts)) setParts(splitDate(value))
  }
  const joined = joinDate(parts)
  const outside = !!joined && !inRange(joined, min, max)
  const pick = (key: keyof DateParts, v: string) => {
    const next = fitDay({ ...parts, [key]: v })
    setParts(next)
    const iso = joinDate(next)
    const out = iso && inRange(iso, min, max) ? iso : ''
    setSeen(out)
    onChange(out)
  }
  const days = parts.y && parts.m ? daysInMonth(Number(parts.y), Number(parts.m)) : 31
  const years = yearOptions(value || joined, bangkokToday(), min, max)
  const bad = invalid || outside
  const cls = `${selectClass} ${bad ? 'border-danger' : ''}`
  return (
    <span data-date-input data-value={value} className="grid gap-1">
      <span className="grid grid-cols-[1fr_1.2fr_1.3fr] gap-1">
        <select id={id} data-part="d" aria-label={`${label} ${t('วัน')}`} aria-invalid={bad || undefined} disabled={disabled} value={parts.d} onChange={e => pick('d', e.target.value)} className={cls}>
          <option value="">{t('วัน')}</option>
          {Array.from({ length: days }, (_, i) => pad(i + 1)).map(d => (
            <option key={d} value={d} disabled={!dayAllowed(parts.y, parts.m, d, min, max)}>{Number(d)}</option>
          ))}
        </select>
        <select data-part="m" aria-label={`${label} ${t('เดือน')}`} aria-invalid={bad || undefined} disabled={disabled} value={parts.m} onChange={e => pick('m', e.target.value)} className={cls}>
          <option value="">{t('เดือน')}</option>
          {MONTHS_TH.map((name, i) => (
            <option key={name} value={pad(i + 1)} disabled={!monthAllowed(parts.y, pad(i + 1), min, max)}>{lang === 'my' ? i + 1 : name}</option>
          ))}
        </select>
        <select data-part="y" aria-label={`${label} ${t('ปี')}`} aria-invalid={bad || undefined} disabled={disabled} value={parts.y} onChange={e => pick('y', e.target.value)} className={cls}>
          <option value="">{t('ปี')}</option>
          {years.map(y => <option key={y} value={y}>{lang === 'my' ? y : buddhistYear(y)}</option>)}
        </select>
      </span>
      {outside && <span role="alert" className="text-sm font-medium text-danger">{t('วันที่นี้เลือกไม่ได้ · เลือกวันใหม่')}</span>}
    </span>
  )
}

type TimeProps = { value: string; onChange: (value: string) => void; disabled?: boolean; id?: string; label?: string }

// ช่องเวลาของเบราว์เซอร์แสดง AM/PM ตามภาษาเครื่อง จึงให้เลือกชั่วโมง 00–23 เอง
export function TimeInput({ value, onChange, disabled, id, label = 'เวลา' }: TimeProps) {
  const t = useT()
  const [parts, setParts] = useState(() => splitTime(value))
  const [seen, setSeen] = useState(value)
  if (value !== seen) {
    setSeen(value)
    if (value !== joinTime(parts.h, parts.m)) setParts(splitTime(value))
  }
  const pick = (h: string, m: string) => {
    const next = { h, m: h && !m ? '00' : m }
    setParts(next)
    const out = joinTime(next.h, next.m)
    setSeen(out)
    onChange(out)
  }
  return (
    <span data-time-input data-value={value} className="grid grid-cols-[1fr_auto_1fr_auto] items-center gap-1">
      <select id={id} data-part="h" aria-label={`${label} ${t('ชั่วโมง')}`} disabled={disabled} value={parts.h} onChange={e => pick(e.target.value, parts.m)} className={selectClass}>
        <option value="">{t('ชม.')}</option>
        {HOURS.map(h => <option key={h} value={h}>{h}</option>)}
      </select>
      <b aria-hidden>:</b>
      <select data-part="m" aria-label={`${label} ${t('นาที')}`} disabled={disabled} value={parts.m} onChange={e => pick(parts.h, e.target.value)} className={selectClass}>
        <option value="">{t('นาที')}</option>
        {minuteOptions(parts.m).map(m => <option key={m} value={m}>{m}</option>)}
      </select>
      <span className="text-sm text-muted">{t('น.')}</span>
    </span>
  )
}

type DateTimeProps = Omit<DateProps, 'min' | 'max' | 'invalid'> & { min?: string }

export function DateTimeInput({ value, onChange, disabled, id, label = 'วันเวลา', min }: DateTimeProps) {
  const [day, time] = value.split('T')
  const [draftDay, setDraftDay] = useState(day ?? '')
  const [draftTime, setDraftTime] = useState((time ?? '').slice(0, 5))
  const [seen, setSeen] = useState(value)
  if (value !== seen) {
    setSeen(value)
    setDraftDay(day ?? ''); setDraftTime((time ?? '').slice(0, 5))
  }
  const emit = (d: string, tm: string) => {
    const out = d && tm ? `${d}T${tm}` : ''
    setSeen(out)
    onChange(out)
  }
  return (
    <span data-datetime-input data-value={value} className="@container grid gap-2">
      <span className="grid gap-2 @lg:grid-cols-[3fr_2fr]">
      <DateInput id={id} label={label} disabled={disabled} value={draftDay} min={min?.slice(0, 10)} onChange={d => { setDraftDay(d); emit(d, draftTime) }} />
      <TimeInput label={label} disabled={disabled} value={draftTime} onChange={tm => { setDraftTime(tm); emit(draftDay, tm) }} />
      </span>
    </span>
  )
}
