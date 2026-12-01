import { useEffect, useId, useState } from 'react'
import { dangerBtn, primaryBtn, secondaryBtn } from '../../components/Dialog'
import { IconCamera, IconX } from '../../components/icons'
import { mockupThumbUrl, signMockups } from '../../data/mockups'
import { MAX_BILL_PHOTOS, type StockPhoto } from '../../data/stock'
import { uploadBills } from '../../data/stockBills'

export function PickBills({ files, onChange, disabled }: { files: File[]; onChange: (files: File[]) => void; disabled: boolean }) {
  const inputId = useId()
  const [dropped, setDropped] = useState(0)
  const room = MAX_BILL_PHOTOS - files.length
  return (
    <div className="grid gap-2">
      <span className="font-medium">รูปบิล / รูปของที่รับ (ไม่บังคับ · ไม่เกิน {MAX_BILL_PHOTOS} รูป)</span>
      {files.length > 0 && (
        <ul className="grid gap-1">
          {files.map((f, i) => (
            <li key={`${f.name}-${i}`} className="flex min-h-12 items-center gap-2 rounded-xl border border-line px-3">
              <span className="min-w-0 flex-1 truncate">รูปที่ {i + 1} · {f.name}</span>
              <button type="button" aria-label={`ไม่ใช้รูปที่ ${i + 1}`} disabled={disabled} onClick={() => onChange(files.filter((_, j) => j !== i))}
                className="grid size-12 place-items-center text-danger disabled:opacity-60"><IconX className="size-4" /></button>
            </li>
          ))}
        </ul>
      )}
      <input id={inputId} type="file" accept="image/jpeg,image/png,image/webp" multiple className="sr-only" disabled={disabled || room <= 0}
        onChange={e => {
          const picked = [...(e.target.files ?? [])]
          e.target.value = ''
          setDropped(Math.max(0, files.length + picked.length - MAX_BILL_PHOTOS))
          onChange([...files, ...picked].slice(0, MAX_BILL_PHOTOS))
        }} />
      <label htmlFor={inputId} aria-disabled={disabled || room <= 0}
        className={`${secondaryBtn} justify-self-start ${disabled || room <= 0 ? 'pointer-events-none opacity-60' : 'cursor-pointer'}`}>
        <IconCamera className="size-5 shrink-0" />{room <= 0 ? `ครบ ${MAX_BILL_PHOTOS} รูปแล้ว` : 'ถ่าย / เลือกรูปบิล'}
      </label>
      {dropped > 0 && <p role="status" className="text-warn">ไม่ได้ใส่อีก {dropped} รูปที่เกิน {MAX_BILL_PHOTOS} รูป</p>}
    </div>
  )
}

export function BillPhotos({ photos, canEdit, busy, onAttach, onRemove }: {
  photos: StockPhoto[]; canEdit: boolean; busy: boolean
  onAttach: (paths: string[]) => Promise<boolean>; onRemove: (photo: StockPhoto) => Promise<boolean>
}) {
  const [urls, setUrls] = useState<ReadonlyMap<string, string>>(new Map())
  const [uploading, setUploading] = useState(false)
  const [problem, setProblem] = useState('')
  const [removing, setRemoving] = useState<number | null>(null)
  const inputId = useId()
  const key = photos.map(p => p.path).join('|')
  useEffect(() => {
    let alive = true
    const paths = key ? key.split('|') : []
    if (paths.length) void signMockups(paths).then(u => { if (alive) setUrls(u) })
    return () => { alive = false }
  }, [key])
  const room = MAX_BILL_PHOTOS - photos.length

  async function attach(files: File[]) {
    setProblem('')
    const extra = Math.max(0, files.length - room)
    setUploading(true)
    const up = await uploadBills(files.slice(0, Math.max(0, room)))
    setUploading(false)
    if (!up.ok) { setProblem(up.reason); return }
    if (up.paths.length) await onAttach(up.paths)
    if (extra > 0) setProblem(`ไม่ได้แนบอีก ${extra} รูปที่เกิน ${MAX_BILL_PHOTOS} รูปต่อรายการ`)
  }

  if (!photos.length && !canEdit) return null
  return (
    <div className="grid gap-2">
      {photos.length > 0 && (
        <ul className="flex flex-wrap gap-4 pt-2">
          {photos.map((p, i) => {
            const url = urls.get(p.path)
            return (
              <li key={p.id} className="relative">
                {url
                  ? <a href={url} target="_blank" rel="noreferrer"><img src={mockupThumbUrl(url)} alt={`รูปบิลที่ ${i + 1}`} className="size-20 rounded-lg border border-line object-cover" /></a>
                  : <span className="grid size-20 place-items-center rounded-lg border border-line bg-paper text-sm text-muted">รูปที่ {i + 1}</span>}
                {canEdit && (
                  <button type="button" disabled={busy || uploading} aria-label={`ลบรูปบิลที่ ${i + 1}`} onClick={() => setRemoving(p.id)}
                    className="absolute -top-4 -right-4 grid size-12 place-items-center text-danger disabled:opacity-60">
                    <span className="grid size-8 place-items-center rounded-full border border-line bg-card"><IconX className="size-4" /></span>
                  </button>
                )}
              </li>
            )
          })}
        </ul>
      )}
      {canEdit && removing !== null && (() => {
        const n = photos.findIndex(p => p.id === removing)
        const photo = photos[n]
        if (!photo) return null
        return (
          <div className="grid gap-2 rounded-xl bg-danger-soft p-3">
            <p className="font-medium text-danger">ลบรูปบิลที่ {n + 1}? (ระบบเก็บว่าใครลบ · แนบรูปเดิมกลับได้)</p>
            <div className="grid grid-cols-2 gap-2 sm:flex">
              <button type="button" className={secondaryBtn} disabled={busy} onClick={() => setRemoving(null)}>ไม่ลบ</button>
              <button type="button" className={dangerBtn} disabled={busy} onClick={() => void onRemove(photo).then(() => setRemoving(null))}>ลบรูปนี้</button>
            </div>
          </div>
        )
      })()}
      {canEdit && room > 0 && (<>
        <input id={inputId} type="file" accept="image/jpeg,image/png,image/webp" multiple className="sr-only" disabled={busy || uploading}
          onChange={e => { const picked = [...(e.target.files ?? [])]; e.target.value = ''; if (picked.length) void attach(picked) }} />
        <label htmlFor={inputId} aria-disabled={busy || uploading}
          className={`${photos.length ? secondaryBtn : primaryBtn} justify-self-start ${busy || uploading ? 'pointer-events-none opacity-60' : 'cursor-pointer'}`}>
          <IconCamera className="size-5 shrink-0" />{uploading ? 'กำลังอัปโหลดรูป…' : photos.length ? 'แนบรูปบิลเพิ่ม' : 'แนบรูปบิล'}
        </label>
      </>)}
      {problem && <p role="alert" className="rounded-xl bg-danger-soft px-3 py-2 font-medium text-danger">{problem}</p>}
    </div>
  )
}
