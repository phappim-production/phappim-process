import { useCallback, useEffect, useRef, useState } from 'react'
import { supabase } from '../../lib/supabase'
import { staffNames } from '../../data/lookups'
import { setStockKinds, toNumber, toStockItem, toStockKind, toStockMove, type StockItem, type StockKindInfo, type StockMove, type StockPhoto } from '../../data/stock'

export type StockJob = { id: string; no: string; customer: string; name: string }
export type Supplier = { id: number; name: string; supplier: boolean }
export type Unpriced = { move_id: number; item_id: number; qty: number; rolls: number | null; supplied: boolean; opening: boolean; by: string | null; at: string }
export type PriceFix = { old_price: number; reason: string; at: string }
export type StockData = {
  items: StockItem[]; moves: StockMove[]; prices: Map<number, number>; photos: Map<number, StockPhoto[]>; suppliers: Supplier[]
  jobs: Map<string, StockJob>; names: Map<string, string>; kinds: StockKindInfo[]; unpriced: Unpriced[]; priceSuppliers: Map<number, number>; priceFixes: Map<number, PriceFix>
}
export type StockState = { status: 'loading' } | { status: 'error'; message: string } | { status: 'ready'; data: StockData; loadedAt: Date }

export const HISTORY_LIMIT = 300
const RELOAD_DELAY_MS = 250

type Row = Record<string, unknown>

function movesQuery() {
  if (!supabase) throw new Error('ยังไม่ได้ตั้งค่า Supabase')
  return supabase.from('stock_moves').select('id, item_id, type, qty, balance, rolls, job_id, reason, supplier_id, note, void_of, return_of, by, at')
}

export const STOCK_ITEM_COLUMNS = 'id, kind, name, variant, roll_m, reorder_at, on_hand, counted_at, moved_at, active, ordered_at, order_eta, order_note'

async function fetchKinds(): Promise<StockKindInfo[]> {
  if (!supabase) throw new Error('ยังไม่ได้ตั้งค่า Supabase')
  const { data, error } = await supabase.from('stock_kinds').select('code, name, short, unit, pack_unit, whole, variant_label, built_in, active')
    .order('sort').order('created_at')
  if (error) throw new Error(error.message)
  const kinds = ((data ?? []) as Row[]).map(toStockKind)
  setStockKinds(kinds)
  return kinds
}

let kindsOnce: Promise<StockKindInfo[]> | null = null
// หน้าอื่นที่แสดงของในสต็อก (เช็คลิสต์รอผลิต · วัตถุดิบที่ใช้กับงาน) ต้องรู้หน่วยของชนิดที่แอดมินเพิ่มเอง
export function loadStockKinds(): Promise<StockKindInfo[]> {
  kindsOnce ??= fetchKinds().catch(e => { kindsOnce = null; throw e })
  return kindsOnce
}

function toUnpriced(r: Row, opening: boolean): Unpriced {
  return {
    move_id: toNumber(r.move_id), item_id: toNumber(r.item_id), qty: toNumber(r.qty), rolls: r.rolls === null || r.rolls === undefined ? null : toNumber(r.rolls),
    supplied: opening || r.supplied === true, opening,
    by: typeof r.by === 'string' ? r.by : null, at: String(r.at ?? ''),
  }
}

async function load(withPrices: boolean, itemId: number | null, pricing: boolean): Promise<StockData> {
  if (!supabase) throw new Error('ยังไม่ได้ตั้งค่า Supabase')
  const db = supabase
  const [kinds, items, moves, vendors, unpriced, openings] = await Promise.all([
    fetchKinds(),
    db.from('stock_items').select(STOCK_ITEM_COLUMNS),
    (itemId === null ? movesQuery() : movesQuery().eq('item_id', itemId)).order('id', { ascending: false }).limit(HISTORY_LIMIT),
    db.from('vendors').select('id, name, kind, active'),
    db.rpc('stock_unpriced'),
    pricing ? db.rpc('stock_opening_unpriced') : Promise.resolve({ data: [], error: null }),
  ])
  for (const r of [items, moves, vendors, unpriced, openings]) if (r.error) throw new Error(r.error.message)
  const moveList = ((moves.data ?? []) as Row[]).map(toStockMove)
  const jobIds = [...new Set(moveList.map(m => m.job_id).filter((id): id is string => !!id))]
  const receiveIds = moveList.filter(m => m.type === 'receive').map(m => m.id)
  const pricedIds = moveList.filter(m => m.type === 'receive' || (m.type === 'count' && m.qty > 0)).map(m => m.id)
  const [jobs, prices, photos, fixes, names] = await Promise.all([
    jobIds.length ? db.from('jobs').select('id, confirmation_no, customer_name, job_name').in('id', jobIds) : Promise.resolve({ data: [], error: null }),
    withPrices && pricedIds.length ? db.from('stock_costs').select('move_id, unit_price, supplier_id').in('move_id', pricedIds) : Promise.resolve({ data: [], error: null }),
    withPrices && receiveIds.length ? db.from('stock_move_photos').select('id, move_id, path').in('move_id', receiveIds).is('removed_at', null).order('id') : Promise.resolve({ data: [], error: null }),
    withPrices && pricedIds.length ? db.from('stock_cost_fixes').select('move_id, old_price, reason, fixed_at').in('move_id', pricedIds).order('id') : Promise.resolve({ data: [], error: null }),
    staffNames.get().catch(() => new Map<string, string>()),
  ])
  if (jobs.error) throw new Error(jobs.error.message)
  if (prices.error) throw new Error(prices.error.message)
  if (photos.error) throw new Error(photos.error.message)
  if (fixes.error) throw new Error(fixes.error.message)
  const photoMap = new Map<number, StockPhoto[]>()
  for (const r of (photos.data ?? []) as Row[]) {
    const p = { id: toNumber(r.id), move_id: toNumber(r.move_id), path: String(r.path ?? '') }
    photoMap.set(p.move_id, [...(photoMap.get(p.move_id) ?? []), p])
  }
  return {
    items: ((items.data ?? []) as Row[]).map(toStockItem),
    moves: moveList,
    prices: new Map(((prices.data ?? []) as Row[]).map(r => [toNumber(r.move_id), toNumber(r.unit_price)])),
    priceSuppliers: new Map(((prices.data ?? []) as Row[]).filter(r => r.supplier_id !== null && r.supplier_id !== undefined)
      .map(r => [toNumber(r.move_id), toNumber(r.supplier_id)])),
    kinds,
    unpriced: [...((unpriced.data ?? []) as Row[]).map(r => toUnpriced(r, false)), ...((openings.data ?? []) as Row[]).map(r => toUnpriced(r, true))],
    priceFixes: new Map(((fixes.data ?? []) as Row[]).map(r => [toNumber(r.move_id), { old_price: toNumber(r.old_price), reason: String(r.reason ?? ''), at: String(r.fixed_at ?? '') }])),
    photos: photoMap,
    suppliers: ((vendors.data ?? []) as Row[]).filter(r => r.active !== false)
      .map(r => ({ id: toNumber(r.id), name: String(r.name ?? ''), supplier: r.kind === 'supplier' })),
    jobs: new Map(((jobs.data ?? []) as Row[]).map(r => [String(r.id), {
      id: String(r.id), no: String(r.confirmation_no ?? ''), customer: String(r.customer_name ?? ''), name: String(r.job_name ?? ''),
    }])),
    names,
  }
}

let channelSeq = 0

// เลือกดูประวัติรายการเดียว = ดึงเฉพาะรายการนั้น ไม่กรองจาก 300 รายการล่าสุดของทุกรายการ
export function useStock(withPrices: boolean, itemId: number | null, pricing: boolean) {
  const [state, setState] = useState<StockState>({ status: 'loading' })
  const seq = useRef(0)
  const refresh = useCallback(async () => {
    const mine = ++seq.current
    try {
      const data = await load(withPrices, itemId, pricing)
      if (mine === seq.current) setState({ status: 'ready', data, loadedAt: new Date() })
    } catch (e) {
      if (mine !== seq.current) return
      const message = e instanceof Error && /fetch|network/i.test(e.message) ? 'เชื่อมต่อระบบไม่ได้ ตรวจอินเทอร์เน็ตแล้วกดลองอีกครั้ง' : 'โหลดสต็อกไม่สำเร็จ กดลองอีกครั้ง'
      setState(prev => prev.status === 'ready' ? prev : { status: 'error', message })
    }
  }, [withPrices, itemId, pricing])

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined = setTimeout(() => void refresh(), 0)
    if (!supabase) return () => clearTimeout(timer)
    const client = supabase
    const soon = () => { clearTimeout(timer); timer = setTimeout(() => void refresh(), RELOAD_DELAY_MS) }
    const channel = client.channel(`stock-live-${++channelSeq}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'stock_items' }, soon)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'stock_moves' }, soon)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'stock_kinds' }, soon)
      .subscribe(status => { if (status === 'SUBSCRIBED') soon() })
    const onVisible = () => { if (document.visibilityState === 'visible') soon() }
    window.addEventListener('online', soon)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('online', soon)
      document.removeEventListener('visibilitychange', onVisible)
      void client.removeChannel(channel)
    }
  }, [refresh])

  return { state, refresh }
}

type StockChannel = { on: (type: 'postgres_changes', filter: { event: '*'; schema: string; table: string }, cb: () => void) => StockChannel; subscribe: () => unknown }
type StockClient = { channel: (name: string) => StockChannel; removeChannel: (ch: StockChannel) => unknown }

// รวมการเปลี่ยนหลายแถวในการกดครั้งเดียวเป็นสัญญาณเดียว · คืนฟังก์ชันเลิกฟัง
export function watchStock(client: StockClient, onChange: () => void, delayMs = RELOAD_DELAY_MS): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined
  const soon = () => { clearTimeout(timer); timer = setTimeout(onChange, delayMs) }
  const channel = client.channel(`stock-pulse-${++channelSeq}`)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'stock_items' }, soon)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'stock_moves' }, soon)
  channel.subscribe()
  return () => { clearTimeout(timer); void client.removeChannel(channel) }
}

// รายละเอียดงานรอผลิตแสดงยอดคงเหลือ · อีกเครื่องรับเข้า/นับ/เบิกแล้วต้องเห็นยอดใหม่โดยไม่ต้องโหลดหน้า
export function useStockPulse(enabled: boolean): number {
  const [pulse, setPulse] = useState(0)
  useEffect(() => {
    if (!enabled || !supabase) return
    return watchStock(supabase as unknown as StockClient, () => setPulse(p => p + 1))
  }, [enabled])
  return pulse
}

export async function findJobs(text: string): Promise<StockJob[]> {
  const q = text.trim().replace(/[%,()"\\]/g, '')
  if (!supabase || q.length < 2) return []
  const { data, error } = await supabase.from('jobs').select('id, confirmation_no, customer_name, job_name')
    .neq('phase', 'cancelled').or(`confirmation_no.ilike.%${q}%,customer_name.ilike.%${q}%`)
    .order('created_at', { ascending: false }).limit(8)
  if (error) throw new Error(error.message)
  return ((data ?? []) as Row[]).map(r => ({ id: String(r.id), no: String(r.confirmation_no ?? ''), customer: String(r.customer_name ?? ''), name: String(r.job_name ?? '') }))
}
