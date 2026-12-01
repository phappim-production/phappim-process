import { useEffect, useState } from 'react'
import { supabase } from '../../lib/supabase'
import { IconPackage } from '../../components/icons'
import { UNIT, fmtQty, itemLabel, toStockItem, toStockMove, usedByItem, type StockItem } from '../../data/stock'

type Row = Record<string, unknown>
type State = { status: 'loading' } | { status: 'error' } | { status: 'ready'; used: [StockItem | undefined, number][]; count: number }

async function load(jobId: string) {
  if (!supabase) throw new Error('ยังไม่ได้ตั้งค่า Supabase')
  const moves = await supabase.from('stock_moves').select('id, item_id, type, qty, balance, at').eq('job_id', jobId)
  if (moves.error) throw new Error(moves.error.message)
  const list = ((moves.data ?? []) as Row[]).map(toStockMove)
  const used = usedByItem(list)
  if (!used.size) return { used: [] as [StockItem | undefined, number][], count: list.length }
  const items = await supabase.from('stock_items').select('id, kind, name, variant, roll_m, reorder_at, on_hand, counted_at, moved_at, active').in('id', [...used.keys()])
  if (items.error) throw new Error(items.error.message)
  const byId = new Map(((items.data ?? []) as Row[]).map(toStockItem).map(i => [i.id, i]))
  return { used: [...used].map(([id, qty]): [StockItem | undefined, number] => [byId.get(id), qty]), count: list.length }
}

// แสดงเฉพาะคนที่เปิดหน้าสต็อกได้ (RLS ของ stock_moves กรองอีกชั้น) · ยังไม่เคยเบิก = ไม่แสดงกล่อง
export function JobStockUse({ jobId, version }: { jobId: string; version: string | number }) {
  const [state, setState] = useState<State>({ status: 'loading' })
  useEffect(() => {
    let alive = true
    load(jobId).then(r => { if (alive) setState({ status: 'ready', ...r }) }, () => { if (alive) setState({ status: 'error' }) })
    return () => { alive = false }
  }, [jobId, version])

  if (state.status === 'loading' || (state.status === 'ready' && state.count === 0)) return null
  return (
    <section className="grid gap-2 rounded-2xl border border-line bg-card p-4 shadow-card">
      <h3 className="flex items-center gap-2 font-semibold"><IconPackage className="size-5 text-brand" />วัตถุดิบที่เบิกให้งานนี้</h3>
      {state.status === 'error' ? (
        <p role="alert" className="text-danger">โหลดรายการเบิกไม่สำเร็จ · ปิดแล้วเปิดงานนี้ใหม่</p>
      ) : state.used.length === 0 ? (
        <p className="text-muted">รายการเบิกถูกยกเลิกทั้งหมด</p>
      ) : (
        <ul className="grid gap-1">
          {state.used.map(([item, qty], i) => (
            <li key={item?.id ?? `x${i}`} className="flex min-h-12 flex-wrap items-center justify-between gap-x-3 rounded-xl bg-paper px-3 py-2">
              <span className="min-w-0 break-words">{item ? itemLabel(item) : 'รายการที่ไม่พบ'}</span>
              <span className="font-bold tabular-nums">{fmtQty(qty)} {item ? UNIT[item.kind] : ''}</span>
            </li>
          ))}
        </ul>
      )}
      <a href="#/stock" className="justify-self-start text-sm font-semibold text-brand underline">ดูประวัติที่หน้าสต็อก</a>
    </section>
  )
}
