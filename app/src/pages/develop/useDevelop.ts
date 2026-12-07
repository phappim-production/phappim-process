import { useCallback, useEffect, useRef, useState } from 'react'
import { supabase } from '../../lib/supabase'
import { staffNames } from '../../data/lookups'
import { DEVELOP_FOLDER, toDevelopEvent, toDevelopOrder, type DevelopEvent, type DevelopOrder, type DevelopProduct } from '../../data/develop'
import { mockupProblem, shrinkImage, uploadMockup } from '../../data/mockups'

export type DevelopData = { orders: DevelopOrder[]; products: DevelopProduct[]; names: Map<string, string> }
export type DevelopState = { status: 'loading' } | { status: 'error'; message: string } | { status: 'ready'; data: DevelopData; loadedAt: Date }

export const ORDER_LIMIT = 300
const RELOAD_DELAY_MS = 250
type Row = Record<string, unknown>

async function load(): Promise<DevelopData> {
  if (!supabase) throw new Error('ยังไม่ได้ตั้งค่า Supabase')
  const db = supabase
  const [orders, products, names] = await Promise.all([
    db.from('develop_orders').select('*').order('created_at', { ascending: false }).limit(ORDER_LIMIT),
    db.from('product_types').select('code, name, category, unit, sort, active').eq('active', true).order('sort').order('name'),
    staffNames.get().catch(() => new Map<string, string>()),
  ])
  if (orders.error) throw new Error(orders.error.message)
  if (products.error) throw new Error(products.error.message)
  return {
    orders: ((orders.data ?? []) as Row[]).map(toDevelopOrder),
    products: ((products.data ?? []) as Row[]).map(r => ({ code: String(r.code ?? ''), name: String(r.name ?? ''), category: String(r.category ?? 'other'), unit: String(r.unit ?? 'ชิ้น') })),
    names,
  }
}

let channelSeq = 0

export function useDevelop() {
  const [state, setState] = useState<DevelopState>({ status: 'loading' })
  const seq = useRef(0)
  const refresh = useCallback(async () => {
    const mine = ++seq.current
    try {
      const data = await load()
      if (mine === seq.current) setState({ status: 'ready', data, loadedAt: new Date() })
    } catch (e) {
      if (mine !== seq.current) return
      const message = e instanceof Error && /fetch|network/i.test(e.message) ? 'เชื่อมต่อระบบไม่ได้ ตรวจอินเทอร์เน็ตแล้วกดลองอีกครั้ง' : 'โหลดงาน R&D ไม่สำเร็จ กดลองอีกครั้ง'
      setState(prev => prev.status === 'ready' ? prev : { status: 'error', message })
    }
  }, [])

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined = setTimeout(() => void refresh(), 0)
    if (!supabase) return () => clearTimeout(timer)
    const client = supabase
    const soon = () => { clearTimeout(timer); timer = setTimeout(() => void refresh(), RELOAD_DELAY_MS) }
    const channel = client.channel(`develop-live-${++channelSeq}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'develop_orders' }, soon)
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

export async function loadEvents(orderId: number): Promise<DevelopEvent[]> {
  if (!supabase) return []
  const { data, error } = await supabase.from('develop_order_events').select('id, order_id, kind, by, at, data').eq('order_id', orderId).order('id')
  if (error) throw new Error(error.message)
  return ((data ?? []) as Row[]).map(toDevelopEvent)
}

export async function uploadDevelopPhotos(files: readonly File[], label: string): Promise<{ ok: true; paths: string[] } | { ok: false; reason: string }> {
  const paths: string[] = []
  for (const [i, file] of files.entries()) {
    const bad = mockupProblem(file)
    if (bad) return { ok: false, reason: `${label}ที่ ${i + 1}: ${bad}` }
    const up = await uploadMockup(DEVELOP_FOLDER, await shrinkImage(file, 1600))
    if (!up.ok) return { ok: false, reason: `${label}ที่ ${i + 1}: ${up.reason}` }
    paths.push(up.path)
  }
  return { ok: true, paths }
}
