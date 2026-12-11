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
