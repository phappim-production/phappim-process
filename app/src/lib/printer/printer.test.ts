import { afterEach, describe, expect, it, vi } from 'vitest'
import { MY } from '../../i18n/my'
import { checkPrinter, pickPrinter, PRINT_ERRORS, printRows, type PrinterDevice } from './bluetooth'
import { crc8, FEED_DOTS, frame, packRows, ROW_BYTES } from './protocol'

const hex = (data: Uint8Array) => Array.from(data, b => b.toString(16).padStart(2, '0')).join(' ')
const flip = (b: number) => Number.parseInt(b.toString(2).padStart(8, '0').split('').reverse().join(''), 2)

type Kind = 'mxw' | 'cat' | 'luck'
interface Options { name?: string; mute?: boolean; status?: number[]; dropAfter?: number; pauseOnce?: boolean; refuse?: boolean; refuseOnce?: boolean }

class FakeCharacteristic extends EventTarget {
  value?: DataView
  onWrite: (data: Uint8Array, self: FakeCharacteristic) => void
  constructor(onWrite: FakeCharacteristic['onWrite'] = () => undefined) { super(); this.onWrite = onWrite }
  writeValueWithoutResponse(data: BufferSource) { this.onWrite(new Uint8Array(data as ArrayBuffer), this); return Promise.resolve() }
  startNotifications() { return Promise.resolve() }
  push(bytes: Uint8Array) { this.value = new DataView(bytes.slice().buffer); this.dispatchEvent(new Event('characteristicvaluechanged')) }
}

function fakePrinter(kind: Kind, { name = kind, mute = false, status, dropAfter, pauseOnce, refuse, refuseOnce }: Options = {}) {
  const image: number[] = []
  const commands: string[] = []
  const sizes: number[] = []
  let writes = 0
  let connected = false
  let paused = false
  let wroteWhilePaused = 0
  const notify = new FakeCharacteristic()
  const say = (bytes: Uint8Array) => { if (!mute) notify.push(bytes) }
  const seen = (data: Uint8Array) => {
    sizes.push(data.length)
    if (paused) wroteWhilePaused++
    if (dropAfter !== undefined && ++writes > dropAfter) { connected = false; throw new DOMException('GATT Server is disconnected', 'NetworkError') }
  }
  const control = new FakeCharacteristic(data => {
    seen(data)
    if (kind === 'mxw') {
      if (data[0] !== 0x22) return
      expect(data.at(-2)).toBe(crc8(data.slice(6, -2)))
      commands.push(data[2].toString(16))
      if (data[2] === 0xa1) say(frame('mxw', 0xa1, status ?? [0, 0, 0, 90, 20, 0, 0, 0]))
      if (data[2] === 0xa9) say(frame('mxw', 0xa9, [0]))
      if (data[2] === 0xad) say(frame('mxw', 0xaa, [0]))
      return
    }
    for (let i = 0; i < data.length;) {
      if (data[i] !== 0x51) return
      const length = data[i + 4]
      const payload = data.slice(i + 6, i + 6 + length)
      expect(data[i + 6 + length]).toBe(crc8(payload))
      commands.push(data[i + 2].toString(16))
      if (data[i + 2] === 0xa2) image.push(...payload)
      if (data[i + 2] === 0xa3) say(frame('cat', 0xa3, status ?? [0]))
      i += 8 + length
    }
    if (pauseOnce && image.length > 5000) { 
      pauseOnce = false
      paused = true
      say(frame('cat', 0xae, [0x10]))
      let wait = Promise.resolve()
      for (let i = 0; i < 30; i++) wait = wait.then(() => undefined)
      void wait.then(() => { paused = false; say(frame('cat', 0xae, [0])) })
    }
  })
  const raster = new FakeCharacteristic(data => { seen(data); image.push(...data) })
  const luckBytes: number[] = []
  const luck = new FakeCharacteristic(data => {
    seen(data)
    luckBytes.push(...data)
    if (hex(data) === '10 ff 40') say(Uint8Array.from(status ?? [0]))
    if (hex(data) === '10 ff f1 45') say(Uint8Array.of(0xaa))
  })
  const table: Record<number, Record<number, FakeCharacteristic | undefined>> = kind === 'luck'
    ? { 0xff00: { 0xff01: notify, 0xff02: luck } }
    : { 0xae30: { 0xae01: control, 0xae02: notify, ...(kind === 'mxw' ? { 0xae03: raster } : {}) } }
  const missing = () => Promise.reject(new DOMException('none', 'NotFoundError'))
  const gatt = {
    get connected() { return connected },
    connect() { if (refuseOnce) { refuseOnce = false; return Promise.reject(new DOMException('133', 'NetworkError')) } if (refuse) return Promise.reject(new DOMException('busy', 'NetworkError')); connected = true; return Promise.resolve(gatt) },
    disconnect() { connected = false },
    getPrimaryService: (id: number | string) => {
      const service = table[Number(id)] as (typeof table)[number] | undefined
      return service ? Promise.resolve({ getCharacteristic: (c: number) => { const found = service[c]; return found ? Promise.resolve(found) : missing() } }) : missing()
    },
  }
  const luckImage = () => {
    const at = luckBytes.findIndex((_, i) => luckBytes[i] === 0x1d && luckBytes[i + 1] === 0x76)
    const height = luckBytes[at + 6] | (luckBytes[at + 7] << 8)
    return luckBytes.slice(at + 8, at + 8 + height * ROW_BYTES).map(flip)
  }
  return { device: { name, gatt } satisfies PrinterDevice as PrinterDevice, image: () => kind === 'luck' ? luckImage() : image, commands, sizes, wroteWhilePaused: () => wroteWhilePaused, isConnected: () => connected }
}

const rows = Uint8Array.from({ length: ROW_BYTES * 560 }, (_, i) => (i * 7 + (i >> 5)) & 0xff)
const sleep = () => Promise.resolve()
const print = (p: ReturnType<typeof fakePrinter>) => printRows(p.device, rows, { darkness: 'normal', sleep })

describe('คำสั่งเครื่องพิมพ์พกพา', () => {
  it('ผลตรวจข้อมูล (crc) ตรงกับคำสั่งจริงที่บันทึกจากแอป', () => {
    expect(hex(frame('cat', 0xa4, [50]))).toBe('51 78 a4 00 01 00 32 9e ff')
    expect(hex(frame('cat', 0xa1, [48, 0]))).toBe('51 78 a1 00 02 00 30 00 f9 ff')
    expect(hex(frame('cat', 0xa6, [0xaa, 0x55, 0x17, 0x38, 0x44, 0x5f, 0x5f, 0x5f, 0x44, 0x38, 0x2c]))).toMatch(/a1 ff$/)
  })

  it('จุดดำเรียงจากซ้ายเป็นบิตต่ำก่อน', () => {
    const rgba = new Uint8ClampedArray(384 * 4).fill(255)
    for (const x of [0, 9, 383]) rgba.fill(0, x * 4, x * 4 + 3)
    const row = packRows(rgba, 1)
    expect([row[0], row[1], row[47]]).toEqual([1, 2, 128])
  })
})

describe('พิมพ์ตรงทางบลูทูธ', () => {
  for (const kind of ['mxw', 'cat', 'luck'] as const) {
    it(`${kind}: รูปถึงเครื่องครบทุกจุด ยืนยันว่าพิมพ์จบ แล้วปล่อยเครื่อง`, async () => {
      const p = fakePrinter(kind)
      await expect(print(p)).resolves.toEqual({ confirmed: true, family: kind })
      expect(p.image().slice(0, rows.length)).toEqual([...rows])
      if (kind === 'mxw') expect(p.image()).toHaveLength((560 + FEED_DOTS) * ROW_BYTES)
      expect(Math.max(...p.sizes)).toBeLessThanOrEqual(180)
      expect(p.isConnected()).toBe(false)
    })
  }

  it('ชื่อเครื่องไม่คุ้น ถามเครื่องก่อนว่าใช้คำสั่งแบบไหน', async () => {
    await expect(print(fakePrinter('cat', { name: 'Mini Printer' }))).resolves.toMatchObject({ family: 'cat' })
    await expect(print(fakePrinter('mxw', { name: 'Mini Printer' }))).resolves.toMatchObject({ family: 'mxw' })
  })

  it('เครื่องขอให้รอ แล้วส่งต่อได้ครบ', async () => {
    const p = fakePrinter('cat', { pauseOnce: true })
    await print(p)
    expect(p.wroteWhilePaused()).toBe(0)
    expect(p.image()).toEqual([...rows])
  })

  it('เครื่องไม่ตอบกลับ = พิมพ์ให้ แต่ไม่ยืนยัน', async () => {
    const p = fakePrinter('cat', { mute: true, name: 'GB02' })
    await expect(print(p)).resolves.toEqual({ confirmed: false, family: 'cat' })
    expect(p.image()).toEqual([...rows])
  })

  it.each([
    ['mxw', [0, 0, 0, 90, 20, 0, 1, 1], 'paper'], ['mxw', [0, 0, 0, 3, 20, 0, 1, 8], 'battery'],
    ['cat', [1], 'paper'], ['cat', [2], 'cover'], ['cat', [4], 'hot'], ['luck', [4], 'paper'],
  ] as const)('%s สถานะ %j แจ้ง %s ก่อนเสียกระดาษ', async (kind, status, code) => {
    const p = fakePrinter(kind, { status: [...status] })
    await expect(print(p)).rejects.toMatchObject({ code })
    expect(p.sizes.length).toBeLessThan(5)
    expect(p.isConnected()).toBe(false)
  })

  it.each(['mxw', 'cat', 'luck'] as const)('%s ตรวจเครื่องตอนเชื่อมต่อ ไม่เสียกระดาษ แล้วปล่อยเครื่อง', async kind => {
    const p = fakePrinter(kind)
    await expect(checkPrinter(p.device, sleep)).resolves.toBe(kind)
    expect(p.sizes.length).toBeLessThan(5)
    expect(p.isConnected()).toBe(false)
    await expect(checkPrinter(fakePrinter(kind, { status: kind === 'mxw' ? [0, 0, 0, 90, 20, 0, 1, 1] : [kind === 'luck' ? 4 : 1] }).device, sleep)).rejects.toMatchObject({ code: 'paper' })
  })

  it('ต่อครั้งแรกหลุดทันที ต่อซ้ำให้เอง', async () => {
    await expect(print(fakePrinter('cat', { refuseOnce: true }))).resolves.toMatchObject({ confirmed: true })
  })

  it('ต่อไม่ได้ หลุดกลางทาง และเครื่องที่ไม่รองรับ แจ้งคนละข้อความ', async () => {
    await expect(print(fakePrinter('cat', { refuse: true }))).rejects.toMatchObject({ code: 'connect' })
    for (const kind of ['mxw', 'cat', 'luck'] as const) await expect(print(fakePrinter(kind, { dropAfter: 40 }))).rejects.toMatchObject({ code: 'lost' })
    const other = fakePrinter('cat')
    const none = { name: 'หูฟัง', gatt: { ...other.device.gatt!, connected: true, connect: () => Promise.resolve(none.gatt), getPrimaryService: () => Promise.reject(new Error('none')) } }
    await expect(printRows(none as unknown as PrinterDevice, rows, { darkness: 'normal', sleep })).rejects.toMatchObject({ code: 'unsupported' })
  })
})

describe('เลือกเครื่องพิมพ์', () => {
  afterEach(() => vi.unstubAllGlobals())
  const stub = (requestDevice: (o: unknown) => Promise<unknown>) => vi.stubGlobal('navigator', { bluetooth: { requestDevice } })

  it('ครั้งแรกเห็นทุกเครื่อง · ครั้งต่อไปเห็นเฉพาะเครื่องเดิม', async () => {
    const asked: unknown[] = []
    stub(o => { asked.push(o); return Promise.resolve({ name: 'X6h' }) })
    await pickPrinter(null)
    await pickPrinter('X6h')
    expect(asked).toMatchObject([{ acceptAllDevices: true }, { filters: [{ name: 'X6h' }] }])
  })

  it.each([
    ['User cancelled the requestDevice() chooser.', 'NotFoundError', null],
    ['Bluetooth adapter not available.', 'NotFoundError', 'off'],
    ['User denied the browser permission to scan for Bluetooth devices.', 'NotFoundError', 'denied'],
  ])('%s', async (message, name, code) => {
    stub(() => Promise.reject(new DOMException(message, name)))
    if (code) await expect(pickPrinter(null)).rejects.toMatchObject({ code })
    else await expect(pickPrinter(null)).resolves.toBeNull()
  })
})

it('ข้อความผิดพลาดของเครื่องพิมพ์มีคำแปลพม่าครบ', () => {
  expect(Object.values(PRINT_ERRORS).filter(th => !(th in MY))).toEqual([])
})
