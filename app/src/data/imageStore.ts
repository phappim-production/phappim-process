// รูปเต็มขนาดส่งระหว่างฟอร์มใบยืนยันกับหน้าระบบผ่าน IndexedDB ของเว็บเดียวกัน (localStorage ทั้งเว็บได้ราว 5 MB ไม่พอ)
// ชื่อฐาน / ชื่อตาราง / รูปแบบค่า ต้องตรงกับ production-confirmation.html
export const IMAGE_DB = 'pp142-images'
export const IMAGE_STORE = 'imgs'

type Entry = { data: string; at: number }
const OPEN_TIMEOUT_MS = 4000

let opening: Promise<IDBDatabase | null> | null = null

function open(): Promise<IDBDatabase | null> {
  if (!opening) {
    opening = new Promise(resolve => {
      // Safari รุ่นเก่าบางครั้งเปิด IndexedDB แล้วเงียบ ไม่ตอบทั้งสำเร็จและผิดพลาด
      const timer = setTimeout(() => resolve(null), OPEN_TIMEOUT_MS)
      const done = (db: IDBDatabase | null) => { clearTimeout(timer); resolve(db) }
      try {
        if (typeof indexedDB === 'undefined') { done(null); return }
        const req = indexedDB.open(IMAGE_DB, 1)
        req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains(IMAGE_STORE)) req.result.createObjectStore(IMAGE_STORE) }
        req.onsuccess = () => done(req.result)
        req.onerror = () => done(null)
        req.onblocked = () => done(null)
      } catch {
        done(null)
      }
    })
    // เปิดไม่ได้ (โหมดส่วนตัวบางเครื่อง) = ลองใหม่ครั้งหน้า
    void opening.then(db => { if (!db) opening = null })
  }
  return opening
}

function run<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T> | void): Promise<{ ok: true; value: T | undefined } | { ok: false }> {
  return open().then(db => new Promise(resolve => {
    if (!db) { resolve({ ok: false }); return }
    try {
      const tx = db.transaction(IMAGE_STORE, mode)
      const req = work(tx.objectStore(IMAGE_STORE))
      tx.oncomplete = () => resolve({ ok: true, value: req ? req.result : undefined })
      tx.onerror = () => resolve({ ok: false })
      tx.onabort = () => resolve({ ok: false })
    } catch {
      resolve({ ok: false })
    }
  }))
}

export function newImageRef(now = Date.now()): string {
  return `img-${now.toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

export async function putImage(ref: string, data: string): Promise<boolean> {
  const r = await run('readwrite', store => { store.put({ data, at: Date.now() } satisfies Entry, ref) })
  return r.ok
}

export async function getImage(ref: string): Promise<string | null> {
  const r = await run<unknown>('readonly', store => store.get(ref))
  if (!r.ok) return null
  const v = r.value
  return v && typeof v === 'object' && typeof (v as Partial<Entry>).data === 'string' ? (v as Entry).data : null
}

export async function deleteImages(refs: readonly string[]): Promise<void> {
  if (!refs.length) return
  await run('readwrite', store => { for (const ref of refs) store.delete(ref) })
}

