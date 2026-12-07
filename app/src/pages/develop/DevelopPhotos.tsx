import { useEffect, useId, useMemo, useState } from 'react'
import { secondaryBtn } from '../../components/Dialog'
import { IconCamera, IconX } from '../../components/icons'
import { mockupThumbUrl, signMockups } from '../../data/mockups'
import { MAX_DEVELOP_PHOTOS } from '../../data/develop'

function useSignedPhotos(paths: readonly string[]): ReadonlyMap<string, string> {
  const [urls, setUrls] = useState<ReadonlyMap<string, string>>(new Map())
  const key = paths.join('|')
  useEffect(() => {
    let alive = true
    const list = key ? key.split('|') : []
    if (list.length) void signMockups(list).then(u => { if (alive) setUrls(u) })
    return () => { alive = false }
  }, [key])
  return urls
}

export function PhotoStrip({ paths, label }: { paths: readonly string[]; label: string }) {
  const urls = useSignedPhotos(paths)
  if (!paths.length) return null
  return (
    <ul className="flex flex-wrap gap-3">
      {paths.map((p, i) => {
        const url = urls.get(p)
        return (
          <li key={p}>
            {url
              ? <a href={url} target="_blank" rel="noreferrer"><img src={mockupThumbUrl(url)} alt={`${label}ที่ ${i + 1}`} className="size-24 rounded-lg border border-line object-cover print:size-20" /></a>
              : <span className="grid size-24 place-items-center rounded-lg border border-line bg-paper text-sm text-muted print:size-20">{label} {i + 1}</span>}
          </li>
        )
      })}
    </ul>
  )
}

// รูปเดิม (path ในระบบแล้ว) + รูปใหม่ที่ยังไม่อัปโหลด · อัปโหลดตอนกดบันทึกครั้งเดียว
export function PhotoPicker({ kept, files, onKept, onFiles, disabled, label, max = MAX_DEVELOP_PHOTOS }: {
  kept: string[]; files: File[]; onKept: (p: string[]) => void; onFiles: (f: File[]) => void; disabled: boolean; label: string; max?: number
}) {
  const inputId = useId()
  const urls = useSignedPhotos(kept)
  const previews = useMemo(() => files.map(f => URL.createObjectURL(f)), [files])
  useEffect(() => () => previews.forEach(u => URL.revokeObjectURL(u)), [previews])
  const [dropped, setDropped] = useState(0)
  const room = max - kept.length - files.length
  const tiles = [
    ...kept.map((p, i) => ({ key: p, src: urls.get(p) ? mockupThumbUrl(urls.get(p) ?? '') : '', remove: () => onKept(kept.filter((_, j) => j !== i)) })),
    ...files.map((f, i) => ({ key: `${f.name}-${i}-${f.size}`, src: previews[i] ?? '', remove: () => onFiles(files.filter((_, j) => j !== i)) })),
  ]
  return (
    <div className="grid gap-2">
      {tiles.length > 0 && (
        <ul className="flex flex-wrap gap-4 pt-2">
          {tiles.map((t, i) => (
            <li key={t.key} className="relative">
              {t.src
                ? <img src={t.src} alt={`${label}ที่ ${i + 1}`} className="size-20 rounded-lg border border-line object-cover" />
                : <span className="grid size-20 place-items-center rounded-lg border border-line bg-paper text-sm text-muted">รูปที่ {i + 1}</span>}
              <button type="button" disabled={disabled} aria-label={`ไม่ใช้${label}ที่ ${i + 1}`} onClick={t.remove}
                className="absolute -top-4 -right-4 grid size-12 place-items-center text-danger disabled:opacity-60">
                <span className="grid size-8 place-items-center rounded-full border border-line bg-card"><IconX className="size-4" /></span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <input id={inputId} type="file" accept="image/jpeg,image/png,image/webp" multiple className="sr-only" disabled={disabled || room <= 0}
        onChange={e => {
          const picked = [...(e.target.files ?? [])]
          e.target.value = ''
          setDropped(Math.max(0, picked.length - room))
          onFiles([...files, ...picked.slice(0, Math.max(0, room))])
        }} />
      <label htmlFor={inputId} aria-disabled={disabled || room <= 0}
        className={`${secondaryBtn} justify-self-start ${disabled || room <= 0 ? 'pointer-events-none opacity-60' : 'cursor-pointer'}`}>
        <IconCamera className="size-5 shrink-0" />{room <= 0 ? `ครบ ${max} รูปแล้ว` : `ถ่าย / เลือก${label}`}
      </label>
      {dropped > 0 && <p role="status" className="text-warn">ไม่ได้ใส่อีก {dropped} รูปที่เกิน {max} รูป</p>}
    </div>
  )
}
