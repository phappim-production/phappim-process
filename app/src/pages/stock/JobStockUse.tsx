import { useEffect, useState } from 'react'
import { supabase } from '../../lib/supabase'
import { IconPackage } from '../../components/icons'
import { rpc } from '../../data/useFactoryData'
import { unitOf, fmtBaht, fmtQty, itemLabel, toStockItem, toStockMove, toUsageRow, usedByItem, type StockItem } from '../../data/stock'
import { STOCK_ITEM_COLUMNS, loadStockKinds } from './useStock'

type Row = Record<string, unknown>
type Used = { item: StockItem | undefined; qty: number; cost: number | null }
type State = { status: 'loading' } | { status: 'error' } | { status: 'ready'; used: Used[]; count: number; total: number | null; priced: boolean; costFailed: boolean }

async function costs(jobId: string): Promise<Map<number, number | null> | null> {
  const r = await rpc<Row[]>('stock_usage', { p_job: jobId }, { read: true })
  if (!r.ok) return null
  return new Map((r.data ?? []).map(toUsageRow).map(u => [u.item_id, u.cost]))
}

async function load(jobId: string, withCost: boolean) {
  if (!supabase) throw new Error('ยังไม่ได้ตั้งค่า Supabase')
  const moves = await supabase.from('stock_moves').select('id, item_id, type, qty, balance, at').eq('job_id', jobId)
  if (moves.error) throw new Error(moves.error.message)
  const list = ((moves.data ?? []) as Row[]).map(toStockMove)
  const used = usedByItem(list)
  if (!used.size) return { used: [] as Used[], count: list.length, total: null, priced: false, costFailed: false }
  const [items, cost] = await Promise.all([
    supabase.from('stock_items').select(STOCK_ITEM_COLUMNS).in('id', [...used.keys()]),
    withCost ? costs(jobId) : Promise.resolve(null),
    loadStockKinds().catch(() => []),
  ])
  if (items.error) throw new Error(items.error.message)
  const byId = new Map(((items.data ?? []) as Row[]).map(toStockItem).map(i => [i.id, i]))
  const rows = [...used].map(([id, qty]): Used => ({ item: byId.get(id), qty, cost: cost?.get(id) ?? null }))
  const total = cost && rows.every(r => r.cost !== null) ? Math.round(rows.reduce((sum, r) => sum + (r.cost ?? 0), 0) * 100) / 100 : null
  return { used: rows, count: list.length, total, priced: cost !== null, costFailed: withCost && cost === null }
}

// แสดงเฉพาะคนที่เปิดหน้าสต็อกได้ (RLS ของ stock_moves กรองอีกชั้น) · ยังไม่เคยเบิก = ไม่แสดงกล่อง
export function JobStockUse({ jobId, version, prices = false }: { jobId: string; version: string | number; prices?: boolean }) {
  const [state, setState] = useState<State>({ status: 'loading' })
  useEffect(() => {
    let alive = true
    load(jobId, prices).then(r => { if (alive) setState({ status: 'ready', ...r }) }, () => { if (alive) setState({ status: 'error' }) })
    return () => { alive = false }
  }, [jobId, version, prices])

  if (state.status === 'loading' || (state.status === 'ready' && state.count === 0)) return null
  return (
    <section className="grid gap-2 rounded-2xl border border-line bg-card p-4 shadow-card">
      <h3 className="flex items-center gap-2 font-semibold"><IconPackage className="size-5 text-brand" />วัตถุดิบที่ใช้กับงานนี้</h3>
      {state.status === 'error' ? (
        <p role="alert" className="text-danger">โหลดรายการเบิกไม่สำเร็จ · ปิดแล้วเปิดงานนี้ใหม่</p>
      ) : state.used.length === 0 ? (
        <p className="text-muted">รายการเบิกถูกยกเลิกหรือคืนครบแล้ว</p>
      ) : (
        <ul className="grid gap-1">
          {state.used.map(({ item, qty, cost }, i) => (
            <li key={item?.id ?? `x${i}`} className="flex min-h-12 flex-wrap items-center justify-between gap-x-3 rounded-xl bg-paper px-3 py-2">
              <span className="min-w-0 break-words">{item ? itemLabel(item) : 'รายการที่ไม่พบ'}</span>
              <span className="font-bold tabular-nums">
                {fmtQty(qty)} {item ? unitOf(item.kind) : ''}
                {state.priced && <span className="ml-2 text-sm font-normal text-muted">{cost === null ? 'ไม่มีราคา' : `${fmtBaht(cost)} บาท`}</span>}
              </span>
            </li>
          ))}
        </ul>
      )}
      {state.status === 'ready' && state.priced && state.total !== null && state.used.length > 0 && (
        <p className="text-right font-semibold">ต้นทุนวัตถุดิบรวม <span className="tabular-nums">{fmtBaht(state.total)}</span> บาท</p>
      )}
      {state.status === 'ready' && state.costFailed && <p className="text-sm text-warn">โหลดต้นทุนไม่สำเร็จ · ปิดแล้วเปิดงานนี้ใหม่</p>}
      <a href="#/stock" className="justify-self-start text-sm font-semibold text-brand underline">ดูประวัติที่หน้าสต็อก</a>
    </section>
  )
}
