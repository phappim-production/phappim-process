import { supabase } from '../lib/supabase'
import { readJobSpec } from '../proto/placement'
import { boardFromOps, pageLabel, type Board, type PatternData, type PdfOpCodes } from '../proto/patternImport'
import { jobSizeQty, normalizePatternData, type CutQty, type PatternRow } from '../proto/cutOrder'
import type { Fabric } from '../proto/patternImport'
import { rpc, type RpcResult } from './useFactoryData'
import type { RequestSlot } from './requestId'
import { thaiError } from './live'
import { isClaimNo } from './claims'

export type CutOrder = {
  seq: number; patternName: string; patternVersion: number; qty: CutQty; fabrics: Partial<Record<Fabric, string>>
  note: string | null; data: PatternData; issuedBy: string | null; issuedAt: string
}
export type CutJob = {
  id: string; no: string; customer: string; jobName: string; qty: number; unit: string; due: string; phase: string
  product: string | null; sizeQty: Partial<Record<string, number>>; fabric: string
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

function db() {
  if (!supabase) throw new Error('ยังไม่ได้ตั้งค่า Supabase')
  return supabase
}

type PatternDbRow = { id: string; name: string; product_type_code: string | null; source_name: string | null; data: unknown; version: number; updated_at: string }
export const toPatternRow = (r: PatternDbRow): PatternRow => ({
  id: r.id, name: r.name, product: r.product_type_code, source: r.source_name, data: normalizePatternData(r.data), version: r.version, updatedAt: r.updated_at,
})

type CutOrderDbRow = { seq: number; pattern_name: string; pattern_version: number; qty: unknown; fabrics: unknown; note: string | null; data: unknown; issued_by: string | null; issued_at: string }
export function toCutOrder(r: CutOrderDbRow): CutOrder {
  const qty: CutQty = {}
  if (isObj(r.qty)) for (const [k, v] of Object.entries(r.qty)) if (typeof v === 'number' && v > 0) qty[k as keyof CutQty] = v
  const fabrics: Partial<Record<Fabric, string>> = {}
  if (isObj(r.fabrics)) for (const f of ['main', 'rib', 'other'] as const) if (typeof r.fabrics[f] === 'string') fabrics[f] = r.fabrics[f] as string
  return { seq: r.seq, patternName: r.pattern_name, patternVersion: r.pattern_version, qty, fabrics, note: r.note, data: normalizePatternData(r.data), issuedBy: r.issued_by, issuedAt: r.issued_at }
}

export async function loadPatterns(): Promise<PatternRow[]> {
  const { data, error } = await db().from('patterns').select('id, name, product_type_code, source_name, data, version, updated_at').eq('archived', false).order('name')
  if (error) throw new Error(thaiError(error.message))
  return ((data ?? []) as PatternDbRow[]).map(toPatternRow)
}

export function savePattern(p: { id: string | null; version: number; name: string; product: string | null; source: string | null; data: PatternData }): Promise<RpcResult<{ id: string; version: number }>> {
  return rpc<{ id: string; version: number }>('save_pattern', { p_id: p.id, p_version: p.version, p_name: p.name, p_product: p.product, p_source: p.source, p_data: p.data })
}

export function archivePattern(id: string): Promise<RpcResult<null>> {
  return rpc<null>('archive_pattern', { p_id: id })
}

export async function loadCutOrderPage(jobId: string): Promise<{ job: CutJob | null; orders: CutOrder[] }> {
  const [job, orders] = await Promise.all([
    db().from('jobs').select('id, confirmation_no, customer_name, job_name, qty, unit, due_date, phase, spec, product_type_code').eq('id', jobId).maybeSingle(),
    db().from('job_cut_orders').select('seq, pattern_name, pattern_version, qty, fabrics, note, data, issued_by, issued_at').eq('job_id', jobId).order('seq', { ascending: false }),
  ])
  const failed = [job, orders].find(r => r.error)
  if (failed?.error) throw new Error(thaiError(failed.error.message))
  const j = job.data as { id: string; confirmation_no: string; customer_name: string; job_name: string; qty: number; unit: string; due_date: string; phase: string; spec: unknown; product_type_code: string | null } | null
  const spec = j ? readJobSpec(j.spec) : null
  return {
    job: j && spec && {
      id: j.id, no: j.confirmation_no, customer: j.customer_name, jobName: j.job_name, qty: j.qty, unit: j.unit, due: j.due_date, phase: j.phase,
      product: j.product_type_code, sizeQty: isClaimNo(j.confirmation_no) ? {} : jobSizeQty(spec.qty, spec.otherSizes), fabric: spec.fabric,
    },
    orders: ((orders.data ?? []) as CutOrderDbRow[]).map(toCutOrder),
  }
}

export function issueCutOrder(jobId: string, pattern: PatternRow, qty: CutQty, fabrics: Partial<Record<Fabric, string>>, note: string, request: RequestSlot): Promise<RpcResult<number>> {
  const args = { p_job: jobId, p_pattern: pattern.id, p_pattern_version: pattern.version, p_qty: qty, p_fabrics: fabrics, p_note: note.trim() || null }
  return rpc<number>('issue_cut_order', { ...args, p_request: request.idFor(JSON.stringify(args)) })
}

export type PatternFile = { boards: Board[]; thumbs: string[] }
const NOT_PDF = 'ไฟล์นี้อ่านเส้นแพทเทิร์นไม่ได้ · เปิดไฟล์ใน Illustrator แล้วกด Save As ติ๊ก "Create PDF Compatible File" แล้วนำเข้าใหม่'

// pdf.js โหลดเฉพาะตอนนำเข้าไฟล์ · .ai ที่บันทึกแบบ PDF Compatible อ่านเป็น PDF ได้ หน้า = Artboard
export async function readPatternFile(file: File): Promise<{ ok: true; file: PatternFile } | { ok: false; reason: string }> {
  if (file.size > 60 * 1024 * 1024) return { ok: false, reason: 'ไฟล์ใหญ่เกิน 60 MB · ลบรูปหรือของที่ไม่ใช่เส้นแพทเทิร์นออกก่อน' }
  try {
    const [pdfjs, worker] = await Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url')])
    pdfjs.GlobalWorkerOptions.workerSrc = worker.default
    const task = pdfjs.getDocument({ data: await file.arrayBuffer() })
    const pdf = await task.promise
    const O = pdfjs.OPS
    const ops: PdfOpCodes = {
      save: O.save, restore: O.restore, transform: O.transform, constructPath: O.constructPath,
      paintFormXObjectBegin: O.paintFormXObjectBegin, paintFormXObjectEnd: O.paintFormXObjectEnd,
      stroke: O.stroke, closeStroke: O.closeStroke, fillStroke: O.fillStroke, eoFillStroke: O.eoFillStroke,
      closeFillStroke: O.closeFillStroke, closeEOFillStroke: O.closeEOFillStroke,
    }
    if (pdf.numPages > 20) {
      void task.destroy()
      return { ok: false, reason: `ไฟล์นี้มี ${pdf.numPages} Artboard · นำเข้าได้ไม่เกิน 20 (1 Artboard = 1 ไซซ์) · แยกเป็นหลายไฟล์ก่อน` }
    }
    const boards: Board[] = []
    const thumbs: string[] = []
    try {
      for (let n = 1; n <= pdf.numPages; n++) {
        const page = await pdf.getPage(n)
        const list = await page.getOperatorList()
        const view = page.view as [number, number, number, number]
        const text = await page.getTextContent().catch(() => ({ items: [] }))
        const words = text.items.flatMap(item => ('str' in item ? [item.str] : []))
        boards.push({ ...boardFromOps(list.fnArray, list.argsArray, ops, view, page.userUnit), label: pageLabel(words) })
        const base = page.getViewport({ scale: 1 })
        const viewport = page.getViewport({ scale: Math.min(2, 520 / Math.max(base.width, base.height)) })
        const canvas = document.createElement('canvas')
        canvas.width = Math.ceil(viewport.width)
        canvas.height = Math.ceil(viewport.height)
        await page.render({ canvas, viewport, background: '#ffffff' }).promise
        thumbs.push(canvas.toDataURL('image/png'))
        page.cleanup()
      }
    } finally {
      void task.destroy()
    }
    if (!boards.some(b => b.shapes.length)) return { ok: false, reason: NOT_PDF }
    return { ok: true, file: { boards, thumbs } }
  } catch (e) {
    const name = e instanceof Error ? e.name : ''
    if (name === 'PasswordException') return { ok: false, reason: 'ไฟล์นี้ตั้งรหัสผ่านไว้ · บันทึกใหม่แบบไม่ตั้งรหัสแล้วนำเข้าใหม่' }
    if (name === 'InvalidPDFException') return { ok: false, reason: NOT_PDF }
    return { ok: false, reason: 'เปิดไฟล์ไม่ได้ (เน็ตหลุดหรือเครื่องไม่รองรับ) · ลองอีกครั้ง' }
  }
}
