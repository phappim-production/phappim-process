import { supabase } from '../lib/supabase'
import { thaiError } from './live'
import { formDataFromJob, reorderFormData, type ReorderImage } from './confirmationDrafts'
import { specMockups } from './jobMockups'
import { mockupExt, shrinkImage, signedUrls } from './mockups'
import { newImageRef, putImage } from './imageStore'

type FormLoad = { ok: true; data: Record<string, unknown> } | { ok: false; reason: string }
const NOT_FROM_FORM = 'งานนี้รับเข้าโดยไม่ได้ใช้ฟอร์มใบยืนยัน จึงไม่มีข้อมูลให้เปิดในฟอร์ม'

export async function loadFormData(jobId: string): Promise<FormLoad> {
  if (!supabase) return { ok: false, reason: 'ยังไม่ได้ตั้งค่า Supabase' }
  const { data, error } = await supabase.from('jobs').select('spec, mockup_path').eq('id', jobId).single()
  if (error) return { ok: false, reason: thaiError(error.message) }
  const row = data as { spec: unknown; mockup_path: string | null }
  // ลิงก์รูปใช้ได้ 1 ชั่วโมง พอสำหรับแก้แล้วพิมพ์ PDF
  const form = formDataFromJob(row.spec, row.mockup_path, await signedUrls(specMockups(row.spec, row.mockup_path).map(m => m.path)))
  return form ? { ok: true, data: form } : { ok: false, reason: NOT_FROM_FORM }
}

function blobDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => (typeof r.result === 'string' ? resolve(r.result) : reject(new Error('read')))
    r.onerror = () => reject(r.error ?? new Error('read'))
    r.readAsDataURL(blob)
  })
}

// รูปที่ดึงไม่ได้ส่งเป็นช่องว่าง ฟอร์มจะบอกให้เลือกรูปใหม่ · เลขรูปของแต่ละแบบจึงไม่เลื่อน
// ใช้ไฟล์เดิมทั้งไฟล์ (บีบซ้ำแล้วภาพแตก) ฝากผ่าน IndexedDB · เครื่องที่ไม่มี IndexedDB ย่อเหลือ 1000 px ให้พอ localStorage
async function copyImage(name: string, url: string | undefined): Promise<ReorderImage> {
  if (!url) return { name, src: '' }
  try {
    // รูปเดียวกันที่แสดงในหน้างานถูกแคชไว้แบบไม่มีหัว CORS · อ่านซ้ำจากแคชแล้วเบราว์เซอร์บล็อก
    const res = await fetch(url, { cache: 'no-store' })
    if (!res.ok) return { name, src: '' }
    const blob = await res.blob()
    if (mockupExt(blob.type)) {
      const ref = newImageRef()
      if (await putImage(ref, await blobDataUrl(blob))) return { name, src: '', ref }
    }
    return { name, src: await blobDataUrl(await shrinkImage(blob, 1000, 0.92)) }
  } catch {
    return { name, src: '' }
  }
}

export async function loadReorderData(jobId: string): Promise<FormLoad> {
  if (!supabase) return { ok: false, reason: 'ยังไม่ได้ตั้งค่า Supabase' }
  const { data, error } = await supabase.from('jobs').select('spec, mockup_path, confirmation_no, route_code, develop, phase, qty').eq('id', jobId).single()
  if (error) return { ok: false, reason: thaiError(error.message) }
  const row = data as { spec: unknown; mockup_path: string | null; confirmation_no: string; route_code: string; develop: boolean | null; phase: string; qty: number }
  const list = specMockups(row.spec, row.mockup_path)
  const urls = await signedUrls(list.map(m => m.path))
  const images = await Promise.all(list.map(m => copyImage(m.name, urls.get(m.path))))
  const form = reorderFormData(row.spec, { no: row.confirmation_no, id: jobId, route: row.route_code, develop: row.develop === true && row.phase === 'done', qty: row.qty }, images)
  return form ? { ok: true, data: form } : { ok: false, reason: NOT_FROM_FORM }
}
