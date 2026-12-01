import { expect, it } from 'vitest'

const SRC = import.meta.glob<string>('./JobActions.tsx', { query: '?raw', import: 'default', eager: true })

// key ซ้ำในลูกระดับเดียวกัน React จับคู่ผิด แล้วแผงเดิมค้างซ้อนเพิ่มทุกครั้งที่ข้อมูลโหลดใหม่
it('แผงในรายละเอียดงานใช้ key ต่อเลขงานไม่ซ้ำกัน', () => {
  const src = SRC['./JobActions.tsx'] ?? ''
  const perJob = [...src.matchAll(/key=\{(`[^`]*\$\{j\.id\}[^`]*`|j\.id)\}/g)].map(m => m[1])
  expect(perJob).not.toContain('j.id')
  expect(new Set(perJob).size).toBe(perJob.length)
  expect(perJob.length).toBeGreaterThanOrEqual(2)
})
