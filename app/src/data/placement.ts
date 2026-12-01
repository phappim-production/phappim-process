import { supabase } from '../lib/supabase'
import {
  normalizeLogos, normalizePlacement, normalizeStandard, readJobSpec,
  type JobSpec, type Logo, type Placement, type ShirtType, type Sleeves, type SizeId, type Standard, SIZE_IDS,
} from '../proto/placement'
import { normalizeFlatLogos, normalizePieces, type FlatLogo, type Piece } from '../proto/flatPiece'
import { uploadFile } from './files'
import { contentKey, mockupPath, signMockups } from './mockups'
import { rpc, type RpcResult } from './useFactoryData'
import { thaiError } from './live'

export type PlacementJob = {
  id: string; no: string; customer: string; jobName: string; qty: number; unit: string; due: string
  phase: string; confirmationRev: number; spec: JobSpec
}
export type SavedLayout = {
  version: number; type: ShirtType; sleeves: Sleeves; color: string; placements: Placement[]; logos: Record<string, Logo>
  pieces: Piece[]; flatLogos: FlatLogo[]
  standard: Standard; refSize: SizeId; confirmationRev: number; updatedAt: string
}
export type StandardRow = { data: Standard; version: number; saved: boolean; updatedAt: string | null }
export type PlacementData = { job: PlacementJob | null; saved: SavedLayout | null; standard: StandardRow }

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

export function toStandardRow(row: { data: unknown; version: number; updated_at: string | null } | null): StandardRow {
  const saved = !!row && row.version > 0 && isObj(row.data) && Array.isArray(row.data.sizes)
  return { data: normalizeStandard(saved ? row?.data : null), version: row?.version ?? 0, saved, updatedAt: row?.updated_at ?? null }
}

export function toSavedLayout(row: {
  version: number; shirt_type: string; shirt_color: string; data: unknown; confirmation_rev: number; updated_at: string
}): SavedLayout {
  const d = isObj(row.data) ? row.data : {}
  const refSize = SIZE_IDS.find(s => s === d.refSize) ?? 'M'
  return {
    version: row.version, type: row.shirt_type === 'polo' || row.shirt_type === 'flat' ? row.shirt_type : 'tee', color: row.shirt_color,
    sleeves: d.sleeves === 'long' ? 'long' : 'short',
    pieces: normalizePieces(d.pieces), flatLogos: normalizeFlatLogos(d.flatLogos),
    placements: (Array.isArray(d.placements) ? d.placements : []).map(normalizePlacement).filter((p): p is Placement => p !== null),
    logos: normalizeLogos(d.logos), standard: normalizeStandard(d.standard), refSize,
    confirmationRev: row.confirmation_rev, updatedAt: row.updated_at,
  }
}

export async function loadPlacement(jobId: string | null): Promise<PlacementData> {
  if (!supabase) throw new Error('ยังไม่ได้ตั้งค่า Supabase')
  const std = await supabase.from('placement_standard').select('data, version, updated_at').maybeSingle()
  if (std.error) throw new Error(thaiError(std.error.message))
  const standard = toStandardRow(std.data as { data: unknown; version: number; updated_at: string | null } | null)
  if (!jobId) return { job: null, saved: null, standard }
  const [job, saved] = await Promise.all([
    supabase.from('jobs').select('id, confirmation_no, customer_name, job_name, qty, unit, due_date, phase, confirmation_rev, spec').eq('id', jobId).maybeSingle(),
    supabase.from('job_placements').select('version, shirt_type, shirt_color, data, confirmation_rev, updated_at').eq('job_id', jobId).maybeSingle(),
  ])
  const failed = [job, saved].find(r => r.error)
  if (failed?.error) throw new Error(thaiError(failed.error.message))
  const j = job.data as { id: string; confirmation_no: string; customer_name: string; job_name: string; qty: number; unit: string; due_date: string; phase: string; confirmation_rev: number; spec: unknown } | null
  return {
    standard,
    job: j && {
      id: j.id, no: j.confirmation_no, customer: j.customer_name, jobName: j.job_name, qty: j.qty, unit: j.unit,
      due: j.due_date, phase: j.phase, confirmationRev: j.confirmation_rev, spec: readJobSpec(j.spec, standard.data),
    },
    saved: saved.data ? toSavedLayout(saved.data as Parameters<typeof toSavedLayout>[0]) : null,
  }
}

export function saveStandard(data: Standard, version: number): Promise<RpcResult<number>> {
  return rpc<number>('save_placement_standard', { p_data: data, p_version: version })
}

export function saveJobPlacement(jobId: string, version: number, layout: {
  type: ShirtType; sleeves: Sleeves; color: string; placements: Placement[]; logos: Record<string, Logo>; standard: Standard; refSize: SizeId
  pieces: Piece[]; flatLogos: FlatLogo[]
}): Promise<RpcResult<number>> {
  const used = new Set([...layout.placements.map(p => p.logoId), ...layout.flatLogos.map(l => l.logoId)])
  const logos = Object.fromEntries(Object.entries(layout.logos).filter(([id]) => used.has(id)))
  return rpc<number>('save_job_placement', {
    p_job: jobId, p_version: version, p_shirt_type: layout.type, p_shirt_color: layout.color,
    p_data: { placements: layout.placements, logos, standard: layout.standard, refSize: layout.refSize, sleeves: layout.sleeves, pieces: layout.pieces, flatLogos: layout.flatLogos },
  })
}

export async function signLogos(paths: readonly string[]): Promise<Map<string, string>> {
  return paths.length ? signMockups(paths) : new Map()
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('เปิดไฟล์รูปนี้ไม่ได้ ลองใช้ PNG หรือ JPG'))
    img.src = src
  })
}

// ตัดขอบใสออก ขนาดที่แสดงจึงเป็นขนาดหมึกจริงของลาย · JPG ไม่มีพื้นใส ฟิล์ม DTF จะพิมพ์พื้นหลังออกมาด้วย
export async function prepareLogo(file: File): Promise<{ blob: Blob; type: 'image/png' | 'image/jpeg'; aspect: number; opaque: boolean }> {
  const url = URL.createObjectURL(file)
  try {
    const img = await loadImage(url)
    const w0 = img.naturalWidth || 600, h0 = img.naturalHeight || 600
    const k = Math.min(1, 1600 / Math.max(w0, h0))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(w0 * k))
    canvas.height = Math.max(1, Math.round(h0 * k))
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('เครื่องนี้ย่อรูปไม่ได้ ลองเครื่องอื่น')
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
    const px = ctx.getImageData(0, 0, canvas.width, canvas.height).data
    let opaque = true, x0 = canvas.width, y0 = canvas.height, x1 = -1, y1 = -1
    for (let y = 0; y < canvas.height; y++) {
      for (let x = 0; x < canvas.width; x++) {
        const a = px[(y * canvas.width + x) * 4 + 3]
        if (a < 250) opaque = false
        if (a > 8) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y) }
      }
    }
    if (x1 < x0) throw new Error('รูปนี้ใสทั้งรูป ไม่มีลายให้วาง')
    let out = canvas
    if (!opaque) {
      out = document.createElement('canvas')
      out.width = x1 - x0 + 1
      out.height = y1 - y0 + 1
      out.getContext('2d')?.drawImage(canvas, x0, y0, out.width, out.height, 0, 0, out.width, out.height)
    }
    const type = opaque ? 'image/jpeg' : 'image/png'
    const blob = await new Promise<Blob | null>(resolve => out.toBlob(resolve, type, 0.92))
    if (!blob) throw new Error('แปลงรูปไม่สำเร็จ ลองอีกครั้ง')
    return { blob, type, aspect: out.width / out.height, opaque }
  } finally {
    URL.revokeObjectURL(url)
  }
}

export async function uploadLogo(jobNo: string, file: File): Promise<{ ok: true; logo: Logo } | { ok: false; reason: string }> {
  try {
    const { blob, type, aspect, opaque } = await prepareLogo(file)
    const path = mockupPath(jobNo, await contentKey(blob), type === 'image/png' ? 'png' : 'jpg')
    const up = await uploadFile('mockups', path, blob, type)
    if (!up.ok) return up
    return { ok: true, logo: { path, aspect, name: file.name, opaque } }
  } catch (e) {
    return { ok: false, reason: e instanceof Error ? e.message : 'อัปโหลดโลโก้ไม่สำเร็จ' }
  }
}
