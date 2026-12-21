export const MAX_BOXES = 50

export function splitBoxes(total: number, count: number): number[] {
  const each = Math.floor(total / count), extra = total % count
  return Array.from({ length: count }, (_, i) => each + (i < extra ? 1 : 0))
}

export const boxCount = (text: string): number | null => {
  const n = Number(text)
  return text !== '' && Number.isInteger(n) && n >= 1 && n <= MAX_BOXES ? n : null
}
