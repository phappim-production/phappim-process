import { useMemo, useState } from 'react'
import { Card } from '../../components/ui'
import { TONE, type Tone } from '../../components/tone'
import { fieldClass, primaryBtn, secondaryBtn } from '../../components/Dialog'
import { IconPlus, IconSearch } from '../../components/icons'
import { canReceiveClaim, type EmployeeRole } from '../../auth/access'
import { claimMatches, inTab, sortClaims, todayBangkok, type Claim, type ClaimTab } from '../../data/claims'
import { Tr } from '../../i18n/Tr'
import { useT } from '../../i18n/lang'
import { ClaimCard } from './ClaimCard'
import { ClaimDetail } from './ClaimDetail'
import { ReceiveClaim } from './ReceiveClaim'
import { CLOSED_LIMIT, useClaims } from './useClaims'

const TILES: readonly (readonly [ClaimTab, string, Tone])[] = [
  ['open', 'ยังไม่ปิดทั้งหมด', 'brand'], ['inspect', 'รอ QC ตรวจของคืน', 'warn'], ['decide', 'รอผู้บริหารตัดสิน', 'warn'],
  ['making', 'กำลังแก้ / ผลิตใหม่', 'info'], ['return', 'รอส่งคืนลูกค้า', 'warn'],
]
const SHELL = 'mx-auto grid w-full max-w-5xl grid-cols-[minmax(0,1fr)] gap-4 p-3 sm:p-6'

export default function ClaimsPage({ role, openId, newFor }: { role: EmployeeRole; openId: string; newFor: string | null }) {
  const [now] = useState(() => new Date())
  if (newFor === null) return <Claims key={openId} role={role} openId={openId} />
  if (canReceiveClaim(role)) return <ReceiveClaim key={newFor} jobId={newFor} now={now} />
  return (
    <div className={SHELL}>
      <Card className="grid justify-items-start gap-3 p-5">
        <p role="alert"><Tr th="แอดมินเป็นคนรับเคลม" /></p>
        <a href="#/claims" className={secondaryBtn}><Tr th="← งานเคลมทั้งหมด" /></a>
      </Card>
    </div>
  )
}

function Claims({ role, openId }: { role: EmployeeRole; openId: string }) {
  const id = /^\d{1,15}$/.test(openId) ? Number(openId) : null
  const { state, refresh } = useClaims(id)
  if (state.status === 'loading') return <div className={SHELL}><p role="status" className="text-muted"><Tr th="กำลังโหลดงานเคลม…" /></p></div>
  if (state.status === 'error') {
    return (
      <div className={SHELL}>
        <Card className="grid justify-items-start gap-3 p-5">
          <p role="alert" className="text-danger"><Tr th={state.message.th} vars={state.message.vars} /></p>
          <button type="button" className={secondaryBtn} onClick={() => void refresh()}><Tr th="ลองอีกครั้ง" /></button>
        </Card>
      </div>
    )
  }
  const claim = id === null ? undefined : state.claims.find(c => c.id === id)
  return (
    <div className={SHELL}>
      {state.stale && (
        <div role="alert" className="flex flex-wrap items-center gap-2 rounded-xl bg-warn-soft p-3 text-warn">
          <span className="min-w-0 flex-1 font-semibold"><Tr th="อัปเดตข้อมูลล่าสุดไม่สำเร็จ · ที่เห็นอาจไม่ใช่ล่าสุด" /></span>
          <button type="button" className={secondaryBtn} onClick={() => void refresh()}><Tr th="ลองอีกครั้ง" /></button>
        </div>
      )}
      {claim ? <ClaimDetail claim={claim} names={state.names} role={role} now={state.at} onSaved={refresh} /> : openId ? (
        <Card className="grid justify-items-start gap-3 p-5">
          <p role="alert" className="text-danger"><Tr th="ไม่พบใบเคลมนี้" /></p>
          <a href="#/claims" className={secondaryBtn}><Tr th="← งานเคลมทั้งหมด" /></a>
        </Card>
      ) : <ClaimList claims={state.claims} role={role} now={state.at} />}
    </div>
  )
}

function ClaimList({ claims, role, now }: { claims: Claim[]; role: EmployeeRole; now: Date }) {
  const t = useT()
  const today = todayBangkok(now)
  const [tab, setTab] = useState<ClaimTab>('open')
  const [query, setQuery] = useState('')
  const sorted = useMemo(() => sortClaims(claims, today), [claims, today])
  const searching = !!query.trim()
  const shown = sorted.filter(c => (searching || inTab(c, tab)) && claimMatches(c, query))
  const closed = claims.filter(c => inTab(c, 'closed')).length
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold"><Tr inline th="งานเคลม" /></h1>
          <p className="text-muted"><Tr th="งานที่ลูกค้าแจ้งเคลมหลังรับของแล้ว" /></p>
        </div>
        {canReceiveClaim(role) && <a href="#/claims?new=" className={`${primaryBtn} w-full sm:w-auto`}><IconPlus className="size-5" /><Tr th="รับเคลมใหม่" /></a>}
      </div>
      <div role="group" aria-label={t('กรองตามขั้น')} className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {TILES.map(([key, name, tone]) => {
          const n = claims.filter(c => inTab(c, key)).length
          const on = tab === key && !searching
          return (
            <button key={key} type="button" aria-pressed={on} onClick={() => { setTab(key); setQuery('') }}
              className={`grid min-h-20 content-start gap-1 rounded-2xl border bg-card p-3 text-left shadow-card hover:border-brand sm:p-4 ${key === 'open' ? 'col-span-2 sm:col-span-1' : ''} ${on ? 'border-brand ring-2 ring-brand/20' : 'border-line'}`}>
              <span className={`text-3xl leading-none font-bold tabular-nums ${n === 0 || key === 'open' ? 'text-ink' : TONE[tone].text}`}>{n}</span>
              <span className="text-base leading-tight"><Tr th={name} /></span>
            </button>
          )
        })}
      </div>
      <label className="relative block">
        <span className="sr-only">{t('ค้นเลขงาน ลูกค้า หรือชื่องาน')}</span>
        <IconSearch className="pointer-events-none absolute top-1/2 left-3 size-5 -translate-y-1/2 text-muted" />
        <input type="search" value={query} onChange={e => setQuery(e.target.value)} placeholder={t('ค้นเลขงาน ลูกค้า หรือชื่องาน')} className={`${fieldClass} pl-11`} />
      </label>
      {shown.length === 0 ? (
        <Card className="p-5"><p className="text-muted"><Tr th={searching ? 'ไม่พบงานเคลมตามคำค้นนี้' : tab === 'open' ? 'ไม่มีงานเคลมที่ยังไม่ปิด' : 'ไม่มีงานเคลมในขั้นนี้'} /></p></Card>
      ) : <ul className="grid grid-cols-[minmax(0,1fr)] gap-3">{shown.map(c => <li key={c.id}><ClaimCard claim={c} today={today} /></li>)}</ul>}
      {(searching || tab === 'closed') && closed >= CLOSED_LIMIT && <p className="text-muted"><Tr th="แสดงใบที่ปิดแล้ว {n} ใบล่าสุด · ใบเก่ากว่านี้เปิดจากงานเดิม" vars={{ n: closed }} /></p>}
      {(closed > 0 || tab === 'closed') && !searching && (
        <button type="button" className={`${secondaryBtn} justify-self-start`} onClick={() => setTab(tab === 'closed' ? 'open' : 'closed')}>
          {tab === 'closed' ? <Tr th="กลับไปใบที่ยังไม่ปิด" /> : <Tr th="ดูใบที่ปิดแล้ว {n} ใบ" vars={{ n: closed }} />}
        </button>
      )}
    </>
  )
}
