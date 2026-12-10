import assert from 'node:assert/strict'
import { test } from 'node:test'
import { boot } from './confirmationHarness.mjs'

const SAMPLE_YES = 'ขึ้นตัวอย่าง (ลูกค้าจ่ายค่าตัวอย่าง)'
const SAMPLE_DEV = 'ขึ้นตัวอย่าง (งาน Develop · จบที่ตัวอย่าง ไม่ผลิตจริง)'

function handkerchief() {
  const b = boot()
  const s = b.api.state
  s.pickOpen = false
  s.product = 'scarf'
  Object.assign(s.h, {
    doc_no: 'SC690172', customer: 'บ. ลูกค้าทดสอบ', job_name: 'ผ้าเช็ดหน้า', issue_date: '2026-10-20', due_date: '2026-11-07', sample: SAMPLE_YES,
    contact: 'คุณทดสอบ', phone: '0800000000', delivery: 'จัดส่งตามที่อยู่', address: '99 ถนนทดสอบ',
  })
  Object.assign(b.api.scope('p'), {
    item: 'ผ้าเช็ดหน้า', fabric: 'อื่นๆ', fabric__other: 'ไหมสเปน', print_method: ['ดิจิทัลพริ้นท์'], sides: 'หน้าเดียว',
    sew_style: 'อื่นๆ', sew_style__other: 'ม้วนริม 0.2 ซม.', pack: 'อื่นๆ', pack__other: 'ถุงใส opp 1/1',
    items: [{ name: 'ลายโลโก้', w: '60', h: '60', qty: '300' }],
  })
  return b
}

test('สรุปส่งไลน์: ผ้าเช็ดหน้า ได้เลขที่ใบ ลูกค้า วันส่ง สเปก จำนวน และการขึ้นตัวอย่าง ตามแบบที่แอดมินใช้', () => {
  const lines = handkerchief().api.lineSummary().split('\n')
  assert.deepEqual(lines, [
    'SC690172 บ. ลูกค้าทดสอบ',
    'วันที่ส่งงาน 07/11/2569',
    'ผ้าเช็ดหน้า',
    '- ชนิดผ้า ไหมสเปน',
    '- ลายโลโก้ · ขนาด 60 × 60 ซม. · 300 ผืน',
    '- เทคนิค ดิจิทัลพริ้นท์',
    '- จำนวนหน้า หน้าเดียว',
    '- วิธีเย็บ เย็บตามมาตรฐานโรงงาน',
    '- รูปแบบการเย็บ ม้วนริม 0.2 ซม.',
    '- วิธีแพ็ค ถุงใส opp 1/1',
    '- จำนวนทั้งหมด 300 ผืน',
    '(มีขึ้นตัวอย่าง 1 ผืน ให้ลูกค้ายืนยันก่อนผลิตจริง)',
  ])
})

test('สรุปส่งไลน์: ไม่ใส่ผู้ติดต่อ เบอร์โทร ที่อยู่ลูกค้า (ส่งเข้ากลุ่มไลน์)', () => {
  const text = handkerchief().api.lineSummary()
  for (const x of ['คุณทดสอบ', '0800000000', '99 ถนนทดสอบ', 'จัดส่งตามที่อยู่']) assert.ok(!text.includes(x), x)
})

test('สรุปส่งไลน์: เสื้อแยกจำนวนตามสี/ไซซ์ ตำแหน่งพิมพ์ เผื่อเสีย · ไม่ขึ้นตัวอย่าง = ไม่มีบรรทัดตัวอย่าง', () => {
  const b = boot()
  const s = b.api.state
  s.pickOpen = false
  s.product = 'tshirt'
  Object.assign(s.h, { doc_no: 'SC-T1', customer: 'ลูกค้า', job_name: 'เสื้อทีม', due_date: '2026-12-10', sample: 'ไม่ขึ้นตัวอย่าง' })
  Object.assign(b.api.scope('p'), {
    size_sets: ['ไซซ์ผู้ใหญ่'], sizes: [{ label: 'ขาว', q: { M: '10', L: '5' } }, { label: 'ดำ', q: { M: '3' } }], spare: '2',
    print_method: ['DTF (ฟิล์มรีดร้อน)'], placements: { 'หน้าอกซ้าย': { on: true, size: '10x10' }, 'กลางหลัง': { on: false, size: '30' } },
  })
  const lines = b.api.lineSummary().split('\n')
  assert.equal(lines[2], 'เสื้อยืด · เสื้อทีม')
  assert.ok(lines.includes('- ขาว: M 10, L 5 (รวม 15)'))
  assert.ok(lines.includes('- ดำ: M 3'))
  assert.ok(lines.includes('- หน้าอกซ้าย: DTF (ฟิล์มรีดร้อน) 10x10 ซม.'))
  assert.ok(!lines.some(l => l.includes('กลางหลัง')))
  assert.ok(!lines.some(l => l.includes('ชุดไซซ์')))
  assert.equal(lines.at(-1), '- จำนวนทั้งหมด 18 ตัว (+ เผื่อเสีย 2 ตัว)')
})

test('สรุปส่งไลน์: ใบแก้บอกครั้งที่แก้ · งาน Develop บอกว่าไม่ผลิตจริงพร้อมวันส่งตัวอย่าง', () => {
  const b = handkerchief()
  Object.assign(b.api.state.h, { rev: '2', sample: SAMPLE_DEV, sample_date: '2026-11-01' })
  const lines = b.api.lineSummary().split('\n')
  assert.equal(lines[0], 'SC690172 บ. ลูกค้าทดสอบ (แก้ไขครั้งที่ 2)')
  assert.equal(lines.at(-1), '(งาน Develop · ทำตัวอย่าง 1 ผืน ให้ลูกค้ายืนยัน ไม่ผลิตจริง · ส่งตัวอย่าง 01/11/2569)')
})

test('สรุปส่งไลน์: ข้อความหลายบรรทัดในช่องหมายเหตุรวมเป็นบรรทัดเดียว', () => {
  const b = handkerchief()
  b.api.scope('p').notes = 'ระวังสี\nเทียบกับตัวอย่างเดิม'
  assert.ok(b.api.lineSummary().split('\n').includes('- หมายเหตุถึงฝ่ายผลิต ระวังสี เทียบกับตัวอย่างเดิม'))
})

test('สรุปส่งไลน์: หน้าระบบเปิดใบมาพร้อม line = เปิดกล่องสรุปให้ทันที · ไม่ส่ง line = ไม่เปิด', () => {
  for (const line of [true, false]) {
    const data = handkerchief().api.state
    const store = new Map([['pp142.confirmation.inbox', JSON.stringify({ h: data.h, product: data.product, p: data.p, view: true, ...(line ? { line: true } : {}) })]])
    const b = boot('', { store })
    b.api.takeInbox()
    const box = b.document.querySelector('#lineBox')
    assert.equal(box.hidden === false, line)
    if (line) assert.match(b.document.querySelector('#lineText').value, /^SC690172 /)
  }
})

test('สรุปส่งไลน์: ทุกสินค้าในฟอร์มสร้างสรุปได้ ไม่พัง และมีบรรทัดจำนวนทั้งหมด', () => {
  const b = boot()
  const keys = Object.keys(b.api.PRODUCTS)
  assert.ok(keys.length >= 38)
  for (const key of keys) {
    const s = b.api.state
    s.pickOpen = false
    s.product = key
    Object.assign(s.h, { doc_no: 'SC-ALL', customer: 'ลูกค้า', due_date: '2026-12-10' })
    const text = b.api.lineSummary()
    assert.match(text, /^SC-ALL ลูกค้า\nวันที่ส่งงาน 10\/12\/2569\n/, key)
    assert.match(text, /- จำนวนทั้งหมด \d+ \S+/, key)
    assert.ok(!text.includes('undefined') && !text.includes('[object'), key)
  }
})

function laserCut(items) {
  const b = boot()
  const s = b.api.state
  s.pickOpen = false
  s.product = 'service'
  Object.assign(s.h, { doc_no: 'SC-LASER-1', customer: 'ร้านตัดเลเซอร์', job_name: 'ตัดผ้า', issue_date: '2026-12-01', due_date: '2026-12-10', sample: 'ไม่ขึ้นตัวอย่าง' })
  Object.assign(b.api.scope('p'), { services: ['ตัดผ้าเลเซอร์'], material: 'ผ้าไมโครเรียบ', items })
  return b
}

test('งานบริการตัดผ้าเลเซอร์: ตารางขนาดมีช่อง Ø เส้นผ่าศูนย์กลาง สำหรับชิ้นทรงกลม', () => {
  const { api } = laserCut([])
  const items = api.allFields().find(f => f.id === 'items')
  assert.deepEqual(items.cols.map(c => c.c), ['name', 'w', 'h', 'd', 'img', 'qty'])
  assert.equal(items.cols.find(c => c.c === 'd').len, true)
})

test('สรุปส่งไลน์: ชิ้นทรงกลมบอก Ø เส้นผ่าศูนย์กลาง · ชิ้นสี่เหลี่ยมยังเป็น กว้าง × สูง', () => {
  const lines = laserCut([
    { name: 'วงกลมโลโก้', d: '20', qty: '100' },
    { name: 'ป้ายสี่เหลี่ยม', w: '10', h: '15', qty: '50' },
  ]).api.lineSummary().split('\n')
  assert.ok(lines.includes('- วงกลมโลโก้ · ขนาด Ø 20 ซม. · 100 ชิ้น'), lines.join('\n'))
  assert.ok(lines.includes('- ป้ายสี่เหลี่ยม · ขนาด 10 × 15 ซม. · 50 ชิ้น'), lines.join('\n'))
})

test('PDF: คอลัมน์ Ø ขึ้นเมื่อมีชิ้นทรงกลม · ไม่มีชิ้นทรงกลม = ไม่พิมพ์คอลัมน์นี้', () => {
  const round = laserCut([{ name: 'วงกลม', d: '20', qty: '100' }])
  round.api.renderDoc()
  const html = round.els.get('#doc').innerHTML
  assert.ok(html.includes('Ø เส้นผ่าศูนย์กลาง (ซม.)'), 'มีหัวคอลัมน์ Ø')
  assert.ok(html.includes('>20<'), 'พิมพ์ค่า 20')
  const square = laserCut([{ name: 'สี่เหลี่ยม', w: '10', h: '15', qty: '50' }])
  square.api.renderDoc()
  assert.equal(square.els.get('#doc').innerHTML.includes('Ø เส้นผ่าศูนย์กลาง'), false)
})

test('ตรวจช่อง: ชิ้นทรงกลมใส่ Ø อย่างเดียวผ่าน · สี่เหลี่ยมใส่ กว้าง × สูง ผ่าน · ใส่ทั้งคู่ / ใส่ไม่ครบ ไม่ผ่าน', () => {
  const issue = items => {
    const { api } = laserCut(items)
    return api.fieldIssue(api.allFields().find(f => f.id === 'items'), api.scope('p'))
  }
  assert.deepEqual(issue([{ name: 'วงกลม', d: '20', qty: '5' }]), { bad: false, why: '' })
  assert.deepEqual(issue([{ name: 'สี่เหลี่ยม', w: '10', h: '15', qty: '5' }]), { bad: false, why: '' })
  assert.deepEqual(issue([{ name: 'วงกลม', d: '20', qty: '5' }, { name: 'สี่เหลี่ยม', w: '10', h: '15', qty: '5' }]), { bad: false, why: '' })
  assert.match(issue([{ name: 'ก', d: '20', qty: '5' }, { name: 'ข', w: '10', h: '15', d: '15', qty: '5' }]).why, /แถวที่ 2 ใส่ทั้ง กว้าง × สูง และ Ø/)
  assert.equal(issue([{ name: 'ก', w: '10', qty: '5' }]).bad, true)
  assert.equal(issue([{ name: 'ก', d: '0', qty: '5' }]).bad, true)
  assert.equal(issue([{ name: 'ก', d: '20' }]).bad, true)
})

test('ตารางขนาดของสินค้าอื่น (ไม่มีช่อง Ø) ยังต้องใส่ กว้าง × สูง ครบเหมือนเดิม', () => {
  const b = handkerchief()
  const f = b.api.allFields().find(x => x.id === 'items')
  assert.equal(f.cols.some(c => c.diam), false)
  assert.equal(b.api.fieldIssue(f, b.api.scope('p')).bad, false)
  b.api.scope('p').items = [{ name: 'ลาย', w: '60', qty: '300' }]
  assert.equal(b.api.fieldIssue(f, b.api.scope('p')).bad, true)
})

test('ชิ้นทรงกลมที่กรอก กว้าง / สูง เป็น 0 ไว้: ไม่เตือน · PDF และสรุปส่งไลน์ไม่พิมพ์ 0 × 0', () => {
  const b = laserCut([{ name: 'ตัดเลเซอร์/วงกลม', w: '0', h: '0', d: '2.35', qty: '3000' }])
  const f = b.api.allFields().find(x => x.id === 'items')
  assert.deepEqual(b.api.fieldIssue(f, b.api.scope('p')), { bad: false, why: '' })
  const line = b.api.lineSummary().split('\n')
  assert.ok(line.includes('- ตัดเลเซอร์/วงกลม · ขนาด Ø 2.35 ซม. · 3000 ชิ้น'), line.join('\n'))
  b.api.renderDoc()
  const html = b.els.get('#doc').innerHTML
  assert.equal(html.includes('กว้าง (ซม.)'), false, 'คอลัมน์กว้างที่มีแต่ 0 ไม่พิมพ์')
  assert.ok(html.includes('Ø เส้นผ่าศูนย์กลาง (ซม.)'))
})

test('ใบงานบริการ: รายละเอียดการทำงาน พิมพ์ในฉบับลูกค้า และฉบับโรงงาน', () => {
  const b = laserCut([{ name: 'วงกลม', d: '2.35', qty: '3000' }])
  b.api.scope('p').work_detail = 'หลังตัดขนาดจะอยู่ที่ 2.3 ซม.'
  b.api.renderDoc()
  assert.ok(b.els.get('#doc').innerHTML.includes('หลังตัดขนาดจะอยู่ที่ 2.3 ซม.'), 'ฉบับลูกค้า')
  b.api.setViewOnly(true)
  b.api.renderDoc()
  assert.ok(b.els.get('#doc').innerHTML.includes('หลังตัดขนาดจะอยู่ที่ 2.3 ซม.'), 'ฉบับโรงงาน')
})
