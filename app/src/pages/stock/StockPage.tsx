import { useCallback, useEffect, useState, type ComponentType } from 'react'
import { canCountStock, canIssueStock, canManageStock, canPriceStock, canReceiveStock, canSeeStockPrice, canUseStock, type EmployeeRole } from '../../auth/access'
import { Card, Pill } from '../../components/ui'
import { TONE } from '../../components/tone'
import { primaryBtn, secondaryBtn } from '../../components/Dialog'
import {
  IconAlert, IconAlertCircle, IconCalendar, IconChart, IconCheck, IconClipboardCheck, IconClock, IconHistory, IconIssue, IconLayers, IconPackage, IconPencil, IconPlus, IconTruck,
} from '../../components/icons'
import { rpc } from '../../data/useFactoryData'
import { requestSlot } from '../../data/requestId'
import {
  kindShort, LEVEL, stockKinds, unitOf, amountText, fmtQty, bangkokDate, gauge, itemLabel, levelText, needsOrder, openPack, orderState, packSizeText, qtyView, returnable, sortItems, stockLevel,
  type StockItem, type StockKind, type StockMove,
} from '../../data/stock'
import { CountDialog, IssueDialog, ItemDialog, OpenPackDialog, ReceiveDialog, ReturnDialog, VoidDialog, type Run } from './StockDialogs'
import { StockHistory } from './StockHistory'
import { StockReport } from './StockReport'
import { FixPriceDialog, KindsDialog, OrderDialog, PriceDialog, UnpricedBar } from './StockManage'
import { useStock, type Unpriced } from './useStock'
import { kindIcon, LEVEL_BAR, LEVEL_EDGE, LEVEL_NUMBER } from './stockVisuals'
import { KindIcon } from './KindIcon'

type View = StockKind | 'history' | 'report'
type Filter = 'all' | 'need' | 'ok' | 'uncounted'
type Open =
  | { kind: 'item'; item: StockItem | null } | { kind: 'count' | 'receive' | 'issue' | 'open' | 'order'; item: StockItem }
  | { kind: 'void' | 'return'; move: StockMove } | { kind: 'price'; entry: Unpriced } | { kind: 'fix-price'; move: StockMove; price: number } | { kind: 'kinds' } | null
type Icon = ComponentType<{ className?: string }>

const isKind = (v: View): v is StockKind => v !== 'history' && v !== 'report'
const ALERT_ROWS = 3

const stamp = (d: Date) => d.toLocaleString('th-TH', { timeZone: 'Asia/Bangkok', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
const day = (iso: string) => new Date(iso).toLocaleDateString('th-TH', { timeZone: 'Asia/Bangkok', day: 'numeric', month: 'short' })
const needs = (i: StockItem) => stockLevel(i) === 'out' || stockLevel(i) === 'low'

const GUARDED: ReadonlySet<string> = new Set(['receive_stock', 'issue_stock', 'return_stock'])

export default function StockPage({ role }: { role: EmployeeRole }) {
  const prices = canSeeStockPrice(role)
  const [view, setView] = useState<View>('fabric')
  const [filter, setFilter] = useState<Filter>('all')
  const [historyItem, setHistoryItem] = useState<number | 'all'>('all')
  const manage = canManageStock(role)
  const pricing = canPriceStock(role)
  const { state, refresh } = useStock(prices, view === 'history' && historyItem !== 'all' ? historyItem : null, pricing)
  const [showInactive, setShowInactive] = useState(false)
  const [open, setOpen] = useState<Open>(null)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null)
  const edit = canUseStock(role)
  const canCount = canCountStock(role)
  const issue = canIssueStock(role)
  const receive = canReceiveStock(role)
  const warn = useCallback((text: string) => setNotice({ ok: false, text }), [])

  const [request] = useState(requestSlot)
  // เปิดกล่องใหม่ = รายการใหม่ ถึงกรอกเหมือนเดิมก็ต้องบันทึกเพิ่ม
  useEffect(() => { request.clear() }, [open, request])

  const run: Run = useCallback(async (name, args, done, onFail) => {
    setBusy(true)
    setNotice(null)
    try {
      const r = await rpc(name, GUARDED.has(name) ? { ...args, p_request: request.idFor(JSON.stringify([name, args])) } : args)
      if (!r.ok) { onFail(r.reason); return null }
      request.clear()
      setNotice({ ok: true, text: done })
      await refresh()
      return { data: r.data }
    } finally {
      setBusy(false)
    }
  }, [refresh, request])

  if (state.status === 'loading') return <main className="p-5"><p role="status" className="text-muted">กำลังโหลดสต็อก…</p></main>
  if (state.status === 'error') {
    return (
      <main className="mx-auto grid max-w-3xl gap-3 p-4 sm:p-6">
        <p role="alert" className="flex items-center gap-2 rounded-xl bg-danger-soft px-3 py-2 font-medium text-danger"><IconAlert className="size-5 shrink-0" />{state.message}</p>
        <button type="button" className={`${primaryBtn} justify-self-start`} onClick={() => void refresh()}>ลองอีกครั้ง</button>
      </main>
    )
  }
  const { data, loadedAt } = state
  // กำลังบันทึกอยู่ = ปิดกล่องไม่ได้ (ผลลัพธ์ต้องขึ้นในกล่องที่กด)
  const close = () => { if (!busy) setOpen(null) }
  const itemOf = (id: number) => data.items.find(i => i.id === id)
  const returnItem = open?.kind === 'return' ? itemOf(open.move.item_id) : undefined
  const goTo = (kind: StockKind, f: Filter) => { setView(kind); setFilter(f) }
  const today = bangkokDate(loadedAt)
  const priceEntry = open?.kind === 'price' ? open.entry : null
  const priceItem = priceEntry ? itemOf(priceEntry.item_id) : undefined
  const openPrice = (m: StockMove) => {
    const entry = data.unpriced.find(u => u.move_id === m.id)
    const price = data.prices.get(m.id)
    if (entry) setOpen({ kind: 'price', entry })
    else if (price !== undefined) setOpen({ kind: 'fix-price', move: m, price })
  }
  const fixItem = open?.kind === 'fix-price' ? itemOf(open.move.item_id) : undefined

  return (
    <div className="mx-auto grid w-full max-w-5xl gap-4 p-4 sm:p-6">
      <div className="flex flex-wrap items-center gap-3">
        <span className="hidden size-12 shrink-0 place-items-center rounded-2xl bg-brand-soft text-brand sm:grid"><IconPackage className="size-7" /></span>
        <div className="min-w-0 flex-1">
          <h1 className="text-xl font-bold whitespace-nowrap text-ink sm:text-2xl">สต็อกวัตถุดิบ</h1>
          <p className="text-sm text-muted">อัปเดต {stamp(loadedAt)} น.</p>
        </div>
        {manage && (
          <button type="button" className={`${secondaryBtn} px-4`} onClick={() => setOpen({ kind: 'kinds' })} aria-label="ชนิดของ">
            <IconLayers className="size-5" /><span className="hidden sm:inline">ชนิดของ</span>
          </button>
        )}
        {edit && (
          <button type="button" className={`${secondaryBtn} px-4`} onClick={() => setOpen({ kind: 'item', item: null })} aria-label="เพิ่มรายการ">
            <IconPlus className="size-5" /><span className="sm:hidden">เพิ่ม</span><span className="hidden sm:inline">เพิ่มรายการ</span>
          </button>
        )}
      </div>

      {notice && (
        <p role={notice.ok ? 'status' : 'alert'} className={`flex items-center gap-2 rounded-xl px-3 py-2 font-medium ${notice.ok ? 'bg-ok-soft text-ok' : 'bg-danger-soft text-danger'}`}>
          {notice.ok ? <IconCheck className="size-5 shrink-0" /> : <IconAlert className="size-5 shrink-0" />}{notice.text}
        </p>
      )}

      {pricing && <UnpricedBar list={data.unpriced} items={data.items} names={data.names} onPick={entry => setOpen({ kind: 'price', entry })} />}

      <OrderAlert items={data.items} today={today} onPick={item => goTo(item.kind, 'need')} />

      <ViewTabs view={view} onView={v => { setView(v); setFilter('all') }} items={data.items} report={prices} />

      {view === 'report' ? (
        <StockReport />
      ) : view === 'history' ? (
        <StockHistory data={data} today={today} itemId={historyItem} onItem={setHistoryItem} prices={prices} canVoid={canCount}
          can={{ receive: manage, issue, receiveUnpriced: receive }} onPrice={pricing ? openPrice : null}
          onVoid={move => setOpen({ kind: 'void', move })} onReturn={move => setOpen({ kind: 'return', move })} busy={busy}
          onAttach={(move, paths) => run('add_stock_photos', { p_move: move, p_paths: paths }, `แนบรูปบิล ${paths.length} รูปแล้ว`, warn).then(Boolean)}
          onRemove={photo => run('remove_stock_photo', { p_id: photo.id }, 'ลบรูปบิลแล้ว', warn).then(Boolean)} />
      ) : (
        <ItemList items={data.items.filter(i => i.kind === view)} kind={view} filter={filter} onFilter={setFilter} showInactive={showInactive}
          onShowInactive={setShowInactive} edit={edit} canCount={canCount} issue={issue} receive={receive} manage={manage} today={today}
          onOpen={(kind, item) => setOpen(kind === 'item' ? { kind, item } : { kind, item })}
          onHistory={item => { setHistoryItem(item.id); setView('history') }}
          onAdd={() => setOpen({ kind: 'item', item: null })} />
      )}

      {open?.kind === 'item' && <ItemDialog item={open.item} kind={isKind(view) ? view : 'fabric'} busy={busy} run={run} onClose={close} />}
      {open?.kind === 'count' && <CountDialog item={open.item} busy={busy} run={run} onClose={close} />}
      {open?.kind === 'receive' && <ReceiveDialog item={open.item} suppliers={data.suppliers} pricing={manage} busy={busy} run={run} onClose={close} onWarn={warn} />}
      {open?.kind === 'order' && <OrderDialog item={open.item} today={today} busy={busy} run={run} onClose={close} />}
      {open?.kind === 'kinds' && <KindsDialog items={data.items} busy={busy} run={run} onClose={close} />}
      {priceEntry && priceItem && (
        <PriceDialog entry={priceEntry} item={priceItem} suppliers={data.suppliers} bills={manage} receiver={priceEntry.by ? data.names.get(priceEntry.by) ?? 'ไม่ทราบชื่อ' : 'ระบบ'}
          busy={busy} run={run} onClose={close} onWarn={warn} />
      )}
      {open?.kind === 'fix-price' && fixItem && <FixPriceDialog move={open.move} item={fixItem} price={open.price} busy={busy} run={run} onClose={close} />}
      {open?.kind === 'issue' && <IssueDialog item={open.item} busy={busy} run={run} onClose={close} />}
      {open?.kind === 'open' && <OpenPackDialog item={open.item} busy={busy} run={run} onClose={close} />}
      {open?.kind === 'void' && <VoidDialog move={open.move} item={itemOf(open.move.item_id)} busy={busy} run={run} onClose={close} />}
      {open?.kind === 'return' && returnItem && (
        <ReturnDialog move={open.move} item={returnItem} job={open.move.job_id ? data.jobs.get(open.move.job_id) : undefined}
          left={returnable(open.move, data.moves)} busy={busy} run={run} onClose={close} />
      )}
    </div>
  )
}

function OrderAlert({ items, today, onPick }: { items: StockItem[]; today: string; onPick: (item: StockItem) => void }) {
  const [all, setAll] = useState(false)
  const list = needsOrder(items)
  const active = items.filter(i => i.active)
  if (list.length === 0) {
    if (active.length === 0 || active.some(i => stockLevel(i) === 'uncounted')) return null
    return (
      <p role="status" className="flex items-center gap-2 rounded-2xl border border-ok/30 bg-ok-soft px-4 py-3 font-semibold text-ok">
        <IconCheck className="size-5 shrink-0" />ของทุกรายการยังพอใช้ ไม่มีรายการที่ต้องสั่งซื้อ
      </p>
    )
  }
  const out = list.some(i => stockLevel(i) === 'out')
  const shown = all ? list : list.slice(0, ALERT_ROWS)
  const waiting = list.filter(i => i.ordered_at).length
  return (
    <section aria-label="รายการที่ต้องสั่งซื้อ" className={`grid gap-2 rounded-2xl border-2 p-3 sm:p-4 ${out ? 'border-danger bg-danger-soft' : 'border-warn bg-warn-soft'}`}>
      <h2 className={`flex items-center gap-2 text-lg font-bold ${out ? 'text-danger' : 'text-warn'}`}>
        <IconAlert className="size-6 shrink-0" />ต้องสั่งซื้อ {list.length} รายการ{waiting ? ` · สั่งแล้วรอของ ${waiting}` : ''}
      </h2>
      <ul className="grid gap-1.5">
        {shown.map(i => {
          const level = stockLevel(i)
          return (
            <li key={i.id}>
              <button type="button" onClick={() => onPick(i)}
                className="flex min-h-12 w-full items-center gap-3 rounded-xl bg-card/80 px-3 py-2 text-left hover:bg-card">
                <KindIcon kind={i.kind} className={`size-6 shrink-0 ${level === 'out' ? 'text-danger' : 'text-warn'}`} />
                <span className="grid min-w-0 flex-1 gap-0.5">
                  <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold text-white ${level === 'out' ? 'bg-danger' : 'bg-warn'}`}>{LEVEL[level].label}</span>
                    <span className="font-semibold break-words">{itemLabel(i)}</span>
                  </span>
                  <span className={`text-sm font-semibold tabular-nums ${level === 'out' ? 'text-danger' : 'text-warn'}`}>
                    เหลือ {amountText(i, i.on_hand)} · ขั้นต่ำ {amountText(i, i.reorder_at)}
                  </span>
                  <OrderLine item={i} today={today} />
                </span>
              </button>
            </li>
          )
        })}
      </ul>
      {list.length > ALERT_ROWS && (
        <button type="button" onClick={() => setAll(v => !v)} className="min-h-12 justify-self-start rounded-lg px-2 text-sm font-semibold text-ink underline">
          {all ? 'ย่อรายการ' : `ดูอีก ${list.length - ALERT_ROWS} รายการ`}
        </button>
      )}
    </section>
  )
}

function ViewTabs({ view, onView, items, report }: { view: View; onView: (v: View) => void; items: StockItem[]; report: boolean }) {
  const tabs: [View, string, Icon][] = [
    ...stockKinds().map((k): [View, string, Icon] => [k.code, kindShort(k.code), kindIcon(k.code)]),
    ['history', 'ประวัติ', IconHistory],
    ...(report ? [['report', 'รายงาน', IconChart] as [View, string, Icon]] : []),
  ]
  // แท็บเกิน 5 อันแถวเดียวที่ 375 px ชื่อล้น จึงแบ่ง 3 ต่อแถว
  return (
    <div role="group" aria-label="หมวด" className={`grid gap-1 rounded-2xl border border-line bg-card p-1 ${tabs.length > 5 ? 'grid-cols-3 sm:grid-cols-6' : 'grid-cols-5'}`}>
      {tabs.map(([key, label, Tab]) => {
        const need = isKind(key) ? items.filter(i => i.kind === key && i.active && needs(i)) : []
        const out = need.some(i => stockLevel(i) === 'out')
        const on = key === view
        return (
          // ตัวเลขบนแท็บอยู่ใน ::after เพื่อให้ชื่อแท็บเป็นข้อความเดียว · โปรแกรมอ่านหน้าจออ่านจาก aria-label
          <button key={key} type="button" onClick={() => onView(key)} aria-pressed={on}
            aria-label={need.length ? `${label} · ต้องสั่ง ${need.length} รายการ` : label} data-count={need.length || undefined}
            className={`relative grid min-h-14 place-items-center content-center gap-0.5 rounded-xl px-1 text-center text-sm font-semibold break-words
              ${on ? 'bg-brand text-white' : 'text-muted hover:bg-paper hover:text-ink'}
              ${need.length ? `after:absolute after:top-1 after:right-1 after:min-w-5 after:rounded-full after:px-1 after:text-xs after:leading-5 after:font-bold after:text-white after:content-[attr(data-count)] ${out ? 'after:bg-danger' : 'after:bg-warn'}` : ''}`}>
            <Tab className="size-6" />
            {label}
          </button>
        )
      })}
    </div>
  )
}

function ItemList({ items, kind, filter, onFilter, showInactive, onShowInactive, edit, canCount, issue, receive, manage, today, onOpen, onHistory, onAdd }: {
  items: StockItem[]; kind: StockKind; filter: Filter; onFilter: (f: Filter) => void; showInactive: boolean; onShowInactive: (v: boolean) => void
  edit: boolean; canCount: boolean; issue: boolean; receive: boolean; manage: boolean; today: string; onOpen: (kind: 'item' | 'count' | 'receive' | 'issue' | 'open' | 'order', item: StockItem) => void
  onHistory: (item: StockItem) => void; onAdd: () => void
}) {
  const active = items.filter(i => i.active)
  const inactive = items.length - active.length
  const count = (f: Filter) => active.filter(i => matches(i, f)).length
  // นับรายการสุดท้ายที่ยังไม่ได้นับแล้ว ปุ่มกรองนั้นหายไป จึงกลับไปแสดงทั้งหมด
  const current: Filter = filter === 'uncounted' && count('uncounted') === 0 ? 'all' : filter
  const shown = sortItems(items).filter(i => (showInactive || i.active) && (current === 'all' || (i.active && matches(i, current))))
  const chips: [Filter, string, Icon | null, string][] = [
    ['all', `ทั้งหมด ${active.length}`, null, ''],
    ['need', `ต้องสั่ง ${count('need')}`, IconAlertCircle, 'text-warn'],
    ['ok', `พอใช้ ${count('ok')}`, IconCheck, 'text-ok'],
    ...(count('uncounted') ? [['uncounted', `ยังไม่ได้นับ ${count('uncounted')}`, IconClipboardCheck, 'text-muted'] as [Filter, string, Icon, string]] : []),
  ]
  if (items.length === 0) {
    return (
      <Card className="grid justify-items-center gap-3 p-6 text-center">
        <span className="grid size-14 place-items-center rounded-2xl bg-paper text-muted"><KindIcon kind={kind} className="size-8" /></span>
        <p className="font-semibold">ยังไม่มี{kindShort(kind)}ในสต็อก</p>
        {edit && <p className="text-sm text-muted">เพิ่มรายการ แล้วกด "นับ" ใส่ยอดที่นับได้จริง</p>}
        {edit && <button type="button" className={primaryBtn} onClick={onAdd}><IconPlus className="size-5" />เพิ่มรายการ</button>}
        {!edit && <p className="text-sm text-muted">ให้แอดมินหรือฝ่ายผลิตเพิ่มรายการก่อน</p>}
      </Card>
    )
  }
  return (
    <div className="grid gap-3">
      <div role="group" aria-label="กรอง" className="flex flex-wrap gap-2">
        {chips.map(([key, label, Chip, tone]) => (
          <button key={key} type="button" aria-pressed={current === key} onClick={() => onFilter(key)}
            className={`inline-flex min-h-12 items-center gap-1.5 rounded-full border px-3 text-sm font-semibold
              ${current === key ? 'border-brand bg-brand text-white' : 'border-line bg-card text-ink hover:bg-paper'}`}>
            {Chip && <Chip className={`size-4 ${current === key ? '' : tone}`} />}{label}
          </button>
        ))}
      </div>
      {shown.length === 0 ? (
        <Card className="p-5"><p className="text-muted">ไม่มีรายการในกลุ่มนี้</p></Card>
      ) : (
        <ul className="grid gap-3 lg:grid-cols-2">
          {shown.map(item => <ItemCard key={item.id} item={item} edit={edit} canCount={canCount} issue={issue} receive={receive} manage={manage} today={today} onOpen={onOpen} onHistory={onHistory} />)}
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

function OrderLine({ item, today }: { item: StockItem; today: string }) {
  const state = orderState(item, today)
  if (!state) return null
  return (
    <span className={`inline-flex items-center gap-1.5 text-sm font-semibold ${state.late ? 'text-danger' : 'text-warn'}`}>
      <IconClock className="size-4 shrink-0" />{state.text}{item.order_note ? ` · ${item.order_note}` : ''}
    </span>
  )
}

function matches(i: StockItem, f: Filter): boolean {
  const level = stockLevel(i)
  return f === 'all' || (f === 'need' ? needs(i) : level === f)
}

function IconButton({ label, icon: Btn, onClick }: { label: string; icon: Icon; onClick: () => void }) {
  return (
    <button type="button" aria-label={label} title={label} onClick={onClick}
      className="grid min-h-12 min-w-12 place-items-center rounded-xl border border-line bg-card text-brand hover:bg-brand-soft">
      <Btn className="size-6" />
    </button>
  )
}

function ItemCard({ item, edit, canCount, issue, receive, manage, today, onOpen, onHistory }: {
  item: StockItem; edit: boolean; canCount: boolean; issue: boolean; receive: boolean; manage: boolean; today: string
  onOpen: (kind: 'item' | 'count' | 'receive' | 'issue' | 'open' | 'order', item: StockItem) => void; onHistory: (item: StockItem) => void
}) {
  const level = stockLevel(item)
  const view = qtyView(item)
  const bar = gauge(item)
  const empty = item.on_hand <= 0
  const pack = packSizeText(item)
  const tone = LEVEL[level].tone
  const primary = item.active && (issue ? 'issue' : receive ? 'receive' : null)
  const opener = primary === 'issue' ? openPack(item) : null
  return (
    <li>
      <Card className={`grid h-full content-start gap-3 border-l-[6px] p-4 ${item.active ? LEVEL_EDGE[level] : 'border-l-line opacity-70'}`}>
        <div className="flex items-start gap-3">
          <span className={`grid size-12 shrink-0 place-items-center rounded-2xl ${item.active ? TONE[tone].soft : TONE.neutral.soft}`}>
            <KindIcon kind={item.kind} className="size-7" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-lg leading-snug font-bold break-words">{item.name}</p>
            <div className="mt-1 flex flex-wrap items-center gap-1.5">
              {item.variant && <><span className="sr-only"> · </span><span className="rounded-full bg-paper px-2.5 py-0.5 text-sm font-semibold text-muted">{item.variant}</span></>}
              {!item.active && <Pill tone="neutral">ปิดใช้</Pill>}
            </div>
          </div>
          <div className="max-w-[45%] shrink-0 text-right">
            <p className={`text-3xl leading-none font-bold tabular-nums ${LEVEL_NUMBER[level]}`}>
              {view.main} <span className="text-base font-semibold">{view.unit}</span>
            </p>
            {view.sub && <p className="mt-1 text-sm break-words text-muted">{view.sub}</p>}
          </div>
        </div>

        {item.active && (
          <div className="grid gap-1">
            <div className="relative h-3 rounded-full bg-paper" role="img"
              aria-label={`มี ${amountText(item, item.on_hand)}${item.reorder_at > 0 ? ` · ขั้นต่ำ ${amountText(item, item.reorder_at)}` : ''}`}>
              <div className={`h-full rounded-full ${LEVEL_BAR[level]}`} style={{ width: `${bar.fill}%` }} />
              {bar.marker !== null && <div className="absolute -top-1 h-5 w-0.5 rounded bg-ink" style={{ left: `${bar.marker}%` }} />}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-x-3 text-sm">
              <span className={`inline-flex items-center gap-1 font-semibold ${TONE[tone].text}`}>
                {level === 'ok' ? <IconCheck className="size-4" /> : level === 'out' ? <IconAlert className="size-4" /> : <IconAlertCircle className="size-4" />}
                {levelText(item)}
              </span>
              <span className="text-muted">{item.reorder_at > 0 ? `ขั้นต่ำ ${amountText(item, item.reorder_at)}` : 'ไม่ได้ตั้งขั้นต่ำ'}</span>
            </div>
          </div>
        )}

        <p className="text-sm text-muted">{[pack, item.counted_at ? `นับล่าสุด ${day(item.counted_at)}` : 'ยังไม่เคยนับ'].filter(Boolean).join(' · ')}</p>
        {item.active && <OrderLine item={item} today={today} />}

        <div className="flex flex-wrap gap-2">
          {primary === 'issue' && (
            <button type="button" className={`${primaryBtn} min-w-28 flex-1`} disabled={empty} onClick={() => onOpen('issue', item)}>
              <IconIssue className="size-5" />เบิก
            </button>
          )}
          {primary === 'receive' && (
            <button type="button" className={`${primaryBtn} min-w-28 flex-1`} onClick={() => onOpen('receive', item)}>
              <IconTruck className="size-5" />รับเข้า
            </button>
          )}
          {!primary && <span className="flex-1" />}
          {receive && primary === 'issue' && <IconButton label="รับเข้า" icon={IconTruck} onClick={() => onOpen('receive', item)} />}
          {canCount && item.active && <IconButton label="นับ" icon={IconClipboardCheck} onClick={() => onOpen('count', item)} />}
          {manage && item.active && <IconButton label={item.ordered_at ? 'แก้สถานะสั่งซื้อ' : 'บันทึกว่าสั่งซื้อแล้ว'} icon={IconCalendar} onClick={() => onOpen('order', item)} />}
          <IconButton label="ประวัติ" icon={IconHistory} onClick={() => onHistory(item)} />
          {edit && <IconButton label="แก้ไข" icon={IconPencil} onClick={() => onOpen('item', item)} />}
        </div>
        {opener && !empty && (
          <button type="button" className={`${secondaryBtn} w-full`} disabled={!!opener.short} onClick={() => onOpen('open', item)}>
            <IconPackage className="size-5" />{opener.label} ({fmtQty(opener.qty)} {unitOf(item.kind)})
          </button>
        )}
        {opener?.short && !empty && <p className="text-sm text-muted">{opener.short}</p>}
        {primary === 'issue' && empty && <p className="text-sm text-muted">ไม่มีของเหลือในระบบ · รับเข้า หรือกด "นับ" ถ้ามีของจริง</p>}
      </Card>
    </li>
  )
}
