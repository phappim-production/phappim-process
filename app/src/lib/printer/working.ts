import { useSyncExternalStore } from 'react'

// เครื่องพิมพ์รับงานได้ทีละใบ · เปลี่ยนกล่องหรือออกจากหน้าแล้วกลับมา ใบเดิมอาจยังพิมพ์อยู่
let working = false
const watchers = new Set<() => void>()
const set = (next: boolean) => { working = next; watchers.forEach(tell => tell()) }
const watch = (tell: () => void) => { watchers.add(tell); return () => { watchers.delete(tell) } }

export const usePrinterWorking = () => useSyncExternalStore(watch, () => working)

export async function onePrintAtATime(job: () => Promise<void>): Promise<boolean> {
  if (working) return false
  set(true)
  try { await job() } finally { set(false) }
  return true
}
