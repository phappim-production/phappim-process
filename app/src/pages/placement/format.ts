export const cm = (v: number) => `${(Math.round(v * 10) / 10).toFixed(1)} ซม.`

// เสื้อสีอ่อนใช้เส้นเข้ม · เสื้อสีเข้มใช้เส้นสว่าง (สีเสื้อเป็นข้อมูลของงาน ไม่ใช่สีของหน้าจอ)
export function isLightColor(hex: string): boolean {
  const m = /^#([0-9a-f]{6})$/i.exec(hex)
  if (!m) return true
  const n = parseInt(m[1], 16)
  return (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255 > 0.55
}

export const SHIRT_COLORS: [string, string][] = [['#ffffff', 'ขาว'], ['#1c1c1c', 'ดำ'], ['#1f2a44', 'กรมท่า'], ['#8c8f93', 'เทา'], ['#b3202a', 'แดง'], ['#2f5d3a', 'เขียว']]
export const colorName = (hex: string) => SHIRT_COLORS.find(([c]) => c === hex.toLowerCase())?.[1] ?? hex
