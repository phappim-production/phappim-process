import { Pill } from '../../components/ui'
import { TONE } from '../../components/tone'
import { claimStage, claimSteps, DECISION_NAME, GOODS_NAME, stageWord, SYMPTOM_NAME, whenWord, type Claim } from '../../data/claims'
import { Tr } from '../../i18n/Tr'
import type { Word } from '../../i18n/lang'
import { StepBar } from './ClaimParts'

function progress(c: Claim): Word {
  if (c.status === 'cancelled') return { th: 'ยกเลิกแล้ว' }
  if (c.status === 'received') return { th: GOODS_NAME[c.goods] }
  if (c.status === 'inspected' || !c.decision) return { th: 'QC พบเสียจริง {n} {unit}', vars: { n: c.defective ?? 0, unit: { th: c.unit } } }
  const what = { th: DECISION_NAME[c.decision] }
  return claimStage(c) === 'return' && c.decision !== 'reject' ? { th: '{what} · QC ตรวจผ่านแล้ว', vars: { what } } : what
}

export function ClaimCard({ claim: c, today }: { claim: Claim; today: string }) {
  const status = stageWord(c)
  const when = whenWord(c, today)
  const note = progress(c)
  return (
    <a href={`#/claims?id=${c.id}`} className={`grid gap-2 rounded-2xl border bg-card p-4 shadow-card hover:border-brand sm:px-5 ${when.tone === 'danger' ? 'border-danger/40' : 'border-line'}`}>
      <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <b className="text-lg">{c.no}</b>
        <Pill tone={status.tone} wrap><Tr th={status.text.th} vars={status.text.vars} /></Pill>
        <span className={`ml-auto font-semibold ${TONE[when.tone].text}`}><Tr th={when.text.th} vars={when.text.vars} /></span>
      </span>
      <span className="text-base break-words">
        {[c.job?.customer, c.job?.jobName || c.job?.product].filter(Boolean).join(' · ')} · <Tr inline th="เคลม {n} {unit}" vars={{ n: c.qty, unit: { th: c.unit } }} />
      </span>
      <span className="text-base text-muted">{c.symptoms.map(s => <span key={s}><Tr inline th={SYMPTOM_NAME[s]} /> · </span>)}<Tr inline th={note.th} vars={note.vars} /></span>
      <StepBar steps={claimSteps(c)} />
    </a>
  )
}
