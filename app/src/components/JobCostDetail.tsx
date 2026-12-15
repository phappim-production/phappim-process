import { canAddExpense, type EmployeeRole } from '../auth/access'
import { baht } from '../data/expenses'
import { COST_GROUP_LABEL, gapTitle, isSplit, lineName, pieceText, type CostLine, type JobCostSummary } from '../data/jobCosts'
import { qtyText } from '../data/purchase'
import { secondaryBtn } from './Dialog'
import { Pill } from './ui'

const day = new Intl.DateTimeFormat('th-TH', { timeZone: 'Asia/Bangkok', day: 'numeric', month: 'short', year: '2-digit' })

export function CostGroups({ cost }: { cost: JobCostSummary }) {
  const priced = cost.groups.filter(g => g.gaps < g.lines.length)
  if (!priced.length) return null
  return <span className="text-muted [overflow-wrap:anywhere]">{priced.map(g => `${COST_GROUP_LABEL[g.group]} ${baht(g.total)}`).join(' · ')}</span>
}

export function CostPills({ cost }: { cost: JobCostSummary }) {
  if (!cost.gaps.length && !cost.repeated.size && !cost.estimated && !cost.job.develop && !isSplit(cost.job)) return null
  return (
    <span className="flex flex-wrap gap-1.5">
      {cost.job.develop && <Pill tone="neutral">งาน Develop</Pill>}
      {isSplit(cost.job) && <Pill tone="neutral">แบ่งงาน · ไม่คิดต่อชิ้น</Pill>}
      {cost.gaps.length > 0 && <Pill tone="warn">ยังขาดราคา {cost.gaps.length} รายการ</Pill>}
      {cost.repeated.size > 0 && <Pill tone="warn">ตรวจว่าซ้ำไหม {cost.repeated.size} รายการ</Pill>}
      {cost.estimated && <Pill tone="neutral">มีราคาประมาณ</Pill>}
    </span>
  )
}

function priceLink(line: CostLine, job: string, role: EmployeeRole): { href: string; text: string } | null {
  if (!canAddExpense(role)) return null
  if (line.source === 'stock') return { href: '#/stock', text: 'ไปใส่ราคาที่หน้าสต็อก' }
  if (line.source === 'po') return { href: `#/purchase?id=${job}`, text: 'ไปใส่ราคาในใบ' }
  return { href: `#/expenses?id=${job}`, text: 'ไปใส่ราคา' }
}

const whoPrices = (line: CostLine) => line.source === 'stock' ? 'แอดมินใส่ราคาที่หน้าสต็อก' : line.source === 'po' ? 'จัดซื้อใส่ราคาในใบจัดซื้อ' : 'แอดมินหรือจัดซื้อใส่ราคา'

function lineNote(line: CostLine): string {
  const each = line.source === 'stock' && line.amount !== null && line.qty ? ` × ${pieceText(line.amount / line.qty)} บาท` : ''
  return [
    line.qty !== null && `${qtyText(line.qty)} ${line.unit ?? ''}`.trim() + each, line.detail, line.at && day.format(new Date(line.at)),
  ].filter(Boolean).join(' · ')
}

export function JobCostDetail({ cost, role }: { cost: JobCostSummary; role: EmployeeRole }) {
  const { job, gaps, groups, repeated } = cost
  return (
    <div className="grid gap-4" data-cost-detail={job.id}>
      {job.split_from && <p className="text-muted">แบ่งมาจากใบ {job.split_from} · ของที่จ่ายก่อนแบ่งนับอยู่ที่ใบเดิม จึงไม่คิดต่อชิ้น</p>}
      {job.split_to.length > 0 && <p className="text-muted">แบ่งบางส่วนไปใบ {job.split_to.join(', ')} · ต้นทุนของใบนี้รวมของที่จ่ายก่อนแบ่งด้วย จึงไม่คิดต่อชิ้น</p>}
      {cost.status === 'none' && <p className="text-muted">ยังไม่มีของที่เบิก ใบจัดซื้อที่สั่งแล้ว หรือค่าใช้จ่ายที่บันทึกของงานนี้</p>}
      {gaps.length > 0 && (
        <section className="grid gap-2 rounded-xl bg-warn-soft p-3">
          <h3 className="font-bold text-warn">ยังขาดราคา {gaps.length} รายการ · ยอดจริงอาจสูงกว่านี้</h3>
          <ul className="grid gap-2">
            {gaps.map((line, i) => {
              const link = priceLink(line, job.id, role)
              return (
                <li key={i} data-cost-gap={line.source} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-xl bg-card p-3">
                  <div className="min-w-0 flex-1 basis-52 [overflow-wrap:anywhere]">
                    <p className="font-semibold">{gapTitle(line)}</p>
                    <p className="text-muted">{[lineNote(line), !link && whoPrices(line)].filter(Boolean).join(' · ')}</p>
                  </div>
                  {link && <a href={link.href} className={secondaryBtn}>{link.text}</a>}
                </li>
              )
            })}
          </ul>
        </section>
      )}
      {repeated.size > 0 && (
        <p className="rounded-xl bg-warn-soft p-3 text-warn">
          <span className="font-bold">บางรายการอาจนับเงินซ้ำ</span> · ถ้าเป็นเงินก้อนเดียวกัน ให้เหลือราคาไว้ที่เดียว: ยกเลิกค่าใช้จ่ายที่บันทึก หรือใส่ราคาในใบจัดซื้อเป็น 0 · ถ้าซื้อแยกกันจริง ปล่อยไว้ได้
        </p>
      )}
      {groups.filter(g => g.gaps < g.lines.length).map(g => (
        <section key={g.group} data-cost-group={g.group}>
          <h3 className="flex items-baseline justify-between gap-3 border-b border-line pb-1 font-bold">
            <span>{COST_GROUP_LABEL[g.group]}</span><span className="tabular-nums">{baht(g.total)}</span>
          </h3>
          <ul className="divide-y divide-line">
            {g.lines.filter(l => l.amount !== null).map((line, i) => (
              <li key={i} className="flex items-start justify-between gap-3 py-2">
                <div className="min-w-0 [overflow-wrap:anywhere]">
                  <p>{lineName(line)}</p>
                  <p className="text-muted">{lineNote(line)}</p>
                  {(line.estimated || repeated.has(line)) && (
                    <span className="mt-1 flex flex-wrap gap-1.5">
                      {repeated.has(line) && <Pill tone="warn">ตรวจว่าซ้ำไหม</Pill>}
                      {line.estimated && <Pill tone="neutral" wrap>ราคาประมาณ · บางรอบที่รับเข้ายังไม่มีราคาหรือถูกยกเลิก</Pill>}
                    </span>
                  )}
                </div>
                <p className="shrink-0 font-semibold tabular-nums">{baht(line.amount ?? 0)}</p>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  )
}
