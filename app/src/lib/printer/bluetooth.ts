import { catEnd, catStart, catTrouble, DARKNESS, FEED_DOTS, frame, luckJob, mxwTrouble, parseReply, ROW_BYTES, type Darkness, type Family, type Reply, type Trouble } from './protocol'

interface Characteristic extends EventTarget {
  readonly value?: DataView
  writeValueWithoutResponse(data: BufferSource): Promise<void>
  startNotifications(): Promise<unknown>
}
interface Service { getCharacteristic(uuid: number): Promise<Characteristic> }
interface Server {
  readonly connected: boolean
  connect(): Promise<Server>
  disconnect(): void
  getPrimaryService(uuid: number | string): Promise<Service>
}
export interface PrinterDevice { readonly name?: string; readonly gatt?: Server }
interface Bluetooth {
  requestDevice(options: { acceptAllDevices: true; optionalServices: (number | string)[] } | { filters: { name: string }[]; optionalServices: (number | string)[] }): Promise<PrinterDevice>
}

export const PRINT_ERRORS = {
  off: 'เปิดบลูทูธของมือถือก่อน แล้วลองใหม่',
  denied: 'Chrome ยังไม่ได้รับอนุญาตให้ใช้บลูทูธ · อนุญาต "อุปกรณ์ใกล้เคียง" ให้ Chrome ในการตั้งค่ามือถือ แล้วลองใหม่',
  connect: 'ต่อเครื่องพิมพ์ไม่ได้ · เปิดเครื่องพิมพ์ ปิดแอป Fun Print แล้วลองใหม่',
  lost: 'เครื่องพิมพ์หลุดระหว่างพิมพ์ · เปิดเครื่องพิมพ์ วางไว้ใกล้มือถือ แล้วกดพิมพ์ใหม่',
  unsupported: 'เว็บยังสั่งพิมพ์เครื่อง {name} ไม่ได้ · ใช้ปุ่มส่งรูปแทน และแจ้งชื่อเครื่องนี้ให้ผู้ดูแลระบบ',
  paper: 'กระดาษหมดหรือใส่ไม่ตรง · ใส่กระดาษแล้วกดพิมพ์ใหม่',
  cover: 'ฝาเครื่องพิมพ์เปิดอยู่ · ปิดฝาแล้วกดพิมพ์ใหม่',
  hot: 'เครื่องพิมพ์ร้อนเกินไป · พักเครื่องสักครู่แล้วกดพิมพ์ใหม่',
  battery: 'แบตเครื่องพิมพ์ใกล้หมด · ชาร์จแล้วกดพิมพ์ใหม่',
  unknown: 'เครื่องพิมพ์ขัดข้อง · ปิดแล้วเปิดเครื่องใหม่ แล้วกดพิมพ์อีกครั้ง',
} as const satisfies Record<Trouble | 'off' | 'denied' | 'connect' | 'lost' | 'unsupported', string>

export type PrintErrorCode = keyof typeof PRINT_ERRORS

export class PrintError extends Error {
  readonly code: PrintErrorCode
  constructor(code: PrintErrorCode, cause?: unknown) {
    super(PRINT_ERRORS[code], { cause })
    this.code = code
  }
}

const SERVICES = { ae30: 0xae30, af30: 0xaf30, luck: 0xff00 } as const
const CAT_NAMES = /^(GB0|GT0|MX(?!W)|YT0|X[5-8]|BQ|LY|AI0|PD0)/i

const bluetooth = () => (navigator as Navigator & { bluetooth?: Bluetooth }).bluetooth
export const canPrintDirect = () => !!bluetooth()

export async function pickPrinter(knownName: string | null): Promise<PrinterDevice | null> {
  const api = bluetooth()
  if (!api) throw new PrintError('off')
  const optionalServices = Object.values(SERVICES)
  try {
    return await api.requestDevice(knownName ? { filters: [{ name: knownName }], optionalServices } : { acceptAllDevices: true, optionalServices })
  } catch (e) {
    const { name = '', message = '' } = e instanceof Error || e instanceof DOMException ? e : {}
    if (/permission/i.test(message) || name === 'SecurityError' || name === 'NotAllowedError') throw new PrintError('denied', e)
    if (/adapter|turned off|not available|globally disabled/i.test(message)) throw new PrintError('off', e)
    if (name === 'NotFoundError' || name === 'AbortError') return null
    throw new PrintError('connect', e)
  }
}

export type Sleep = (ms: number) => Promise<void>
const realSleep: Sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

// Android ต่อครั้งแรกหลุดทันทีเป็นบางครั้ง ต่อซ้ำแล้วติด
async function connect(gatt: Server, retry = true): Promise<Server> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('timeout')), 20_000) })
  try {
    return await Promise.race([gatt.connect(), late])
  } catch (e) {
    gatt.disconnect()
    if (retry && !(e instanceof Error && e.message === 'timeout')) return await connect(gatt, false)
    throw new PrintError('connect', e)
  } finally {
    clearTimeout(timer)
  }
}

const find = async <T>(get: () => Promise<T>): Promise<T | null> => { try { return await get() } catch { return null } }

export interface PrintOptions { darkness: Darkness; onProgress?: (ratio: number) => void; sleep?: Sleep }

export interface PrintResult { confirmed: boolean; family: Family }

// confirmed = เครื่องตอบกลับว่าพิมพ์จบ · บางเครื่องไม่ตอบ ต้องให้คนดูว่าสติกเกอร์ออก
export const printRows = (device: PrinterDevice, rows: Uint8Array<ArrayBuffer>, options: PrintOptions) => talk(device, rows, options)

export const checkPrinter = async (device: PrinterDevice, sleep?: Sleep): Promise<Family> => (await talk(device, null, { darkness: 'normal', ...(sleep ? { sleep } : {}) })).family

async function talk(device: PrinterDevice, rows: Uint8Array<ArrayBuffer> | null, { darkness, onProgress, sleep = realSleep }: PrintOptions): Promise<PrintResult> {
  if (!device.gatt) throw new PrintError('connect')
  const server = await connect(device.gatt)
  try {
    return await send(server, device.name ?? '', rows, darkness, onProgress ?? (() => undefined), sleep)
  } catch (e) {
    if (e instanceof PrintError) throw e
    throw new PrintError('lost', e)
  } finally {
    server.disconnect()
  }
}

async function send(server: Server, name: string, rows: Uint8Array<ArrayBuffer> | null, darkness: Darkness, onProgress: (ratio: number) => void, sleep: Sleep): Promise<PrintResult> {
  const replies: Reply[] = []
  let paused = false
  let raw: Uint8Array | null = null
  const listen = async (c: Characteristic) => {
    c.addEventListener('characteristicvaluechanged', () => {
      if (!c.value) return
      raw = new Uint8Array(c.value.buffer, c.value.byteOffset, c.value.byteLength).slice()
      const reply = parseReply(raw)
      if (!reply) return
      if (reply.family === 'cat' && reply.command === 0xae) { paused = reply.payload[0] !== 0; return }
      if (reply.family === 'cat' && reply.command === 0xa3) paused = (reply.payload[0] & 0x10) !== 0
      replies.push(reply)
    })
    await find(() => c.startNotifications())
  }
  const until = async (done: () => boolean, ms: number) => {
    for (let waited = 0; !done(); waited += 50) {
      if (!server.connected) throw new PrintError('lost')
      if (waited >= ms) return false
      await sleep(50)
    }
    return true
  }
  const reply = async (family: 'mxw' | 'cat', command: number, ms: number): Promise<Uint8Array | null> => {
    const at = () => replies.findIndex(r => r.family === family && r.command === command)
    return await until(() => at() >= 0, ms) ? replies.splice(at(), 1)[0].payload : null
  }
  const stream = async (to: Characteristic, chunks: Uint8Array<ArrayBuffer>[], pause: number) => {
    for (const [i, chunk] of chunks.entries()) {
      if (!await until(() => !paused, 20_000)) throw new PrintError('unknown')
      await to.writeValueWithoutResponse(chunk)
      await sleep(pause)
      if (i % 10 === 0) onProgress(i / chunks.length)
    }
    onProgress(1)
  }
  const stopOn = (trouble: Trouble | null) => { if (trouble) throw new PrintError(trouble) }

  const vendor = await find(() => server.getPrimaryService(SERVICES.ae30)) ?? await find(() => server.getPrimaryService(SERVICES.af30))
  const control = vendor && await find(() => vendor.getCharacteristic(0xae01))
  if (vendor && control) {
    const notify = await find(() => vendor.getCharacteristic(0xae02))
    const data = await find(() => vendor.getCharacteristic(0xae03))
    if (notify) await listen(notify)
    const ask = async (family: 'mxw' | 'cat') => {
      await control.writeValueWithoutResponse(family === 'mxw' ? frame('mxw', 0xa1, [0]) : frame('cat', 0xa3, [0]))
      return reply(family, family === 'mxw' ? 0xa1 : 0xa3, 2500)
    }

    const order: ('mxw' | 'cat')[] = !data ? ['cat'] : CAT_NAMES.test(name) ? ['cat', 'mxw'] : ['mxw', 'cat']
    let family: 'mxw' | 'cat' | null = null
    let status: Uint8Array | null = null
    for (const candidate of order) {
      status = await ask(candidate)
      if (status) { family = candidate; break }
    }
    family ??= data && /^MXW/i.test(name) ? 'mxw' : 'cat'

    if (family === 'mxw' && data) {
      stopOn(status && mxwTrouble(status))
      if (!rows) return { confirmed: false, family }
      const height = rows.length / ROW_BYTES + FEED_DOTS
      const page = new Uint8Array(height * ROW_BYTES)
      page.set(rows)
      await control.writeValueWithoutResponse(frame('mxw', 0xa2, [DARKNESS[darkness].mxw]))
      await sleep(50)
      await control.writeValueWithoutResponse(frame('mxw', 0xa9, [height & 0xff, height >> 8, ROW_BYTES, 0]))
      const accepted = await reply('mxw', 0xa9, 5000)
      if (accepted && accepted.length > 0 && accepted[0] !== 0) {
        const again = await ask('mxw')
        stopOn((again && mxwTrouble(again)) ?? 'unknown')
      }
      await stream(data, slices(page, ROW_BYTES), 15)
      await control.writeValueWithoutResponse(frame('mxw', 0xad, [0]))
      const confirmed = await reply('mxw', 0xaa, 25_000) !== null
      if (!confirmed) {
        const end = await ask('mxw')
        stopOn(end && mxwTrouble(end))
      }
      return { confirmed, family }
    }

    stopOn(status && status.length > 0 ? catTrouble(status[0]) : null)
    if (!rows) return { confirmed: false, family: 'cat' }
    const packets = [...catStart(darkness), ...slices(rows, ROW_BYTES).map(row => frame('cat', 0xa2, row)), ...catEnd()]
    await stream(control, group(packets, 180), 20)
    replies.length = 0
    await control.writeValueWithoutResponse(frame('cat', 0xa3, [0]))
    let end = await reply('cat', 0xa3, 20_000)
    for (let i = 0; end && end[0] & 0x80 && i < 40; i++) {
      await sleep(500)
      await control.writeValueWithoutResponse(frame('cat', 0xa3, [0]))
      end = await reply('cat', 0xa3, 2500)
    }
    stopOn(end && end.length > 0 ? catTrouble(end[0]) : null)
    // ตัดการเชื่อมต่อเร็วไป เครื่องทิ้งส่วนที่ยังพิมพ์ไม่หมด
    await sleep(end ? 1000 : 5000)
    return { confirmed: end !== null, family: 'cat' }
  }

  const luck = await find(() => server.getPrimaryService(SERVICES.luck))
  const write = luck && await find(() => luck.getCharacteristic(0xff02))
  if (!luck || !write) throw new PrintError('unsupported')
  const notify = await find(() => luck.getCharacteristic(0xff01))
  if (notify) await listen(notify)
  await write.writeValueWithoutResponse(Uint8Array.of(0x10, 0xff, 0x40))
  await until(() => raw !== null, 1500)
  const state = (raw as Uint8Array | null)?.[0] ?? 0
  stopOn(state & 4 ? 'paper' : state & 2 ? 'cover' : state & 0x50 ? 'hot' : null)
  if (!rows) return { confirmed: false, family: 'luck' }
  await write.writeValueWithoutResponse(Uint8Array.of(0x10, 0xff, 0xf1, 0x03))
  await sleep(50)
  await write.writeValueWithoutResponse(new Uint8Array(12))
  await sleep(50)
  await stream(write, slices(luckJob(rows, darkness), 180), 20)
  raw = null
  await write.writeValueWithoutResponse(Uint8Array.of(0x10, 0xff, 0xf1, 0x45))
  const confirmed = await until(() => raw !== null, 20_000)
  await sleep(1000)
  return { confirmed, family: 'luck' }
}

function slices(data: Uint8Array<ArrayBuffer>, size: number): Uint8Array<ArrayBuffer>[] {
  return Array.from({ length: Math.ceil(data.length / size) }, (_, i) => data.slice(i * size, (i + 1) * size))
}

function group(packets: Uint8Array<ArrayBuffer>[], max: number): Uint8Array<ArrayBuffer>[] {
  const out: number[][] = []
  for (const p of packets) {
    const last = out.at(-1)
    if (last && last.length + p.length <= max) last.push(...p)
    else out.push([...p])
  }
  return out.map(bytes => Uint8Array.from(bytes))
}
