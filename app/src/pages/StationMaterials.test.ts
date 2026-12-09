import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { Job } from '../proto/model'
import { attachMaterials } from '../data/live'
import { StationMaterials } from './StationMaterials'

const now = new Date('2026-12-09T03:00:00Z')
const job = (lines?: Job['materialLines']): Job => ({
  id: 'j1', no: 'TEST-MAT-1', customer: 'ลูกค้าจำลอง', product: 'เสื้อทดสอบ', productCode: 'tshirt', unit: 'ตัว', qty: 10,
  due: new Date('2026-12-31T10:00:00Z'), route: 'normal', phase: 'production', station: 'cut', status: 'queued', since: now,
  sampleRound: 1, materials: { admin: true, production: true, qc: true }, materialLines: lines,
})
const html = (j: Job) => renderToStaticMarkup(createElement(StationMaterials, { job: j, now }))

describe('สถานีเห็นของที่สั่ง', () => {
  it('ไม่มีรายการ = ไม่แสดงอะไร', () => {
    expect(html(job())).toBe('')
    expect(html(job([]))).toBe('')
  })
  it('บอกยอดที่ได้รับ ของที่ยังไม่มาพร้อมวันที่ (เลยกำหนดขึ้นก่อน) และของที่ได้รับแล้ว', () => {
    const out = html(job([
      { name: 'ผ้าคอตตอน 60 หลา', eta: null, checked: true },
      { name: 'ป้ายคอ', eta: new Date('2026-12-12T10:00:00Z'), checked: false },
      { name: 'ด้ายสีดำ', eta: new Date('2026-12-08T10:00:00Z'), checked: false },
    ]))
    expect(out).toContain('ของที่สั่ง · ได้รับแล้ว 1/3 รายการ')
    expect(out).toContain('ได้รับแล้ว: ผ้าคอตตอน 60 หลา')
    expect(out).toMatch(/ด้ายสีดำ.*เลยกำหนดรับ 8 ธ\.ค\. 17:00 น\..*ป้ายคอ.*คาดว่าได้รับ 12 ธ\.ค\. 17:00 น\./)
    expect(out).toContain('bg-danger-soft')
  })
  it('ยังไม่ใส่วันที่ = บอกให้รู้', () => {
    expect(html(job([{ name: 'กระดุม', eta: null, checked: false }]))).toContain('ยังไม่ใส่วันคาดว่าได้รับ')
  })
  it('งานที่ปล่อยเข้าไลน์แล้วได้รายการวัตถุดิบติดไปด้วย', () => {
    const [j] = attachMaterials([job()], [{ job_id: 'j1', name: 'ป้ายคอ', eta: '2026-12-12T10:00:00Z', checked_at: null }])
    expect(j.materialLines).toEqual([{ name: 'ป้ายคอ', eta: new Date('2026-12-12T10:00:00Z'), checked: false }])
  })
})
