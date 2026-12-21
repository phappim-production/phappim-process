import { DOTS, packRows } from '../../lib/printer/protocol'

type Row = { y: number; max: number; min: number }
interface StickerSpec {
  width: number
  height: number
  qr: { x: number; y: number; size: number }
  edge: { left: number; right: number }
  rules: readonly number[]
  ruleHeight: number
  no: Row
  names: { top: number; room: number; customer: number; jobName: number; gap: number }
  qty: Row
  due: Row
  withMockup?: { qty: Row; due: Row }
  mockup?: { x: number; y: number; width: number; height: number }
  claim: { x: number; y: number; width: number; height: number; px: number; pad: number; besideDue: boolean }
  steps: { x: number; top: number; bottom: number; step: number; px: number }
}

export const PX_PER_MM = 24

export const STICKER = {
  width: 1200, height: 1680, qr: { x: 0, y: 975, size: 675 }, edge: { left: 44, right: 1156 }, rules: [186, 966], ruleHeight: 6,
  no: { y: 148, max: 150, min: 60 }, names: { top: 222, room: 412, customer: 76, jobName: 66, gap: 16 },
  qty: { y: 796, max: 140, min: 60 }, due: { y: 924, max: 98, min: 50 },
  claim: { x: 816, y: 828, width: 340, height: 120, px: 80, pad: 28, besideDue: true },
  steps: { x: 690, top: 1030, bottom: 1600, step: 82, px: 60 },
} as const satisfies StickerSpec

export const LARGE_STICKER = {
  width: 2280, height: 3480, qr: { x: -24, y: 2376, size: 1080 }, edge: { left: 72, right: 2208 }, rules: [370, 2336], ruleHeight: 10,
  no: { y: 300, max: 300, min: 120 }, names: { top: 410, room: 720, customer: 126, jobName: 108, gap: 28 },
  qty: { y: 1580, max: 400, min: 120 }, due: { y: 1960, max: 270, min: 90 },
  withMockup: { qty: { y: 1480, max: 320, min: 90 }, due: { y: 1790, max: 210, min: 80 } },
  mockup: { x: 1160, y: 1190, width: 1048, height: 1110 },
  claim: { x: 72, y: 2070, width: 640, height: 220, px: 150, pad: 50, besideDue: false },
  steps: { x: 1130, top: 2450, bottom: 3380, step: 182, px: 128 },
} as const satisfies StickerSpec

// สระและวรรณยุกต์ไทยซ้อนเหนือตัวอักษร 2 ชั้น บรรทัดชิดกว่านี้จะเกือบชนกัน
const LINE = 1.45

export interface StickerContent {
  no: string
  customer: string
  jobName: string
  qty: string
  due: string
  claim: boolean
  mockup?: boolean
  stations: string[]
}
export interface StickerText { text: string; x: number; y: number; px: number; weight: 600 | 700; white?: true }
export interface StickerBox { x: number; y: number; width: number; height: number }
export type Measure = (text: string, px: number, weight: 600 | 700) => number

const words = new Intl.Segmenter('th', { granularity: 'word' })
const letters = new Intl.Segmenter('th', { granularity: 'grapheme' })
const split = (by: Intl.Segmenter, text: string) => Array.from(by.segment(text), s => s.segment)

export function wrapText(text: string, maxLines: number, fits: (line: string) => boolean): string[] {
  const parts = split(words, text.replace(/\s+/g, ' ').trim()).flatMap(w => fits(w) ? [w] : split(letters, w))
  const lines: string[] = []
  let line = ''
  for (const part of parts) {
    if (fits((line + part).trimEnd())) { line += part; continue }
    lines.push(line.trimEnd())
    line = part.trimStart()
  }
  if (line.trim()) lines.push(line.trimEnd())
  if (lines.length <= maxLines) return lines
  const last = split(letters, lines[maxLines - 1])
  while (last.length > 0 && !fits(last.join('') + '…')) last.pop()
  return [...lines.slice(0, maxLines - 1), last.join('').trimEnd() + '…']
}

function fitPx(text: string, width: number, max: number, min: number, weight: 600 | 700, measure: Measure) {
  let px = max
  while (px > min && measure(text, px, weight) > width) px -= 2
  return px
}

export function layoutSticker(content: StickerContent, measure: Measure, spec: StickerSpec = STICKER): { texts: StickerText[]; boxes: StickerBox[] } {
  const { edge, names, claim, steps } = spec
  const width = edge.right - edge.left
  const rows = content.mockup && spec.withMockup ? spec.withMockup : spec
  const side = content.mockup && spec.mockup ? spec.mockup.x - 50 - edge.left : width
  const boxes: StickerBox[] = spec.rules.map(y => ({ x: edge.left, y, width, height: spec.ruleHeight }))
  const texts: StickerText[] = []
  const line = (text: string, { y, max, min }: Row, room: number) =>
    texts.push({ text, x: edge.left, y, px: fitPx(text, room, max, min, 700, measure), weight: 700 })

  line(content.no, spec.no, width)
  const blocks = ([[content.customer, names.customer, 700], [content.jobName, names.jobName, 600]] as const).map(([text, px, weight]) =>
    ({ px, weight, lines: wrapText(text, 2, l => measure(l, px, weight) <= width) }))
  const used = blocks.reduce((sum, n) => sum + n.lines.length * n.px * LINE, 0)
  const spare = Math.max(0, names.room - used)
  let y = names.top + Math.min(names.gap * 1.5, spare / 4)
  for (const { px, weight, lines } of blocks) {
    for (const text of lines) {
      texts.push({ text, x: edge.left, y: Math.round(y + px), px, weight })
      y += px * LINE
    }
    y += names.gap + Math.min(names.gap * 2, spare / 4)
  }
  line(content.qty, rows.qty, side)
  line(content.due, rows.due, content.claim && claim.besideDue ? side - claim.width - 30 : side)
  if (content.claim) {
    boxes.push({ x: claim.x, y: claim.y, width: claim.width, height: claim.height })
    texts.push({ text: 'งานเคลม', x: claim.x + claim.pad, y: Math.round(claim.y + claim.height * 0.69), px: fitPx('งานเคลม', claim.width - claim.pad * 2, claim.px, 40, 700, measure), weight: 700, white: true })
  }

  const step = Math.min(steps.step, (steps.bottom - steps.top) / Math.max(1, content.stations.length))
  content.stations.forEach((name, i) => {
    const text = `${i + 1}. ${name}`
    texts.push({ text, x: steps.x, y: Math.round(steps.top + step * (i + 0.75)), px: fitPx(text, edge.right - steps.x, Math.min(steps.px, Math.floor(step * 0.74)), 24, 600, measure), weight: 600 })
  })
  return { texts, boxes }
}

// ไดรเวอร์ตัดสีเป็นขาวดำที่ครึ่งทาง เสื้อสีเข้มจะดำทึบ จึงแปลงเป็นลายจุดเองก่อนพิมพ์
export function ditherPicture(rgba: Uint8ClampedArray, width: number, height: number): Uint8Array {
  const tone = new Float32Array(width * height)
  for (let i = 0; i < tone.length; i++) {
    const light = (rgba[i * 4] * 0.299 + rgba[i * 4 + 1] * 0.587 + rgba[i * 4 + 2] * 0.114) / 255
    tone[i] = light > 0.9 ? 1 : light ** 0.6
  }
  const black = new Uint8Array(tone.length)
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = y * width + x
    black[i] = tone[i] < 0.5 ? 1 : 0
    const error = tone[i] - (black[i] ? 0 : 1)
    if (x + 1 < width) tone[i + 1] += error * 7 / 16
    if (y + 1 === height) continue
    if (x > 0) tone[i + width - 1] += error * 3 / 16
    tone[i + width] += error * 5 / 16
    if (x + 1 < width) tone[i + width + 1] += error / 16
  }
  return black
}

// จุดกว้าง 2 จุดของหัวพิมพ์ ให้ลายไม่หายเมื่อไดรเวอร์ย่อภาพไม่ลงตัว
const CELL = PX_PER_MM / 8 * 2

function drawMockup(ctx: CanvasRenderingContext2D, picture: ImageBitmap, place: { x: number; y: number; width: number; height: number }) {
  const scale = Math.min(place.width / picture.width, place.height / picture.height)
  const cols = Math.max(1, Math.floor(picture.width * scale / CELL)), rows = Math.max(1, Math.floor(picture.height * scale / CELL))
  const small = document.createElement('canvas')
  small.width = cols
  small.height = rows
  const pen = small.getContext('2d', { willReadFrequently: true })
  if (!pen) return
  pen.fillStyle = 'white'
  pen.fillRect(0, 0, cols, rows)
  pen.imageSmoothingQuality = 'high'
  pen.drawImage(picture, 0, 0, cols, rows)
  const black = ditherPicture(pen.getImageData(0, 0, cols, rows).data, cols, rows)
  const snap = (v: number) => Math.round(v / CELL) * CELL
  const left = snap(place.x + (place.width - cols * CELL) / 2), top = snap(place.y + (place.height - rows * CELL) / 2)
  ctx.fillStyle = 'black'
  black.forEach((on, i) => { if (on) ctx.fillRect(left + i % cols * CELL, top + Math.floor(i / cols) * CELL, CELL, CELL) })
}

// โหลดไม่ได้ = พิมพ์ใบได้โดยไม่มีรูป · ไม่ใช้ cache เพราะรูปที่ <img> โหลดไว้ไม่มีสิทธิ์ให้อ่านจุดสี
export async function loadMockup(url: string | undefined): Promise<ImageBitmap | undefined> {
  if (!url) return undefined
  try {
    const reply = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(10_000) })
    return reply.ok ? await createImageBitmap(await reply.blob()) : undefined
  } catch {
    return undefined
  }
}

const font = (px: number, weight: number) => `${weight} ${px}px "Sarabun", sans-serif`

export async function renderSticker(content: StickerContent, qr: { size: number; path: string }, spec: StickerSpec = STICKER, mockup?: ImageBitmap): Promise<Blob> {
  // ฟอนต์แยกไฟล์ไทยกับอังกฤษ ต้องขอให้ครบก่อนวาด
  await Promise.race([
    Promise.allSettled([600, 700].map(w => document.fonts.load(font(40, w), 'ใบงาน SC0123'))),
    new Promise(resolve => setTimeout(resolve, 4000)),
  ])
  const canvas = document.createElement('canvas')
  canvas.width = spec.width
  canvas.height = spec.height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('เครื่องนี้สร้างรูปสติกเกอร์ไม่ได้ ลองเปิดด้วย Chrome')
  const { texts, boxes } = layoutSticker({ ...content, mockup: !!mockup }, (text, px, weight) => {
    ctx.font = font(px, weight)
    return ctx.measureText(text).width
  }, spec)
  ctx.fillStyle = 'white'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.fillStyle = 'black'
  for (const b of boxes) ctx.fillRect(b.x, b.y, b.width, b.height)
  for (const t of texts) {
    ctx.font = font(t.px, t.weight)
    ctx.fillStyle = t.white ? 'white' : 'black'
    ctx.fillText(t.text, t.x, t.y)
  }
  if (mockup && spec.mockup) drawMockup(ctx, mockup, spec.mockup)
  ctx.fillStyle = 'black'
  ctx.translate(spec.qr.x, spec.qr.y)
  ctx.scale(spec.qr.size / qr.size, spec.qr.size / qr.size)
  ctx.fill(new Path2D(qr.path))
  return new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('สร้างรูปสติกเกอร์ไม่สำเร็จ โหลดหน้าใหม่แล้วลองอีกครั้ง')), 'image/png'))
}

// หัวพิมพ์กว้าง 48 มม. · ตัดขอบขาวข้างละ 1 มม. แทนการย่อ ให้ช่อง QR ลงจุดพอดี
export async function stickerRows(picture: Blob): Promise<Uint8Array<ArrayBuffer>> {
  const bitmap = await createImageBitmap(picture)
  const width = STICKER.width / 3, height = STICKER.height / 3
  const canvas = document.createElement('canvas')
  canvas.width = DOTS
  canvas.height = height
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) throw new Error('เครื่องนี้สร้างรูปสติกเกอร์ไม่ได้ ลองเปิดด้วย Chrome')
  ctx.fillStyle = 'white'
  ctx.fillRect(0, 0, DOTS, height)
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(bitmap, (DOTS - width) / 2, 0, width, height)
  bitmap.close()
  return packRows(ctx.getImageData(0, 0, DOTS, height).data, height)
}

export const stickerFileName = (no: string) => `${no.replace(/[^\p{L}\p{N}._-]+/gu, '-')}-50x70.png`

export async function shareSticker(blob: Blob, name: string): Promise<void> {
  const file = new File([blob], name, { type: 'image/png' })
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] })
      return
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') return
    }
  }
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  // Safari ยังอ่านไฟล์อยู่หลัง click() จบ
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}
