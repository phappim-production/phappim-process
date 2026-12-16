export const KRUNGTHAI = '006'
export const SLIP_FIELDS = ['amount', 'spentOn', 'receiptNo', 'payee', 'payer'] as const
export type SlipField = typeof SLIP_FIELDS[number]
export type SlipValue = { value: string; sure: boolean }
export type SlipRead = { bank: string } & Record<SlipField, SlipValue | null>
export type NameReading = { text: string; confidence: number }

function tags(text: string): Map<string, string> | null {
  const out = new Map<string, string>()
  let i = 0
  while (i < text.length) {
    const size = /^\d{4}$/.test(text.slice(i, i + 4)) ? Number(text.slice(i + 2, i + 4)) : 0
    const value = text.slice(i + 4, i + 4 + size)
    if (!size || value.length !== size) return null
    out.set(text.slice(i, i + 2), value)
    i += 4 + size
  }
  return out
}

function crc16(text: string): string {
  let crc = 0xffff
  for (let i = 0; i < text.length; i++) {
    crc ^= text.charCodeAt(i) << 8
    for (let bit = 0; bit < 8; bit++) crc = (crc & 0x8000 ? (crc << 1) ^ 0x1021 : crc << 1) & 0xffff
  }
  return crc.toString(16).toUpperCase().padStart(4, '0')
}

// QR บนสลิปธนาคารไทย: 00 = { 00 รหัสบริการ, 01 ธนาคารผู้โอน, 02 เลขอ้างอิง } · 91 = รหัสตรวจสอบ
export function slipQr(text: string): { bank: string; ref: string } | null {
  const outer = tags(text)
  if (!outer || outer.get('91')?.toUpperCase() !== crc16(text.slice(0, -4))) return null
  const inner = tags(outer.get('00') ?? '')
  const bank = inner?.get('01'), ref = inner?.get('02')
  return inner?.get('00') === '000001' && bank && ref && /^[A-Za-z0-9]{6,40}$/.test(ref) ? { bank, ref } : null
}

// OCR แยก "ำ" เป็น "ํ" + "า" และบางครั้งสลับที่กับวรรณยุกต์
export const thaiText = (s: string) => s.normalize('NFC').replace(/ํ([่-๋]?)า/g, '$1ำ').replace(/\s+/g, ' ').trim()

const LOOKALIKE: Record<string, string> = { l: '1', I: '1', '|': '1', '!': '1', "'": '1', '[': '1', ']': '1', O: '0', o: '0', D: '0', S: '5', s: '5', Z: '2', z: '2', B: '8', G: '6', q: '9', g: '9' }
const asDigits = (s: string) => s.replace(/[๐-๙]/g, d => String(d.charCodeAt(0) - 0x0e50)).replace(/[lI|!'[\]OoDSsZzBGqg]/g, c => LOOKALIKE[c] ?? c)

type Round = { value: string; dotted: boolean; clean: boolean }
// OCR อ่าน "30.00" เป็น "30 00" ได้ จึงต้องรู้ว่ารอบไหนเห็นจุดจริง
function amountIn(text: string): Omit<Round, 'clean'> | null {
  const m = text.match(/^\s*(\d{1,3}(?:,\d{3})*)(\s*\.\s*|\s+)(\d{2})[^\d๐-๙]*$/)
  return m ? { value: `${m[1].replace(/,/g, '')}.${m[3]}`, dotted: m[2].includes('.') } : null
}

// รอบที่ตัวเลขเพี้ยนเป็นตัวอักษร (l50.00) นับเป็นเสียงไม่ได้ แต่ต้องไม่ขัดกับรอบอื่น ไม่อย่างนั้นเว้นว่าง
export function slipAmount(lines: readonly string[]): SlipValue | null {
  const rounds: Round[] = []
  for (const line of lines) {
    const text = thaiText(line).replace(/^[^\d๐-๙]*?นวนเงิน/, '')
    if (!/[\d๐-๙]/.test(text)) continue
    const exact = amountIn(text), read = exact ?? amountIn(asDigits(text))
    if (!read) return null
    rounds.push({ ...read, clean: !!exact })
  }
  const clean = rounds.filter(r => r.clean)
  if (clean.length < 2 || !clean.some(r => r.dotted) || rounds.some(r => r.value !== clean[0].value) || Number(clean[0].value) <= 0) return null
  return { value: clean[0].value.replace(/\.00$/, ''), sure: true }
}

const MONTHS = ['มค', 'กพ', 'มีค', 'เมย', 'พค', 'มิย', 'กค', 'สค', 'กย', 'ตค', 'พย', 'ธค']
type DateParts = { day: number; month: number; year: number }
// หน้าเลขวันต้องว่างหรือเป็นคำไทย · เครื่องหมายหรือตัวเดี่ยวติดหน้าอาจเป็นเลขที่เพี้ยน
function dateIn(text: string): DateParts | null {
  const m = text.match(/(\d{1,2})\s*([^\d]{1,9}?)\s*(25\d{2})(?!\d)/)
  if (!m || !/(^|[ก-๎]{2}\s+)$/.test(text.slice(0, m.index))) return null
  return { day: Number(m[1]), month: MONTHS.indexOf(m[2].replace(/[. ]/g, '')) + 1, year: Number(m[3]) - 543 }
}

function isoDate({ day, month, year }: DateParts): string | null {
  const iso = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
  const at = new Date(`${iso}T00:00:00Z`)
  return !Number.isNaN(at.getTime()) && at.toISOString().slice(0, 10) === iso ? iso : null
}

const DAY = 86_400_000
// "มี.ค." ที่สระหายอ่านเป็น "ม.ค." ได้ · เดือนผิดทำให้วันห่างไปอย่างน้อย 28 วัน จึงเชื่อเฉพาะวันที่ใกล้วันนี้หรือตรงกับเลขอ้างอิง
export function slipDate(lines: readonly string[], ref: string, today: string): SlipValue | null {
  const read: string[] = [], rounds: DateParts[] = []
  for (const line of lines) {
    const text = thaiText(line)
    if (!/[\d๐-๙]/.test(text)) continue
    const exact = dateIn(text), parts = exact ?? dateIn(asDigits(text))
    if (!parts) return null
    rounds.push(parts)
    const iso = exact?.month ? isoDate(exact) : null
    if (iso) read.push(iso)
  }
  const [first] = read
  if (read.length < 2 || read.some(d => d !== first) || rounds.some(r => isoDate({ ...r, month: r.month || Number(first.slice(5, 7)) }) !== first)) return null
  const inRef = ref.match(/^[A-Z](20\d{2})(\d{2})(\d{2})\d{10,}$/)
  if (inRef && `${inRef[1]}-${inRef[2]}-${inRef[3]}` !== read[0]) return null
  const age = (Date.parse(today) - Date.parse(read[0])) / DAY
  if (age < 0 || age > 730) return null
  return { value: read[0], sure: !!inRef || age < 28 }
}

const nameKey = (s: string) => thaiText(s).replace(/[\s*]/g, '').toLowerCase()

// ธนาคารปิดนามสกุลผู้โอนเป็น "พ***" · OCR เห็นดอกจันเป็นเครื่องหมายคำพูดบ้าง ติดกับชื่อบ้าง
export function cleanName(raw: string): string {
  const text = thaiText(raw)
  const masked = text.match(/^(.*?[ก-๙A-Za-z.])\s*([ก-ฮA-Z])\s*["“”'’*]\s*["“”'’*][\s"“”'’*]*$/)
  return masked ? `${masked[1]} ${masked[2]}***` : text.replace(/[\s"“”'’*|]+$/, '')
}

type NameVote = { key: string; count: number; masked: number; confidence: number; spellings: Map<string, number> }
const isMasked = (name: string) => name.endsWith('***')
// จุดเปื้อนท้ายชื่อรอบเดียวทำให้ดูเหมือนมีดอกจัน จึงเชื่อดอกจันเมื่อเห็นอย่างน้อย 2 รอบ หรือเห็นทุกรอบ
function spelling(v: NameVote): string {
  const masked = v.masked >= 2 || v.masked === v.count
  return [...v.spellings].filter(([name]) => isMasked(name) === masked).sort((a, b) => b[1] - a[1] || b[0].length - a[0].length)[0][0]
}
function pastSpelling(v: NameVote, past: readonly string[]): string | null {
  return past.find(p => v.spellings.has(p) && isMasked(p) === isMasked(spelling(v))) ?? past.find(p => nameKey(p) === v.key && (!isMasked(p) || v.masked > 0)) ?? null
}

export const SURE_VOTES = 4
const KNOWN_VOTES = 3
// สระและวรรณยุกต์ไทยอ่านผิดซ้ำกันได้เกือบทุกรอบ (เชิด/เช็ด) ชื่อไทยใหม่จึงให้คนตรวจเสมอ · ชื่อที่เคยบันทึกแล้วเชื่อได้
export function voteName(readings: readonly NameReading[], past: readonly string[]): SlipValue | null {
  const votes = new Map<string, NameVote>()
  for (const r of readings) {
    const value = cleanName(r.text), key = nameKey(value)
    if (key.length < 2 || value.length > 80 || !/[ก-ฮA-Za-z]/.test(key)) continue
    const vote = votes.get(key) ?? { key, count: 0, masked: 0, confidence: 0, spellings: new Map<string, number>() }
    vote.count++
    if (isMasked(value)) vote.masked++
    vote.spellings.set(value, (vote.spellings.get(value) ?? 0) + 1)
    vote.confidence += r.confidence
    votes.set(key, vote)
  }
  const known = (v: NameVote) => pastSpelling(v, past)
  const [best, second] = [...votes.values()].sort((a, b) => b.count - a.count || Number(!!known(b)) - Number(!!known(a)) || b.confidence / b.count - a.confidence / a.count)
  if (!best) return null
  const saved = known(best)
  if (saved) return { value: saved, sure: best.count >= KNOWN_VOTES && (second?.count ?? 0) <= 1 }
  const value = spelling(best)
  return { value, sure: best.count >= SURE_VOTES && (best.masked === 0 || best.masked === best.count) && !/[ก-ฮ]/.test(value) && !past.some(p => nameKey(p) === best.key) && similarName(value, past) === null }
}

function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const next = [i]
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
    row = next
  }
  return row[b.length]
}

// ชื่อใกล้เคียงเป็นแค่ข้อเสนอ คนละคนสะกดคล้ายกันได้ จึงไม่แก้ให้เอง
export function similarName(name: string, past: readonly string[]): string | null {
  const key = nameKey(name)
  if (key.length < 5) return null
  const near = past.map(p => ({ p, d: distance(key, nameKey(p)) })).filter(x => x.d > 0 && x.d <= Math.max(1, Math.floor(key.length / 8))).sort((a, b) => a.d - b.d)
  return near[0]?.p ?? null
}
