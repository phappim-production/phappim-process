import type { Job } from '../proto/model'
import { SYMPTOM_NAME } from '../data/claims'
import { mockupThumbUrl } from '../data/mockups'
import { useSignedPhotos } from '../data/useSignedPhotos'
import { Tr } from '../i18n/Tr'
import { useT } from '../i18n/lang'
import { IconImage, IconReturn } from './icons'

// แดง ส้ม ฟ้า เขียว มีความหมายตายตัวแล้ว ป้ายงานเคลมจึงใช้สีดำ
export function ClaimPill({ big }: { big?: boolean }) {
  return (
    <span className={`inline-flex shrink-0 items-center gap-1.5 bg-ink font-bold whitespace-nowrap text-white ${big ? 'rounded-xl px-3 py-1.5 text-base' : 'rounded-full px-2.5 py-0.5 text-xs'}`}>
      <IconReturn className={big ? 'size-5 shrink-0' : 'size-4 shrink-0'} /><Tr th="งานเคลม" />
    </span>
  )
}

export function ClaimPhotos({ paths, label, max, big }: { paths: readonly string[]; label: string; max?: number; big?: boolean }) {
  const t = useT()
  const shown = max ? paths.slice(0, max) : paths
  const urls = useSignedPhotos(shown)
  if (!shown.length) return null
  return (
    <ul className="grid grid-cols-3 gap-2">
      {shown.map((p, i) => {
        const url = urls.get(p)
        const name = `${t(label)} ${i + 1}`
        const box = `w-full rounded-xl border border-line bg-paper ${big ? 'h-32 sm:h-40' : 'h-24 sm:h-28'}`
        return (
          <li key={p}>
            {url
              ? <a href={url} target="_blank" rel="noreferrer" aria-label={t('เปิด{name}เต็มจอ', { name })}><img src={mockupThumbUrl(url)} alt={name} loading="lazy" decoding="async" className={`${box} object-cover`} /></a>
              : <span className={`${box} grid place-items-center text-muted`}><IconImage className="size-6" /><span className="sr-only">{name}</span></span>}
          </li>
        )
      })}
    </ul>
  )
}

export function ClaimNote({ job: j, big }: { job: Job; big?: boolean }) {
  const c = j.claim
  if (!c) return null
  const what = c.symptoms.map(s => ({ th: SYMPTOM_NAME[s] }))
  const note = c.finding || c.detail
  return (
    <div className="grid gap-2" data-claim-note>
      <ClaimPhotos paths={c.photos} label="รูปของเสีย" max={3} big={big} />
      {j.phase !== 'done' && (
        <div className="grid gap-0.5 rounded-xl bg-danger-soft px-3 py-2 text-danger">
          <p className="text-base font-bold">{c.decision === 'remake' ? <Tr th="ผลิตใหม่ · ของเดิม: {what}" vars={{ what }} /> : <Tr th="ต้องแก้: {what}" vars={{ what }} />}</p>
          {note && <p className="text-base break-words">{note}</p>}
          {c.sizes && <p className="text-base font-semibold"><Tr inline th="ไซซ์ {sizes}" vars={{ sizes: c.sizes }} /></p>}
        </div>
      )}
    </div>
  )
}
