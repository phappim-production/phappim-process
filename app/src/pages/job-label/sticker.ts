import { DOTS, packRows } from '../../lib/printer/protocol'

export const STICKER = { width: 1200, height: 1680, dots: 24 } as const

export const QR_BOX = { x: 0, y: 975, size: 675 } as const
const EDGE = { left: 44, right: 1156 } as const
// สระและวรรณยุกต์ไทยซ้อนเหนือตัวอักษร 2 ชั้น บรรทัดชิดกว่านี้จะเกือบชนกัน
const LINE = 1.45
const STEPS = { x: 690, top: 1030, bottom: 1600 } as const

export interface StickerContent {
  no: string
  customer: string
  jobName: string
  qty: string
  due: string
  claim: boolean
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

export function layoutSticker(content: StickerContent, measure: Measure): { texts: StickerText[]; boxes: StickerBox[] } {
  const width = EDGE.right - EDGE.left
  const boxes: StickerBox[] = [{ x: EDGE.left, y: 186, width, height: 6 }, { x: EDGE.left, y: 966, width, height: 6 }]
  const texts: StickerText[] = []
  const line = (text: string, y: number, max: number, min: number, room = width) =>
    texts.push({ text, x: EDGE.left, y, px: fitPx(text, room, max, min, 700, measure), weight: 700 })

  line(content.no, 148, 150, 60)
  const names = ([[content.customer, 76, 700], [content.jobName, 66, 600]] as const).map(([text, px, weight]) =>
    ({ px, weight, lines: wrapText(text, 2, l => measure(l, px, weight) <= width) }))
  const used = names.reduce((sum, n) => sum + n.lines.length * n.px * LINE, 0)
  const spare = Math.max(0, 412 - used)
  let y = 222 + Math.min(24, spare / 4)
  for (const { px, weight, lines } of names) {
    for (const text of lines) {
      texts.push({ text, x: EDGE.left, y: Math.round(y + px), px, weight })
      y += px * LINE
    }
    y += 16 + Math.min(32, spare / 4)
  }
  line(content.qty, 796, 140, 60)
  line(content.due, 924, 98, 50, content.claim ? width - 370 : width)
  if (content.claim) {
    const box = { x: EDGE.right - 340, y: 828, width: 340, height: 120 }
    boxes.push(box)
    texts.push({ text: 'งานเคลม', x: box.x + 28, y: 911, px: fitPx('งานเคลม', box.width - 56, 80, 40, 700, measure), weight: 700, white: true })
  }

  const step = Math.min(82, (STEPS.bottom - STEPS.top) / Math.max(1, content.stations.length))
  content.stations.forEach((name, i) => {
    const text = `${i + 1}. ${name}`
    texts.push({ text, x: STEPS.x, y: Math.round(STEPS.top + step * (i + 0.75)), px: fitPx(text, EDGE.right - STEPS.x, Math.min(60, Math.floor(step * 0.74)), 24, 600, measure), weight: 600 })
  })
  return { texts, boxes }
}

const font = (px: number, weight: number) => `${weight} ${px}px "Sarabun", sans-serif`

export async function renderSticker(content: StickerContent, qr: { size: number; path: string }): Promise<Blob> {
  // ฟอนต์แยกไฟล์ไทยกับอังกฤษ ต้องขอให้ครบก่อนวาด
  await Promise.race([
    Promise.allSettled([600, 700].map(w => document.fonts.load(font(40, w), 'ใบงาน SC0123'))),
    new Promise(resolve => setTimeout(resolve, 4000)),
  ])
  const canvas = document.createElement('canvas')
  canvas.width = STICKER.width
  canvas.height = STICKER.height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('เครื่องนี้สร้างรูปสติกเกอร์ไม่ได้ ลองเปิดด้วย Chrome')
  const { texts, boxes } = layoutSticker(content, (text, px, weight) => {
    ctx.font = font(px, weight)
    return ctx.measureText(text).width
  })
  ctx.fillStyle = 'white'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.fillStyle = 'black'
  for (const b of boxes) ctx.fillRect(b.x, b.y, b.width, b.height)
  for (const t of texts) {
    ctx.font = font(t.px, t.weight)
    ctx.fillStyle = t.white ? 'white' : 'black'
    ctx.fillText(t.text, t.x, t.y)
  }
  ctx.fillStyle = 'black'
  ctx.translate(QR_BOX.x, QR_BOX.y)
  ctx.scale(QR_BOX.size / qr.size, QR_BOX.size / qr.size)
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
