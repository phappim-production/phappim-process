import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import type { PurchaseOrder } from '../../data/purchase'
import { PoSheet } from './PoSheet'

const po: PurchaseOrder = {
  id: 1, docNo: 'PO-2612-001', jobId: 'j1', status: 'ordered', supplier: 'ร้านผ้าจำลอง', note: null, issuedBy: null, issuedAt: '2026-12-14T03:00:00Z',
  orderedBy: null, orderedAt: null, eta: '2026-12-20T03:00:00Z', cancelledAt: null, cancelReason: null,
  job: { id: 'j1', no: 'SC889101', customer: 'ลูกค้าลับเฉพาะ', jobName: 'เสื้อทีม', product: 'tshirt', due: '2026-12-30', phase: 'production' },
  lines: [{ id: 1, seq: 1, materialId: 10, name: 'ผ้าคอตตอน', qty: 60, unit: 'หลา', note: null, receivedAt: null, gone: false, eta: null, price: 4500 }],
}

it('ใบจัดซื้อที่พิมพ์มีแค่เลข SC ไม่มีชื่อลูกค้า ราคา และวันของถึง', () => {
  const html = renderToStaticMarkup(createElement(PoSheet, { po, product: 'เสื้อยืด', names: new Map() }))
  expect(html).toContain('SC889101')
  expect(html).not.toContain('ลูกค้าลับเฉพาะ')
  expect(html).not.toContain('4,500')
  expect(html).not.toContain('4500')
  expect(html).not.toContain('ของถึง')
  expect(html).not.toContain('20 ธ.ค.')
})

it('หัวใบจัดซื้อมีโลโก้บริษัท', () => {
  const html = renderToStaticMarkup(createElement(PoSheet, { po, product: 'เสื้อยืด', names: new Map() }))
  expect(html).toContain('src="/logo.webp"')
})
