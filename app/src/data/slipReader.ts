import type { Line, Worker } from 'tesseract.js'
import { KRUNGTHAI, slipAmount, slipDate, slipQr, thaiText, voteName, type NameReading, type SlipRead } from './slipText'

export type SlipResult = { kind: 'slip'; read: SlipRead } | { kind: 'other-bank'; read: SlipRead } | { kind: 'not-slip' } | { kind: 'many' } | { kind: 'failed'; read: SlipRead | null }
export type PastPeople = { payees: readonly string[]; payers: readonly string[] }

const SLIP_TIMEOUT_MS = 60_000
const LANG_DIR = '/slip-lang/1.0.0'
const LINE_WIDTH = 1400
const NAME_WIDTHS = [480, 600, 720, 880, 1040]
// โมดูลเล็กสุดที่ใช้คำสั่ง SIMD · มือถือรุ่นเก่าไม่รองรับต้องใช้ตัวอ่านแบบธรรมดา
const SIMD_PROBE = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11])

// ไฟล์หายบน Cloudflare Pages ได้หน้าเว็บกลับมาพร้อมสถานะ 200 · ตรวจก่อนเปิด เพราะตัวอ่านที่เปิดค้างปิดไม่ได้
async function checkLanguage(lang: string): Promise<void> {
  const r = await fetch(`${LANG_DIR}/${lang}.traineddata.gz`)
  if (!r.ok || r.headers.get('content-type')?.includes('text/html')) throw new Error(`โหลดตัวอ่านสลิปไม่สำเร็จ (${r.status})`)
  await r.arrayBuffer()
}

type Engine = { mixed: Worker; digits: Worker }
let engine: Promise<Engine> | null = null

async function startEngine(): Promise<Engine> {
  const [{ createWorker }, worker, core] = await Promise.all([
    import('tesseract.js'),
    import('tesseract.js/dist/worker.min.js?url'),
    WebAssembly.validate(SIMD_PROBE) ? import('tesseract.js-core/tesseract-core-simd-lstm.wasm.js?url') : import('tesseract.js-core/tesseract-core-lstm.wasm.js?url'),
    checkLanguage('tha'),
    checkLanguage('eng'),
  ])
  const options = { workerPath: worker.default, corePath: core.default, langPath: LANG_DIR, workerBlobURL: false, cacheMethod: 'none' }
  // createWorker ค้างเมื่อเปิดภาษาไม่สำเร็จ แจ้งผ่าน errorHandler อย่างเดียว
  const open = (langs: string[]) => new Promise<Worker>((resolve, reject) => {
    createWorker(langs, 1, { ...options, errorHandler: e => reject(new Error(String(e))) }).then(resolve, reject)
  })
  const mixed = await open(['tha', 'eng'])
  try {
    return { mixed, digits: await open(['eng']) }
  } catch (e) {
    void mixed.terminate()
    throw e
  }
}

function getEngine(): Promise<Engine> {
  if (!engine) {
    const starting = startEngine()
    engine = starting
    starting.catch(() => { if (engine === starting) engine = null })
  }
  return engine
}

export function closeSlipReader() {
  const closing = engine
  engine = null
  void closing?.then(e => Promise.all([e.mixed.terminate(), e.digits.terminate()])).catch(() => undefined)
}

type Box = { x: number; y: number; width: number; height: number }
type Source = HTMLCanvasElement | ImageBitmap

function grayscale(source: Source, box: Box, width: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(width)
  canvas.height = Math.max(1, Math.round(box.height * width / box.width))
  const g = canvas.getContext('2d', { willReadFrequently: true })
  if (!g) throw new Error('เครื่องนี้อ่านรูปไม่ได้')
  g.imageSmoothingQuality = 'high'
  g.fillStyle = '#fff'
  g.fillRect(0, 0, canvas.width, canvas.height)
  g.drawImage(source, box.x, box.y, box.width, box.height, 0, 0, canvas.width, canvas.height)
  const image = g.getImageData(0, 0, canvas.width, canvas.height)
  for (let i = 0; i < image.data.length; i += 4) {
    const v = image.data[i] * 0.299 + image.data[i + 1] * 0.587 + image.data[i + 2] * 0.114
    image.data[i] = image.data[i + 1] = image.data[i + 2] = v
  }
  g.putImageData(image, 0, 0)
  return canvas
}

const full = (s: Source): Box => ({ x: 0, y: 0, width: s.width, height: s.height })

async function readLines(worker: Worker, image: HTMLCanvasElement): Promise<Line[]> {
  const { data } = await worker.recognize(image, {}, { blocks: true, text: false })
  return (data.blocks ?? []).flatMap(b => b.paragraphs.flatMap(p => p.lines))
}
const joined = (lines: readonly Line[]) => lines.map(l => l.text).join(' ')

type Corner = { x: number; y: number }
type Found = { bank: string; ref: string; left: number; right: number; bottom: number; size: number }
async function findQr(source: ImageBitmap): Promise<Found | 'many' | null> {
  const { default: jsQR } = await import('jsqr')
  for (const width of [Math.min(source.width, 1600), 1000, 700]) {
    const image = grayscale(source, full(source), width)
    const pixels = image.getContext('2d')?.getImageData(0, 0, image.width, image.height)
    const code = pixels && jsQR(pixels.data, image.width, image.height, { inversionAttempts: 'dontInvert' })
    const slip = code && slipQr(code.data)
    if (!code || !slip) continue
    const { topLeftCorner: a, topRightCorner: b, bottomLeftCorner: c, bottomRightCorner: d } = code.location
    const g = image.getContext('2d')
    if (g) {
      const x = Math.min(a.x, b.x, c.x, d.x), y = Math.min(a.y, b.y, c.y, d.y)
      g.fillStyle = '#fff'
      g.fillRect(x, y, Math.max(a.x, b.x, c.x, d.x) - x, Math.max(a.y, b.y, c.y, d.y) - y)
      const other = jsQR(g.getImageData(0, 0, image.width, image.height).data, image.width, image.height, { inversionAttempts: 'dontInvert' })
      if (other && slipQr(other.data)) return 'many'
    }
    const k = source.width / image.width
    const corner = (c: Corner) => ({ x: c.x * k, y: c.y * k })
    const tl = corner(code.location.topLeftCorner), tr = corner(code.location.topRightCorner), bl = corner(code.location.bottomLeftCorner), br = corner(code.location.bottomRightCorner)
    return { ...slip, left: Math.min(tl.x, bl.x), right: Math.max(tr.x, br.x), bottom: Math.max(bl.y, br.y), size: Math.hypot(tr.x - tl.x, tr.y - tl.y) }
  }
  return null
}

const ACCOUNT = /[X%x*]{2,}.*\d{3}|\(\d{6,}|\d{6,}\)/
const BANK_LINE = /^(กรุงไทย|พร้อมเพย์|กสิกร|ไทยพาณิชย์|กรุงเทพ|กรุงศรี|ออมสิน|ทหารไทย|ttb|ธ\.?ก\.?ส|ยูโอบี|เกียรตินาคิน|ซีไอเอ็มบี|แลนด์|อาคารสงเคราะห์|อิสลาม|ทิสโก้|ไทยเครดิต|G-?Wallet|e-?Wallet)/i
const letters = (s: string) => s.replace(/[^ก-๙A-Za-z]/g, '').length

// ป้าย "จาก" / "ไปยัง" เป็นตัวสีฟ้าอ่านเพี้ยนบ่อย จึงดูจากที่เป็นบรรทัดสั้นเหนือชื่อ ไม่เทียบคำ
function nameLines(lines: readonly Line[]): Line[] {
  const label = lines.findLastIndex(l => letters(thaiText(l.text)) <= 5 && !BANK_LINE.test(thaiText(l.text)))
  return lines.slice(label + 1).filter(l => !BANK_LINE.test(thaiText(l.text)))
}

function people(lines: readonly Line[]): [Line[], Line[]] {
  const groups: [Line[], Line[]] = [[], []]
  let at = 0
  for (const l of lines) {
    const text = thaiText(l.text)
    if (!/[ก-๙A-Za-z0-9]/.test(text)) continue
    if (ACCOUNT.test(text)) { if (++at > 1) break; continue }
    groups[at].push(l)
  }
  return [nameLines(groups[0]), nameLines(groups[1])]
}

const lowest = (lines: readonly Line[]) => Math.min(...lines.map(l => l.confidence))

async function readNames(e: Engine, source: ImageBitmap, box: Box, stop: AbortSignal): Promise<{ payer: NameReading[]; payee: NameReading[] }> {
  const out = { payer: [] as NameReading[], payee: [] as NameReading[] }
  for (const width of NAME_WIDTHS) {
    stop.throwIfAborted()
    const image = grayscale(source, box, width)
    const [payer, payee] = people(await readLines(e.mixed, image))
    if (payer.length) out.payer.push({ text: joined(payer), confidence: lowest(payer) })
    if (!payee.length) continue
    const top = Math.max(0, Math.min(...payee.map(l => l.bbox.y0)) - 6), bottom = Math.min(image.height, Math.max(...payee.map(l => l.bbox.y1)) + 6)
    const english = await readLines(e.digits, grayscale(image, { x: 0, y: top, width: image.width, height: bottom - top }, image.width))
    const better = english.length > 0 && lowest(english) > 70 && lowest(english) > lowest(payee)
    out.payee.push(better ? { text: joined(english), confidence: lowest(english) } : { text: joined(payee), confidence: lowest(payee) })
  }
  return out
}

async function read(file: Blob, today: string, past: PastPeople, stop: AbortSignal, onQr: (r: SlipRead) => void): Promise<SlipResult> {
  const source = await createImageBitmap(file)
  try {
    const qr = await findQr(source)
    if (!qr) return { kind: 'not-slip' }
    if (qr === 'many') return { kind: 'many' }
    const found: SlipRead = { bank: qr.bank, receiptNo: { value: qr.ref, sure: true }, amount: null, spentOn: null, payee: null, payer: null }
    onQr(structuredClone(found))
    if (qr.bank !== KRUNGTHAI) return { kind: 'other-bank', read: found }
    stop.throwIfAborted()
    const e = await getEngine()
    stop.throwIfAborted()
    const k = source.width / LINE_WIDTH
    const lines = (await readLines(e.mixed, grayscale(source, full(source), LINE_WIDTH))).filter(l => l.bbox.y0 * k > qr.bottom)
    const strip = (l: Line, from: number): Box => {
      const y = Math.max(0, (l.bbox.y0 - 18) * k)
      return { x: source.width * from, y, width: source.width * (1 - from), height: Math.min(source.height - y, (l.bbox.y1 - l.bbox.y0 + 36) * k) }
    }
    const amountLine = lines.find(l => /นวนเงิน/.test(thaiText(l.text)))
    if (amountLine) {
      const again: string[] = []
      for (const width of [560, 840]) again.push(joined(await readLines(e.digits, grayscale(source, strip(amountLine, 0.4), width))))
      found.amount = slipAmount([amountLine.text, ...again])
    }
    stop.throwIfAborted()
    const dateLine = lines.find(l => /25\d{2}/.test(l.text) && /[ก-ฮ]/.test(l.text) && l !== amountLine)
    if (dateLine) {
      const again: string[] = []
      for (const width of [640, 900]) again.push(joined(await readLines(e.mixed, grayscale(source, strip(dateLine, 0.4), width))))
      found.spentOn = slipDate([dateLine.text, ...again], qr.ref, today)
    }
    if (amountLine) {
      const x = Math.max(0, qr.left - qr.size * 2.83), y = qr.bottom + 4
      const names = await readNames(e, source, { x, y, width: Math.min(source.width, qr.right + qr.size * 0.25) - x, height: Math.max(1, amountLine.bbox.y0 * k - 6 - y) }, stop)
      found.payer = voteName(names.payer, past.payers)
      found.payee = voteName(names.payee, past.payees)
    }
    stop.throwIfAborted()
    return { kind: 'slip', read: found }
  } finally {
    source.close()
  }
}

export async function readSlip(file: Blob, today: string, past: PastPeople, signal: AbortSignal): Promise<SlipResult> {
  let qrOnly: SlipRead | null = null
  const stop = new AbortController()
  const cancel = () => stop.abort()
  signal.addEventListener('abort', cancel, { once: true })
  const timer = setTimeout(cancel, SLIP_TIMEOUT_MS)
  const stopped = new Promise<SlipResult>(resolve => stop.signal.addEventListener('abort', () => resolve({ kind: 'failed', read: qrOnly }), { once: true }))
  try {
    if (signal.aborted) return { kind: 'failed', read: qrOnly }
    const result = await Promise.race([read(file, today, past, stop.signal, r => { qrOnly = r }), stopped])
    // ผู้ใช้เปลี่ยนรูป = ตัวอ่านยังใช้กับรูปใหม่ต่อ · หมดเวลา = ตัวอ่านค้าง ต้องเปิดใหม่
    if (stop.signal.aborted && !signal.aborted) closeSlipReader()
    return result
  } catch {
    if (!signal.aborted) closeSlipReader()
    return { kind: 'failed', read: qrOnly }
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', cancel)
  }
}
