// bucket ไม่เปิดสาธารณะ (งานลูกค้า) → ขอลิงก์ชั่วคราวทีละชุด แล้วจำไว้ใช้ซ้ำจนใกล้หมดอายุ
import { getImage } from './imageStore'
import type { Job } from '../proto/model'
import { MAX_UPLOAD_BYTES, filesUrl, signFiles, uploadFile } from './files'
import type { FormMockup, JobMockup } from './jobMockups'
import { withTimeout } from './live'
import { onUserChange } from './userScope'

export const MAX_MOCKUP_BYTES = MAX_UPLOAD_BYTES
// ขอลิงก์รูป 1 ชั่วโมง (Worker ปัดหมดอายุขึ้นถึงขอบชั่วโมง ลิงก์จริงอยู่ 1–2 ชม.) · บัญชีที่ถูกปิดขอลิงก์ใหม่ไม่ได้
const SIGN_SECONDS = 60 * 60
const THUMB_SIDE = 240
const THUMB_QUALITY = 0.7
const THUMB_TIMEOUT_MS = 10_000
const RENEW_BEFORE_MS = 30 * 60 * 1000
// ขอลิงก์รูปช้า ต้องไม่ทำให้ข้อมูลงานทั้งหน้าโหลดไม่ขึ้น (หน้าโหลดตัดที่ 30 วิ) → ตัดที่ 8 วิ แสดงกรอบว่างไปก่อน
const SIGN_TIMEOUT_MS = 8_000

// Storage รับแค่อังกฤษ/ตัวเลข · ตัวอื่นเป็นรหัสอักษร 6 หลักให้เลขที่ใบไม่ชนโฟลเดอร์ (ตรงกับ private.mockup_folder) · ชื่อไฟล์ = ลายนิ้วมือเนื้อรูป
export function mockupFolder(no: string): string {
  return no.trim().replace(/[^A-Za-z0-9-]/gu, c => `_${(c.codePointAt(0) ?? 0).toString(16).padStart(6, '0')}`) || 'job'
}
export function mockupPath(no: string, key: string | Date, ext: 'jpg' | 'png' | 'webp' = 'jpg'): string {
  return `${mockupFolder(no)}/${typeof key === 'string' ? key : key.getTime()}.${ext}`
}

// เครื่องที่ไม่มี crypto.subtle ใช้เวลาแทน (ได้ไฟล์ใหม่ทุกครั้ง แต่ยังใช้ได้)
export async function contentKey(blob: Blob): Promise<string> {
  try {
    const hash = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer())
    return [...new Uint8Array(hash)].slice(0, 8).map(b => b.toString(16).padStart(2, '0')).join('')
  } catch {
    return String(Date.now())
  }
}

export function mockupExt(type: string): 'jpg' | 'png' | 'webp' | null {
  if (type === 'image/jpeg') return 'jpg'
  if (type === 'image/png') return 'png'
  if (type === 'image/webp') return 'webp'
  return null
}

export function mockupProblem(file: { size: number; type: string }): string | null {
  if (!mockupExt(file.type)) return 'รูปต้องเป็น JPG / PNG / WEBP'
  if (file.size > MAX_MOCKUP_BYTES) return `รูปใหญ่ ${(Math.ceil(file.size / 104857.6) / 10).toFixed(1)} MB เกิน 20 MB ให้ย่อรูปก่อน`
  return null
}

export function mockupDataUrl(value: unknown): { type: string; base64: string } | null {
  if (typeof value !== 'string') return null
  const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(value)
  return m ? { type: m[1]!, base64: m[2]! } : null
}

export function dataUrlBlob(d: { type: string; base64: string }): Blob {
  const bin = atob(d.base64)
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
  return new Blob([bytes], { type: d.type })
}

// ขอลิงก์ไม่ได้ = ไม่มีรูป ไม่ทำให้หน้าเสีย
export function attachMockupUrls(jobs: Job[], urls: ReadonlyMap<string, string>): Job[] {
  return jobs.map(j => {
    const url = j.mockup ? urls.get(j.mockup) : undefined
    return url ? { ...j, mockupUrl: url } : j
  })
}

type Signed = { url: string; until: number }
type UrlStore = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
type SignDeps = { sign?: typeof signFiles; store?: UrlStore | null }

const STORE_KEY = 'pp142.mockupUrls'
// path ที่ Worker ไม่ออกลิงก์ให้ (ไฟล์หาย / ไม่มีสิทธิ์) ไม่ต้องขอซ้ำทุกครั้งที่บอร์ดโหลด
const MISSING_RETRY_MS = 5 * 60 * 1000

export function parseStoredUrls(text: string | null, now: number): Map<string, Signed> {
  const out = new Map<string, Signed>()
  if (!text) return out
  try {
    const raw: unknown = JSON.parse(text)
    if (typeof raw !== 'object' || raw === null) return out
    for (const [path, hit] of Object.entries(raw)) {
      const { url, until } = (hit ?? {}) as Partial<Signed>
      if (typeof url === 'string' && typeof until === 'number' && until > now) out.set(path, { url, until })
    }
  } catch { /* ข้อมูลเสีย = เริ่มใหม่ */ }
  return out
}

// โหมดส่วนตัว / ปิดการเก็บข้อมูล: แค่อ่าน sessionStorage ก็ throw ได้
function sessionStore(): UrlStore | null {
  try { return typeof sessionStorage === 'undefined' ? null : sessionStorage } catch { return null }
}

const cache = new Map<string, Signed>()
const missing = new Map<string, number>()
let restored = false

export function forgetMockupUrls(store: UrlStore | null = sessionStore()) {
  cache.clear()
  missing.clear()
  try { store?.removeItem(STORE_KEY) } catch { /* เก็บไม่ได้ก็ไม่มีอะไรต้องลบ */ }
}
onUserChange(() => forgetMockupUrls())

export const forgetMissingMockup = (path: string) => { missing.delete(path) }

export async function signMockups(paths: readonly string[], now = Date.now(), deps: SignDeps = {}): Promise<Map<string, string>> {
  const store = deps.store === undefined ? sessionStore() : deps.store
  // รีเฟรชหน้าแล้วลิงก์เดิมยังใช้ได้ = เบราว์เซอร์ใช้รูปจาก cache ไม่ต้องขอลิงก์และโหลดรูปใหม่ทุกรูป
  if (!restored || deps.store !== undefined) {
    restored = true
    try { for (const [p, hit] of parseStoredUrls(store?.getItem(STORE_KEY) ?? null, now)) if (!cache.has(p)) cache.set(p, hit) } catch { /* อ่านไม่ได้ = ขอลิงก์ใหม่ */ }
  }
  // ลิงก์หมดอายุแล้วใช้ไม่ได้อยู่ดี → ทิ้ง (แท็บที่เปิดทิ้งไว้ทั้งสัปดาห์ไม่สะสมลิงก์ของงานเก่า)
  for (const [p, hit] of cache) if (hit.until <= now) cache.delete(p)
  for (const [p, retryAt] of missing) if (retryAt <= now) missing.delete(p)
  const need = [...new Set(paths)].filter(p => !missing.has(p) && (cache.get(p)?.until ?? 0) - now < RENEW_BEFORE_MS)
  if (need.length) {
    try {
      const reply = await withTimeout(() => (deps.sign ?? signFiles)('mockups', need, SIGN_SECONDS), SIGN_TIMEOUT_MS)
      if (!reply.timedOut && reply.value.ok) {
        for (const [p, url] of reply.value.urls) cache.set(p, { url, until: now + SIGN_SECONDS * 1000 })
        for (const p of need) if (!reply.value.urls.has(p) && !cache.has(p)) missing.set(p, now + MISSING_RETRY_MS)
        try { store?.setItem(STORE_KEY, JSON.stringify(Object.fromEntries(cache))) } catch { /* เก็บไม่ได้ = จำแค่ในแท็บนี้ */ }
      }
    } catch { /* เน็ตสะดุด: แสดงกรอบว่างไปก่อน รอบโหลดถัดไปขอใหม่ */ }
  }
  const out = new Map<string, string>()
  for (const p of paths) {
    const hit = cache.get(p)
    if (hit) out.set(p, hit.url)
  }
  return out
}

export async function withMockups(jobs: Job[]): Promise<Job[]> {
  const paths = jobs.flatMap(j => (j.mockup ? [j.mockup] : []))
  if (!paths.length) return jobs
  return attachMockupUrls(jobs, await signMockups(paths))
}

// รูปจากกล้องมือถือใหญ่หลาย MB → ย่อก่อนอัปโหลด · ย่อไม่ได้ = ใช้ไฟล์เดิม
export async function shrinkImage(file: Blob, max = 1200, quality = 0.85): Promise<Blob> {
  try {
    const bmp = await createImageBitmap(file)
    const k = Math.min(1, max / Math.max(bmp.width, bmp.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(bmp.width * k)
    canvas.height = Math.round(bmp.height * k)
    const g = canvas.getContext('2d')
    if (!g) return file
    g.fillStyle = '#fff'  // พื้นขาวแทนส่วนโปร่งใสของ PNG (JPEG ไม่มีโปร่งใส)
    g.fillRect(0, 0, canvas.width, canvas.height)
    g.drawImage(bmp, 0, 0, canvas.width, canvas.height)
    bmp.close()
    const out = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', quality))
    return out ?? file
  } catch {
    return file
  }
}

export const mockupThumbPath = (path: string) => `${path}.thumb.jpg`

// ลิงก์ของ Worker เปิดรูปย่อได้ด้วย v=thumb (สิทธิ์เดียวกับรูปต้นฉบับ) · ลิงก์ Supabase Storage / blob: ใช้รูปเดิม
export function mockupThumbUrl(url: string, base = filesUrl()): string {
  if (!base || !url.startsWith(`${base}/f/mockups/`)) return url
  try {
    const u = new URL(url)
    u.searchParams.set('v', 'thumb')
    return u.href
  } catch {
    return url
  }
}

type ThumbDeps = { shrink?: (blob: Blob) => Promise<Blob>; upload?: typeof uploadFile }

// รูปย่อส่งไม่สำเร็จ = การ์ดใช้รูปต้นฉบับแทน ไม่ทำให้การบันทึกรูปล้ม
export async function uploadMockupThumb(path: string, blob: Blob, deps: ThumbDeps = {}): Promise<boolean> {
  if (!filesUrl()) return false
  try {
    const small = await (deps.shrink ?? (b => shrinkImage(b, THUMB_SIDE, THUMB_QUALITY)))(blob)
    if (small === blob || small.type !== 'image/jpeg') return false
    const up = await withTimeout(() => (deps.upload ?? uploadFile)('mockups', mockupThumbPath(path), small, 'image/jpeg', { once: true }), THUMB_TIMEOUT_MS)
    return !up.timedOut && up.value.ok
  } catch {
    return false
  }
}

// รูปเดิมของใบเดิมมีอยู่แล้ว = ใช้ไฟล์เดิม
export async function uploadMockup(no: string, blob: Blob, thumb: ThumbDeps = {}): Promise<{ ok: true; path: string } | { ok: false; reason: string }> {
  const problem = mockupProblem(blob)
  if (problem) return { ok: false, reason: problem }
  const path = mockupPath(no, await contentKey(blob), mockupExt(blob.type) ?? 'jpg')
  const up = await uploadFile('mockups', path, blob, blob.type)
  if (!up.ok) return up
  forgetMissingMockup(path)
  await uploadMockupThumb(path, blob, thumb)
  return { ok: true, path }
}

// รูปที่มีในระบบแล้วใช้ path เดิม · รูปใหม่อัปโหลดเข้าโฟลเดอร์ของใบ · รูปไหนไม่ผ่าน = ไม่ส่งทั้งชุด (เลขรูปของแต่ละแบบต้องไม่เลื่อน)
type FormImageDeps = { read?: (ref: string) => Promise<string | null>; upload?: typeof uploadMockup }

// ref ที่อัปโหลดแล้วยังอยู่ในเครื่องจนผู้เรียกบันทึกใบสำเร็จ (used) · หน้าโหลดใหม่กลางทางแล้วบันทึกซ้ำได้ครบรูป
export async function uploadFormMockups(no: string, items: readonly FormMockup[], deps: FormImageDeps = {}): Promise<{ ok: true; list: JobMockup[]; used: string[] } | { ok: false; reason: string }> {
  const list: JobMockup[] = []
  const used: string[] = []
  for (const [i, m] of items.entries()) {
    if (m.path) { list.push({ name: m.name, path: m.path }); continue }
    const data = m.data ?? (m.ref ? await (deps.read ?? getImage)(m.ref) : null)
    if (m.ref && !m.data && data === null) return { ok: false, reason: `รูปที่ ${i + 1} ไม่อยู่ในเครื่องนี้แล้ว ให้กด "บันทึกเข้าระบบ" ในฟอร์มอีกครั้ง` }
    const pic = mockupDataUrl(data)
    if (!pic) return { ok: false, reason: `รูปที่ ${i + 1} อ่านไม่ได้ ให้ลบแล้วเลือกรูปใหม่ในฟอร์ม` }
    const up = await (deps.upload ?? uploadMockup)(no, dataUrlBlob(pic))
    if (!up.ok) return { ok: false, reason: `รูปที่ ${i + 1}: ${up.reason}` }
    list.push({ name: m.name, path: up.path })
    if (m.ref) used.push(m.ref)
  }
  return { ok: true, list, used }
}

// ลิงก์ 1 ชั่วโมงสำหรับเปิดใบในฟอร์ม · ขอไม่ได้ = รูปว่าง ฟอร์มยังเปิดได้
export async function signedUrls(paths: readonly string[]): Promise<Map<string, string>> {
  if (!paths.length) return new Map()
  const r = await signFiles('mockups', [...new Set(paths)], 3600)
  return r.ok ? new Map(r.urls) : new Map()
}
