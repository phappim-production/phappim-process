import { useEffect, useId, useMemo, useState, type ReactNode } from 'react'
import { STEPS, type StepState } from '../../data/claims'
import { STATION_NAME, type StationCode } from '../../proto/model'
import { STATION_THEME } from '../../components/stationTheme'
import { StationIcon } from '../../components/StationNav'
import { digitsOnly, numericText } from '../../components/numericInput'
import { IconCamera, IconImage, IconMinus, IconPlus, IconX } from '../../components/icons'
import { mockupThumbUrl } from '../../data/mockups'
import { useSignedPhotos } from '../../data/useSignedPhotos'
import { secondaryBtn } from '../../components/Dialog'
import { Tr } from '../../i18n/Tr'
import { useT } from '../../i18n/lang'

const STEP_BAR: Record<StepState, string> = { done: 'bg-ok', wait: 'bg-warn', doing: 'bg-info', skip: 'bg-line', todo: 'bg-line' }

export function StepBar({ steps }: { steps: readonly StepState[] }) {
  return (
    <ol className="grid grid-cols-5 gap-1.5">
      {steps.map((s, i) => {
        const now = s === 'wait' || s === 'doing'
        return (
          <li key={STEPS[i]} aria-current={now ? 'step' : undefined} className="grid min-w-0 content-start gap-1">
            <span className={`h-2 rounded-full ${STEP_BAR[s]}`} />
            <span className={`text-sm leading-tight ${now ? 'font-bold text-ink' : s === 'skip' ? 'text-muted line-through' : 'text-muted'}`}><Tr th={STEPS[i]!} /></span>
          </li>
        )
      })}
    </ol>
  )
}

export function Choice({ on, onClick, title, sub, disabled, why }: { on: boolean; onClick: () => void; title: string; sub?: string; disabled?: boolean; why?: string | null }) {
  return (
    <button type="button" onClick={onClick} aria-pressed={on} disabled={disabled || !!why}
      className={`grid min-h-12 w-full gap-0.5 rounded-xl border px-4 py-2.5 text-left text-base disabled:cursor-not-allowed disabled:bg-paper disabled:text-muted ${on ? 'border-brand bg-brand-soft ring-1 ring-brand' : 'border-line bg-card hover:border-brand'}`}>
      <span className="font-semibold"><Tr th={title} /></span>
      {(why || sub) && <span className={why ? 'text-sm text-warn' : 'text-sm text-muted'}><Tr th={why ?? sub ?? ''} /></span>}
    </button>
  )
}

export function StationPick({ stations, value, onPick, label, disabled }: {
  stations: readonly StationCode[]; value: StationCode | null; onPick: (s: StationCode) => void; label: string; disabled?: boolean
}) {
  const t = useT()
  return (
    <div role="group" aria-label={t(label)} className="grid grid-cols-2 gap-3 p-1 sm:grid-cols-[repeat(auto-fit,minmax(8.5rem,1fr))]">
      {stations.map(s => (
        <button key={s} type="button" disabled={disabled} aria-pressed={value === s} onClick={() => onPick(s)}
          className={`flex min-h-16 items-center justify-center gap-2 rounded-xl px-2 text-base font-bold text-white disabled:opacity-60 ${STATION_THEME[s].solid} ${value === s ? 'ring-4 ring-ink ring-offset-2 ring-offset-card' : ''}`}>
          <StationIcon station={s} className="size-6 shrink-0" /><Tr th={STATION_NAME[s]} />
        </button>
      ))}
    </div>
  )
}

export function StationChip({ station }: { station: StationCode }) {
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-base font-bold text-white ${STATION_THEME[station].solid}`}>
      <StationIcon station={station} className="size-5 shrink-0" /><Tr th={STATION_NAME[station]} />
    </span>
  )
}

export function Stepper({ label, value, min = 0, max, onChange, disabled }: {
  label: string; value: number; min?: number; max: number; onChange: (n: number) => void; disabled?: boolean
}) {
  const t = useT()
  const name = t(label)
  const [empty, setEmpty] = useState(false)
  const set = (n: number) => onChange(Math.max(min, Math.min(max, n)))
  const btn = 'grid size-13 shrink-0 place-items-center rounded-xl border border-line bg-card text-brand hover:bg-brand-soft disabled:opacity-40'
  return (
    <span className="inline-flex items-center gap-2">
      <button type="button" className={btn} disabled={disabled || value <= min} aria-label={t('ลด{name} 1', { name })} onClick={() => set(value - 1)}><IconMinus className="size-6" /></button>
      <input {...numericText} aria-label={name} disabled={disabled} value={empty ? '' : String(value)} onFocus={e => e.target.select()} onBlur={() => setEmpty(false)}
        onChange={e => { const typed = digitsOnly(e.target.value).slice(0, 6); setEmpty(!typed); if (typed) set(Number(typed)) }}
        className="h-13 w-18 min-w-0 rounded-xl border border-line bg-card pb-1 text-center text-2xl font-bold tabular-nums focus-visible:outline-2 focus-visible:outline-brand" />
      <button type="button" className={btn} disabled={disabled || value >= max} aria-label={t('เพิ่ม{name} 1', { name })} onClick={() => set(value + 1)}><IconPlus className="size-6" /></button>
    </span>
  )
}

export function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 border-b border-line py-2.5 last:border-b-0">
      <dt className="text-muted"><Tr th={label} /></dt><dd className="min-w-0 text-right font-semibold break-words">{children}</dd>
    </div>
  )
}

function PhotoTile({ src, name, n, disabled, onRemove }: { src: string | undefined; name: string; n: number; disabled: boolean; onRemove: () => void }) {
  const t = useT()
  const box = 'h-24 w-full rounded-xl border border-line sm:h-28'
  return (
    <li className="relative">
      {src ? <img src={src} alt={`${name} ${n}`} className={`${box} object-cover`} />
        : <span className={`${box} grid place-items-center bg-paper text-muted`}><IconImage className="size-6" /><span className="sr-only">{`${name} ${n}`}</span></span>}
      <button type="button" disabled={disabled} aria-label={t('ไม่ใช้รูปที่ {n}', { n })} onClick={onRemove}
        className="absolute -top-2 -right-2 grid size-12 place-items-center text-danger disabled:opacity-60">
        <span className="grid size-8 place-items-center rounded-full border border-line bg-card"><IconX className="size-4" /></span>
      </button>
    </li>
  )
}

const NO_PHOTOS: readonly string[] = []

export function PhotoInput({ files, onFiles, kept = NO_PHOTOS, onKept, max, disabled, label }: {
  files: File[]; onFiles: (f: File[]) => void; kept?: readonly string[]; onKept?: (paths: string[]) => void; max: number; disabled: boolean; label: string
}) {
  const id = useId()
  const t = useT()
  const previews = useMemo(() => files.map(f => URL.createObjectURL(f)), [files])
  useEffect(() => () => previews.forEach(u => URL.revokeObjectURL(u)), [previews])
  const [dropped, setDropped] = useState(0)
  const urls = useSignedPhotos(kept)
  const room = max - kept.length - files.length
  return (
    <div className="grid gap-2">
      {kept.length + files.length > 0 && (
        <ul className="grid grid-cols-3 gap-3">
          {kept.map((path, i) => {
            const url = urls.get(path)
            return <PhotoTile key={path} src={url && mockupThumbUrl(url)} name={t(label)} n={i + 1} disabled={disabled} onRemove={() => { setDropped(0); onKept?.(kept.filter(p => p !== path)) }} />
          })}
          {files.map((f, i) => (
            <PhotoTile key={`${f.name}-${i}-${f.size}`} src={previews[i]} name={t(label)} n={kept.length + i + 1} disabled={disabled}
              onRemove={() => { setDropped(0); onFiles(files.filter((_, j) => j !== i)) }} />
          ))}
        </ul>
      )}
      <input id={id} type="file" accept="image/jpeg,image/png,image/webp" multiple className="peer sr-only" disabled={disabled || room <= 0}
        onChange={e => {
          const picked = [...(e.target.files ?? [])]
          e.target.value = ''
          setDropped(Math.max(0, picked.length - room))
          onFiles([...files, ...picked.slice(0, Math.max(0, room))])
        }} />
      <label htmlFor={id} className={`${secondaryBtn} justify-self-start peer-focus-visible:outline-2 ${disabled || room <= 0 ? 'pointer-events-none opacity-60' : 'cursor-pointer'}`}>
        <IconCamera className="size-5 shrink-0" />{room <= 0 ? <Tr th="ครบ {max} รูปแล้ว" vars={{ max }} /> : <Tr th="ถ่าย / เลือกรูป" />}
      </label>
      {dropped > 0 && <p role="status" className="text-warn"><Tr th="ไม่ได้ใส่อีก {n} รูปที่เกิน {max} รูป" vars={{ n: dropped, max }} /></p>}
    </div>
  )
}
