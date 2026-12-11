import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { boot } from './confirmationHarness.mjs'

const manifest = JSON.parse(readFileSync(new URL('../../tools/option-images/manifest.json', import.meta.url), 'utf8'))
const { api } = boot()

function radioOptions(node, found = new Set(), seen = new Set()) {
  if (!node || typeof node !== 'object' || seen.has(node)) return found
  seen.add(node)
  if (node.type === 'radio' && Array.isArray(node.options)) node.options.forEach(o => found.add(o))
  Object.values(node).forEach(v => radioOptions(v, found, seen))
  return found
}

test('รูปตัวเลือก: ทุกชื่อใน manifest เป็นตัวเลือกที่มีจริงในฟอร์ม (เปลี่ยนชื่อตัวเลือกแล้วรูปไม่หายเงียบ)', () => {
  const options = radioOptions(api.PRODUCTS)
  const stale = manifest.flatMap(m => m.opts).filter(o => !options.has(o))
  assert.deepEqual(stale, [])
})

test('รูปตัวเลือก: ทุกตัวเลือกใน manifest ได้รูป webp ที่ฝังในฟอร์มแล้ว (ลืมรัน embed.py = ไม่ผ่าน)', () => {
  for (const { id, opts } of manifest)
    for (const o of opts) assert.match(api.optImg(o), /^data:image\/webp;base64,.{500,}/, `${id}: ${o}`)
})

test('รูปตัวเลือก: รูปเดิมของการเก็บขอบยังอยู่ และตัวเลือกที่ไม่มีรูปไม่แสดงรูป', () => {
  assert.match(api.optImg('พับริมเย็บ'), /^data:image\/webp/)
  assert.equal(api.optImg('ไม่มี'), '')
  assert.equal(api.optImg('toString'), '')
})

test('รูปตัวเลือก: ช่องตัวเลือกที่มีรูปแสดงรูปเล็กข้างตัวเลือก', () => {
  const html = api.fieldHTML({ id: 'collar', type: 'radio', label: 'ปก', options: ['ไม่มีปก', 'ปกจีน'] }, 's1', {})
  assert.equal((html.match(/class="optimg"/g) ?? []).length, 1)
})

function poloDoc(copy, { mockup = false } = {}) {
  const b = boot()
  const s = b.api.state
  s.pickOpen = false
  s.product = 'polo'
  Object.assign(s.h, { doc_no: 'SC-P1', customer: 'ลูกค้า', issue_date: '2026-11-24', due_date: '2026-12-10' })
  Object.assign(b.api.scope('p'), { collar: 'ปกจีน', placket: 'แต่งสีสาบ' })
  if (mockup) s.imgs = [{ src: 'data:image/png;base64,iVBORw0KGgo=', w: 400, h: 300 }]
  b.api.setCopy(copy)
  b.api.renderDoc()
  return b.els.get('#doc').innerHTML
}
const mockSection = doc => doc.match(/<section class="fd-mock">[\s\S]*?<\/section>/)?.[0] ?? ''

test('รูปตัวเลือก: ฉบับโรงงานรวมรูปไว้ในกรอบม็อคอัพ ต่อจากภาพม็อคอัพ · แถวข้อมูลเป็นตัวหนังสืออย่างเดียว', () => {
  const doc = poloDoc('fac', { mockup: true })
  const box = mockSection(doc)
  assert.match(box, /<h3>ภาพม็อคอัพ \(Mock up\)<\/h3><div class="d-imgs">[\s\S]*<div class="d-opts">/)
  assert.equal((box.match(/<figure><img src="data:image\/webp/g) ?? []).length, 2)
  assert.match(box, /ชนิดปก<b>ปกจีน<\/b>/)
  assert.match(box, /สาบเสื้อ<b>แต่งสีสาบ<\/b>/)
  assert.match(doc, /<span>ชนิดปก<\/span><b>ปกจีน<\/b>/)
  assert.doesNotMatch(doc, /class="optimg"/)
})

test('รูปตัวเลือก: ฉบับโรงงานที่ยังไม่มีภาพม็อคอัพ ยังมีกรอบรูปอ้างอิงตัวเลือก', () => {
  const box = mockSection(poloDoc('fac'))
  assert.match(box, /<h3>รูปอ้างอิงตัวเลือก<\/h3>/)
  assert.match(box, /ชนิดปก<b>ปกจีน<\/b>/)
})

test('รูปตัวเลือก: ฉบับลูกค้าไม่มีรูปตัวเลือก ทั้งมีและไม่มีภาพม็อคอัพ', () => {
  for (const mockup of [false, true]) {
    const doc = poloDoc('cust', { mockup })
    assert.doesNotMatch(doc, /d-opts|class="optimg"/)
    assert.equal(doc.includes(api.optImg('ปกจีน')), false)
  }
})
