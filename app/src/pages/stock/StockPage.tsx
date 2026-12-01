import { useCallback, useMemo, useState } from 'react'
import { canIssueStock, canReceiveStock, canSeeStockPrice, canUseStock, type EmployeeRole } from '../../auth/access'
import { Card, Pill, StatTile, ViewSwitch } from '../../components/ui'
import { fieldClass, primaryBtn, secondaryBtn } from '../../components/Dialog'
import { IconAlert, IconCheck, IconClock, IconPackage } from '../../components/icons'
import { rpc } from '../../data/useFactoryData'
import {
  KIND_SHORT, LEVEL, MOVE_NAME, RECEIVE_UNIT, STOCK_KINDS, UNIT, fmtQty, itemLabel, packSizeText, returnable, rollsText, signedQty, sortItems,
  stockLevel, voidBlocker, type StockItem, type StockKind, type StockLevel, type StockMove, type StockPhoto,
} from '../../data/stock'
import { BillPhotos } from './BillPhotos'
import { CountDialog, IssueDialog, ItemDialog, ReceiveDialog, ReturnDialog, VoidDialog, type Run } from './StockDialogs'
import { StockReport } from './StockReport'
import { HISTORY_LIMIT, useStock, type StockData } from './useStock'

type View = StockKind | 'history' | 'report'
type Filter = 'all' | StockLevel
type Open =
  | { kind: 'item'; item: StockItem | null } | { kind: 'count' | 'receive' | 'issue'; item: StockItem }
  | { kind: 'void' | 'return'; move: StockMove } | null

const isKind = (v: View): v is StockKind => STOCK_KINDS.some(k => k === v)
const KIND_VIEWS: ReadonlyArray<readonly [View, string]> = STOCK_KINDS.map(k => [k, KIND_SHORT[k]] as const)
const VIEWS: ReadonlyArray<readonly [View, string]> = [...KIND_VIEWS, ['history', 'ประวัติ']]
const VIEWS_WITH_REPORT: ReadonlyArray<readonly [View, string]> = [...VIEWS, ['report', 'ใช้ต่องาน']]

const when = (iso: string) => new Date(iso).toLocaleString('th-TH', {
  timeZone: 'Asia/Bangkok', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
})
const day = (iso: string) => new Date(iso).toLocaleDateString('th-TH', { timeZone: 'Asia/Bangkok', day: 'numeric', month: 'short' })

export default function StockPage({ role }: { role: EmployeeRole }) {
  const prices = canSeeStockPrice(role)
  const [view, setView] = useState<View>('fabric')
  const [filter, setFilter] = useState<Filter>('all')
  const [historyItem, setHistoryItem] = useState<number | 'all'>('all')
  const { state, refresh } = useStock(prices, view === 'history' && historyItem !== 'all' ? historyItem : null)
  const [showInactive, setShowInactive] = useState(false)
  const [open, setOpen] = useState<Open>(null)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null)
  const edit = canUseStock(role)
  const issue = canIssueStock(role)
  const receive = canReceiveStock(role)
  const warn = useCallback((text: string) => setNotice({ ok: false, text }), [])

  const run: Run = useCallback(async (name, args, done, onFail) => {
    setBusy(true)
    setNotice(null)
    try {
      const r = await rpc(name, args)
      if (!r.ok) { onFail(r.reason); return null }
      setNotice({ ok: true, text: done })
      await refresh()
      return { data: r.data }
    } finally {
      setBusy(false)
    }
  }, [refresh])

  if (state.status === 'loading') return <main className="p-5"><p role="status" className="text-muted">กำลังโหลดสต็อก…</p></main>
  if (state.status === 'error') {
    return (
      <main className="mx-auto grid max-w-3xl gap-3 p-4 sm:p-6">
        <p role="alert" className="rounded-xl bg-danger-soft px-3 py-2 font-medium text-danger">{state.message}</p>
        <button type="button" className={`${primaryBtn} justify-self-start`} onClick={() => void refresh()}>ลองอีกครั้ง</button>
      </main>
    )
  }
  const { data, loadedAt } = state
  // กำลังบันทึกอยู่ = ปิดกล่องไม่ได้ (ผลลัพธ์ต้องขึ้นในกล่องที่กด)
  const close = () => { if (!busy) setOpen(null) }
  const itemOf = (id: number) => data.items.find(i => i.id === id)
  const returnItem = open?.kind === 'return' ? itemOf(open.move.item_id) : undefined

  return (
    <div className="mx-auto grid w-full max-w-5xl gap-4 p-4 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold text-ink">สต็อกวัตถุดิบ</h1>
          <p className="text-muted">ผ้านับเป็นหลา · กระดาษนับเป็นเมตร (รับเข้าเป็นม้วน) · ถุงแพ็คนับเป็นใบ (รับเข้าเป็นแพ็ค) · อัปเดต {when(loadedAt.toISOString())} น.</p>
        </div>
        {edit && <button type="button" className={primaryBtn} onClick={() => setOpen({ kind: 'item', item: null })}>+ เพิ่มรายการ</button>}
      </div>

      {notice && (
        <p role={notice.ok ? 'status' : 'alert'} className={`rounded-xl px-3 py-2 font-medium ${notice.ok ? 'bg-ok-soft text-ok' : 'bg-danger-soft text-danger'}`}>{notice.text}</p>
      )}

      {isKind(view) && <Summary items={data.items.filter(i => i.active && i.kind === view)} filter={filter} onFilter={setFilter} />}

      <ViewSwitch label="ชนิดของ" value={view} onChange={setView} options={prices ? VIEWS_WITH_REPORT : VIEWS} variant="sub" />

      {view === 'report' ? (
        <StockReport />
      ) : view === 'history' ? (
        <History data={data} itemId={historyItem} onItem={setHistoryItem} prices={prices} canVoid={edit} can={{ receive, issue }}
          onVoid={move => setOpen({ kind: 'void', move })} onReturn={move => setOpen({ kind: 'return', move })} busy={busy}
          onAttach={(move, paths) => run('add_stock_photos', { p_move: move, p_paths: paths }, `แนบรูปบิล ${paths.length} รูปแล้ว`, warn).then(Boolean)}
          onRemove={photo => run('remove_stock_photo', { p_id: photo.id }, 'ลบรูปบิลแล้ว', warn).then(Boolean)} />
      ) : (
        <ItemList items={data.items.filter(i => i.kind === view)} kind={view} filter={filter} showInactive={showInactive}
          onShowInactive={setShowInactive} edit={edit} issue={issue} receive={receive}
          onOpen={(kind, item) => setOpen(kind === 'item' ? { kind, item } : { kind, item })}
          onHistory={item => { setHistoryItem(item.id); setView('history') }}
          onAdd={() => setOpen({ kind: 'item', item: null })} />
      )}

      {open?.kind === 'item' && <ItemDialog item={open.item} kind={isKind(view) ? view : 'fabric'} busy={busy} run={run} onClose={close} />}
      {open?.kind === 'count' && <CountDialog item={open.item} busy={busy} run={run} onClose={close} />}
      {open?.kind === 'receive' && <ReceiveDialog item={open.item} suppliers={data.suppliers} busy={busy} run={run} onClose={close} onWarn={warn} />}
      {open?.kind === 'issue' && <IssueDialog item={open.item} busy={busy} run={run} onClose={close} />}
      {open?.kind === 'void' && <VoidDialog move={open.move} item={itemOf(open.move.item_id)} busy={busy} run={run} onClose={close} />}
      {open?.kind === 'return' && returnItem && (
        <ReturnDialog move={open.move} item={returnItem} job={open.move.job_id ? data.jobs.get(open.move.job_id) : undefined}
          left={returnable(open.move, data.moves)} busy={busy} run={run} onClose={close} />
      )}
    </div>
  )
}

function Summary({ items, filter, onFilter }: { items: StockItem[]; filter: Filter; onFilter: (f: Filter) => void }) {
  const count = (level: StockLevel) => items.filter(i => stockLevel(i) === level).length
  const toggle = (f: Filter) => onFilter(filter === f ? 'all' : f)
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 sm:gap-3">
      <StatTile icon={IconAlert} label="หมด" value={count('out')} tone="danger" active={filter === 'out'} onClick={() => toggle('out')} />
      <StatTile icon={IconClock} label="ใกล้หมด" value={count('low')} tone="warn" active={filter === 'low'} onClick={() => toggle('low')} />
      <StatTile icon={IconPackage} label="ยังไม่ได้นับ" value={count('uncounted')} tone="neutral" active={filter === 'uncounted'} onClick={() => toggle('uncounted')} />
      <StatTile icon={IconCheck} label="รายการทั้งหมด" value={items.length} tone="brand" active={filter === 'all'} onClick={() => onFilter('all')} />
    </div>
  )
}

function ItemList({ items, kind, filter, showInactive, onShowInactive, edit, issue, receive, onOpen, onHistory, onAdd }: {
  items: StockItem[]; kind: StockKind; filter: Filter; showInactive: boolean; onShowInactive: (v: boolean) => void
  edit: boolean; issue: boolean; receive: boolean; onOpen: (kind: 'item' | 'count' | 'receive' | 'issue', item: StockItem) => void
  onHistory: (item: StockItem) => void; onAdd: () => void
}) {
  const inactive = items.filter(i => !i.active).length
  const shown = sortItems(items).filter(i => (showInactive || i.active) && (filter === 'all' || (i.active && stockLevel(i) === filter)))
  return (
    <div className="grid gap-3">
      {items.length === 0 ? (
        <Card className="grid justify-items-start gap-3 p-5">
          <p className="text-muted">ยังไม่มี{KIND_SHORT[kind]}ในสต็อก{edit ? ' · เพิ่มรายการ แล้วกด "นับ" เพื่อใส่ยอดตั้งต้นที่นับได้จริง' : ''}</p>
          {edit && <button type="button" className={primaryBtn} onClick={onAdd}>+ เพิ่มรายการ</button>}
        </Card>
      ) : shown.length === 0 ? (
        <Card className="p-5"><p className="text-muted">ไม่มีรายการ{filter !== 'all' ? `ที่${LEVEL[filter].label}` : ''}</p></Card>
      ) : (
        <ul className="grid gap-3">
          {shown.map(item => <ItemCard key={item.id} item={item} edit={edit} issue={issue} receive={receive} onOpen={onOpen} onHistory={onHistory} />)}
        </ul>
      )}
      {inactive > 0 && (
        <label className="flex min-h-12 items-center gap-3 justify-self-start">
          <input type="checkbox" checked={showInactive} onChange={e => onShowInactive(e.target.checked)} className="size-5" />
          แสดงรายการที่ปิดใช้ ({inactive})
        </label>
      )}
    </div>
  )
}

function ItemCard({ item, edit, issue, receive, onOpen, onHistory }: {
  item: StockItem; edit: boolean; issue: boolean; receive: boolean
  onOpen: (kind: 'item' | 'count' | 'receive' | 'issue', item: StockItem) => void; onHistory: (item: StockItem) => void
}) {
  const level = stockLevel(item)
  const unit = UNIT[item.kind]
  const rolls = rollsText(item)
  const pack = packSizeText(item)
  const empty = item.on_hand <= 0
  return (
    <li>
      <Card className={`grid gap-3 p-4 ${item.active ? '' : 'opacity-70'}`}>
        <div className="flex flex-wrap items-start gap-x-4 gap-y-2">
          <div className="min-w-0 flex-1">
            <p className="text-lg font-bold break-words">{itemLabel(item)}</p>
            <div className="mt-1 flex flex-wrap items-center gap-2 text-sm text-muted">
              {item.active ? <Pill tone={LEVEL[level].tone} dot>{LEVEL[level].label}</Pill> : <Pill tone="neutral">ปิดใช้</Pill>}
              <span>จุดสั่งซื้อ {item.reorder_at > 0 ? `${fmtQty(item.reorder_at)} ${unit}` : 'ไม่ได้ตั้ง'}</span>
              {pack && <span>{pack}</span>}
              <span>{item.counted_at ? `นับล่าสุด ${day(item.counted_at)}` : 'ยังไม่เคยนับ'}</span>
            </div>
          </div>
          <div className="text-right">
            <p className={`text-3xl leading-none font-bold tabular-nums ${level === 'out' ? 'text-danger' : level === 'low' ? 'text-warn' : 'text-ink'}`}>
              {fmtQty(item.on_hand)} <span className="text-base font-semibold">{unit}</span>
            </p>
            {rolls && <p className="mt-1 text-sm text-muted">{rolls}</p>}
          </div>
        </div>
        <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
          {issue && item.active && (
            <button type="button" className={primaryBtn} disabled={empty} onClick={() => onOpen('issue', item)}
              title={empty ? 'ไม่มีของเหลือในระบบ · รับเข้าหรือนับก่อน' : undefined}>เบิก</button>
          )}
          {receive && item.active && <button type="button" className={secondaryBtn} onClick={() => onOpen('receive', item)}>รับเข้า ({RECEIVE_UNIT[item.kind]})</button>}
          {edit && item.active && <button type="button" className={secondaryBtn} onClick={() => onOpen('count', item)}>นับ</button>}
          {edit && <button type="button" className={secondaryBtn} onClick={() => onOpen('item', item)}>แก้ไข</button>}
          <button type="button" className={secondaryBtn} onClick={() => onHistory(item)}>ประวัติ</button>
        </div>
        {issue && item.active && empty && <p className="text-sm text-muted">เบิกไม่ได้ เพราะไม่มีของเหลือในระบบ · รับเข้า หรือกด "นับ" ถ้ามีของจริง</p>}
      </Card>
    </li>
  )
}

function History({ data, itemId, onItem, prices, canVoid, can, onVoid, onReturn, busy, onAttach, onRemove }: {
  data: StockData; itemId: number | 'all'; onItem: (id: number | 'all') => void; prices: boolean
  canVoid: boolean; can: { receive: boolean; issue: boolean }; onVoid: (m: StockMove) => void; onReturn: (m: StockMove) => void; busy: boolean
  onAttach: (move: number, paths: string[]) => Promise<boolean>; onRemove: (photo: StockPhoto) => Promise<boolean>
}) {
  const items = useMemo(() => sortItems(data.items), [data.items])
  const moves = itemId === 'all' ? data.moves : data.moves.filter(m => m.item_id === itemId)
  const voided = new Set(data.moves.map(m => m.void_of).filter((id): id is number => id !== null))
  const supplierName = (id: number | null) => data.suppliers.find(s => s.id === id)?.name
  return (
    <div className="grid gap-3">
      <label className="grid gap-1 sm:max-w-sm">
        <span className="font-medium">ดูประวัติของ</span>
        <select value={itemId} onChange={e => onItem(e.target.value === 'all' ? 'all' : Number(e.target.value))} className={fieldClass}>
          <option value="all">ทุกรายการ</option>
          {items.map(i => <option key={i.id} value={i.id}>{itemLabel(i)}{i.active ? '' : ' (ปิดใช้)'}</option>)}
        </select>
      </label>
      {moves.length === 0 ? (
        <Card className="p-5"><p className="text-muted">ยังไม่มีรายการ</p></Card>
      ) : (
        <ul className="grid gap-2">
          {moves.map(m => {
            const item = data.items.find(i => i.id === m.item_id)
            const unit = item ? UNIT[item.kind] : ''
            const job = m.job_id ? data.jobs.get(m.job_id) : undefined
            const price = data.prices.get(m.id)
            const blocker = canVoid ? voidBlocker(m, data.moves, item, can) : null
            const isVoided = voided.has(m.id)
            const origin = m.void_of ? data.moves.find(x => x.id === m.void_of) : undefined
            const issued = m.return_of ? data.moves.find(x => x.id === m.return_of) : undefined
            const left = can.issue && item?.active ? returnable(m, data.moves) : 0
            return (
              <li key={m.id}>
                <Card className={`grid gap-1 p-3 sm:p-4 ${isVoided ? 'opacity-60' : ''}`}>
                  <div className="flex flex-wrap items-center gap-2">
                    <Pill tone={MOVE_NAME[m.type].tone}>{MOVE_NAME[m.type].label}</Pill>
                    {isVoided && <Pill tone="neutral">ยกเลิกแล้ว</Pill>}
                    <span className="min-w-0 flex-1 font-semibold break-words">{item ? itemLabel(item) : 'รายการที่ถูกลบ'}</span>
                    <span className={`font-bold tabular-nums ${m.qty < 0 ? 'text-danger' : m.qty > 0 ? 'text-ok' : 'text-muted'}`}>{signedQty(m.qty)} {unit}</span>
                  </div>
                  <p className="text-sm text-muted">
                    {when(m.at)} น. · {m.by ? data.names.get(m.by) ?? 'ไม่ทราบชื่อ' : 'ระบบ'} · เหลือ {fmtQty(m.balance)} {unit}
                  </p>
                  {m.type === 'receive' && (
                    <p className="text-sm">
                      {m.rolls && item ? `${fmtQty(m.rolls)} ${RECEIVE_UNIT[item.kind]} · ` : ''}ร้าน {supplierName(m.supplier_id) ?? '-'}
                      {prices && price !== undefined && item && ` · ราคา ${fmtQty(price)} บาท/${RECEIVE_UNIT[item.kind]} · รวม ${fmtQty(Math.round(price * (m.rolls ?? m.qty) * 100) / 100)} บาท`}
                    </p>
                  )}
                  {m.type === 'receive' && prices && (
                    <BillPhotos photos={data.photos.get(m.id) ?? []} canEdit={can.receive && !isVoided} busy={busy}
                      onAttach={paths => onAttach(m.id, paths)} onRemove={onRemove} />
                  )}
                  {job && <p className="text-sm">งาน <a className="font-semibold text-brand underline" href={`#/board?job=${encodeURIComponent(job.id)}`}>{job.no}</a> · {job.customer}</p>}
                  {m.type === 'void' && origin && <p className="text-sm">ยกเลิก{MOVE_NAME[origin.type].label} {when(origin.at)} น.</p>}
                  {m.type === 'return' && issued && <p className="text-sm">คืนจากการเบิก {fmtQty(-issued.qty)} {unit} เมื่อ {when(issued.at)} น.</p>}
                  {m.reason && <p className="text-sm">{m.type === 'void' ? 'เหตุผลที่ยกเลิก' : 'เหตุผล'}: {m.reason}</p>}
                  {m.note && <p className="text-sm text-muted">หมายเหตุ: {m.note}</p>}
                  {canVoid && (m.type === 'receive' || m.type === 'issue' || m.type === 'return') && !isVoided && (
                    <div className="flex flex-wrap items-center gap-2">
                      {left > 0 && <button type="button" className={secondaryBtn} onClick={() => onReturn(m)}>คืนของ</button>}
                      {blocker ? <p className="text-sm text-muted">ยกเลิกไม่ได้: {blocker}</p>
                        : <button type="button" className={secondaryBtn} onClick={() => onVoid(m)}>ยกเลิกรายการ</button>}
                    </div>
                  )}
                </Card>
              </li>
            )
          })}
        </ul>
      )}
      {data.moves.length >= HISTORY_LIMIT && <p className="text-sm text-muted">แสดง {HISTORY_LIMIT} รายการล่าสุด</p>}
    </div>
  )
}
