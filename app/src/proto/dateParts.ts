export type DateParts = { y: string; m: string; d: string }

const pad = (n: number) => String(n).padStart(2, '0')

export const HOURS = Array.from({ length: 24 }, (_, i) => pad(i))
export const MINUTES = Array.from({ length: 12 }, (_, i) => pad(i * 5))
export const MONTHS_TH = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.']

export function daysInMonth(y: number, m: number): number {
  return new Date(Date.UTC(y, m, 0)).getUTCDate()
}

export function splitDate(value: string): DateParts {
  const hit = /^(\d{4})-(\d{2})-(\d{2})/.exec(value.trim())
  if (!hit) return { y: '', m: '', d: '' }
  const [, y, m, d] = hit
  const month = Number(m), day = Number(d)
  if (month < 1 || month > 12 || day < 1 || day > daysInMonth(Number(y), month)) return { y: '', m: '', d: '' }
  return { y, m, d }
}

export function joinDate({ y, m, d }: DateParts): string {
  if (!/^\d{4}$/.test(y) || !/^\d{2}$/.test(m) || !/^\d{2}$/.test(d)) return ''
  const month = Number(m), day = Number(d)
  if (month < 1 || month > 12 || day < 1 || day > daysInMonth(Number(y), month)) return ''
  return `${y}-${m}-${d}`
}

// เปลี่ยนเดือน/ปีแล้ววันเกินสิ้นเดือน (เช่น 31 → ก.พ.) ให้เป็นวันสุดท้ายของเดือนแทนการล้างค่า
export function fitDay(parts: DateParts): DateParts {
  if (!parts.y || !parts.m || !parts.d) return parts
  const last = daysInMonth(Number(parts.y), Number(parts.m))
  return Number(parts.d) > last ? { ...parts, d: pad(last) } : parts
}

export function inRange(iso: string, min?: string, max?: string): boolean {
  return !(min && iso < min) && !(max && iso > max)
}

export function yearOptions(value: string, today: string, min?: string, max?: string): string[] {
  const now = Number(today.slice(0, 4))
  const from = min ? Number(min.slice(0, 4)) : now - 1
  const to = max ? Number(max.slice(0, 4)) : now + 2
  const years = new Set<number>()
  for (let y = Math.min(from, to); y <= Math.max(from, to); y++) years.add(y)
  const own = Number(splitDate(value).y)
  if (own) years.add(own)
  return [...years].sort((a, b) => a - b).map(String)
}

export function monthAllowed(y: string, m: string, min?: string, max?: string): boolean {
  if (!y) return true
  const first = `${y}-${m}-01`, last = `${y}-${m}-${pad(daysInMonth(Number(y), Number(m)))}`
  return !(min && last < min) && !(max && first > max)
}

export function dayAllowed(y: string, m: string, d: string, min?: string, max?: string): boolean {
  if (!y || !m) return true
  return inRange(`${y}-${m}-${d}`, min, max)
}

export function splitTime(value: string): { h: string; m: string } {
  const hit = /^([01]\d|2[0-3]):([0-5]\d)/.exec(value.trim())
  return hit ? { h: hit[1], m: hit[2] } : { h: '', m: '' }
}

export function joinTime(h: string, m: string): string {
  return HOURS.includes(h) ? `${h}:${/^[0-5]\d$/.test(m) ? m : '00'}` : ''
}

export function minuteOptions(current: string): string[] {
  return current && !MINUTES.includes(current) ? [...MINUTES, current].sort() : MINUTES
}

export const buddhistYear = (y: string) => String(Number(y) + 543)
