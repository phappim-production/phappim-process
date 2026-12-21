export const MAX_BOXES = 50

export function splitBoxes(total: number, count: number): number[] {
  const each = Math.floor(total / count), extra = total % count
  return Array.from({ length: count }, (_, i) => each + (i < extra ? 1 : 0))
}

export const boxCount = (text: string): number | null => {
  const n = Number(text)
  return text !== '' && Number.isInteger(n) && n >= 1 && n <= MAX_BOXES ? n : null
}

export const PACK_KINDS = ['กล่อง', 'ถุง', 'กระสอบ', 'มัด'] as const
export const PACK_KIND_MAX = 12

export interface PackKind { name: string; custom: boolean }

export function savedPackKind(saved: string | null): PackKind {
  const name = (saved ?? '').trim().slice(0, PACK_KIND_MAX)
  if (!name) return { name: PACK_KINDS[0], custom: false }
  return { name, custom: !PACK_KINDS.some(k => k === name) }
}
