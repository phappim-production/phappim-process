export const DOTS = 384
export const ROW_BYTES = DOTS / 8
export const FEED_DOTS = 80

export type Family = 'mxw' | 'cat' | 'luck'
export type Darkness = 'light' | 'normal' | 'dark'

export const DARKNESS: Record<Darkness, { mxw: number; cat: number; luck: number }> = {
  light: { mxw: 70, cat: 12000, luck: 0 },
  normal: { mxw: 93, cat: 24000, luck: 1 },
  dark: { mxw: 100, cat: 45000, luck: 2 },
}

export function crc8(data: Uint8Array): number {
  let crc = 0
  for (const byte of data) {
    crc ^= byte
    for (let i = 0; i < 8; i++) crc = crc & 0x80 ? ((crc << 1) ^ 0x07) & 0xff : (crc << 1) & 0xff
  }
  return crc
}

const PREFIX = { mxw: [0x22, 0x21], cat: [0x51, 0x78] } as const

export function frame(family: 'mxw' | 'cat', command: number, payload: readonly number[] | Uint8Array): Uint8Array<ArrayBuffer> {
  const data = Uint8Array.from(payload)
  return Uint8Array.from([...PREFIX[family], command, 0, data.length & 0xff, data.length >> 8, ...data, crc8(data), 0xff])
}

export interface Reply { family: 'mxw' | 'cat'; command: number; payload: Uint8Array }

export function parseReply(message: Uint8Array): Reply | null {
  const family = message[0] === 0x22 && message[1] === 0x21 ? 'mxw' : message[0] === 0x51 && message[1] === 0x78 ? 'cat' : null
  if (!family || message.length < 6) return null
  return { family, command: message[2], payload: message.slice(6, 6 + (message[4] | (message[5] << 8))) }
}

export type Trouble = 'paper' | 'cover' | 'hot' | 'battery' | 'unknown'

export function mxwTrouble(status: Uint8Array): Trouble | null {
  if (status.length < 8 || status[6] === 0) return null
  const code = status[7]
  return code === 1 || code === 9 ? 'paper' : code === 4 ? 'hot' : code === 8 ? 'battery' : 'unknown'
}

export function catTrouble(state: number): Trouble | null {
  return state & 1 ? 'paper' : state & 2 ? 'cover' : state & 4 ? 'hot' : null
}

export function packRows(rgba: Uint8ClampedArray, height: number, threshold = 150): Uint8Array<ArrayBuffer> {
  const rows = new Uint8Array(ROW_BYTES * height)
  for (let i = 0; i < DOTS * height; i++) {
    if (rgba[i * 4] < threshold) rows[i >> 3] |= 1 << (i & 7)
  }
  return rows
}

const reverseBits = (byte: number) => {
  let out = 0
  for (let i = 0; i < 8; i++) if (byte & (1 << i)) out |= 0x80 >> i
  return out
}

export function luckJob(rows: Uint8Array, darkness: Darkness): Uint8Array<ArrayBuffer> {
  const height = rows.length / ROW_BYTES
  const head = [0x10, 0xff, 0x10, 0x00, DARKNESS[darkness].luck, 0x1d, 0x76, 0x30, 0, ROW_BYTES, 0, height & 0xff, height >> 8]
  const job = new Uint8Array(head.length + rows.length + 3)
  job.set(head)
  job.set(rows.map(reverseBits), head.length)
  job.set([0x1b, 0x4a, FEED_DOTS], head.length + rows.length)
  return job
}

export function catStart(darkness: Darkness): Uint8Array<ArrayBuffer>[] {
  const energy = DARKNESS[darkness].cat
  return [
    frame('cat', 0xa4, [0x32]),
    frame('cat', 0xbd, [32]),
    frame('cat', 0xaf, [energy & 0xff, energy >> 8]),
    frame('cat', 0xbe, [1]),
    frame('cat', 0xa6, [0xaa, 0x55, 0x17, 0x38, 0x44, 0x5f, 0x5f, 0x5f, 0x44, 0x38, 0x2c]),
  ]
}

export function catEnd(): Uint8Array<ArrayBuffer>[] {
  return [
    frame('cat', 0xa6, [0xaa, 0x55, 0x17, 0, 0, 0, 0, 0, 0, 0, 0x17]),
    frame('cat', 0xbd, [8]),
    frame('cat', 0xa1, [FEED_DOTS & 0xff, FEED_DOTS >> 8]),
  ]
}
