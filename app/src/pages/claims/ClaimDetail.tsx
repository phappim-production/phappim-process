import { useEffect, useState, type ReactNode } from 'react'
import { Card, Pill } from '../../components/ui'
import { TONE } from '../../components/tone'
import { ClaimPhotos, ClaimPill } from '../../components/ClaimTag'
import { secondaryBtn } from '../../components/Dialog'
import { IconChevronRight } from '../../components/icons'
import { canDecideClaim, canInspectClaim, canReceiveClaim, type EmployeeRole } from '../../auth/access'
import { eventWords } from '../../data/history'
import { stationInfo } from '../../data/lookups'
import { STATION_NAME, isStationCode } from '../../proto/model'
import {
  ADVICE_NAME, claimStage, claimSteps, daysBetween, DECISION_NAME, GOODS_NAME, stageWord, SYMPTOM_NAME, todayBangkok, whenWord, type Claim, leftOut,
} from '../../data/claims'
import { Tr } from '../../i18n/Tr'
import { useLang, useT, type Word } from '../../i18n/lang'
import { Fact, StationChip, StepBar } from './ClaimParts'
import { DecideForm } from './DecideForm'
import { InspectForm } from './InspectForm'
import { ChangeDate, ReasonAction, ReduceQty, ReturnForm } from './ReturnPanels'
import { loadClaimExtra, type ClaimExtra } from './useClaims'

const day = (iso: string) => ({ at: new Date(`${iso}T12:00:00+07:00`) })
const moment = (iso: string) => ({ at: new Date(iso), time: true })

export function ClaimDetail({ claim: c, names, role, now, onSaved }: { claim: Claim; names: ReadonlyMap<string, string>; role: EmployeeRole; now: Date; onSaved: () => Promise<void> }) {
  const [data, setData] = useState<ClaimExtra | null>(null)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [notice, setNotice] = useState<Word | null>(null)
  const [again, setAgain] = useState(false)
  const { id, no, jobId } = c
  const made = c.madeIds.join(',')
  const version = [c.status, c.inspectedAt, c.decidedAt, c.returnedAt, ...c.made.map(j => `${j.id}:${j.phase}:${j.station}:${j.qty}`)].join('|')

  useEffect(() => {
    let alive = true
    loadClaimExtra({ id, no, jobId, madeIds: made ? made.split(',') : [] }).then(
      next => { if (alive) { setData(next); setFailed(false) } },
      () => { if (alive) setFailed(true) },
    )
    return () => { alive = false }
  }, [id, no, jobId, made, version, attempt])

  const stage = claimStage(c)
  const status = stageWord(c)
  const due = whenWord(c, todayBangkok(now))
  const saved = async (text: Word | string) => {
    setNotice(typeof text === 'string' ? { th: text } : text)
    setAgain(false)
    await onSaved()
  }
  const inspecting = canInspectClaim(role) && (stage === 'inspect' || (stage === 'decide' && again))
  const deciding = canDecideClaim(role) && stage === 'decide'
  const title = inspecting ? 'ตรวจของที่ลูกค้าส่งคืน' : deciding ? 'ตัดสินงานเคลม' : 'รายละเอียดงานเคลม'

  return (
    <>
      <div className="grid gap-2">
        <a href="#/claims" className="inline-flex min-h-12 items-center justify-self-start font-semibold text-brand"><Tr th="← งานเคลมทั้งหมด" /></a>
        <h1 className="text-2xl font-bold"><Tr inline th={title} /></h1>
        <p className="flex flex-wrap items-center gap-2 text-base">
          <b className="text-lg">{c.no}</b><Pill tone={status.tone} wrap><Tr th={status.text.th} vars={status.text.vars} /></Pill>
          <span className={`font-semibold ${TONE[due.tone].text}`}><Tr th={due.text.th} vars={due.text.vars} /></span>
        </p>
        {c.job && <p className="break-words text-muted">{c.job.customer} · {c.job.jobName || c.job.product}</p>}
      </div>
      {notice && <p role="status" className="rounded-xl bg-ok-soft p-3 font-semibold text-ok"><Tr th={notice.th} vars={notice.vars} /></p>}
      <Card className="p-4"><StepBar steps={claimSteps(c)} /></Card>
      {failed && (
        <div role="alert" className="flex flex-wrap items-center gap-2 rounded-xl bg-warn-soft p-3 text-warn">
          <span className="min-w-0 flex-1 font-semibold"><Tr th="โหลดรูปและประวัติไม่สำเร็จ" /></span>
          <button type="button" className={secondaryBtn} onClick={() => setAttempt(n => n + 1)}><Tr th="ลองอีกครั้ง" /></button>
        </div>
      )}
      {inspecting ? (
        <>
          <ClaimFacts claim={c} extra={data} />
          {data ? <InspectForm key={c.id} claim={c} photos={data.qc} onDone={text => void saved(text)} />
            : !failed && <p role="status" className="text-muted"><Tr th="กำลังโหลด…" /></p>}
          <History claim={c} extra={data} names={names} />
        </>
      ) : (
        <div className="grid items-start gap-4 lg:grid-cols-2">
          <div className="grid gap-4 max-lg:contents">
            <ClaimFacts claim={c} extra={data} />
            {c.inspectedAt && <InspectResult claim={c} extra={data} names={names} />}
            <div className="max-lg:order-1"><OriginalJob claim={c} extra={data} /></div>
          </div>
          <div className="grid gap-4 max-lg:contents">
            <div className={`grid gap-4 ${stage === 'return' && canReceiveClaim(role) ? 'max-lg:-order-1' : ''}`}>
              <Actions claim={c} role={role} now={now} onSaved={text => void saved(text)} onInspectAgain={() => { setNotice(null); setAgain(true) }} />
            </div>
            <div className="max-lg:order-2"><History claim={c} extra={data} names={names} /></div>
          </div>
        </div>
      )}
    </>
  )
}

type Part = { claim: Claim; extra: ClaimExtra | null }

function Section({ title, children }: { title: string; children: ReactNode }) {
  return <Card className="grid gap-3 p-4 sm:p-5"><h2 className="text-lg font-bold"><Tr inline th={title} /></h2>{children}</Card>
}

function ClaimFacts({ claim: c, extra }: Part) {
  return (
    <Card className="grid gap-3 p-4 sm:p-5">
      <p className="flex flex-wrap items-center gap-2">
        <ClaimPill big />
        <Pill tone={c.late ? 'warn' : 'ok'} wrap>{c.late ? <Tr th="เกิน 7 วัน · แจ้งหลังส่ง {n} วัน" vars={{ n: daysBetween(c.deliveredOn, c.reportedOn) }} /> : <Tr th="อยู่ในเงื่อนไข 7 วัน" />}</Pill>
      </p>
      <p className="text-base">
        <b><Tr inline th="ลูกค้าแจ้ง" />:</b> {c.symptoms.map((s, i) => <span key={s}>{i > 0 && ' · '}<Tr inline th={SYMPTOM_NAME[s]} /></span>)}{' '}
        <b className="whitespace-nowrap"><Tr inline th="{n} {unit}" vars={{ n: c.qty, unit: { th: c.unit } }} /></b>{c.sizes && ` (${c.sizes})`}
      </p>
      {c.detail && <p className="rounded-xl bg-paper p-3 break-words whitespace-pre-line">{c.detail}</p>}
      <p className="text-muted"><Tr th={GOODS_NAME[c.goods]} /></p>
      <ClaimPhotos paths={extra?.customer ?? []} label="รูปจากลูกค้า" big />
    </Card>
  )
}

function InspectResult({ claim: c, extra, names }: Part & { names: ReadonlyMap<string, string> }) {
  const unit = { th: c.unit }
  const fine = Math.max(0, (c.received ?? 0) - (c.defective ?? 0))
  const who = c.inspectedBy ? names.get(c.inspectedBy) : undefined
  return (
    <Card className="grid gap-3 p-4 sm:p-5">
      <div>
        <h2 className="text-lg font-bold"><Tr inline th="QC พบเสียจริง {n} จาก {qty} {unit}" vars={{ n: c.defective ?? 0, qty: c.goods === 'none' ? c.qty : c.received ?? 0, unit }} /></h2>
        {c.inspectedAt && <p className="text-sm text-muted"><Tr inline th="ตรวจเมื่อ {at} น." vars={{ at: moment(c.inspectedAt) }} />{who && ` · ${who}`}</p>}
      </div>
      <ClaimPhotos paths={extra?.qc ?? []} label="รูปจาก QC" />
      <p className="text-base break-words whitespace-pre-line">{c.finding}</p>
      {c.source && <p className="flex flex-wrap items-center gap-2"><span className="text-muted"><Tr th="สถานีต้นเหตุ" /></span><StationChip station={c.source} /></p>}
      <dl>
        {c.advice && <Fact label="ความเห็น QC"><Tr th={ADVICE_NAME[c.advice]} /></Fact>}
        {c.goods !== 'none' && c.received !== null && c.received < c.qty && <Fact label="ได้รับของจริง"><Tr th="{n} จาก {qty} {unit}" vars={{ n: c.received, qty: c.qty, unit }} /></Fact>}
        {fine > 0 && <Fact label="ไม่พบปัญหา"><Tr th="{n} {unit}" vars={{ n: fine, unit }} /></Fact>}
      </dl>
    </Card>
  )
}

function OriginalJob({ claim: c, extra }: Part) {
  const j = c.job
  if (!j) return null
  const others = (extra?.siblings ?? []).filter(s => s.id !== c.id && s.status !== 'cancelled')
  return (
    <Section title="งานเดิม">
      <a href={`#/board?job=${encodeURIComponent(j.id)}`} className="inline-flex min-h-12 items-center gap-1 justify-self-start text-lg font-bold text-brand">{j.no}<IconChevronRight className="size-5" /></a>
      <dl>
        <Fact label="จำนวนทั้งหมด"><Tr th="{n} {unit}" vars={{ n: j.qty, unit: { th: j.unit } }} /></Fact>
        <Fact label="จัดส่งแล้ว"><Tr th="{at}" vars={{ at: day(c.deliveredOn) }} /></Fact>
        <Fact label="ลูกค้าแจ้งเคลม"><Tr th="{at} · หลังส่ง {n} วัน" vars={{ at: day(c.reportedOn), n: daysBetween(c.deliveredOn, c.reportedOn) }} /></Fact>
        {extra && (
          <Fact label="ใบเคลมอื่นของงานนี้">
            {others.length === 0 ? <Tr th="ไม่มี" /> : (
              <span className="flex flex-wrap justify-end gap-x-3">
                {others.map(s => <a key={s.id} href={`#/claims?id=${s.id}`} className="inline-flex min-h-12 items-center text-brand underline">{s.no}</a>)}
              </span>
            )}
          </Fact>
        )}
      </dl>
    </Section>
  )
}

function Waiting({ text }: { text: Word }) {
  return <Card className="p-4 text-base font-semibold sm:p-5"><Tr th={text.th} vars={text.vars} /></Card>
}

function Actions({ claim: c, role, now, onSaved, onInspectAgain }: { claim: Claim; role: EmployeeRole; now: Date; onSaved: (text: string) => void; onInspectAgain: () => void }) {
  const stage = claimStage(c)
  const admin = canReceiveClaim(role)
  const decider = canDecideClaim(role)
  const [change, setChange] = useState(false)
  const changeable = decider && c.decision === 'reject' && !c.returnedAt && c.status !== 'cancelled' && !!c.defective
  return (
    <>
      {stage === 'decide' && decider && <DecideForm key={`d${c.id}/${c.inspectedAt}`} claim={c} now={now} onDone={onSaved} />}
      {stage === 'inspect' && <Waiting text={{ th: c.goods === 'coming' ? 'รอของจากลูกค้า แล้ว QC ตรวจ' : 'รอ QC ตรวจของคืน' }} />}
      {stage === 'decide' && !decider && <Waiting text={{ th: 'รอผู้บริหารตัดสิน' }} />}
      {stage === 'decide' && canInspectClaim(role) && <button type="button" className={`${secondaryBtn} justify-self-start`} onClick={onInspectAgain}><Tr th="แก้ผลตรวจ" /></button>}
      {c.decision && <Decision claim={c} />}
      {decider && (stage === 'making' || (stage === 'return' && c.decision !== 'reject')) && <ChangeDate key={`p${c.id}/${c.promisedOn}`} claim={c} now={now} onDone={onSaved} />}
      {decider && stage === 'making' && c.made.filter(j => j.phase !== 'done' && j.qty > 1).map(j => <ReduceQty key={`q${j.id}/${j.qty}`} job={j} onDone={onSaved} />)}
      {stage === 'return' && (admin ? <ReturnForm key={`r${c.id}`} claim={c} onDone={onSaved} /> : <Waiting text={{ th: 'รอแอดมินส่งคืนลูกค้า' }} />)}
      {changeable && (change
        ? <DecideForm key={`c${c.id}`} claim={c} now={now} onDone={text => { setChange(false); onSaved(text) }} />
        : <button type="button" className={`${secondaryBtn} justify-self-start`} onClick={() => setChange(true)}><Tr th="เปลี่ยนเป็นรับเคลม" /></button>)}
      {admin && (stage === 'inspect' || stage === 'decide') && (
        <ReasonAction key={`x${c.id}`} claim={c} fn="cancel_claim" open="ยกเลิกใบเคลม" hint={`ยกเลิก ${c.no}? ใช้เมื่อลูกค้าไม่เคลมแล้วหรือเปิดผิดใบ · ย้อนกลับไม่ได้`}
          placeholder="เช่น ลูกค้าแจ้งว่าไม่เคลมแล้ว" confirm="ยืนยันยกเลิกใบเคลม" done={`ยกเลิกใบเคลม ${c.no} แล้ว`} onDone={onSaved} />
      )}
      {admin && stage === 'closed' && c.returnedAt && (
        <ReasonAction key={`u${c.id}`} claim={c} fn="undo_claim_return" open="บันทึกผิด · ยกเลิกการส่งคืน" hint={`${c.no} จะกลับเป็นรอส่งคืนลูกค้า`}
          placeholder="เช่น กดผิดใบ ลูกค้ายังไม่ได้รับ" confirm="ยืนยันยกเลิกการส่งคืน" done={`${c.no} กลับเป็นรอส่งคืนแล้ว`} onDone={onSaved} />
      )}
      {stage === 'cancelled' && <Waiting text={{ th: 'ยกเลิกแล้ว · {reason}', vars: { reason: c.cancelReason } }} />}
    </>
  )
}

function Decision({ claim: c }: { claim: Claim }) {
  if (!c.decision) return null
  return (
    <Section title="ผลตัดสิน">
      <dl>
        <Fact label="ตัดสินว่า"><Tr th={DECISION_NAME[c.decision]} /></Fact>
        {c.start && <Fact label="เริ่มแก้ที่สถานี"><Tr th={STATION_NAME[c.start]} /></Fact>}
        {c.promisedOn && <Fact label="รับปากส่งคืน"><Tr th="{at}" vars={{ at: day(c.promisedOn) }} /></Fact>}
        {c.reason && <Fact label="เหตุผล">{c.reason}</Fact>}
        {leftOut(c) > 0 && <Fact label="ไม่ได้ทำให้"><Tr th="{n} {unit} · รับเคลมใหม่จากงานเดิมได้" vars={{ n: leftOut(c), unit: { th: c.unit } }} /></Fact>}
        {c.returnedAt && <Fact label="ส่งคืนแล้ว"><Tr inline th="{at} น." vars={{ at: moment(c.returnedAt) }} />{c.returnNote && ` · ${c.returnNote}`}</Fact>}
      </dl>
      {c.made.map(j => (
        <a key={j.id} href={`#/board?job=${encodeURIComponent(j.id)}`} className="flex min-h-12 flex-wrap items-center gap-2 rounded-xl border border-line px-4 py-2 hover:border-brand">
          <b>{j.no}</b>
          <span><Tr inline th="{n} {unit}" vars={{ n: j.qty, unit: { th: j.unit } }} /></span>
          <span className="text-muted">{j.phase === 'done' ? <Tr inline th="QC ผ่านแล้ว" /> : j.phase === 'materials' ? <Tr inline th="รอเช็ควัตถุดิบ" /> : j.station ? <Tr inline th={STATION_NAME[j.station]} /> : null}</span>
          <span className="ml-auto inline-flex items-center gap-1 font-semibold text-brand"><Tr th="ดูงาน" /><IconChevronRight className="size-5" /></span>
        </a>
      ))}
    </Section>
  )
}

function History({ claim: c, extra, names }: Part & { names: ReadonlyMap<string, string> }) {
  const t = useT(), lang = useLang()
  const [steps, setSteps] = useState<ReadonlyMap<string, string>>(new Map())
  useEffect(() => {
    let alive = true
    stationInfo.get().then(list => { if (alive) setSteps(new Map(list.flatMap(s => (s.substeps ?? []).map(x => [`${s.code}/${x.key}`, x.name])))) }, () => {})
    return () => { alive = false }
  }, [])
  if (!extra) return null
  const at = (iso: string) => new Date(iso).toLocaleString(lang === 'my' ? 'en-GB' : 'th-TH', { timeZone: 'Asia/Bangkok', day: 'numeric', month: lang === 'my' ? 'numeric' : 'short', hour: '2-digit', minute: '2-digit' }).replace(',', '')
  const label = { station: (code: string) => (isStationCode(code) ? STATION_NAME[code] : code), step: (station: string, key: string) => steps.get(`${station}/${key}`) ?? key }
  return (
    <Section title="ประวัติงานเคลม">
      <ol className="grid gap-3">
        {extra.events.map(e => {
          const line = eventWords(e, label, c.unit)
          return (
            <li key={e.id} className="flex gap-3">
              <span aria-hidden className={`mt-2 size-2.5 shrink-0 rounded-full ${TONE[line.tone].dot}`} />
              <div className="min-w-0">
                <p className="font-semibold break-words"><Tr inline th={line.title.th} vars={line.title.vars} /></p>
                {line.detail && <p className="break-words text-muted"><Tr inline th={line.detail.th} vars={line.detail.vars} /></p>}
                <p className="text-sm text-muted">{at(e.at)} · {e.by ? names.get(e.by) ?? t('ไม่ทราบชื่อ') : t('ระบบ')}</p>
              </div>
            </li>
          )
        })}
      </ol>
    </Section>
  )
}
