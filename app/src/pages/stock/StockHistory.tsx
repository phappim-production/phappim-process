import { useMemo, useState } from 'react'
import { Card } from '../../components/ui'
import { TONE } from '../../components/tone'
import { fieldClass, secondaryBtn } from '../../components/Dialog'
import { IconCircleX, IconReturn } from '../../components/icons'
import {
  MOVE_NAME, receiveUnit, unitOf, bangkokDate, fmtQty, itemLabel, returnable, signedQty, sortItems, voidBlocker,
  type StockMove, type StockMoveType, type StockPhoto, type VoidRights,
} from '../../data/stock'
import { BillPhotos } from './BillPhotos'
import { HISTORY_LIMIT, type StockData } from './useStock'
import { MOVE_ICON, MOVE_QTY_TONE } from './stockVisuals'

type TypeFilter = 'all' | StockMoveType
const TYPE_CHIPS: [TypeFilter, string][] = [['all', 'ทุกอย่าง'], ['issue', 'เบิก'], ['receive', 'รับเข้า'], ['return', 'คืน'], ['count', 'นับ'], ['void', 'ยกเลิก']]

const time = (iso: string) => new Date(iso).toLocaleTimeString('th-TH', { timeZone: 'Asia/Bangkok', hour: '2-digit', minute: '2-digit' })
const when = (iso: string) => new Date(iso).toLocaleString('th-TH', { timeZone: 'Asia/Bangkok', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

function dayLabel(key: string, today: string): string {
  const yesterday = bangkokDate(new Date(new Date(`${today}T12:00:00+07:00`).getTime() - 86_400_000))
  const date = new Date(`${key}T12:00:00+07:00`).toLocaleDateString('th-TH', { timeZone: 'Asia/Bangkok', weekday: 'short', day: 'numeric', month: 'short' })
  return key === today ? `วันนี้ · ${date}` : key === yesterday ? `เมื่อวาน · ${date}` : date
}

export function StockHistory({ data, today, itemId, onItem, prices, canVoid, can, onVoid, onReturn, busy, onAttach, onRemove, onPrice }: {
  data: StockData; today: string; itemId: number | 'all'; onItem: (id: number | 'all') => void; prices: boolean
  canVoid: boolean; can: VoidRights; onVoid: (m: StockMove) => void; onReturn: (m: StockMove) => void; busy: boolean
  onPrice: ((m: StockMove) => void) | null
  onAttach: (move: number, paths: string[]) => Promise<boolean>; onRemove: (photo: StockPhoto) => Promise<boolean>
}) {
  const [type, setType] = useState<TypeFilter>('all')
  const items = useMemo(() => sortItems(data.items), [data.items])
  const moves = data.moves.filter(m => (itemId === 'all' || m.item_id === itemId) && (type === 'all' || m.type === type))
  const voided = new Set(data.moves.map(m => m.void_of).filter((id): id is number => id !== null))
  const unpriced = new Set(data.unpriced.map(u => u.move_id))
  const days: [string, StockMove[]][] = []
  for (const m of moves) {
    const key = bangkokDate(new Date(m.at))
    const last = days[days.length - 1]
    if (last && last[0] === key) last[1].push(m)
    else days.push([key, [m]])
  }

  return (
    <div className="grid gap-3">
      <label className="grid gap-1 sm:max-w-sm">
        <span className="font-medium">ดูประวัติของ</span>
        <select value={itemId} onChange={e => onItem(e.target.value === 'all' ? 'all' : Number(e.target.value))} className={fieldClass}>
          <option value="all">ทุกรายการ</option>
          {items.map(i => <option key={i.id} value={i.id}>{itemLabel(i)}{i.active ? '' : ' (ปิดใช้)'}</option>)}
        </select>
      </label>
      <div role="group" aria-label="ชนิดรายการ" className="flex flex-wrap gap-1.5">
        {TYPE_CHIPS.map(([key, label]) => (
          <button key={key} type="button" aria-pressed={type === key} onClick={() => setType(key)}
            className={`min-h-12 rounded-full border px-3 text-sm font-semibold ${type === key ? 'border-brand bg-brand text-white' : 'border-line bg-card text-ink hover:bg-paper'}`}>
            {label}
          </button>
        ))}
      </div>

      {moves.length === 0 ? (
        <Card className="p-5"><p className="text-muted">ยังไม่มีรายการ{type !== 'all' ? `ชนิด "${MOVE_NAME[type].label}"` : ''}</p></Card>
      ) : days.map(([key, list]) => (
        <section key={key} className="grid gap-2">
          <h3 className="border-b border-line pb-1 text-sm font-bold text-muted">{dayLabel(key, today)}</h3>
          <ul className="grid gap-2">
            {list.map(m => {
              const item = data.items.find(i => i.id === m.item_id)
              const unit = item ? unitOf(item.kind) : ''
              const job = m.job_id ? data.jobs.get(m.job_id) : undefined
              const price = data.prices.get(m.id)
              const waitingPrice = unpriced.has(m.id)
              const fix = data.priceFixes.get(m.id)
              const priceUnit = item ? (m.type === 'receive' ? receiveUnit(item.kind) : unit) : ''
              const blocker = canVoid ? voidBlocker(m, data.moves, item, can, waitingPrice) : null
              const isVoided = voided.has(m.id)
              const origin = m.void_of ? data.moves.find(x => x.id === m.void_of) : undefined
              const issued = m.return_of ? data.moves.find(x => x.id === m.return_of) : undefined
              const left = can.issue && item?.active ? returnable(m, data.moves) : 0
              const Move = MOVE_ICON[m.type]
              const tone = TONE[MOVE_QTY_TONE[m.type]]
              const supplierId = m.supplier_id ?? data.priceSuppliers.get(m.id)
              const supplier = data.suppliers.find(s => s.id === supplierId)?.name
              return (
                <li key={m.id}>
                  <Card className={`flex gap-3 p-3 sm:p-4 ${isVoided ? 'opacity-60' : ''}`}>
                    <span className={`grid size-10 shrink-0 place-items-center rounded-full ${tone.soft}`}><Move className="size-5" /></span>
                    <div className="grid min-w-0 flex-1 gap-1">
                      <div className="flex flex-wrap items-baseline gap-x-2">
                        <span className="min-w-0 flex-1 font-semibold break-words">{MOVE_NAME[m.type].label} · {item ? itemLabel(item) : 'รายการที่ถูกลบ'}</span>
                        <span className={`font-bold tabular-nums ${m.type === 'count' ? 'text-ink' : m.qty < 0 ? 'text-danger' : m.qty > 0 ? 'text-ok' : 'text-muted'}`}>
                          {m.type === 'count' ? `= ${fmtQty(m.balance)} ${unit}${m.qty ? ` (${signedQty(m.qty)})` : ''}` : `${signedQty(m.qty)} ${unit}`}
                        </span>
                      </div>
                      <p className="text-sm text-muted">
                        {time(m.at)} น. · {m.by ? data.names.get(m.by) ?? 'ไม่ทราบชื่อ' : 'ระบบ'} · เหลือ {fmtQty(m.balance)} {unit}
                        {isVoided && <span className="font-semibold text-warn"> · ยกเลิกแล้ว</span>}
                      </p>
                      {m.type === 'receive' && (
                        <p className="text-sm">
                          {m.rolls && item ? `${fmtQty(m.rolls)} ${receiveUnit(item.kind)} · ` : ''}ร้าน {supplier ?? '-'}
                          {prices && price !== undefined && item && ` · ${fmtQty(price)} บาท/${receiveUnit(item.kind)} · รวม ${fmtQty(Math.round(price * (m.rolls ?? m.qty) * 100) / 100)} บาท`}
                          {waitingPrice && !isVoided && <span className="font-semibold text-warn"> · รอแอดมินใส่ราคา</span>}
                        </p>
                      )}
                      {m.type === 'count' && prices && price !== undefined && <p className="text-sm">ราคายอดตั้งต้น {fmtQty(price)} บาท/{priceUnit}</p>}
                      {fix && <p className="text-sm text-muted">แก้ราคาจาก {fmtQty(fix.old_price)} บาท/{priceUnit} เมื่อ {when(fix.at)} น. · {fix.reason}</p>}
                      {onPrice && item && !isVoided && (waitingPrice || price !== undefined) && (
                        <button type="button" className={`${secondaryBtn} justify-self-start`} onClick={() => onPrice(m)}>{waitingPrice ? 'ใส่ราคา' : 'แก้ราคา'}</button>
                      )}
                      {m.type === 'receive' && prices && (
                        <BillPhotos photos={data.photos.get(m.id) ?? []} canEdit={can.receive && !isVoided} busy={busy}
                          onAttach={paths => onAttach(m.id, paths)} onRemove={onRemove} />
                      )}
                      {job && (
                        <a className="inline-flex min-h-10 items-center justify-self-start rounded-full bg-info-soft px-3 text-sm font-semibold text-info underline"
                          href={`#/board?job=${encodeURIComponent(job.id)}`}>งาน {job.no} · {job.customer}</a>
                      )}
                      {m.type === 'void' && origin && <p className="text-sm">ยกเลิก{MOVE_NAME[origin.type].label} {when(origin.at)} น.</p>}
                      {m.type === 'return' && issued && <p className="text-sm">คืนจากการเบิก {fmtQty(-issued.qty)} {unit} เมื่อ {when(issued.at)} น.</p>}
                      {m.reason && <p className="text-sm">{m.type === 'void' ? 'เหตุผลที่ยกเลิก' : 'เหตุผล'}: {m.reason}</p>}
                      {m.note && <p className="text-sm text-muted">หมายเหตุ: {m.note}</p>}
                      {canVoid && (m.type === 'receive' || m.type === 'issue' || m.type === 'return') && !isVoided && (
                        <div className="mt-1 flex flex-wrap items-center gap-2">
                          {left > 0 && (
                            <button type="button" className={`${secondaryBtn} px-4`} onClick={() => onReturn(m)}><IconReturn className="size-5" />คืนของ</button>
                          )}
                          {blocker ? <p className="text-sm text-muted">ยกเลิกไม่ได้: {blocker}</p> : (
                            <button type="button" className={`${secondaryBtn} px-4 text-danger`} onClick={() => onVoid(m)}><IconCircleX className="size-5" />ยกเลิกรายการ</button>
                          )}
                        </div>
                      )}
                    </div>
                  </Card>
                </li>
              )
            })}
          </ul>
        </section>
      ))}
      {data.moves.length >= HISTORY_LIMIT && <p className="text-sm text-muted">แสดง {HISTORY_LIMIT} รายการล่าสุด</p>}
    </div>
  )
}
