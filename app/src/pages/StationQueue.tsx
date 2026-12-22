import { useEffect, useRef, useState, type ReactNode } from 'react'
import { OUTSIDE_START_BLOCK, SLA_LABEL, STATION_NAME, doingFirst, filmLabel, isOutLate, isOverdue, leadReportBlocksFinish, waitingAt, type Job, type StationCode } from '../proto/model'
import { spaced } from '../proto/format'
import { DueLabel, MockupThumb, Pill } from '../components/ui'
import { dangerBtn, fieldClass, okBtn, primaryBtn, secondaryBtn } from '../components/Dialog'
import { IconAlert, IconCheck, IconChevronRight, IconClock, IconPause, IconPencil, IconPlay, IconTruck, IconUsers } from '../components/icons'
import { scrollToDelayReport, scrollToQcRecord } from './delayReport'
import { canCloseIssue, canOpenPage, type EmployeeRole } from '../auth/access'
import { TONE } from '../components/tone'
import { Tr } from '../i18n/Tr'
import { useT, type Vars, type Word } from '../i18n/lang'
import { QueueReasonPrompt } from './QueueReason'
import { SKIP_QUEUE_PLACEHOLDER, skipQueueHead } from './queueSkip'
import { StationPhotoPanel } from './StationPhotos'
import { photoBlock } from '../data/stationPhotos'
import { needsRevisionAck } from '../data/revisions'
import { RevisionPill } from './Revision'
import { StationMaterials } from './StationMaterials'
import { Perforation, RouteTrack } from '../components/RouteTrack'
import { requestSlot } from '../data/requestId'
import { CUT_COUNT_BLOCK, cutCountBlocks, qtyWord } from '../data/cutCount'
import { StationEtaForm, StationEtaLine } from './StationEta'
import { ClaimNote, ClaimPill } from '../components/ClaimTag'
import { sentBackByQc } from '../data/claims'
import { readyToShip } from '../data/deliveryNote'

export type QueueCall = (name: string, args: Record<string, unknown>, reload?: boolean) => Promise<{ ok: true } | { ok: false; reason: string }>

// เริ่มคิวหลังได้แต่ต้องใส่เหตุผล · start_in_queue ตรวจคิว + บันทึกเหตุผล + เริ่ม ในธุรกรรมเดียว
export function StationQueue({ station, jobs, role, myStations = [], machines, onSewStart, now, call, reload, onOpen }: {
  station: StationCode; jobs: Job[]; role: EmployeeRole; myStations?: StationCode[]; onSewStart?: (jobId: string, noted?: boolean) => void; machines?: { used: Job[]; total: number; full: boolean } | null; now: Date; call: QueueCall; reload?: () => Promise<void>; onOpen: (id: string) => void
}) {
  const floor = role === 'production' || role === 'supervisor' || role === 'owner'
  // สถานีเย็บจ่ายจักรต่อเนื่องกัน ฐานข้อมูลให้ฝ่ายผลิตกดเท่านั้น
  const staffAtSew = role === 'staff' && station === 'sew' && myStations.includes(station)
  const canPress = floor || (role === 'qc' && station === 'qc_pack') || (role === 'staff' && station !== 'sew' && myStations.includes(station))
  const canInsert = floor || role === 'manager'
  const canNote = canPress || staffAtSew
  const working = jobs.filter(j => (j.phase === 'sample' || j.phase === 'production') && j.station === station && (j.status === 'doing' || j.status === 'hold')).sort(doingFirst)
  const queue = waitingAt(jobs, station)
  // งานที่บริษัทภายนอกกำลังทำสถานีนี้ (รวมงานที่ส่งออกหลายสถานีในรอบเดียว)
  const outside = jobs.filter(j => j.status === 'out' && j.out?.stations.includes(station)).sort((a, b) => a.out!.backAt.getTime() - b.out!.backAt.getTime())
  const [notice, setNotice] = useState<{ ok: boolean; text: Word; jobId?: string } | null>(null)
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set())

  const running = useRef(new Map<string, Promise<boolean>>())

  // กดรัวในเฟรมเดียวกันก่อนปุ่มถูกปิด ต้องกันด้วย ref ไม่ใช่ state
  async function run(job: Job, steps: [string, Record<string, unknown>][], ok: Word) {
    if (running.current.has(job.id)) return false
    const saving = runSteps(job, steps, ok)
    running.current.set(job.id, saving)
    setBusy(new Set(running.current.keys()))
    try { return await saving } finally {
      running.current.delete(job.id)
      setBusy(new Set(running.current.keys()))
    }
  }
  // ข้อความผิดพลาดของงานอื่นต้องค้างไว้จนกดปิด ไม่ให้ผลของงานที่กดทีหลังทับ
  const tell = (job: Job, next: typeof notice) => setNotice(shown => (shown && !shown.ok && shown.jobId !== job.id && (!next || next.ok) ? shown : next))
  async function runSteps(job: Job, steps: [string, Record<string, unknown>][], ok: Word) {
    tell(job, null)
    for (const [i, [name, args]] of steps.entries()) {
      // หลายคำสั่งต่อกัน: โหลดบอร์ดใหม่ครั้งเดียวหลังคำสั่งสุดท้าย · ล้มกลางทางก็โหลดสิ่งที่บันทึกไปแล้ว
      const r = await call(name, { p_job: job.id, ...args }, i === steps.length - 1)
      if (!r.ok) { if (i > 0) await reload?.(); tell(job, { ok: false, text: { th: '{no}: {reason}', vars: { no: job.no, reason: { th: r.reason } } }, jobId: job.id }); return false }
    }
    tell(job, { ok: true, text: ok })
    return true
  }
  const name = STATION_NAME[station]
  const t = useT()
  // ผลสำเร็จหายเองใน 4 วินาที · ผิดพลาดค้างไว้จนกดปิด (คนหน้างานต้องเห็น)
  useEffect(() => {
    if (!notice?.ok) return
    const t = setTimeout(() => setNotice(null), 4000)
    return () => clearTimeout(t)
  }, [notice])

  return (
    <div className="grid w-full gap-4">
      {/* มือถือ: ลอยเหนือเมนูล่างใกล้ปุ่มที่เพิ่งกด · ข้อความสำเร็จกดทะลุได้ ไม่บังปุ่มงานถัดไป */}
      {notice && (
        <div role={notice.ok ? 'status' : 'alert'} className={`fixed inset-x-4 bottom-24 z-30 grid gap-2 rounded-xl px-4 py-3 font-medium shadow-lift lg:static lg:shadow-none ${notice.ok ? 'pointer-events-none bg-ok-soft text-ok' : 'bg-danger-soft text-danger'}`}>
          <p><Tr th={notice.text.th} vars={notice.text.vars} /></p>
          <div className="flex flex-wrap gap-2">
            {!notice.ok && notice.jobId && (
              <button type="button" className={secondaryBtn} onClick={() => onOpen(notice.jobId!)}><Tr th="เปิดรายละเอียดงาน" /></button>
            )}
            {!notice.ok && <button type="button" className={secondaryBtn} onClick={() => setNotice(null)}><Tr th="ปิด" /></button>}
          </div>
        </div>
      )}

      {staffAtSew && <p className="rounded-xl bg-info-soft px-4 py-3 font-medium text-info"><Tr th="สถานีเย็บ: ฝ่ายผลิตเป็นคนกดเริ่ม / เสร็จ / พักงาน · เจอปัญหาให้แจ้งฝ่ายผลิต" /></p>}
      <div className={`grid items-start gap-4 ${outside.length ? 'lg:grid-cols-3' : 'lg:grid-cols-2'}`}>
        <section aria-labelledby="q-working" className="grid gap-2">
          <SectionHead id="q-working" hideOnMobile={working.length === 0} title="กำลังทำ" count={[t('{n} งาน', { n: working.filter(j => j.status === 'doing').length }), working.some(j => j.status === 'hold') ? t('พักงาน {n} งาน', { n: working.filter(j => j.status === 'hold').length }) : ''].filter(Boolean).join(' · ')} />
          {working.length === 0 && <p className="rounded-xl border border-dashed border-line px-4 py-3 text-muted">{t(station === 'outside' ? 'สถานีนี้ไม่มีงานทำในโรงงาน · แอดมินส่งออกจากรายละเอียดงาน' : 'ยังไม่มีงานที่กำลังทำ · กดเริ่มงานคิว 1 ในคิวรอเริ่ม')}</p>}
          {working.map(j => (
            <QueueCard key={j.id} job={j} now={now} station={station} track onOpen={() => onOpen(j.id)} badge={j.status === 'hold' ? <Pill tone="danger"><IconPause className="size-4" />{t('พักงาน')}</Pill>
              : j.sla ? <Pill wrap tone={SLA_LABEL[j.sla].tone}><IconAlert className="size-4 shrink-0" />{t(SLA_LABEL[j.sla].text)}</Pill> : <Pill tone="info"><IconPlay className="size-4" />{t('กำลังทำ')}</Pill>}>
              {j.status === 'doing' && j.photos && (
                <StationPhotoPanel job={j} gate={j.photos} canSend={canPress && !staffAtSew} now={now}
                  send={async (fn, args) => {
                    // อัปโหลดรูปเสร็จระหว่างที่งานนี้กำลังบันทึกอย่างอื่น ต้องรอ ไม่งั้นรูปขึ้นแล้วแต่ไม่ได้ส่ง
                    await running.current.get(j.id)
                    const sent = await run(j, [[fn, args]], w(fn === 'submit_first_piece' ? '{no} ส่งรูปชิ้นแรกแล้ว · รอแอดมินอนุมัติ' : '{no} ส่งรูปงานเสร็จแล้ว', { no: j.no }))
                    return sent ? { ok: true } : { ok: false, reason: '' }
                  }} />
              )}
              {station !== 'outside' && (
                <StationEtaLine job={j} now={now} canEdit={canPress} busy={busy.has(j.id)}
                  onSave={(finish, reason) => run(j, [['set_station_eta', { p_station: station, p_finish: finish, p_reason: reason }]],
                    reason ? w('{no} เลื่อนเวลาคาดว่าเสร็จแล้ว · แจ้งแอดมินแล้ว', { no: j.no }) : w('{no} บันทึกเวลาคาดว่าเสร็จแล้ว', { no: j.no }))} />
              )}
              {j.status === 'hold'
                ? <HoldActions job={j} station={station} canResume={canCloseIssue(role, station)} busy={busy.has(j.id)} run={run} />
                : canPress && <WorkingActions job={j} station={station} busy={busy.has(j.id)} run={run} onOpen={() => onOpen(j.id)} />}
              {canNote && <NoteBox job={j} station={station} busy={busy.has(j.id)} run={run} />}
            </QueueCard>
          ))}
        </section>

        <section aria-labelledby="q-waiting" className={`grid gap-2 ${working.length === 0 ? 'order-first lg:order-none' : ''}`}>
          <SectionHead id="q-waiting" title="คิวรอเริ่ม" count={t('{n} งาน · เรียงตามคิว', { n: queue.length })} />
          {queue.length === 0 && <p className="rounded-xl border border-dashed border-line px-4 py-3 text-muted">{t('ไม่มีงานรอที่{station}', { station: { th: spaced(name).trimEnd() } })}</p>}
          {queue.map((j, i) => (
            <QueueCard key={j.id} job={j} now={now} station={station} onOpen={() => onOpen(j.id)} first={i === 0}
              badge={<span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-sm font-bold ${i === 0 ? 'bg-brand text-white' : 'bg-paper text-ink'}`}><IconClock className="size-4" />{t('คิว {n}', { n: i + 1 })}</span>}>
              <WaitingActions job={j} first={queue[0]} station={station} canPress={canPress} now={now}
              onSewStart={onSewStart}
              full={machines?.full ? { th: 'เครื่องเต็ม {used}/{total} ({jobs}) · รอให้งานเสร็จ หรือพักงานที่ติดปัญหาก่อน', vars: { used: machines.used.length, total: machines.total, jobs: machines.used.map(u => u.no).join(', ') } } : undefined} canInsert={canInsert && i > 0}
                busy={busy.has(j.id)} run={run} />
              {canNote && <NoteBox job={j} station={station} busy={busy.has(j.id)} run={run} />}
            </QueueCard>
          ))}
        </section>
        {outside.length > 0 && (
          <section aria-labelledby="q-outside" className="grid gap-2">
            <SectionHead id="q-outside" title="ส่งออกข้างนอก" count={t('{n} งาน · แอดมินรับของกลับแล้วจะเข้าคิว', { n: outside.length })} />
            {outside.map(j => {
              const late = isOutLate(j, now)
              return (
                <QueueCard key={j.id} job={j} now={now} station={station} onOpen={() => onOpen(j.id)} badge={<Pill tone={late ? 'danger' : 'info'}><IconUsers className="size-4" />{t('ข้างนอก')}</Pill>}>
                  <p className={`rounded-xl px-3 py-2 ${late ? 'bg-danger-soft font-semibold text-danger' : 'bg-info-soft text-info'}`}>
                    <Tr th="{vendor} · {stations} · คาดว่าของถึง {at} น." vars={{ vendor: j.out!.vendor, stations: j.out!.stations.map(s => ({ th: STATION_NAME[s] })), at: { at: j.out!.backAt, time: true } }} />{late ? t(' · เลยกำหนด') : ''}
                  </p>
                </QueueCard>
              )
            })}
          </section>
        )}
      </div>
      {station === 'qc_pack' && canOpenPage(role, 'deliveryNote', myStations) && <ReadyToShip jobs={readyToShip(jobs)} onOpen={onOpen} />}
    </div>
  )
}

const SHIP_ROWS = 10

function ReadyToShip({ jobs, onOpen }: { jobs: Job[]; onOpen: (id: string) => void }) {
  const t = useT()
  if (!jobs.length) return null
  return (
    <section aria-labelledby="q-ship" className="grid gap-2">
      <SectionHead id="q-ship" title="งานเสร็จ · พร้อมส่ง" count={t('{n} งาน · ยังไม่ได้ส่งลูกค้า', { n: jobs.length })} />
      <ul className="grid gap-2 lg:grid-cols-2">
        {jobs.slice(0, SHIP_ROWS).map(j => (
          <li key={j.id} className="flex flex-wrap items-center gap-3 rounded-2xl border-2 border-line bg-card p-4 shadow-card">
            <button type="button" onClick={() => onOpen(j.id)} className="grid min-h-12 min-w-0 flex-1 basis-56 content-center text-left" aria-label={t('ดูรายละเอียดงาน {no}', { no: j.no })}>
              <span className="flex flex-wrap items-center gap-2"><b className="font-display text-xl font-semibold">{j.no}</b>{j.claim && <ClaimPill />}</span>
              <span className="truncate text-base text-muted">{j.customer} · {j.qty.toLocaleString('th-TH')} {t(j.unit)}</span>
            </button>
            <a href={`#/delivery-note?id=${encodeURIComponent(j.id)}`} className={`${secondaryBtn} max-sm:w-full`}><IconTruck className="size-5 shrink-0" /><Tr th="พิมพ์ใบจัดส่ง" /></a>
          </li>
        ))}
      </ul>
      {jobs.length > SHIP_ROWS && <p className="text-muted"><Tr th="แสดง {n} งานที่เสร็จล่าสุด · งานเก่ากว่านี้เปิดจากบอร์ด" vars={{ n: SHIP_ROWS }} /></p>}
    </section>
  )
}

function SectionHead({ id, title, count, hideOnMobile }: { id: string; title: string; count: string; hideOnMobile?: boolean }) {
  return (
    <div className={hideOnMobile ? 'sr-only lg:not-sr-only lg:grid' : 'grid'}>
      <h2 id={id} className="text-lg font-bold"><Tr inline th={title} /></h2>
      <p className="text-sm text-muted">{count}</p>
    </div>
  )
}

function QueueCard({ job: j, now, badge, first, onOpen, children, station, track }: {
  job: Job; now: Date; badge: ReactNode; first?: boolean; onOpen: () => void; children?: ReactNode; station?: StationCode; track?: boolean
}) {
  const spec = j.specSheet && station && !j.specSheet.acked.includes(station) ? j.specSheet : null
  const late = isOverdue(j, now)
  const t = useT()
  return (
    <article className={`grid gap-3 rounded-2xl border-2 bg-card p-4 shadow-card ${first ? 'border-brand'
      : late || j.status === 'hold' || j.sla === 'over' || j.sla === 'report' ? 'border-danger/40' : j.sla === 'warn' ? 'border-warn/50' : 'border-line'}`}>
      <button type="button" onClick={onOpen} className="flex min-w-0 items-start gap-3 text-left" aria-label={t('ดูรายละเอียดงาน {no}', { no: j.no })}>
        {/* มือถือ: กรอบรูปว่างกินความกว้าง ตัวหนังสือจึงตัดหลายบรรทัด ดันปุ่มลงใต้จอแรก */}
        <span className={j.mockupUrl ? 'contents' : 'hidden sm:contents'}><MockupThumb job={j} size="md" /></span>
        <span className="grid min-w-0 flex-1 gap-1">
        <span className="flex flex-wrap items-center gap-2">
          {badge}
          <b className="font-display text-xl font-semibold">{j.no}</b>
          {j.phase === 'sample' && <Pill tone="info">{t(j.develop ? 'ตัวอย่าง · Develop' : 'ตัวอย่าง')}</Pill>}
          {j.claim && <ClaimPill />}
          {sentBackByQc(j) && j.rework && <Pill tone="danger">{t('งานแก้ {qty} {unit}', { qty: j.rework.qty, unit: { th: j.unit } })}</Pill>}
          <RevisionPill job={j} />
          {spec && <Pill tone={spec.rev > 1 ? 'danger' : 'warn'}>{spec.rev > 1 ? t('สเปกเปลี่ยน ฉบับ {rev} · ยังไม่รับทราบ', { rev: spec.rev }) : t('มีสเปกกำกับ · ยังไม่รับทราบ')}</Pill>}
          <IconChevronRight className="ml-auto size-5 text-muted" />
        </span>
        <span className="truncate text-base">{j.customer}</span>
        <span className="flex flex-wrap items-baseline gap-x-3 text-base text-muted">
          <span>{j.product} · {j.countPending
            ? <b className="font-semibold text-warn">{t(qtyWord(j).th, qtyWord(j).vars)}</b>
            : <span className="whitespace-nowrap"><b className="font-display font-semibold text-ink">{j.qty.toLocaleString('th-TH')}</b> {t(j.unit)}</span>}</span>
          <span className="ml-auto"><DueLabel job={j} now={now} /></span>
        </span>
        {j.phase === 'sample' && j.sample && (
          <span className="text-base font-semibold text-info">
            {t('ทำตัวอย่าง {n} {unit}', { n: j.sample.qty, unit: { th: j.unit } })}{j.sample.note && <span className="font-medium text-ink"> · {j.sample.note}</span>}
          </span>
        )}
        {j.holdReason && <span className="text-base font-medium text-danger"><Tr inline th="สาเหตุ" />: {j.holdReason}</span>}
        </span>
      </button>
      <ClaimNote job={j} />
      <StationMaterials job={j} now={now} />
      {station && <StationNoteList job={j} station={station} />}
      {track && children && <Perforation />}
      {children}
      {track && <RouteTrack route={j.route} station={station} />}
    </article>
  )
}

type Run = (job: Job, steps: [string, Record<string, unknown>][], ok: Word) => Promise<boolean>
const w = (th: string, vars?: Vars): Word => ({ th, vars })

const NOTES_SHOWN = 3

function StationNoteList({ job: j, station }: { job: Job; station: StationCode }) {
  const notes = (j.stationNotes ?? []).filter(n => n.station === station)
  if (!notes.length) return null
  const shown = notes.slice(-NOTES_SHOWN).reverse()
  return (
    <div className="grid gap-1 rounded-xl bg-paper px-3 py-2">
      <p className="flex items-center gap-1 text-sm font-semibold text-muted"><IconPencil className="size-4 shrink-0" /><Tr inline th="คอมเมนต์ที่สถานีนี้ {n} รายการ" vars={{ n: notes.length }} /></p>
      <ul className="grid gap-1">
        {shown.map(n => (
          <li key={n.at.toISOString() + n.note} className="text-base break-words">
            <span className="text-sm text-muted"><Tr inline th="{at} น." vars={{ at: { at: n.at, time: true } }} /></span> {n.note}
          </li>
        ))}
      </ul>
      {notes.length > NOTES_SHOWN && <p className="text-sm text-muted"><Tr inline th="ดูทั้งหมดในรายละเอียดงาน" /></p>}
    </div>
  )
}

// คอมเมนต์ไม่พักงาน ไม่เปลี่ยนสถานะ · ไว้จดปัญหาเล็กที่ยังทำต่อได้
function NoteBox({ job: j, station, busy, run }: { job: Job; station: StationCode; busy: boolean; run: Run }) {
  const [open, setOpen] = useState(false)
  const [note, setNote] = useState('')
  const [request] = useState(requestSlot)
  const t = useT()
  if (!open) {
    return <button type="button" disabled={busy} className={secondaryBtn} onClick={() => setOpen(true)}><IconPencil className="size-5 shrink-0" /><Tr th="คอมเมนต์ (ไม่พักงาน)" /></button>
  }
  const text = note.trim()
  return (
    <div data-unsaved={!!text || undefined} className="grid gap-2 rounded-xl bg-paper p-3">
      <label className="grid gap-1 font-medium"><Tr th="คอมเมนต์ (ไม่บังคับ · งานยังทำต่อ)" />
        <textarea rows={2} maxLength={500} disabled={busy} value={note} onChange={e => setNote(e.target.value)} placeholder={t('เช่น สีเพี้ยนเล็กน้อย · ผ้ามีรอยบางตัว · แจ้งแอดมินแล้ว')}
          className="w-full rounded-xl border border-line px-3 py-2 text-base" />
      </label>
      <div className="grid grid-cols-2 gap-2">
        <button type="button" disabled={busy || !text} className={primaryBtn}
          onClick={async () => {
            if (await run(j, [['add_station_note', { p_station: station, p_note: text, p_request: request.idFor(text) }]], w('{no} บันทึกคอมเมนต์แล้ว · งานยังทำต่อตามปกติ', { no: j.no }))) {
              request.clear(); setNote(''); setOpen(false)
            }
          }}><Tr th={busy ? 'กำลังบันทึก…' : text ? 'บันทึกคอมเมนต์' : 'พิมพ์คอมเมนต์ก่อน'} /></button>
        <button type="button" disabled={busy} className={secondaryBtn} onClick={() => { setOpen(false); setNote('') }}><Tr th="ยกเลิก" /></button>
      </div>
    </div>
  )
}

// ปิดปัญหาได้เฉพาะฝ่ายผลิต / ผู้บริหาร · บทบาทอื่นเห็นว่าต้องรอใคร
function HoldActions({ job: j, station, canResume, busy, run }: { job: Job; station: StationCode; canResume: boolean; busy: boolean; run: Run }) {
  if (!canResume) {
    return <p className={`rounded-xl px-3 py-2 font-medium ${TONE.warn.soft}`}>
      <Tr th={station === 'sew' ? 'รอฝ่ายผลิตกด "แก้แล้ว เย็บต่อ" (ต้องจ่ายจักร)' : 'รอผู้บริหารหรือฝ่ายผลิตกด "แก้แล้ว ทำต่อ"'} />
    </p>
  }
  return station === 'sew'
    ? <button type="button" disabled={busy} className={primaryBtn} onClick={() => void run(j, [['resume_sewing', {}]], w('{no} เย็บต่อแล้ว', { no: j.no }))}><IconPlay className="size-5 shrink-0" /><Tr th="แก้แล้ว เย็บต่อ" /></button>
    : <button type="button" disabled={busy} className={primaryBtn} onClick={() => void run(j, [['close_issue', { p_note: null }]], w('{no} แก้แล้ว · ถ้าเครื่องเต็ม งานกลับเข้าคิวรอเริ่ม', { no: j.no }))}><IconPlay className="size-5 shrink-0" /><Tr th="แก้แล้ว ทำต่อ" /></button>
}

function WorkingActions({ job: j, station, busy, run, onOpen }: { job: Job; station: StationCode; busy: boolean; run: Run; onOpen: () => void }) {
  const [mode, setMode] = useState<'finish' | 'hold' | null>(null)
  const [reason, setReason] = useState('')
  const [note, setNote] = useState('')
  const t = useT()
  // ชื่อสถานีที่ลงท้ายอังกฤษ (QC + Packing) ต้องเว้นวรรคก่อนคำไทย
  const name = spaced(STATION_NAME[station]).trimStart()
  if (mode === 'hold') {
    // เย็บพักผ่านรายงานปัญหาเย็บ (บันทึกที่สถานีเย็บ) · สถานีอื่นเปิดปัญหาตามปกติ
    const steps: [string, Record<string, unknown>][] = station === 'sew'
      ? [['report_sewing_issue', { p_reason: reason.trim(), p_pause: true }]]
      : [['open_issue', { p_reason: reason.trim() }]]
    return (
      <div data-unsaved={!!reason.trim() || undefined} className="grid gap-2 rounded-xl bg-danger-soft p-3">
        <label className="grid gap-1 font-semibold text-danger"><Tr th="สาเหตุที่พัก (ต้องกรอก)" />
          <input value={reason} onChange={e => setReason(e.target.value)} className={fieldClass} placeholder={t('เช่น ผ้าไม่พอ ใบมีดทื่อ')} />
        </label>
        <div className="grid grid-cols-2 gap-2">
          <button type="button" disabled={busy || !reason.trim()} className={dangerBtn}
            onClick={async () => { if (await run(j, steps, w('{no} พักงานแล้ว · เวลาผลิตทั้งงานยังนับต่อ แก้แล้วรีบทำต่อ', { no: j.no }))) { setMode(null); setReason('') } }}>
            <Tr th={reason.trim() ? 'บันทึกพักงาน' : 'กรอกสาเหตุก่อน'} />
          </button>
          <button type="button" disabled={busy} className={secondaryBtn} onClick={() => { setMode(null); setReason('') }}><Tr th="ยกเลิก" /></button>
        </div>
      </div>
    )
  }
  // QC ต้องบันทึกจำนวนผ่าน/ส่งแก้ก่อน → ทำในรายละเอียดงาน
  if (station === 'qc_pack' && j.phase !== 'sample') {
    return (
      <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2 sm:grid-cols-[2fr_1fr]">
        {leadReportBlocksFinish(j)
          ? <button type="button" className={dangerBtn} onClick={() => { onOpen(); scrollToDelayReport() }}><IconAlert className="size-5 shrink-0" /><Tr th="เกินเวลาผลิต · ส่งรายงานสาเหตุก่อนกด QC + Packing เสร็จ" /></button>
          : <button type="button" className={primaryBtn} onClick={() => { onOpen(); scrollToQcRecord() }}><Tr th="บันทึกผล QC / Packing" /></button>}
        <button type="button" disabled={busy} className={secondaryBtn} onClick={() => setMode('hold')}><IconPause className="size-5 shrink-0" /><Tr th="พักงาน" /></button>
      </div>
    )
  }
  const finishFn = station === 'sew' ? 'finish_sewing' : 'finish_station'
  const photoWait = photoBlock(j.photos)
  return mode === 'finish' ? (
    <div data-unsaved={!!note.trim() || undefined} className="grid gap-2 rounded-xl bg-paper p-3">
      <p className="font-semibold"><Tr th="ยืนยัน {no} {station}เสร็จทั้งก้อน? งานจะส่งต่อสถานีถัดไป" vars={{ no: j.no, station: { th: name } }} /></p>
      {station === 'qc_pack' && (
        <label className="grid gap-1 font-medium"><Tr th="หมายเหตุ (ไม่บังคับ)" />
          <textarea rows={2} maxLength={500} disabled={busy} value={note} onChange={e => setNote(e.target.value)} placeholder={t('เช่น แพ็คกี่กล่อง · ของที่ฝากส่งพร้อมกัน · สิ่งที่ต้องบอกแอดมิน')}
            className="w-full rounded-xl border border-line px-3 py-2 text-base" />
        </label>
      )}
      <div className="grid grid-cols-2 gap-2">
        <button type="button" disabled={busy} className={okBtn}
          onClick={async () => {
            const args = finishFn === 'finish_station' ? (station === 'qc_pack' && note.trim() ? { p_station: station, p_note: note.trim() } : { p_station: station }) : {}
            if (await run(j, [[finishFn, args]], w('{no} {station}เสร็จ · ส่งต่อแล้ว', { no: j.no, station: { th: name } }))) { setMode(null); setNote('') }
          }}><Tr th={busy ? 'กำลังบันทึก…' : 'ยืนยัน'} /></button>
        <button type="button" disabled={busy} className={secondaryBtn} onClick={() => setMode(null)}><Tr th="ยกเลิก" /></button>
      </div>
    </div>
  ) : (
    <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2 sm:grid-cols-[2fr_1fr]">
      {needsRevisionAck(j) && j.revision
        ? <button type="button" disabled={busy} className={primaryBtn} onClick={() => void run(j, [['ack_confirmation_revision', { p_station: station }]], w('{no} รับทราบใบแก้ครั้งที่ {n} แล้ว · ผลิตตามใบล่าสุด', { no: j.no, n: j.revision?.rev ?? 0 }))}>
            <IconCheck className="size-5 shrink-0" /><Tr th="รับทราบใบแก้ครั้งที่ {n}" vars={{ n: j.revision.rev }} />
          </button>
        : cutCountBlocks(j)
        ? <button type="button" className={primaryBtn} onClick={onOpen}><IconPencil className="size-5 shrink-0" /><Tr th={CUT_COUNT_BLOCK} /></button>
        : photoWait
        ? <p className="grid min-h-12 content-center rounded-xl bg-paper px-3 py-2 font-medium text-muted"><Tr th="ยังกดเสร็จไม่ได้: {why}" vars={{ why: { th: photoWait } }} /></p>
        : <button type="button" disabled={busy} className={okBtn} onClick={() => setMode('finish')}><IconCheck className="size-5 shrink-0" /><Tr th="{station}เสร็จ" vars={{ station: { th: name } }} /></button>}
      <button type="button" disabled={busy} className={secondaryBtn} onClick={() => setMode('hold')}><IconPause className="size-5 shrink-0" /><Tr th="พักงาน" /></button>
    </div>
  )
}

function WaitingActions({ job: j, first, station, canPress, canInsert, busy, run, full, onSewStart, now }: {
  job: Job; first: Job; station: StationCode; canPress: boolean; canInsert: boolean; busy: boolean; run: Run; full?: Word
  onSewStart?: (jobId: string, noted?: boolean) => void; now: Date
}) {
  const [mode, setMode] = useState<'skip' | 'insert' | 'start' | null>(null)
  const [skipReason, setSkipReason] = useState<string | null>(null)
  const isFirst = first.id === j.id
  const st: Word = { th: spaced(STATION_NAME[station]).trimEnd() }
  const noFilm = station === 'dtf_press' && !j.film?.received
  const startLabel = j.phase === 'sample' ? w('เริ่ม{station} (ตัวอย่าง)', { station: st }) : w('เริ่ม{station}', { station: st })
  const sew = station === 'sew'
  const canStart = canPress && (!sew || !!onSewStart)

  if (mode === 'start') {
    return (
      <StationEtaForm job={j} now={now} busy={busy} starting
        head={w('เริ่ม {no} · {station}นี้คาดว่าจะเสร็จเมื่อไร', { no: j.no, station: st })} confirm={startLabel}
        onCancel={() => { setMode(null); setSkipReason(null) }}
        onSave={async (finish, reason, unchanged) => {
          const ok = await run(j, [['start_in_queue', { p_reason: skipReason }],
            ...(unchanged ? [] : [['set_station_eta', { p_station: station, p_finish: finish, p_reason: reason }] as [string, Record<string, unknown>]])],
            skipReason ? w('เริ่ม {no} ก่อนคิวแล้ว · บันทึกเหตุผลในประวัติงาน', { no: j.no }) : w('เริ่ม {no} แล้ว', { no: j.no }))
          if (ok) { setMode(null); setSkipReason(null) }
          return ok
        }} />
    )
  }

  if (mode) {
    const skip = mode === 'skip'
    return (
      <QueueReasonPrompt busy={busy} danger={skip}
        head={skip ? skipQueueHead(first.no) : w('แทรก {no} เป็นคิวแรก ก่อน {first} · ใส่เหตุผล', { no: j.no, first: first.no })}
        placeholder={skip ? SKIP_QUEUE_PLACEHOLDER : 'เช่น ลูกค้าเลื่อนวันส่งเร็วขึ้น'}
        confirm={skip ? (sew ? 'บันทึกแล้วเลือกจักร' : 'ถัดไป: ใส่เวลาคาดว่าเสร็จ') : 'แทรกเป็นคิวแรก'}
        onCancel={() => setMode(null)}
        onConfirm={async reason => {
          if (skip && !sew) { setSkipReason(reason); setMode('start'); return }
          const ok = skip && sew
            ? await run(j, [['note_queue_skip', { p_reason: reason }]], w('บันทึกเหตุผลเริ่ม {no} ก่อนคิวแล้ว · เลือกจักรต่อ', { no: j.no }))
            : await run(j, [['move_job_ahead', { p_before: first.id, p_reason: reason }]], w('แทรก {no} เป็นคิวแรกแล้ว', { no: j.no }))
          if (ok) { setMode(null); if (skip && sew) onSewStart?.(j.id, true) }
        }} />
    )
  }

  return (
    <div className="grid gap-2 sm:grid-cols-2">
      {canStart && (station === 'outside'
        ? <p className="rounded-xl bg-warn-soft px-3 py-2 font-medium text-warn sm:col-span-2"><Tr th={OUTSIDE_START_BLOCK} /></p>
        : full
        ? <p className="rounded-xl bg-warn-soft px-3 py-2 font-medium text-warn sm:col-span-2"><Tr th="เริ่มไม่ได้ · {why}" vars={{ why: full }} /></p>
        : station === 'qc_pack' && j.phase === 'production' && j.countPending
        ? <p className="rounded-xl bg-warn-soft px-3 py-2 font-medium text-warn sm:col-span-2"><Tr th="เริ่ม QC ไม่ได้ · ยังไม่ได้นับจำนวนหลังตัด" /></p>
        : noFilm
        ? <p className="rounded-xl bg-warn-soft px-3 py-2 font-medium text-warn sm:col-span-2"><Tr th="เริ่มไม่ได้ · ยังไม่ได้รับ{film} (แอดมินบันทึกเมื่อได้รับ)" vars={{ film: { th: filmLabel(j.route) } }} /></p>
        : isFirst
          ? sew
            ? <button type="button" disabled={busy} className={`${primaryBtn} min-h-14 text-lg sm:col-span-2`} onClick={() => onSewStart?.(j.id)}><IconPlay className="size-6 shrink-0" /><Tr th="เลือกจักรแล้วเริ่มเย็บ" /></button>
            : <button type="button" disabled={busy} className={`${primaryBtn} min-h-14 text-lg sm:col-span-2`}
              onClick={() => setMode('start')}><IconPlay className="size-6 shrink-0" />{busy ? <Tr th="กำลังเริ่ม…" /> : <Tr th={startLabel.th} vars={startLabel.vars} />}</button>
          : <button type="button" disabled={busy} className={secondaryBtn} onClick={() => setMode('skip')}><IconPlay className="size-5 shrink-0" /><Tr th="เริ่มก่อนคิว" /></button>
      )}
      {canInsert && <button type="button" disabled={busy} className={secondaryBtn} onClick={() => setMode('insert')}><Tr th="แทรกเป็นคิวแรก (งานด่วน)" /></button>}
    </div>
  )
}
