import { expect, it } from 'vitest'
import { roleSummary } from './summary'
import type { Job } from './model'
import type { Machine } from './sewing'

const now = new Date(2026, 10, 17, 10)
const yesterday = new Date(2026, 10, 16, 10)
const job: Job = {
  id: 'j1', no: 'SC-1', customer: 'ลูกค้าทดสอบ', product: 'เสื้อยืด',
  unit: 'ตัว', qty: 80, due: now, since: yesterday,
  route: 'plain', phase: 'production', station: 'cut', status: 'queued',
  sampleRound: 1, materials: { admin: true, qc: true, production: true },
}

it('งานที่ทั้งพักและเลยกำหนดนับเป็นงานเดียว แต่บรรทัดรองนับทั้งพักงานและเลยกำหนด', () => {
  const jobs: Job[] = [
    { ...job, due: yesterday, status: 'hold' },
    { ...job, id: 'overdue', due: yesterday },
    { ...job, id: 'done', due: yesterday, phase: 'done', status: 'hold' },
  ]

  const urgent = roleSummary('factory', jobs, jobs, [], now).find(tile => tile.key === 'urgent')

  expect(urgent).toMatchObject({ value: 2, note: { th: 'พักงาน {hold} · เลยกำหนด {late}', vars: { hold: 1, late: 2 } } })
})

it('ผลรวม QC นับจำนวนชิ้นจากงานใน QC และไม่นับยอดของงานเสร็จ', () => {
  const jobs: Job[] = [
    { ...job, station: 'qc_pack', qty: 20 },
    { ...job, id: 'qc2', station: 'qc_pack', qty: 35 },
    { ...job, id: 'done', station: 'qc_pack', phase: 'done', doneAt: now },
  ]

  const tiles = roleSummary('qc', jobs, jobs, [], now)

  expect(tiles.find(tile => tile.key === 'qc')).toMatchObject({ value: 2, note: { th: '{n} ชิ้น', vars: { n: '55' } } })
  expect(tiles.find(tile => tile.key === 'done')?.value).toBe(1)
})

it('งานแก้ที่อยู่นอกขอบเขต QC ยังอยู่ในยอดงานแก้ แต่ตัดงานแก้ที่เสร็จแล้วออก', () => {
  const rework = { qty: 5, reason: 'แก้ขนาด' }
  const jobs: Job[] = [
    { ...job, rework },
    { ...job, id: 'done', phase: 'done', doneAt: yesterday, rework },
  ]

  const tiles = roleSummary('qc', [], jobs, [], now)

  expect(tiles.find(tile => tile.key === 'rework')?.value).toBe(1)
  expect(tiles.find(tile => tile.key === 'done')?.value).toBe(0)
})

it('ฝ่ายผลิตไม่มีตัวนับวัตถุดิบแล้ว (แอดมินเตรียมวัตถุดิบก่อนส่งงานเข้า) · มีตัวนับงานกำลังทำแทน', () => {
  const tiles = roleSummary('production', [job], [job], [], now)
  expect(tiles.find(tile => tile.key === 'materials')).toBeUndefined()
  expect(tiles.find(tile => tile.key === 'doing')).toBeDefined()
})

it('ตัวนับ QC รวมงานขึ้นตัวอย่างที่มาถึงสถานี QC + Packing', () => {
  const jobs: Job[] = [
    { ...job, station: 'qc_pack', qty: 20 },
    { ...job, id: 'sample', phase: 'sample', station: 'qc_pack', status: 'doing', qty: 1 },
  ]

  const tiles = roleSummary('qc', jobs, jobs, [], now)

  expect(tiles.find(tile => tile.key === 'qc')).toMatchObject({ value: 2, note: { th: '{n} ชิ้น', vars: { n: '21' } } })
  expect(tiles.find(tile => tile.key === 'qcDoing')?.value).toBe(1)
})

it('งานพักที่เลยกำหนดด้วย ไม่ทำให้บรรทัดรองขึ้นว่าเลยกำหนด 0', () => {
  const jobs: Job[] = [{ ...job, due: yesterday, status: 'hold' }]
  const urgent = roleSummary('staff', jobs, jobs, [], now).find(tile => tile.key === 'urgent')
  expect(urgent).toMatchObject({ value: 1, note: { vars: { hold: 1, late: 1 } } })
})

it('ฝ่ายผลิต: การ์ดจักรเสียบอกสถานะจริง ไม่ใช่คำอธิบายเมนู', () => {
  const ok: Machine = { id: '1', code: 'SN-001', type: 'single', status: 'ready' }
  const broken: Machine = { id: '2', code: 'SN-002', type: 'single', status: 'broken' }
  expect(roleSummary('production', [job], [job], [ok], now).find(t => t.key === 'broken')?.note).toBe('จักรใช้ได้ทุกตัว')
  expect(roleSummary('production', [job], [job], [ok, broken], now).find(t => t.key === 'broken')).toMatchObject({ value: 1, note: 'กดเพื่อดูกำหนดซ่อมเสร็จ' })
  expect(roleSummary('production', [job], [job], [], now).find(t => t.key === 'broken')?.note).toBeUndefined()
})
