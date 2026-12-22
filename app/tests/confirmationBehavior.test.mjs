import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { boot } from './confirmationHarness.mjs'

const OUTBOX = 'pp142.confirmation.outbox'
const SAMPLE_YES = 'ขึ้นตัวอย่าง (ลูกค้าจ่ายค่าตัวอย่าง)'
const sent = store => JSON.parse(store.get(OUTBOX))

// สำเนารูปเข้าระบบเตรียมไว้ก่อนกดบันทึก (กดแล้วต้องเปิดแท็บระบบทันที)
async function ready(api) {
  api.prepSysCopies()
  for (let i = 0; i < 5; i++) await new Promise(r => setImmediate(r))
}

function filled(product = 'tshirt') {
  const b = boot()
  const s = b.api.state
  s.pickOpen = false
  s.product = product
  Object.assign(s.h, { doc_no: 'SC-T1', customer: 'ลูกค้า', issue_date: '2026-11-24', due_date: '2026-12-10' })
  return { ...b, s, v: b.api.scope('p') }
}

test('ฟอร์มใบยืนยัน: ขนาดสำเร็จที่กรอกเอง (ตารางขนาดเสื้อ) ส่งเข้าระบบครบ ไม่ถูกตัดเพราะช่อง id เดียวกันของกางเกงถูกซ่อน', () => {
  const { api, store, v } = filled()
  v.size_sets = ['ไซซ์ผู้ใหญ่']
  v.sizes = [{ label: 'ขาว', q: { M: '10' } }]
  v.size_chart = 'กำหนดขนาดเอง (ตามตารางด้านล่าง)'
  v.measure_rows = [{ size: 'M', chest: '40' }]
  api.saveToSystem()
  assert.deepEqual(sent(store).p.tshirt.measure_rows, [{ size: 'M', chest: '40' }])
})

test('ฟอร์มใบยืนยัน: เอาติ๊กชุดไซซ์ออกแล้ว จำนวนของชุดนั้นไม่ถูกส่ง (ไม่โผล่เป็นแบบในระบบ)', () => {
  const { api, store, v } = filled()
  v.size_sets = ['ไซซ์ผู้ใหญ่', 'ไซซ์เด็ก']
  v.sizes = [{ label: 'ขาว', q: { M: '10', 'เด็ก S': '5' } }]
  v.size_sets = ['ไซซ์ผู้ใหญ่']
  api.saveToSystem()
  const out = sent(store)
  assert.deepEqual(out.p.tshirt.sizes[0].q, { M: '10' })
  assert.equal(out.summary.qty, 10)
})

test('ฟอร์มใบยืนยัน: จำนวนติดลบ บันทึกเข้าระบบไม่ได้ · บอกให้แก้', () => {
  const { api, store, g, v } = filled()
  v.size_sets = ['ไซซ์ผู้ใหญ่']
  v.sizes = [{ label: 'a', q: { M: '10', L: '-3' } }]
  api.saveToSystem()
  assert.equal(store.has(OUTBOX), false)
  assert.match(g.alerts.at(-1), /ต้องแก้ 1 รายการก่อนบันทึกเข้าระบบ/)
})

test('ฟอร์มใบยืนยัน: เปลี่ยนเป็นไม่ขึ้นตัวอย่าง วันนัดส่งตัวอย่างที่ซ่อนอยู่ไม่บล็อก ไม่พิมพ์ ไม่ส่ง', () => {
  const { api, store, els, s, v } = filled()
  Object.assign(s.h, { sample: SAMPLE_YES, sample_date: '2026-12-20' })
  s.h.sample = 'ไม่ขึ้นตัวอย่าง'
  assert.deepEqual(api.validate().filter(m => m.hard).map(m => m.id), [])
  s.h.sample_date = '2026-12-05'
  api.renderDoc()
  assert.equal(els.get('#doc').innerHTML.includes('วันนัดส่งตัวอย่าง'), false)
  v.size_sets = ['ไซซ์ผู้ใหญ่']
  v.sizes = [{ label: 'a', q: { M: '1' } }]
  api.saveToSystem()
  assert.equal('sample_date' in sent(store).h, false)
})

test('ฟอร์มใบยืนยัน: เปลี่ยนเป็นไม่มีลาย ข้อความรายตัวที่กรอกไว้ไม่พิมพ์และไม่ส่ง', () => {
  const { api, store, els, v } = filled()
  v.print_method = ['DTF (ฟิล์มรีดร้อน)']
  v.personal = ['ชื่อรายตัว']
  v.personal_pos = 'หลัง 10 ซม.'
  v.print_method = ['ไม่มีลาย']
  api.renderDoc()
  assert.equal(els.get('#doc').innerHTML.includes('หลัง 10 ซม.'), false)
  v.size_sets = ['ไซซ์ผู้ใหญ่']
  v.sizes = [{ label: 'a', q: { M: '1' } }]
  api.saveToSystem()
  assert.equal(sent(store).p.tshirt.personal_pos, undefined)
})

test('ฟอร์มใบยืนยัน: จุดกำกับบนม็อคอัพอ้างช่องที่ถูกซ่อนไม่ได้ · "อื่นๆ" แสดงข้อความที่พิมพ์', () => {
  const { api, v } = filled()
  v.print_method = ['DTF (ฟิล์มรีดร้อน)']
  v.placements = { 'หน้าอกซ้าย': { on: true, size: '8x8' } }
  v.print_method = ['ซับลิเมชั่น พิมพ์ทั้งตัว (All-over)']
  v.fabric = 'อื่นๆ'
  v.fabric__other = 'ผ้าไมโครพีช'
  const refs = api.coRefs()
  assert.equal(refs.some(r => r.ref.startsWith('placement:')), false)
  assert.equal(refs.find(r => r.ref === 'field:fabric')?.val, 'อื่นๆ: ผ้าไมโครพีช')
})

test('ฟอร์มใบยืนยัน: ส่งเข้าระบบเฉพาะสินค้าที่เลือก ไม่พาข้อมูลสินค้าอื่นที่เคยกรอกในฟอร์มไปด้วย', () => {
  const { api, store, s, v } = filled()
  s.p.polo = { collar: 'ปกจีน' }
  v.size_sets = ['ไซซ์ผู้ใหญ่']
  v.sizes = [{ label: 'a', q: { M: '1' } }]
  api.saveToSystem()
  assert.deepEqual(Object.keys(sent(store).p), ['tshirt'])
})

test('ฟอร์มใบยืนยัน: บันทึกไฟล์ใบแก้แล้วเปิดใหม่ ยังเป็นโหมดแก้ใบ (ไม่กลายเป็นใบใหม่ที่ระบบปฏิเสธ)', () => {
  const { api } = boot()
  api.loadData({ h: { doc_no: 'SC-R1', customer: 'x', rev: '' }, p: { tshirt: {} }, product: 'tshirt', from_job: true }, 'x')
  assert.equal(api.revising(), true)
  const file = JSON.parse(JSON.stringify({ app: 'phappim-confirm', v: 1, ...api.state }))
  const again = boot()
  again.api.loadData(file, 'file')
  assert.equal(again.api.revising(), true)
})

test('ฟอร์มใบยืนยัน: คำอธิบายใต้ตัวเลือกทุกคำตรงกับตัวเลือกที่มีจริง (พิมพ์ผิด = คำอธิบายไม่ขึ้น)', () => {
  const { api } = boot()
  const html = readFileSync(new URL('../../production-confirmation.html', import.meta.url), 'utf8')
  const block = html.slice(html.indexOf('const OPT_DESC = {'), html.indexOf('};', html.indexOf('const OPT_DESC = {')))
  const keys = [...block.matchAll(/^\s+'([^']+)':/gm)].map(m => m[1])
  assert.ok(keys.length > 30)
  const options = new Set(Object.values(api.PRODUCTS).flatMap(p => p.sections.flatMap(s => s.fields.flatMap(f => [...(f.options || []), ...(f.cols || []).flatMap(c => c.options || [])]))))
  assert.deepEqual(keys.filter(k => !options.has(k)), [])
})

test('ฟอร์มใบยืนยัน: ตัวเลือก "ลูกค้าส่งผ้ามาเอง" ไม่อยู่ในสินค้าที่ไม่ใช่ผ้า (โล่ ของพรีเมียม กระเป๋าสาน)', () => {
  const { api } = boot()
  for (const code of ['plaque', 'premium', 'kajood']) {
    const methods = api.PRODUCTS[code].sections.flatMap(s => s.fields).find(f => f.id === 'print_method').options
    assert.equal(methods.some(m => m.startsWith('ลูกค้าส่งผ้ามาเอง')), false, code)
  }
})

test('ฟอร์มใบยืนยัน: ใบเก่าที่ใช้ชื่อตัวเลือกเดิม (แขนจั๊ม (Raglan) · ม้วนริม มม.) เปิดแล้วเป็นชื่อใหม่ ไม่ต้องเลือกใหม่', () => {
  const { api } = boot()
  api.loadData({ h: { doc_no: 'SC-OLD', customer: 'x' }, product: 'tshirt', p: { tshirt: { sleeve: 'แขนจั๊ม (Raglan)' }, scarf: { sew_style: 'ม้วนริม 0.3 มม.', fit: ['แขนจั๊ม (Raglan)'] } } }, 'x')
  assert.equal(api.state.p.tshirt.sleeve, 'แขนแร็กแลน (Raglan)')
  assert.equal(api.state.p.scarf.sew_style, 'ม้วนริม 0.3 ซม.')
  assert.deepEqual(api.state.p.scarf.fit, ['แขนแร็กแลน (Raglan)'])
  const sleeve = api.PRODUCTS.tshirt.sections.flatMap(s => s.fields).find(f => f.id === 'sleeve').options
  assert.ok(sleeve.includes('แขนแร็กแลน (Raglan)') && !sleeve.includes('แขนจั๊ม (Raglan)'))
})

test('ฟอร์มใบยืนยัน: ทรงมีแค่ ทรงยูนิเซ็กส์ / ทรงเข้ารูป (หญิง) · ใบเก่าที่เลือกทรงตรง (ชาย/ยูนิเซ็กส์) เปิดแล้วเป็นทรงยูนิเซ็กส์', () => {
  const { api } = boot()
  const fits = Object.entries(api.PRODUCTS).map(([code, p]) => [code, p.sections.flatMap(s => s.fields).find(f => f.id === 'fit')]).filter(([, f]) => f)
  assert.ok(fits.length >= 3)
  for (const [code, f] of fits) assert.deepEqual(f.options, ['ทรงยูนิเซ็กส์', 'ทรงเข้ารูป (หญิง)'], code)
  api.loadData({ h: { doc_no: 'SC-FIT', customer: 'x' }, product: 'tshirt', p: { tshirt: { fit: ['ทรงตรง (ชาย/ยูนิเซ็กส์)', 'ทรงเข้ารูป (หญิง)'] } } }, 'x')
  assert.deepEqual(api.state.p.tshirt.fit, ['ทรงยูนิเซ็กส์', 'ทรงเข้ารูป (หญิง)'])
})

test('ฟอร์มใบยืนยัน: เสื้อทุกแบบที่มีตัวเลือกคอ ใส่ปกได้ทุกคอ (คอกลม / คอวี มีปกได้) · ตั้งต้นไม่มีปก · ไม่มีปกไม่พิมพ์ลง PDF', () => {
  const collarOf = (api, product) => api.PRODUCTS[product].sections.flatMap(s => s.fields).find(f => f.id === 'collar')
  for (const [product, key, round] of [['tshirt', 'neck', 'คอวี'], ['sport', 'neck', 'คอกลม'], ['jersey', 'neck', 'คอกลม'], ['running', 'neck', 'คอวี'],
    ['worker', 'cut', 'คอกลม'], ['pe', 'cut', 'คอวี'], ['student', 'cut', 'เสื้อยืดคอกลม'], ['mourning', 'cut', 'เสื้อยืดคอวี']]) {
    const { api, v } = filled(product)
    const collar = collarOf(api, product)
    assert.deepEqual(collar?.options, ['ไม่มีปก', 'ปกสำเร็จ', 'ปกพิมพ์', 'ปกจีน'], product)
    assert.equal(collar.def, 'ไม่มีปก', product)
    v[key] = round
    assert.equal(api.visible(collar, v), true, `${product}: ${round}`)
    v.collar = 'ไม่มีปก'
    assert.equal(api.validate().some(m => m.id === 'fld_p_collar'), false, `${product}: ไม่มีปก กับคอที่ไม่ใช่คอปก ไม่เตือน`)
  }
  const polo = filled('polo').api.PRODUCTS.polo.sections.flatMap(s => s.fields).find(f => f.id === 'collar')
  assert.deepEqual(polo.options, ['ปกสำเร็จ', 'ปกพิมพ์', 'ปกจีน'])

  const { api, els, v } = filled('tshirt')
  api.setViewOnly(true)
  Object.assign(v, { neck: 'คอวี', collar: 'ปกพิมพ์' })
  api.renderDoc()
  assert.match(els.get('#doc').innerHTML, /ปกพิมพ์/)
  v.collar = 'ไม่มีปก'
  api.renderDoc()
  assert.equal(els.get('#doc').innerHTML.includes('ไม่มีปก'), false)
})

test('ฟอร์มใบยืนยัน: เลือกคอปก / เสื้อโปโลแต่ยังเป็น "ไม่มีปก" ฟอร์มเตือนให้เลือกชนิดปก', () => {
  for (const [product, key, value] of [['sport', 'cut', 'คอปก แขนสั้น'], ['jersey', 'neck', 'คอปก'], ['student', 'cut', 'เสื้อโปโล']]) {
    const { api, v } = filled(product)
    Object.assign(v, { [key]: value, collar: 'ไม่มีปก' })
    assert.ok(api.validate().some(m => m.id === 'fld_p_collar' && /ชนิดปก/.test(m.why)), product)
    v.collar = 'ปกสำเร็จ'
    assert.equal(api.validate().some(m => m.id === 'fld_p_collar'), false, product)
  }
})

test('ฟอร์มใบยืนยัน: ปกสำเร็จต้องระบุสีปก · ปกแบบอื่นไม่ถาม · สีปกพิมพ์ลง PDF ฉบับโรงงาน', () => {
  for (const product of ['tshirt', 'sport', 'jersey', 'running', 'worker', 'pe', 'student', 'mourning']) {
    const { api, v } = filled(product)
    const color = api.PRODUCTS[product].sections.flatMap(s => s.fields).find(f => f.id === 'collar_color')
    v.collar = 'ปกจีน'
    assert.equal(api.visible(color, v), false, product)
    assert.equal(api.validate().some(m => m.id === 'fld_p_collar_color'), false, product)
    v.collar = 'ปกสำเร็จ'
    assert.equal(api.visible(color, v), true, product)
    assert.ok(api.validate().some(m => m.id === 'fld_p_collar_color'), product)
    v.collar_color = 'ขาว ริ้วกรม'
    assert.equal(api.validate().some(m => m.id === 'fld_p_collar_color'), false, product)
  }
  const { api, els, v } = filled('tshirt')
  api.setViewOnly(true)
  Object.assign(v, { collar: 'ปกสำเร็จ', collar_color: 'ขาว ริ้วกรม' })
  api.renderDoc()
  assert.match(els.get('#doc').innerHTML, /ขาว ริ้วกรม/)
})

test('ฟอร์มใบยืนยัน: ใบโปโลเก่าที่เลือกปกริบทอ / ปกผ้าเดียวกับตัว เปิดแล้วเป็นปกสำเร็จ / ปกพิมพ์', () => {
  const { api } = boot()
  api.loadData({ h: { doc_no: 'SC-POLO', customer: 'x' }, product: 'polo', p: { polo: { collar: 'ปกริบทอ' }, sport: { collar: 'ปกผ้าเดียวกับตัว' } } }, 'x')
  assert.equal(api.state.p.polo.collar, 'ปกสำเร็จ')
  assert.equal(api.state.p.sport.collar, 'ปกพิมพ์')
})

test('ฟอร์มใบยืนยัน: ไม่ใช้หน่วย มม. · ใบเก่าที่เลือกความกว้างสาย / วัสดุเหรียญเป็น มม. เปิดแล้วเป็น ซม.', () => {
  const { api, els } = boot()
  api.loadData({ h: { doc_no: 'SC-MM', customer: 'x' }, product: 'lanyard', p: { lanyard: { width: '25 มม.' }, medal: { material: 'อะคริลิค หนา 5 มม. (พิมพ์สี)' } } }, 'x')
  assert.equal(api.state.p.lanyard.width, '2.5 ซม.')
  assert.equal(api.state.p.medal.material, 'อะคริลิค หนา 0.5 ซม. (พิมพ์ UV)')
  api.renderDoc()
  assert.equal(els.get('#doc').innerHTML.includes('มม.'), false)
})

test('ฟอร์มใบยืนยัน: ทุกสินค้าไม่มีหน่วย มม. ในชื่อช่อง ตัวเลือก คำแนะนำ', () => {
  const { api } = boot()
  const texts = Object.values(api.PRODUCTS).flatMap(p => p.sections.flatMap(s => (s.fields || []).flatMap(f => [
    f.label, f.hint, f.ph, ...(f.options || []), ...(f.parts || []), ...(f.cols || []).flatMap(c => [c.label, ...(c.options || [])]),
  ]))).filter(t => typeof t === 'string')
  assert.deepEqual(texts.filter(t => /มม\.|มิลลิเมตร/.test(t)), [])
})

test('ฟอร์มใบยืนยัน: เปิดดูจากระบบ (ฝ่ายผลิต) แสดงใบล่าสุดแบบดูอย่างเดียว ไม่เขียนทับใบที่แอดมินกรอกค้างในเครื่อง', () => {
  const { api, store, els } = boot()
  const mine = { h: { doc_no: 'SC-DRAFT', customer: 'ใบที่แอดมินกรอกค้าง' }, product: 'tshirt', p: { tshirt: {} }, imgs: [] }
  store.set('phappim-confirm-v1', JSON.stringify(mine))
  store.set('pp142.confirmation.inbox', JSON.stringify({ view: true, h: { doc_no: 'SC-JOB', customer: 'ลูกค้างาน', rev: 2 }, product: 'polo', p: { polo: { collar: 'ปกสำเร็จ' } },
    revision: { rev: 2, at: '25/11/2569 14:32', by: 'แอดมิน 1', fields: ['ปก', 'จำนวน'] } }))
  api.takeInbox()
  assert.equal(api.state.h.doc_no, 'SC-JOB')
  assert.equal(api.state.p.polo.collar, 'ปกสำเร็จ')
  assert.deepEqual(JSON.parse(store.get('phappim-confirm-v1')), mine)
  api.rerender()
  assert.deepEqual(JSON.parse(store.get('phappim-confirm-v1')), mine)
  assert.equal(store.has('pp142.confirmation.inbox'), false)
  assert.match(els.get('#doc').innerHTML, /แก้ไขครั้งที่ 2/)
})

test('ฟอร์มใบยืนยัน: แถวที่ใส่ทั้ง กว้าง × สูง และ Ø ต้องแก้ก่อนส่งออก · บอกแถวและวิธีแก้ · ใส่อย่างเดียวผ่าน', () => {
  const { api } = boot()
  api.loadData({ h: { doc_no: 'SC-DIAM', customer: 'x' }, product: 'service', p: { service: { items: [{ name: 'ลายกลม', w: '10', h: '10', d: '8', qty: '5' }] } } }, 'x')
  const issue = () => api.validate().find(m => m.id === 'fld_p_items')
  assert.equal(issue()?.hard, true)
  assert.equal(issue()?.live, true)
  assert.match(issue()?.why ?? '', /^แถวที่ 1 ใส่ทั้ง กว้าง × สูง และ Ø · .*ลบช่องที่ไม่ใช้ออก/)
  api.state.p.service.items = [{ name: 'ลายกลม', w: '', h: '', d: '8', qty: '5' }]
  assert.equal(issue()?.hard ?? false, false)
  api.state.p.service.items = [{ name: 'ลายเหลี่ยม', w: '10', h: '12', d: '', qty: '5' }]
  assert.equal(issue()?.hard ?? false, false)
})

test('ฟอร์มใบยืนยัน: จำนวนชิ้นเป็นทศนิยม บันทึกเข้าระบบไม่ได้ · บอกให้แก้เป็นจำนวนเต็ม', () => {
  const { api, store, v } = filled()
  v.size_sets = ['ไซซ์ผู้ใหญ่']
  v.sizes = [{ label: 'a', q: { M: '2.5' } }]
  assert.ok(api.validate().some(m => m.hard && /จำนวนเต็ม/.test(m.why)))
  api.saveToSystem()
  assert.equal(store.has(OUTBOX), false)
  v.sizes = [{ label: 'a', q: { M: '3' } }]
  assert.equal(api.validate().some(m => /จำนวนเต็ม/.test(m.why ?? '')), false)
})

test('ฟอร์มใบยืนยัน: ยอดรวมเกิน 100,000 ถือว่าพิมพ์ผิด บันทึกไม่ได้ · 100,000 พอดีบันทึกได้', () => {
  const { api, store, v } = filled()
  v.size_sets = ['ไซซ์ผู้ใหญ่']
  v.sizes = [{ label: 'a', q: { M: '999999999' } }]
  assert.ok(api.validate().some(m => m.hard && /มากเกินไป/.test(m.why)))
  api.saveToSystem()
  assert.equal(store.has(OUTBOX), false)
  v.sizes = [{ label: 'a', q: { M: '60000', L: '40000' } }]
  assert.equal(api.validate().some(m => /มากเกินไป/.test(m.why ?? '')), false)
})

test('ฟอร์มใบยืนยัน: โหมดแก้ใบหลังรับงาน ช่องเลขที่ใบพิมพ์แก้ไม่ได้', () => {
  const { api } = boot()
  api.loadData({ h: { doc_no: 'SC-R2', customer: 'x' }, p: { tshirt: {} }, product: 'tshirt', from_job: true }, 'x')
  const field = api.HEADER.flatMap(sec => sec.fields).find(f => f.id === 'doc_no')
  assert.match(api.fieldHTML(field, 'h', api.state.h), /data-k="doc_no"[^>]*disabled/)
  const fresh = boot()
  assert.doesNotMatch(fresh.api.fieldHTML(field, 'h', { doc_no: 'SC-NEW' }), /disabled/)
})

test('ฟอร์มใบยืนยัน: ผ้าเพิ่มต้องกรอกจำนวน + หน่วย (หลา หรือ ชิ้น) · พิมพ์ลง PDF ทั้งฉบับโรงงานและฉบับลูกค้า', () => {
  const { api, els, v } = filled('tshirt')
  const table = api.PRODUCTS.tshirt.sections.flatMap(s => s.fields).find(f => f.id === 'fabric_rows')
  assert.deepEqual(table.cols.find(c => c.c === 'unit').options, ['หลา', 'ชิ้น'])
  const rowProblem = () => api.validate().some(m => m.id === 'fld_p_fabric_rows' && /ไม่ครบ/.test(m.why))
  v.fabric_rows = [{ part: 'แขน', color: 'แดง' }]
  assert.ok(rowProblem())
  v.fabric_rows[0].qty = '40'
  assert.ok(rowProblem())
  v.fabric_rows[0].unit = 'ชิ้น'
  assert.equal(rowProblem(), false)
  v.fabric_rows.push({ part: 'ปก', fabric: 'ผ้าริบ', color: 'ขาว', qty: '0', unit: 'หลา' })
  assert.ok(rowProblem())
  v.fabric_rows[1].qty = '12.5'
  assert.equal(rowProblem(), false)
  api.setViewOnly(true)
  api.renderDoc()
  const factory = els.get('#doc').innerHTML
  assert.match(factory, /40<\/td><td class="l">ชิ้น/)
  assert.match(factory, /12\.5<\/td><td class="l">หลา/)
  api.setViewOnly(false)
  api.renderDoc()
  assert.match(els.get('#doc').innerHTML, /12\.5<\/td><td class="l">หลา/)
})

test('ฟอร์มใบยืนยัน: ใบเย็บอย่างเดียว ของที่ลูกค้าส่งมาแยกจำนวนตามไซซ์ · รวมให้ · แก้ชื่อไซซ์ย้ายตาม · ส่งเข้าระบบเฉพาะไซซ์ที่มี', () => {
  const { api, els, v } = filled('svc_sew')
  v.size_sets = ['ไซซ์ผู้ใหญ่']
  const table = () => api.PRODUCTS.svc_sew.sections.flatMap(s => s.fields).find(f => f.id === 'supplied')
  const sizes = api.sizeCols(v)
  assert.deepEqual(table().cols.map(c => c.label), ['ของที่ส่งมา', 'หน่วย', 'สี / สภาพ / หมายเหตุ', ...sizes, 'รวม'])
  const order = api.PRODUCTS.svc_sew.sections.map(s => s.title)
  assert.ok(order.indexOf('ไซซ์และจำนวน') < order.indexOf('ของที่ลูกค้าส่งมา'))
  v.supplied = [{ item: 'ชกแขน', 'sz:S': '20', 'sz:M': '40', unit: 'ชิ้น', note: 'สีกรม' }, { item: 'ด้าย', qty: '3', unit: 'ม้วน' }]
  api.rerender()
  assert.equal(v.supplied[0].qty, '60')
  assert.equal(v.supplied[1].qty, '3')
  assert.equal(api.validate().some(m => m.id === 'fld_p_supplied'), false)
  const sent = api.systemCopy().p.svc_sew.supplied
  assert.equal(sent[0]['sz:S'], '20')
  assert.equal(sent[0].qty, '60')
  v.supplied[0]['sz:ไม่มีไซซ์นี้'] = '9'
  assert.equal(Object.keys(api.systemCopy().p.svc_sew.supplied[0]).includes('sz:ไม่มีไซซ์นี้'), false)
  v.size_sets = ['ไซซ์ผู้ใหญ่', 'อื่นๆ']
  api.keepSizeQty(v, () => { v.size_names = { S: '1-2' } })
  assert.equal(v.supplied[0]['sz:1-2'], '20')
  assert.equal(v.supplied[0]['sz:S'], undefined)
  api.keepSizeQty(v, () => { v.size_names = {} })
  v.size_sets = ['ไซซ์ผู้ใหญ่']
  api.setViewOnly(true)
  api.renderDoc()
  const doc = els.get('#doc').innerHTML
  assert.match(doc, /<th>หน่วย<\/th><th>สี \/ สภาพ \/ หมายเหตุ<\/th><th>S<\/th><th>M<\/th><th>รวม<\/th>/)
  assert.match(doc, /ชกแขน<\/td><td class="l">ชิ้น<\/td><td class="l">สีกรม<\/td><td class="">20<\/td><td class="">40<\/td><td class="">60<\/td>/)
})

test('ฟอร์มใบยืนยัน: แก้ชื่อไซซ์ที่หัวตารางได้ทุกชุดไซซ์ (ไม่ต้องเลือก "อื่นๆ") · จำนวนย้ายตาม · ส่งเข้าระบบด้วยชื่อใหม่', () => {
  const { api, v } = filled('tshirt')
  v.size_sets = ['ไซซ์ผู้ใหญ่']
  v.sizes = [{ label: 'ขาว', q: { S: '10', M: '20' } }]
  const table = api.allFields().find(f => f.id === 'sizes')
  assert.match(api.fieldHTML(table, 'p', v), /data-rename="S"/)
  api.keepSizeQty(v, () => { v.size_names = { S: 'F' } })
  assert.deepEqual(api.sizeCols(v).slice(0, 3), ['SS', 'F', 'M'])
  assert.deepEqual(v.sizes[0].q, { F: '10', M: '20' })
  const sent = api.systemCopy().p.tshirt
  assert.deepEqual(sent.size_names, { S: 'F' })
  assert.deepEqual(sent.sizes[0].q, { F: '10', M: '20' })
  assert.equal(api.totalQty(), 30)
})

function withFactoryDetails(v) {
  v.fabric = 'TC (คอตตอน/โพลี)'
  v.fabric_color = 'กรมท่าเข้ม'
  v.fabric_rows = [{ part: 'ปก', fabric: 'ผ้าริบ', color: 'ขาวนวล', print: 'พิมพ์สีพิเศษ 2 สี' }, { part: 'ตัวหลังพิเศษ', color: 'แดงสด' }]
  v.collar = 'ปกจีน'
  v.print_method = ['ซิลค์สกรีน', 'งานปัก']
  v.placements = { 'หน้าอกซ้าย': { on: true, tech: 'งานปัก', size: '8x8' } }
  v.ink_colors = 'หมึกขาวล้วน'
  v.emb_colors = 'ด้ายปักทองเบอร์ 9'
  v.sew_mode = 'ลูกค้ากำหนดวิธีเย็บเอง'
  v.thread = 'อื่นๆ'
  v.thread__other = 'ด้ายเย็บสีเทา'
  v.spare = '7'
  v.size_sets = ['ไซซ์ผู้ใหญ่']
  v.sizes = [{ label: 'แบบหลัก', q: { M: '20' } }]
  v.bag = 'แพ็ค 1/1 (ถุงแยกตัว)'
  v.notes = 'หมายเหตุภายในโรงงาน'
}
const FACTORY_HEAD = { contact: 'คุณติดต่อภายใน', phone: '081-555-0000', admin: 'แอดมินน้ำ', admin_phone: '090-111-2222', delivery: 'รถบริษัทไปส่ง' }
const FACTORY_TEXT = ['ซิลค์สกรีน', 'งานปัก', 'หมึกขาวล้วน', 'ด้ายปักทองเบอร์ 9', 'ด้ายเย็บสีเทา', 'เผื่อเสีย', 'ปกจีน', 'หน้าอกซ้าย', '8x8',
  'พิมพ์สีพิเศษ 2 สี', 'กรมท่าเข้ม', 'ขาวนวล', 'แดงสด', 'ตัวหลังพิเศษ', 'หมายเหตุภายในโรงงาน', 'คุณติดต่อภายใน', '081-555-0000']
const CUSTOMER_TEXT = ['SC-T1', 'เสื้อยืด', 'วันที่สั่งงาน', '24/11/2569', 'ผู้ประสานงาน', 'แอดมินน้ำ · 090-111-2222', 'การจัดส่ง', 'รถบริษัทไปส่ง',
  'TC (คอตตอน/โพลี)', 'ผ้าริบ', 'แบบหลัก', 'แพ็ค 1/1 (ถุงแยกตัว)', 'ผู้อนุมัติ']

test('ฟอร์มใบยืนยัน: ใบที่ส่งลูกค้าแสดงเฉพาะเลขที่ใบ ประเภทสินค้า วันที่สั่งงาน ผู้ประสานงาน การจัดส่ง วัสดุ ไซซ์ จำนวน แพ็คกิ้ง + ช่องเซ็น · ระบบยังได้รับครบ', () => {
  const { api, store, els, s, v } = filled()
  Object.assign(s.h, FACTORY_HEAD)
  withFactoryDetails(v)
  api.renderDoc()
  const doc = els.get('#doc').innerHTML
  for (const t of FACTORY_TEXT) assert.equal(doc.includes(t), false, t)
  for (const t of CUSTOMER_TEXT) assert.ok(doc.includes(t), t)
  assert.equal(doc.includes('ฉบับโรงงาน'), false)
  assert.match(doc, /จำนวนที่สั่ง<\/span><b>20 ตัว<\/b>/)
  assert.match(doc, /ประเภทสินค้า<\/span><b>เสื้อยืด/)
  api.saveToSystem()
  const p = sent(store).p.tshirt
  assert.equal(p.spare, '7')
  assert.deepEqual(p.print_method, ['ซิลค์สกรีน', 'งานปัก'])
  assert.equal(p.ink_colors, 'หมึกขาวล้วน')
  assert.equal(p.thread__other, 'ด้ายเย็บสีเทา')
  assert.equal(p.collar, 'ปกจีน')
  assert.equal(p.placements['หน้าอกซ้าย'].tech, 'งานปัก')
  assert.equal(p.fabric_rows[0].print, 'พิมพ์สีพิเศษ 2 สี')
})

test('ฟอร์มใบยืนยัน: จุดกำกับบนม็อคอัพในใบลูกค้าอ้างได้เฉพาะช่องที่ลูกค้าเห็น · ในฟอร์มแอดมินยังเห็นทุกช่อง', () => {
  const { api, s, v } = filled()
  withFactoryDetails(v)
  s.imgs = [{ src: 'data:image/png;base64,AA==', w: 4, h: 3 }]
  s.callouts = [
    { ref: 'field:print_method', title: 'โลโก้', body: '', x: 0.5, y: 0.5, bx: 0.8, by: 0.2 },
    { ref: 'placement:หน้าอกซ้าย', title: 'อก', body: '', x: 0.3, y: 0.3, bx: 0.1, by: 0.1 },
    { ref: 'field:thread', title: 'ตะเข็บ', body: '', x: 0.2, y: 0.8, bx: 0.1, by: 0.9 },
    { ref: 'field:fabric', title: 'ตัวเสื้อ', body: 'ลายตามภาพ', x: 0.5, y: 0.7, bx: 0.9, by: 0.9 },
  ]
  const doc = api.coDocHTML()
  for (const t of FACTORY_TEXT) assert.equal(doc.includes(t), false, t)
  assert.match(doc, /ชนิดผ้า: TC \(คอตตอน\/โพลี\) · ลายตามภาพ/)
  const formRefs = api.coRefs()
  assert.match(formRefs.find(r => r.ref === 'field:print_method').val, /ซิลค์สกรีน/)
  assert.match(formRefs.find(r => r.ref === 'placement:หน้าอกซ้าย').val, /งานปัก/)
})

test('ฟอร์มใบยืนยัน: ฝ่ายผลิตเปิดดูจากระบบ เห็นทุกช่องครบ (เผื่อเสีย เทคนิค แบบ ตำแหน่ง) และหัวใบบอกว่าเป็นฉบับโรงงาน', () => {
  const { api, store, els } = boot()
  const p = {}
  withFactoryDetails(p)
  store.set('pp142.confirmation.inbox', JSON.stringify({ view: true, h: { doc_no: 'SC-FAC', customer: 'ลูกค้า', ...FACTORY_HEAD }, product: 'tshirt', p: { tshirt: p } }))
  api.takeInbox()
  const doc = els.get('#doc').innerHTML
  for (const t of FACTORY_TEXT) assert.ok(doc.includes(t), t)
  assert.match(doc, /ฉบับโรงงาน/)
  assert.match(doc, /เผื่อเสีย 7 ตัว/)
})

test('ฟอร์มใบยืนยัน: ม้วนริมไม่มีขนาดต่อท้ายชื่อ · ใบเก่า "ม้วนริม (ประมาณ 0.4–0.6 ซม.)" เปิดแล้วเป็น ม้วนริม (ขนาดเดิมยังอยู่)', () => {
  const { api } = boot()
  const edge = api.PRODUCTS.scarf.sections.flatMap(s => s.fields).find(f => f.id === 'edge')
  assert.equal(edge.options[0], 'ม้วนริม')
  assert.equal(edge.options.some(o => /ประมาณ/.test(o)), false)
  api.loadData({ h: { doc_no: 'SC-ROLL', customer: 'x' }, product: 'scarf', p: { scarf: { item: 'ผ้าพันคอ', edge: 'ม้วนริม (ประมาณ 0.4–0.6 ซม.)', edge_size: '0.6 ซม.' } } }, 'x')
  assert.equal(api.state.p.scarf.edge, 'ม้วนริม')
  assert.equal(api.validate().some(m => m.id === 'fld_p_edge_size'), false)
})

test('ฟอร์มใบยืนยัน: ม้วนริมต่ำสุด 0.2 ซม. · ต่ำกว่านั้นต้องแก้ก่อนส่งออก (ช่องขนาดม้วนริม · ซม./นิ้ว · อื่นๆ ที่พิมพ์เอง)', () => {
  const { api, v } = filled('scarf')
  const issue = id => api.validate().find(m => m.id === id)
  Object.assign(v, { item: 'ผ้าเช็ดหน้า', sew_style: 'ม้วนริม', roll_size: '0.1' })
  assert.equal(issue('fld_p_roll_size')?.hard, true)
  assert.equal(issue('fld_p_roll_size')?.why, 'ขนาดม้วนริมต่ำสุด 0.2 ซม. · แก้ตัวเลขให้ไม่ต่ำกว่านี้')
  v.roll_size = '0.2'
  assert.equal(issue('fld_p_roll_size'), undefined)
  Object.assign(v, { roll_size: '0.05', roll_size__unit: 'นิ้ว' })
  assert.match(issue('fld_p_roll_size')?.why ?? '', /ต่ำสุด 0\.2 ซม\. \(0\.08 นิ้ว\)/)
  v.roll_size = '0.1'
  assert.equal(issue('fld_p_roll_size'), undefined)
  delete v.roll_size__unit
  Object.assign(v, { item: 'ผ้าพันคอ', edge: 'ม้วนริม', edge_size: 'อื่นๆ', edge_size__other: '0.15 ซม.' })
  assert.equal(issue('fld_p_edge_size')?.hard, true)
  v.edge_size__other = '1.5 มม.'
  assert.equal(issue('fld_p_edge_size')?.hard, true)
  v.edge_size__other = '0.25 ซม.'
  assert.equal(issue('fld_p_edge_size'), undefined)
  Object.assign(v, { edge: 'พับริมเย็บ', edge_size__other: '0.15 ซม.' })
  assert.equal(issue('fld_p_edge_size'), undefined)
})

test('ฟอร์มใบยืนยัน: ผ้าเช็ดหน้าเย็บม้วนริมอย่างเดียว (เลือกไว้ให้ · มีรูป) · แอดมินต้องใส่ขนาดม้วนริมเอง', () => {
  const { api, els, v } = filled('scarf')
  Object.assign(v, { item: 'ผ้าเช็ดหน้า' })
  const style = api.PRODUCTS.scarf.sections.flatMap(s => s.fields).find(f => f.id === 'sew_style')
  assert.deepEqual(style.options, ['ม้วนริม'])
  assert.equal(style.other, undefined)
  assert.equal(v.sew_style, 'ม้วนริม')
  const ids = () => api.validate().map(m => m.id)
  assert.ok(ids().includes('fld_p_roll_size'))
  assert.equal(ids().includes('fld_p_edge_size'), false)
  v.roll_size = '0.5'
  assert.equal(ids().includes('fld_p_roll_size'), false)
  api.renderDoc()
  const doc = els.get('#doc').innerHTML
  assert.match(doc, /รูปแบบการเย็บ<\/span><b>ม้วนริม<img class="optimg"/)
  assert.match(doc, /ขนาดม้วนริม<\/span><b>0\.5 ซม\./)
  Object.assign(v, { item: 'ผ้าพันคอ' })
  assert.equal(ids().includes('fld_p_roll_size'), false)
})

test('ฟอร์มใบยืนยัน: ใบผ้าเช็ดหน้าเก่าที่เลือกพับริมเย็บ / ม้วนริมมีขนาด ยังเห็นค่าเดิม (ค่าจากใบเดิม) และพิมพ์ตามเดิม', () => {
  const { api, els, v } = filled('scarf')
  Object.assign(v, { item: 'ผ้าเช็ดหน้า', sew_style: 'พับริมเย็บ', edge_size: '0.6 ซม.' })
  delete v.roll_size
  const ids = () => api.validate().map(m => m.id)
  assert.equal(ids().includes('fld_p_roll_size'), false)
  api.renderDoc()
  let doc = els.get('#doc').innerHTML
  assert.match(doc, /รูปแบบการเย็บ<\/span><b>พับริมเย็บ<img class="optimg"/)
  assert.match(doc, /ขนาดพับ \/ ม้วนริม<\/span><b>0\.6 ซม\./)
  Object.assign(v, { sew_style: 'ม้วนริม 0.3 ซม.' })
  delete v.edge_size
  assert.deepEqual(ids().filter(id => /sew_style|edge_size|roll_size/.test(id)), [])
  api.renderDoc()
  doc = els.get('#doc').innerHTML
  assert.match(doc, /รูปแบบการเย็บ<\/span><b>ม้วนริม 0\.3 ซม\.<img class="optimg"/)
  const field = api.PRODUCTS.scarf.sections.flatMap(s => s.fields).find(f => f.id === 'sew_style')
  assert.match(api.fieldHTML(field, 'p', v), /ค่าจากใบเดิม/)
})

test('ฟอร์มใบยืนยัน: ใบลูกค้าเห็นรูปแบบการเย็บขอบ (ตัวเลือก รูป ขนาด) ของผ้าผืน · ไม่เห็นสีด้าย / วิธีเย็บ', () => {
  const { api, els, v } = filled('scarf')
  Object.assign(v, { item: 'ผ้าเช็ดหน้า', sew_mode: 'ลูกค้ากำหนดวิธีเย็บเอง', sew_style: 'ม้วนริม 0.6 ซม.', thread: 'ขาว' })
  api.renderDoc()
  let doc = els.get('#doc').innerHTML
  assert.match(doc, /รูปแบบการเย็บ<\/span><b>ม้วนริม 0\.6 ซม\.<img class="optimg"/)
  assert.equal(doc.includes('สีด้าย'), false)
  assert.equal(doc.includes('ลูกค้ากำหนดวิธีเย็บเอง'), false)
  Object.assign(v, { item: 'ผ้าพันคอ', edge: 'พับริมเย็บ', edge_size: '1 ซม.' })
  api.renderDoc()
  doc = els.get('#doc').innerHTML
  assert.match(doc, /การเก็บขอบ<\/span><b>พับริมเย็บ<img class="optimg"/)
  assert.match(doc, /ขนาดพับ \/ ม้วนริม<\/span><b>1 ซม\./)
})

test('ฟอร์มใบยืนยัน: ใบลูกค้าไม่มีหัวข้อการเย็บ งานพิมพ์ / ตกแต่ง ไฟล์งาน · ภาพม็อคอัพยังพิมพ์ · ฉบับโรงงานมีครบ', () => {
  const { api, els, s, v } = filled()
  withFactoryDetails(v)
  v.art_file = 'logo-final.ai'
  s.imgs = [{ name: 'ด้านหน้า', src: 'data:image/png;base64,AA==', w: 4, h: 3 }]
  const headings = () => [...els.get('#doc').innerHTML.matchAll(/<h3>\d+\. ([^<]*)<\/h3>/g)].map(m => m[1])
  api.renderDoc()
  assert.deepEqual(headings(), [])
  assert.equal(els.get('#doc').innerHTML.includes('logo-final.ai'), false)
  assert.match(els.get('#doc').innerHTML, /<section class="cd-mock"><div class="d-imgs"><figure data-ar="[^"]*"><img src="data:image\/png;base64,AA=="/)
  api.setViewOnly(true)
  api.renderDoc()
  for (const h of ['การเย็บ', 'งานพิมพ์ / ตกแต่ง', 'ไฟล์งานและหมายเหตุ']) assert.ok(headings().includes(h), h)
  assert.match(els.get('#doc').innerHTML, /logo-final\.ai/)
})

const signBoxes = html => [...html.matchAll(/<div class="t">([^<]*)<\/div>/g)].map(m => m[1])
const SIGN_RE = /<div class="sg( signed)?"><div class="of">ในนาม ([^<]*)<\/div><div class="sgr"><div><div class="sp">(.*?)<\/div><div class="ln"><\/div><div class="t">([^<]*)<\/div><\/div><div><div class="sp">([^<]*)<\/div><div class="ln"><\/div><div class="dl">วันที่<\/div><\/div><\/div><\/div>/g
const signBlocks = html => Object.fromEntries([...html.matchAll(SIGN_RE)].map(m => [m[4], { signed: !!m[1], party: m[2], mark: m[3], date: m[5] }]))

test('ฟอร์มใบยืนยัน: ฉบับลูกค้าไม่พิมพ์กำหนดส่ง (วันส่งใช้ภายใน)', () => {
  const { api, els } = filled()
  api.renderDoc()
  const doc = els.get('#doc').innerHTML
  assert.doesNotMatch(doc, /กำหนดส่งงาน/)
  assert.doesNotMatch(doc, /10\/12\/2569/)
  assert.match(doc, /วันที่สั่งงาน<\/span><b>24\/11\/2569/)
})

test('ฟอร์มใบยืนยัน: ฉบับโรงงานแสดงกำหนดส่งที่หัวกระดาษทุกหน้าและในข้อมูลใบงาน', () => {
  const { api, store, els } = boot()
  store.set('pp142.confirmation.inbox', JSON.stringify({ view: true, h: { doc_no: 'SC-DUE', customer: 'ลูกค้า', issue_date: '2026-11-24', due_date: '2026-12-10' }, product: 'tshirt', p: { tshirt: {} } }))
  api.takeInbox()
  const doc = els.get('#doc').innerHTML
  assert.match(doc, /<div class="job">.*<span>กำหนดส่งงาน <b>10\/12\/2569<\/b><\/span><\/div>/s)
  assert.match(doc, /<thead>.*กำหนดส่งงาน.*<\/thead>/s)
  assert.match(doc, /<span>กำหนดส่งงาน<\/span><b>10\/12\/2569<\/b>/)
})

test('ฟอร์มใบยืนยัน: ฉบับลูกค้ามีช่องเซ็น ลูกค้า + ผู้อนุมัติ', () => {
  const { api, els } = filled()
  api.renderDoc()
  assert.deepEqual(signBoxes(els.get('#doc').innerHTML), ['ลูกค้า', 'ผู้อนุมัติ'])
})

test('ฟอร์มใบยืนยัน: ฉบับโรงงานแสดงลายเซ็นลูกค้าที่แอดมินตัดไว้ · ใบแก้ครั้งใหม่บอกว่ายังไม่ได้เซ็น · ฉบับลูกค้าไม่แสดง', () => {
  const open = sig => {
    const b = boot()
    b.store.set('pp142.confirmation.inbox', JSON.stringify({ view: true, h: { doc_no: 'SC-SIG', customer: 'ลูกค้า' }, product: 'tshirt', p: { tshirt: {} }, customer_sig: sig }))
    b.api.takeInbox()
    return b
  }
  const ok = open({ src: 'https://files.test/f/mockups/SC-SIG/sigab.png?sig=1', signed_on: '2026-11-26', rev: 1, current_rev: 1 })
  const doc = ok.els.get('#doc').innerHTML
  const c = signBlocks(doc)['ลูกค้า']
  assert.equal(c.signed, true)
  assert.match(c.mark, /^<img src="https:\/\/files\.test\/f\/mockups\/SC-SIG\/sigab\.png\?sig=1" alt="ลายเซ็นลูกค้า">$/)
  assert.equal(c.date, '')
  assert.equal((doc.match(/class="sg signed"/g) || []).length, 1)

  const stale = open({ src: 'https://files.test/x.png', signed_on: '2026-11-20', rev: 0, current_rev: 2 }).els.get('#doc').innerHTML
  assert.equal(stale.includes('class="sg signed"'), false)
  assert.match(stale, /ลูกค้าเซ็นใบครั้งที่ 0 · ใบนี้ \(ครั้งที่ 2\) ยังไม่ได้เซ็น/)

  const bad = open({ src: 'javascript:alert(1)', signed_on: '2026-11-26', rev: 0, current_rev: 0 }).els.get('#doc').innerHTML
  assert.equal(bad.includes('class="sg signed"'), false)

  const { api, els } = filled()
  api.renderDoc()
  assert.equal(els.get('#doc').innerHTML.includes('class="sg signed"'), false)
})

test('ฟอร์มใบยืนยัน: ฉบับโรงงานแสดงลายเซ็นผู้อนุมัติในช่องผู้อนุมัติ · ผู้ควบคุมการผลิตยังว่างให้เซ็นในกระดาษ', () => {
  const open = extra => {
    const b = boot()
    b.store.set('pp142.confirmation.inbox', JSON.stringify({ view: true, h: { doc_no: 'SC-SIG2', customer: 'ลูกค้า' }, product: 'tshirt', p: { tshirt: {} }, ...extra }))
    b.api.takeInbox()
    return b.els.get('#doc').innerHTML
  }
  const customer = { src: 'https://files.test/f/mockups/SC-SIG2/sigc.png?sig=1', signed_on: '2026-11-26', rev: 1, current_rev: 1 }
  const approver = { src: 'https://files.test/f/mockups/SC-SIG2/siga.png?sig=1', signed_on: '2026-11-27', rev: 1, current_rev: 1 }
  const both = open({ customer_sig: customer, approver_sig: approver })
  assert.equal((both.match(/class="sg signed"/g) || []).length, 2)
  const b = signBlocks(both)
  assert.deepEqual(b['ลูกค้า'], { signed: true, party: 'ลูกค้า', mark: '<img src="https://files.test/f/mockups/SC-SIG2/sigc.png?sig=1" alt="ลายเซ็นลูกค้า">', date: '' })
  assert.deepEqual(b['ผู้อนุมัติ'], { signed: true, party: 'บริษัท ภาพพิมพ์142 จำกัด', mark: '<img src="https://files.test/f/mockups/SC-SIG2/siga.png?sig=1" alt="ลายเซ็นผู้อนุมัติ">', date: '' })
  assert.deepEqual(b['ผู้ควบคุมการผลิต'], { signed: false, party: 'บริษัท ภาพพิมพ์142 จำกัด', mark: '', date: '' })

  const onlyApprover = open({ approver_sig: approver })
  assert.equal((onlyApprover.match(/class="sg signed"/g) || []).length, 1)
  assert.deepEqual(signBlocks(onlyApprover)['ลูกค้า'], { signed: false, party: 'ลูกค้า', mark: '', date: '' })

  const stale = open({ customer_sig: customer, approver_sig: { ...approver, rev: 0, current_rev: 1 } })
  assert.equal((stale.match(/class="sg signed"/g) || []).length, 1)
  assert.match(stale, /ผู้อนุมัติเซ็นใบครั้งที่ 0 · ใบนี้ \(ครั้งที่ 1\) ยังไม่ได้เซ็น/)
  assert.equal(signBlocks(stale)['ผู้อนุมัติ'].date, '')

  assert.equal(open({ approver_sig: { ...approver, src: 'javascript:alert(1)' } }).includes('class="sg signed"'), false)
})

test('ฟอร์มใบยืนยัน: ฉบับโรงงานมีช่องเซ็น ลูกค้า + ผู้อนุมัติ + ผู้ควบคุมการผลิต', () => {
  const { api, store, els } = boot()
  store.set('pp142.confirmation.inbox', JSON.stringify({ view: true, h: { doc_no: 'SC-SIGN', customer: 'ลูกค้า' }, product: 'tshirt', p: { tshirt: {} } }))
  api.takeInbox()
  const doc = els.get('#doc').innerHTML
  assert.deepEqual(signBoxes(doc), ['ลูกค้า', 'ผู้อนุมัติ', 'ผู้ควบคุมการผลิต'])
  assert.match(doc, /class="sign s3"/)
})

test('ฟอร์มใบยืนยัน: ฉบับโรงงาน ภาพม็อคอัพต่อจากรายละเอียด (ไม่บังคับขึ้นหน้าใหม่) อยู่เหนือข้อตกลงและช่องเซ็น · จุดกำกับบนภาพมีเลข + ชื่อ รายละเอียดอยู่ในตาราง · ไม่มีภาพ = ไม่มีส่วนม็อคอัพ', () => {
  const { api, els, s, v } = filled()
  withFactoryDetails(v)
  api.setViewOnly(true)
  api.renderDoc()
  assert.equal(els.get('#doc').innerHTML.includes('ภาพม็อคอัพ (Mock up)'), false)
  assert.match(els.get('#doc').innerHTML, /<div class="close"><div class="d-mock">/)
  s.imgs = [{ name: 'ด้านหน้า', src: 'data:image/png;base64,AA==', w: 4, h: 3 }, { name: 'ด้านหลัง', src: 'data:image/png;base64,BB==', w: 4, h: 3 }]
  s.callouts = [{ img: 1, title: 'โลโก้หลัง', body: 'ปัก 8 ซม.', x: 0.5, y: 0.5, bx: 1.1, by: 0.2 }]
  api.renderDoc()
  const doc = els.get('#doc').innerHTML
  const mock = doc.indexOf('class="fd-mock"'), accept = doc.indexOf('class="d-accept"')
  assert.ok(mock > doc.indexOf('แพ็คกิ้ง') && accept > mock)
  assert.ok(doc.indexOf('class="sign') > accept)
  assert.equal(doc.includes('d-mockpage'), false)
  assert.match(doc, /<figcaption>รูป 1 · ด้านหน้า<\/figcaption>/)
  assert.match(doc, /class="co-fig" data-co="1"[^>]*>.*<b>1<\/b> โลโก้หลัง<\/div>/s)
  assert.match(doc, /<td class="l">โลโก้หลัง<\/td><td class="l">ปัก 8 ซม\.<\/td>/)
  assert.equal((doc.match(/class="d-mock"/g) || []).length, 1)
  assert.ok(doc.indexOf('class="d-mock"') > mock && doc.indexOf('class="d-mock"') < accept)
  assert.match(doc, /จำนวนรวม<\/span><b>20 ตัว \(\+ เผื่อเสีย 7 ตัว\)/)
})

test('ฟอร์มใบยืนยัน: ฉบับลูกค้าหน้าเดียว ข้อมูลรวมด้านบน → ภาพม็อคอัพไม่มีข้อความชี้จุด → ข้อตกลง → ช่องเซ็นล่างสุด', () => {
  const { api, els, s, v } = filled()
  withFactoryDetails(v)
  s.imgs = [{ name: 'ด้านหน้า.png', src: 'data:image/png;base64,AA==', w: 4, h: 3 }, { name: 'ด้านหลัง.png', src: 'data:image/png;base64,BB==', w: 4, h: 3 }]
  s.callouts = [{ img: 0, ref: 'field:fabric', title: 'จุดกำกับฝ่ายผลิต', body: 'ข้อความภายใน', x: 0.5, y: 0.5, bx: 0.9, by: 0.2 }]
  api.renderDoc()
  const doc = els.get('#doc').innerHTML
  const info = doc.indexOf('class="cd-info"'), mock = doc.indexOf('class="cd-mock"'), accept = doc.indexOf('class="d-accept"'), sign = doc.indexOf('class="sign')
  assert.ok(info > 0 && mock > info && accept > mock && sign > accept)
  assert.equal(doc.includes('d-mockpage'), false)
  for (const t of ['co-stage', 'co-box', 'จุดกำกับฝ่ายผลิต', 'ข้อความภายใน', 'ด้านหน้า.png']) assert.equal(doc.includes(t), false, t)
  assert.equal((doc.match(/<figure data-ar=/g) || []).length, 2)
  assert.match(doc, /<figcaption>รูป 2<\/figcaption>/)
  assert.equal((doc.match(/class="d-mock"/g) || []).length, 1)
  assert.ok(doc.indexOf('class="d-mock"') > mock && doc.indexOf('class="d-mock"') < accept)
  api.setViewOnly(true)
  api.renderDoc()
  assert.match(els.get('#doc').innerHTML, /จุดกำกับฝ่ายผลิต/)
})

test('ฟอร์มใบยืนยัน: ผ้าเช็ดหน้า / ผ้าพันคอ ถามรูปแบบการเย็บแม้เลือกเย็บตามมาตรฐานโรงงาน · ใบลูกค้าเห็นการพับเย็บ แพ็คกิ้ง ชนิดสินค้า', () => {
  const { api, els, v } = filled('scarf')
  Object.assign(v, { item: 'ผ้าเช็ดหน้า', sew_mode: 'เย็บตามมาตรฐานโรงงาน', fabric: 'ผ้าคอตตอน', pack: 'พับใส่ถุงแยกผืน' })
  assert.ok(api.validate().some(m => m.id === 'fld_p_roll_size'))
  Object.assign(v, { roll_size: '1', thread: 'ขาว' })
  assert.equal(api.validate().some(m => m.id === 'fld_p_sew_style' || m.id === 'fld_p_roll_size'), false)
  assert.equal(api.validate().some(m => m.id === 'fld_p_thread'), false)
  api.renderDoc()
  const doc = els.get('#doc').innerHTML
  for (const re of [/ประเภทสินค้า<\/span><b>ผ้าเช็ดหน้า<\/b>/, /<small>ผ้าเช็ดหน้า<\/small>/, /รูปแบบการเย็บ<\/span><b>ม้วนริม/, /ขนาดม้วนริม<\/span><b>1 ซม\./, /วิธีแพ็ค<\/span><b>พับใส่ถุงแยกผืน/, /ชนิดผ้า<\/span><b>ผ้าคอตตอน/]) assert.match(doc, re)
  assert.equal(doc.includes('สีด้าย'), false)
  assert.equal(doc.includes('ผ้าคลุมไหล่ / ผ้าพันคอ'), false)
  assert.equal(doc.includes('ชนิดสินค้า'), false)
})

test('ฟอร์มใบยืนยัน: สินค้าที่ชื่อรวมหลายชนิด แอดมินต้องเลือกชนิด · ใบลูกค้าแสดงชนิดเดียว · ฉบับโรงงานยังเห็นชื่อกลุ่ม', () => {
  const { api, els, v } = filled('banner')
  assert.ok(api.validate().some(m => m.hard && m.id === 'fld_p_kind'))
  v.kind = 'ฉากผ้า'
  assert.equal(api.validate().some(m => m.id === 'fld_p_kind'), false)
  api.renderDoc()
  let doc = els.get('#doc').innerHTML
  assert.match(doc, /ประเภทสินค้า<\/span><b>ฉากผ้า<\/b>/)
  assert.match(doc, /<small>ฉากผ้า<\/small>/)
  assert.equal(doc.includes('ป้ายผ้า / ฉากผ้า'), false)
  v.kind = 'อื่นๆ'
  v.kind__other = 'ธงราว'
  api.renderDoc()
  assert.match(els.get('#doc').innerHTML, /ประเภทสินค้า<\/span><b>ธงราว<\/b>/)
  api.setViewOnly(true)
  api.renderDoc()
  doc = els.get('#doc').innerHTML
  assert.match(doc, /ป้ายผ้า \/ ฉากผ้า · ฉบับโรงงาน/)
  assert.match(doc, /ชนิดสินค้า<\/span><b>อื่นๆ: ธงราว/)
})

test('ฟอร์มใบยืนยัน: งานเก่าที่ยังไม่มีชนิดสินค้า ฝ่ายผลิตเปิดดูจากระบบแล้วส่งออก PDF ฉบับโรงงานได้ ไม่ถูกบังคับเลือก', () => {
  const { api, store, els } = boot()
  store.set('pp142.confirmation.inbox', JSON.stringify({ view: true, h: { doc_no: 'SC-OLD', customer: 'ลูกค้า' }, product: 'worker', p: { worker: { fabric: 'TC' } } }))
  api.takeInbox()
  assert.equal(api.validate().some(m => m.hard), false)
  assert.match(els.get('#doc').innerHTML, /ฉบับโรงงาน/)
})

test('ฟอร์มใบยืนยัน: เย็บอย่างเดียว สินค้าชื่อรวม ต้องเลือกชนิดเสื้อ · ใบลูกค้าแสดง "เย็บอย่างเดียว · ชนิด" ไม่มีชื่อกลุ่ม · สินค้าชื่อเดียวไม่ถาม', () => {
  const { api, els, v } = filled('svc_sew')
  v.garment = 'เสื้อกีฬา / เสื้อองค์กรพิมพ์ลาย'
  assert.ok(api.validate().some(m => m.hard && m.id === 'fld_p_garment_kind'))
  v.garment_kind = 'เสื้อองค์กรพิมพ์ลาย'
  assert.equal(api.validate().some(m => m.id === 'fld_p_garment_kind'), false)
  api.renderDoc()
  const doc = els.get('#doc').innerHTML
  assert.match(doc, /ประเภทสินค้า<\/span><b>เย็บอย่างเดียว · เสื้อองค์กรพิมพ์ลาย<\/b>/)
  assert.equal(doc.includes('เสื้อกีฬา / เสื้อองค์กร'), false)
  v.garment = 'เสื้อโปโล'
  delete v.garment_kind
  assert.equal(api.validate().some(m => m.id === 'fld_p_garment_kind'), false)
  api.renderDoc()
  assert.match(els.get('#doc').innerHTML, /ประเภทสินค้า<\/span><b>เย็บอย่างเดียว · เสื้อโปโล<\/b>/)
})

test('ฟอร์มใบยืนยัน: ถุงผ้าใบเก่า "ถุงผ้าทั่วไป / ถุงช้อปปิ้ง" เปิดแล้วเป็น "ถุงผ้า" · ตัวเลือกชนิดสินค้าไม่มีชื่อรวม', () => {
  const { api, store } = boot()
  store.set('pp142.confirmation.inbox', JSON.stringify({ h: { doc_no: 'SC-BAG', customer: 'ลูกค้า' }, product: 'bag', p: { bag: { usage: 'ถุงผ้าทั่วไป / ถุงช้อปปิ้ง' } } }))
  api.takeInbox()
  assert.equal(api.scope('p').usage, 'ถุงผ้า')
  const opts = (k, id) => api.PRODUCTS[k].sections.flatMap(s => s.fields).find(f => f.id === id).options
  assert.equal(opts('bag', 'usage').some(o => o.includes(' / ')), false)
  assert.equal(opts('premium', 'item').some(o => o.includes(' / ')), false)
})

test('ฟอร์มใบยืนยัน: ใบลูกค้าป้ายผ้าเห็นรางสอด ตาไก่ · สายคล้องเห็นกว้าง/ยาว · ถุงพับเห็นขนาดตอนพับ', () => {
  const show = (product, values, want) => {
    const { api, els, v } = filled(product)
    Object.assign(v, values)
    api.renderDoc()
    const doc = els.get('#doc').innerHTML
    for (const t of want) assert.ok(doc.includes(t), product + ': ' + t)
  }
  show('banner', { rail: ['ด้านบน'], rail_w: '5', rail_end: 'เปิดสองด้าน', eyelet: '4 มุม' }, ['รางสอด', 'ด้านบน', 'ขนาดรางสอด', 'ปลายราง', 'ตาไก่', '4 มุม'])
  show('lanyard', { width: '2', length: '90' }, ['ความกว้างสาย', 'ความยาวสาย'])
  show('foldable', { fold: 'พับเก็บในกระเป๋าตัวเอง', fold_dims_0: '10', fold_dims_1: '12' }, ['แบบพับเก็บ', 'ขนาดตอนพับ'])
})

test('ฟอร์มใบยืนยัน: กล่อง "ส่งใบเข้าระบบแล้ว" ไม่พิมพ์ลง PDF', () => {
  const html = readFileSync(new URL('../../production-confirmation.html', import.meta.url), 'utf8')
  const print = /@media print\{([\s\S]*?)\n\}/.exec(html)[1]
  assert.match(print, /#afterSave[^{]*\{display:none!important\}/)
})

test('ฟอร์มใบยืนยัน: บันทึกเข้าระบบซ้ำ ไม่พารูป base64 ไปกับลายเซ็นฟอร์ม (sent_sig) ทั้งในใบที่ส่งและในเครื่อง', async () => {
  const { api, store, s, v } = filled()
  v.size_sets = ['ไซซ์ผู้ใหญ่']
  v.sizes = [{ label: 'ขาว', q: { M: '10' } }]
  const big = 'data:image/jpeg;base64,' + 'A'.repeat(50000)
  s.imgs = [{ name: 'a.jpg', src: big, w: 10, h: 10 }]
  api.imgPrep.copy = async () => ({ data: 'data:image/jpeg;base64,small' })
  await ready(api)
  api.saveToSystem()
  v.sizes[0].q.M = '12'
  await ready(api)
  api.saveToSystem()
  const out = sent(store)
  assert.equal('sent_sig' in out, false)
  assert.equal('pickOpen' in out, false)
  assert.ok(api.state.sent_sig.length < 100)
})

test('ฟอร์มใบยืนยัน: "แก้ไขครั้งที่" เป็นทศนิยมหรือติดลบ ต้องแก้ก่อน · จำนวนเต็มผ่าน', () => {
  const { api, s } = filled()
  for (const rev of ['1.5', '-1', 'abc']) {
    s.h.rev = rev
    assert.ok(api.validate().some(m => m.hard && m.id === 'fld_h_rev'), rev)
  }
  for (const rev of ['', '0', '2']) {
    s.h.rev = rev
    assert.equal(api.validate().some(m => m.id === 'fld_h_rev'), false, rev)
  }
})

test('ฟอร์มใบยืนยัน: ผลิตเผื่อเสียเกิน 100,000 ถือว่าพิมพ์ผิด บันทึกไม่ได้', () => {
  const { api, store, v } = filled()
  v.size_sets = ['ไซซ์ผู้ใหญ่']
  v.sizes = [{ label: 'a', q: { M: '10' } }]
  v.spare = '3000000000'
  assert.ok(api.validate().some(m => m.hard && m.id === 'fld_p_spare' && /มากเกินไป/.test(m.why)))
  api.saveToSystem()
  assert.equal(store.has(OUTBOX), false)
  v.spare = '5'
  assert.equal(api.validate().some(m => m.id === 'fld_p_spare'), false)
})

test('ฟอร์มใบยืนยัน: ยังไม่มีจำนวนเลย บันทึกเข้าระบบไม่ได้ (ระบบรับงาน 0 ชิ้นไม่ได้)', () => {
  const { api, store, g, v } = filled()
  v.size_sets = ['ไซซ์ผู้ใหญ่']
  v.sizes = [{ label: 'ขาว', q: {} }]
  api.saveToSystem()
  assert.equal(store.has(OUTBOX), false)
  assert.match(g.alerts.at(-1), /ยังไม่มีจำนวน/)
})

test('ฟอร์มใบยืนยัน: ไฟล์ที่บันทึก (.json) มีฉบับคัดสำหรับหน้ารับงาน (sys) เหมือนที่ส่งเข้าระบบ', () => {
  const { api, v } = filled()
  v.size_sets = ['ไซซ์ผู้ใหญ่', 'ไซซ์เด็ก']
  v.sizes = [{ label: 'ขาว', q: { M: '10', 'เด็ก S': '5' } }]
  v.size_sets = ['ไซซ์ผู้ใหญ่']
  const sys = api.systemCopy()
  assert.deepEqual(Object.keys(sys.p), ['tshirt'])
  assert.deepEqual(sys.p.tshirt.sizes[0].q, { M: '10' })
  const html = readFileSync(new URL('../../production-confirmation.html', import.meta.url), 'utf8')
  assert.match(html, /act==='savefile'[^\n]*sys:systemCopy\(\)/)
})

test('ฟอร์มใบยืนยัน: ชุดไซซ์ "อื่นๆ" พิมพ์ไซซ์เองได้ · เป็นคอลัมน์ในตารางจำนวน · นับยอด · ส่งเข้าระบบครบ', () => {
  for (const product of ['tshirt', 'svc_sew', 'svc_cut_sew']) {
    const { api, v } = filled(product)
    v.size_sets = ['ไซซ์เด็ก', 'อื่นๆ']
    v.size_sets__other = 'เด็ก 2XL, 10 ปี,\n12 ปี , เด็ก M'
    v.sizes = [{ label: 'สีขาว', q: { 'เด็ก M': 5, 'เด็ก 2XL': 3, '10 ปี': 2, '12 ปี': 1, 'ไม่ได้เลือก': 9 } }]
    assert.equal(api.totalQty(), 11, `${product}: นับเฉพาะคอลัมน์ที่มี (ไม่นับไซซ์ที่ไม่ได้เลือก · เด็ก M ซ้ำไม่นับสองครั้ง)`)
    const sys = api.systemCopy().p[product]
    assert.equal(sys.size_sets__other, 'เด็ก 2XL, 10 ปี,\n12 ปี , เด็ก M')
    assert.deepEqual(Object.keys(sys.sizes[0].q).sort(), ['10 ปี', '12 ปี', 'เด็ก 2XL', 'เด็ก M'].sort())
    v.size_sets__other = ''
    assert.ok(api.validate().some(m => m.id === 'fld_p_size_sets'), `${product}: ติ๊กอื่นๆ แต่ไม่พิมพ์ไซซ์ = ฟอร์มเตือน`)
  }
})

test('ฟอร์มใบยืนยัน: ใบสั่งซ้ำจากงานเดิม ต้องใส่เลขที่ใบใหม่ · ส่งเข้าระบบเป็นใบใหม่พร้อมเลขงานเดิมและรูปเดิม', async () => {
  const store = new Map()
  const img = 'data:image/jpeg;base64,AAAA'
  store.set('pp142.confirmation.inbox', JSON.stringify({
    h: { doc_no: '', rev: '', customer: 'ลูกค้า', job_name: 'เสื้อทีม', due_date: '', sample: 'ไม่ขึ้นตัวอย่าง' },
    product: 'tshirt', p: { tshirt: { size_sets: ['ไซซ์ผู้ใหญ่'], sizes: [{ label: 'ขาว', q: { M: '10' } }] } },
    imgs: [{ name: 'หน้า', src: img }], reorder: { no: 'SC-OLD', id: 'job-old', route: 'print_dtf', develop: false },
  }))
  const { api, g } = boot('', { store })
  api.takeInbox()
  assert.deepEqual(api.state.reorder, { no: 'SC-OLD', id: 'job-old', route: 'print_dtf', develop: false })
  assert.equal(api.revising(), false)
  assert.match(api.state.h.issue_date, /^\d{4}-\d{2}-\d{2}$/)
  api.imgPrep.copy = async m => ({ data: m.src })
  Object.assign(api.state.h, { doc_no: 'SC-OLD', due_date: '2099-12-20', admin: 'แอด', contact: 'ก', phone: '1', delivery: 'ลูกค้ารับเองที่โรงงาน' })
  api.saveToSystem()
  assert.equal(store.has(OUTBOX), false)
  assert.match(g.alerts.at(-1), /ใบสั่งซ้ำต้องใช้เลขที่ใบใหม่/)
  api.state.h.doc_no = 'SC-NEW'
  g.confirmRet = false
  api.saveToSystem()
  assert.equal(store.has(OUTBOX), false)
  g.confirmRet = true
  await ready(api)
  api.saveToSystem()
  const out = sent(store)
  assert.equal(out.h.doc_no, 'SC-NEW')
  assert.deepEqual(out.reorder, { no: 'SC-OLD', id: 'job-old', route: 'print_dtf', develop: false })
  assert.equal(out.revise_job, undefined)
  assert.deepEqual(out.mockups, [{ name: 'หน้า', data: img }])
})

test('ฟอร์มใบยืนยัน: แก้ใบของงานสั่งซ้ำ ยังจำเลขงานเดิม · ใบใหม่ / ล้างฟอร์ม ไม่ติดเลขงานเดิม', () => {
  const { api } = boot()
  api.loadData({ h: { doc_no: 'SC-NEW', customer: 'x' }, p: { tshirt: {} }, product: 'tshirt', from_job: true, reorder: { no: 'SC-OLD', id: 'job-old', route: 'plain', develop: false } }, 'x')
  assert.deepEqual(api.state.reorder, { no: 'SC-OLD', id: 'job-old', route: 'plain', develop: false })
  assert.equal(api.revising(), true)
  api.startOver(false)
  assert.equal(api.state.reorder, undefined)
})

const reorderInbox = (extra = {}) => JSON.stringify({
  h: { doc_no: '', customer: 'ลูกค้า', job_name: 'เสื้อทีม', due_date: '', sample: 'ไม่ขึ้นตัวอย่าง', admin: 'แอด', contact: 'ก', phone: '1', delivery: 'ลูกค้ารับเองที่โรงงาน' },
  product: 'tshirt', p: { tshirt: { size_sets: ['ไซซ์ผู้ใหญ่'], sizes: [{ label: 'ขาว', q: { M: '10' } }] } },
  reorder: { no: 'SC-OLD', id: 'job-old', route: 'plain', develop: false }, ...extra,
})

test('ฟอร์มใบยืนยัน: ใบสั่งซ้ำที่ดึงรูปเดิมไม่ได้ บอกเลขรูป · กดบันทึกแล้วบอกให้ลบรูป ไม่ค้างที่ "กำลังเตรียมรูป"', () => {
  const store = new Map([['pp142.confirmation.inbox', reorderInbox({ imgs: [{ name: 'หน้า', src: '' }] })]])
  const { api, g, els } = boot('', { store })
  api.takeInbox()
  assert.match(els.get('#afterSave').innerHTML, /รูปที่ 1 ดึงจากงานเดิมไม่ได้/)
  Object.assign(api.state.h, { doc_no: 'SC-NEW', due_date: '2099-12-20' })
  api.saveToSystem()
  assert.equal(store.has(OUTBOX), false)
  assert.match(g.alerts.at(-1), /เปิดรูปที่ 1 ไม่ได้ ลบรูปนั้น/)
})

test('ฟอร์มใบยืนยัน: เปิดใบสั่งซ้ำทับใบที่กรอกค้างยังไม่บันทึก ต้องถามก่อน · ตอบไม่ = ใบเดิมอยู่ครบ', () => {
  const store = new Map()
  const { api, g } = boot('', { store })
  Object.assign(api.state.h, { doc_no: '', customer: 'ลูกค้าที่กรอกค้าง' })
  store.set('pp142.confirmation.inbox', reorderInbox())
  g.confirmRet = false
  api.takeInbox()
  assert.equal(api.state.h.customer, 'ลูกค้าที่กรอกค้าง')
  assert.equal(api.state.reorder, undefined)
})

test('ฟอร์มใบยืนยัน: ใบสั่งซ้ำที่ค้างในเครื่อง เปิดฟอร์มใหม่ยังขึ้นแถบสั่งซ้ำ (มีปุ่ม "ไม่ใช่ใบสั่งซ้ำ")', () => {
  const store = new Map([['pp142.confirmation.inbox', reorderInbox()]])
  const first = boot('', { store })
  first.api.takeInbox()
  const again = boot('', { store })
  assert.match(again.els.get('#afterSave').innerHTML, /ใบสั่งซ้ำจากงาน SC-OLD[\s\S]*data-act="dropreorder"/)
  assert.deepEqual(again.api.state.reorder, { no: 'SC-OLD', id: 'job-old', route: 'plain', develop: false })
})

test('ฟอร์มใบยืนยัน: กางเกงมวยไทย เลือกรูปทรงผ่าข้างแล้วต้องบอกความสูงและการเก็บขอบผ่า · ขลิบต้องมีสี · ไม่ผ่าข้างไม่ถาม', () => {
  const { api } = boot()
  api.state.product = 'muaythai'
  api.state.pickOpen = false
  const v = api.scope('p')
  const slitIssues = () => api.validate().map(m => m.id.replace(/^fld_p_/, '')).filter(id => /^slit_/.test(id))
  assert.equal(v.drawstring, 'ไม่มี')
  v.side_slit = 'ไม่ผ่าข้าง'
  assert.deepEqual(slitIssues(), [])
  v.side_slit = 'ผ่าโค้งตัวยู'
  assert.deepEqual(slitIssues().sort(), ['slit_edge', 'slit_height'])
  Object.assign(v, { slit_height: 'ผ่าสูง', slit_edge: 'ขลิบสีตัดกัน' })
  assert.deepEqual(slitIssues(), ['slit_edge_color'])
  v.slit_edge_color = 'ทอง'
  assert.deepEqual(slitIssues(), [])
})

test('ฟอร์มใบยืนยัน: ใบกางเกงมวยไทยรุ่นก่อน ("ผ่าข้าง") เปิดได้ เห็นค่าเดิมเลือกไว้ ไม่บังคับกรอกช่องผ่าข้างใหม่ · ทรงเดิมไม่เปลี่ยนชื่อ', () => {
  const { api } = boot()
  api.loadData({ h: { doc_no: 'SC-MT', customer: 'x' }, product: 'muaythai', p: { muaythai: { cut: 'ทรงมวยไทยมาตรฐาน', side_slit: 'ผ่าข้าง', waist: 'ยางยืดกว้างมาตรฐาน' } }, from_job: true }, 'x')
  const v = api.scope('p')
  assert.equal(v.cut, 'ทรงมวยไทยมาตรฐาน')
  assert.equal(v.side_slit, 'ผ่าข้าง')
  const html = api.fieldHTML(api.allFields().find(f => f.id === 'side_slit'), 'p', v)
  assert.match(html, /value="ผ่าข้าง" checked/)
  assert.match(html, /ค่าจากใบเดิม/)
  const ids = api.validate().map(m => m.id.replace(/^fld_p_/, ''))
  assert.deepEqual(ids.filter(id => /slit|cut|drawstring|waist$/.test(id)), [])
  assert.match(api.valText(api.allFields().find(f => f.id === 'side_slit'), v), /ผ่าข้าง/)
})

test('ฟอร์มใบยืนยัน: รูปทรงผ่าข้าง "อื่นๆ" ยังต้องบอกความสูงและการเก็บขอบผ่า', () => {
  const { api } = boot()
  api.state.product = 'muaythai'
  api.state.pickOpen = false
  const v = api.scope('p')
  Object.assign(v, { side_slit: 'อื่นๆ', side_slit__other: 'ผ่าหยัก' })
  const ids = api.validate().map(m => m.id.replace(/^fld_p_/, '')).filter(id => /^slit_|^side_slit/.test(id))
  assert.deepEqual(ids.sort(), ['slit_edge', 'slit_height'])
})

test('ฟอร์มใบยืนยัน: ใบยืนยันผลิตจริงจากตัวอย่าง (งาน Develop) บอกให้แก้จำนวน · จำนวนยังเท่าตัวอย่างถามแยก · ยืนยันว่าชิ้นตัวอย่างไม่นับรวม', () => {
  const store = new Map([['pp142.confirmation.inbox', JSON.stringify({
    h: { doc_no: '', customer: 'ลูกค้า', job_name: 'เสื้อทีม', due_date: '', sample: 'ไม่ขึ้นตัวอย่าง', admin: 'แอด', contact: 'ก', phone: '1', delivery: 'ลูกค้ารับเองที่โรงงาน' },
    product: 'tshirt', p: { tshirt: { size_sets: ['ไซซ์ผู้ใหญ่'], sizes: [{ label: 'ขาว', q: { M: '2' } }] } },
    reorder: { no: 'SC-DEV', id: 'job-dev', route: 'plain', develop: true, qty: 2 },
  })]])
  const { api, g, els, confirms } = boot('', { store })
  api.takeInbox()
  assert.match(els.get('#afterSave').innerHTML, /ใบยืนยันผลิตจริงจากตัวอย่าง SC-DEV/)
  assert.match(els.get('#afterSave').innerHTML, /แก้จำนวนเป็นจำนวนผลิตจริง/)
  assert.match(els.get('#afterSave').innerHTML, />ไม่ผูกกับตัวอย่าง SC-DEV</)
  Object.assign(api.state.h, { doc_no: 'SC-DEV' })
  api.saveToSystem()
  assert.match(g.alerts.at(-1), /ใบยืนยันผลิตจริงต้องใช้เลขที่ใบใหม่/)
  Object.assign(api.state.h, { doc_no: 'SC-PROD', due_date: '2099-12-20' })
  g.confirmRet = false
  api.saveToSystem()
  assert.equal(store.has(OUTBOX), false)
  assert.match(confirms.at(-1), /จำนวนรวม 2 ตัว ยังเท่าจำนวนตัวอย่าง/)
  confirms.length = 0
  g.confirmRet = m => /ยังเท่าจำนวนตัวอย่าง/.test(m)
  api.saveToSystem()
  assert.equal(confirms.length, 2)
  assert.equal(store.has(OUTBOX), false)
  api.scope('p').sizes = [{ label: 'ขาว', q: { M: '300' } }]
  g.confirmRet = true
  confirms.length = 0
  api.saveToSystem()
  assert.equal(confirms.length, 1)
  assert.match(confirms[0], /บันทึกใบยืนยันผลิตจริง SC-PROD \(จากตัวอย่าง SC-DEV\)/)
  assert.match(confirms[0], /ชิ้นตัวอย่างไม่นับรวม/)
  const out = sent(store)
  assert.equal(out.summary.qty, 300)
  assert.equal(out.reorder.develop, true)
})

test('ฟอร์มใบยืนยัน: รูปใหม่ส่งเข้าระบบเป็น ref ของ IndexedDB (รูปเต็มขนาด) ไม่ใส่ base64 ใน localStorage', async () => {
  const { api, store, s, v } = filled()
  v.size_sets = ['ไซซ์ผู้ใหญ่']
  v.sizes = [{ label: 'ขาว', q: { M: '10' } }]
  s.imgs = [{ name: 'หน้า', src: 'data:image/jpeg;base64,' + 'B'.repeat(1000), w: 2400, h: 1600, ref: 'img-a1-b2' }]
  api.imgPrep.copy = async () => ({ ref: 'img-sys-1' })
  await ready(api)
  api.saveToSystem()
  const out = sent(store)
  assert.deepEqual(out.mockups, [{ name: 'หน้า', ref: 'img-sys-1' }])
  assert.equal(JSON.stringify(out).includes('BBBB'), false)
})

test('ฟอร์มใบยืนยัน: รูปที่ฝาก IndexedDB แล้ว เก็บในเครื่องแค่ ref · ลายเซ็นฟอร์มไม่เปลี่ยนตอนดึงรูปคืน', () => {
  const { api } = boot()
  const st = { h: { doc_no: 'X' }, p: {}, product: 'tshirt', imgs: [{ name: 'a', src: 'data:image/jpeg;base64,QQ', ref: 'img-a1-b2' }, { name: 'b', src: 'data:image/jpeg;base64,RR' }], callouts: [] }
  const saved = api.persistable(st)
  assert.deepEqual(saved.imgs, [{ name: 'a', src: '', ref: 'img-a1-b2' }, { name: 'b', src: 'data:image/jpeg;base64,RR' }])
  assert.equal(st.imgs[0].src, 'data:image/jpeg;base64,QQ')
  assert.equal(api.formSig(st), api.formSig(saved))
})

test('ฟอร์มใบยืนยัน: เตรียมรูปไม่สำเร็จ = ไม่ส่งใบ บอกให้เลือกรูปใหม่', async () => {
  const { api, store, s, v, g } = filled()
  v.size_sets = ['ไซซ์ผู้ใหญ่']
  v.sizes = [{ label: 'ขาว', q: { M: '10' } }]
  s.imgs = [{ name: 'หน้า', src: 'data:image/jpeg;base64,QQ', w: 10, h: 10 }]
  api.imgPrep.copy = async () => null
  await ready(api)
  api.saveToSystem()
  assert.equal(store.has(OUTBOX), false)
  assert.match(g.alerts.at(-1), /เปิดรูปที่ 1 ไม่ได้/)
})

test('ฟอร์มใบยืนยัน: กดบันทึกตอนสำเนารูปยังไม่เสร็จ = บอกให้รอ ไม่ส่ง · เสร็จแล้วกดอีกครั้งส่งได้ทันที (ไม่รอ async หลังกด)', async () => {
  const { api, store, s, v, g } = filled()
  v.size_sets = ['ไซซ์ผู้ใหญ่']
  v.sizes = [{ label: 'ขาว', q: { M: '10' } }]
  s.imgs = [{ name: 'หน้า', src: 'data:image/jpeg;base64,QQ', w: 10, h: 10, ref: 'img-a-1' }]
  let finish
  api.imgPrep.copy = () => new Promise(r => { finish = r })
  api.saveToSystem()
  assert.equal(store.has(OUTBOX), false)
  assert.match(g.alerts.at(-1), /กำลังเตรียมรูปม็อคอัพ/)
  for (let i = 0; i < 5; i++) await new Promise(r => setImmediate(r))
  finish({ ref: 'img-sys-2' })
  for (let i = 0; i < 5; i++) await new Promise(r => setImmediate(r))
  const ret = api.saveToSystem()
  assert.equal(ret, undefined)
  assert.deepEqual(sent(store).mockups, [{ name: 'หน้า', ref: 'img-sys-2' }])
  assert.equal(api.sysCopies.has('data:image/jpeg;base64,QQ'), true, 'ส่งแล้วเตรียมสำเนาชุดใหม่ (ชุดเดิมระบบลบทิ้ง)')
})

test('ฟอร์มใบยืนยัน: แอดมินเลือกฉบับโรงงานในฟอร์มก่อนรับงาน เห็นครบทุกช่อง ช่องเซ็น 3 ช่องว่างทั้งหมด · สลับกลับเป็นฉบับลูกค้าแล้วเหมือนเดิม', () => {
  const { api, els, s, v } = filled()
  Object.assign(s.h, FACTORY_HEAD)
  withFactoryDetails(v)
  api.renderDoc()
  const before = els.get('#doc').innerHTML
  api.setCopy('fac')
  api.renderDoc()
  const fac = els.get('#doc').innerHTML
  for (const t of FACTORY_TEXT) assert.ok(fac.includes(t), t)
  assert.ok(fac.includes('<small>เสื้อยืด (คอกลม / คอวี) · ฉบับโรงงาน</small>'))
  assert.match(fac, /เผื่อเสีย 7 ตัว/)
  assert.match(fac, /กำหนดส่งงาน/)
  assert.deepEqual(signBoxes(fac), ['ลูกค้า', 'ผู้อนุมัติ', 'ผู้ควบคุมการผลิต'])
  assert.equal(fac.includes('class="sg signed"'), false)
  api.setCopy('cust')
  api.renderDoc()
  assert.equal(els.get('#doc').innerHTML, before)
})

test('ฟอร์มใบยืนยัน: ชื่อไฟล์ PDF ฉบับโรงงานต่อท้าย "ฉบับโรงงาน" · ฉบับลูกค้าชื่อเดิม · ไฟล์ใบงาน (.json) ไม่เปลี่ยน', () => {
  const { api } = filled()
  assert.equal(api.pdfBase(), 'ใบยืนยัน SC-T1 ลูกค้า')
  api.setCopy('fac')
  assert.equal(api.pdfBase(), 'ใบยืนยัน SC-T1 ลูกค้า ฉบับโรงงาน')
  assert.equal(api.fileBase(), 'ใบยืนยัน SC-T1 ลูกค้า')
})

test('ฟอร์มใบยืนยัน: ฉบับที่เลือกไม่เก็บลงใบ · เริ่มใบใหม่กลับเป็นฉบับลูกค้า · ค่าแปลกไม่เปลี่ยนฉบับ', () => {
  const { api, s } = filled()
  api.setCopy('fac')
  api.setCopy('x')
  assert.equal(api.copyKind, 'fac')
  assert.equal('copyKind' in api.persistable(s), false)
  assert.equal(JSON.stringify(api.persistable(s)).includes('fac'), false)
  api.startOver(true)
  assert.equal(api.copyKind, 'cust')
})

test('ฟอร์มใบยืนยัน: เปิดดูจากระบบเป็นฉบับโรงงานเสมอ ไม่ว่าฟอร์มเลือกฉบับไหน', () => {
  const { api, store, els } = boot()
  api.setCopy('cust')
  store.set('pp142.confirmation.inbox', JSON.stringify({ view: true, h: { doc_no: 'SC-V', customer: 'ลูกค้า' }, product: 'tshirt', p: { tshirt: { spare: '3' } } }))
  api.takeInbox()
  assert.match(els.get('#doc').innerHTML, /ฉบับโรงงาน/)
  assert.equal(api.pdfBase(), 'ใบยืนยัน SC-V ลูกค้า ฉบับโรงงาน')
})

test('ฟอร์มใบยืนยัน: กางเกงทุกแบบเลือกขนาดยางเอวได้ 1 / 1.5 / 2 นิ้ว หรือพิมพ์เอง · ชุดที่ไม่มีกางเกงไม่ถาม', () => {
  const { api } = boot()
  const field = (key, v) => api.PRODUCTS[key].sections.flatMap(s => s.fields).find(f => f.id === 'waist_band' && api.visible(f, v))
  for (const [key, withPants, noPants] of [
    ['elephant', {}, null], ['muaythai', {}, null],
    ['pajama', { style: 'แขนยาว-ขายาว' }, { style: 'ชุดนอนกระโปรง (เดรส)' }],
    ['scrub', { set: 'กางเกงอย่างเดียว' }, { set: 'เสื้ออย่างเดียว' }],
    ['sport', { set: 'เสื้อ + กางเกง' }, { set: 'เสื้ออย่างเดียว' }],
    ['pe', { set: 'เสื้อ + กางเกงพละ' }, { set: 'เสื้ออย่างเดียว' }],
    ['jacket', { set: 'เสื้อ + กางเกงวอร์ม' }, { set: 'เสื้ออย่างเดียว' }],
    ['kids', { item: 'ชุดเซ็ตเสื้อ + กางเกง' }, { item: 'เดรส' }],
  ]) {
    const f = field(key, withPants)
    assert.ok(f, key)
    assert.deepEqual(f.options, ['1 นิ้ว', '1.5 นิ้ว', '2 นิ้ว'], key)
    assert.equal(f.other, true, key)
    if (noPants) assert.equal(field(key, noPants), undefined, key)
  }
  assert.equal(field('tshirt', {}), undefined)
})

test('ฟอร์มใบยืนยัน: ขนาดยางเอวพิมพ์ในฉบับโรงงาน (รวมขนาดที่พิมพ์เอง) · ฉบับลูกค้าไม่แสดง · ระบบได้รับ', () => {
  const { api, store, els, v } = filled('elephant')
  v.waist_band = 'อื่นๆ'
  v.waist_band__other = '1.25 นิ้ว'
  v.size_sets = ['FS']
  v.sizes = [{ label: 'ลายช้าง', q: { FS: '10' } }]
  api.renderDoc()
  assert.equal(els.get('#doc').innerHTML.includes('ขนาดยางเอว'), false)
  api.setCopy('fac')
  api.renderDoc()
  assert.match(els.get('#doc').innerHTML, /ขนาดยางเอว<\/span><b>[^<]*1\.25 นิ้ว/)
  api.saveToSystem()
  assert.equal(sent(store).p.elephant.waist_band__other, '1.25 นิ้ว')
})

test('ฟอร์มใบยืนยัน: กางเกงมวยไทยเย็บตามมาตรฐานโรงงาน ยังเลือกขนาดยางเอวได้และพิมพ์ในฉบับโรงงาน', () => {
  const { api, els, v } = filled('muaythai')
  v.waist_band = '2 นิ้ว'
  api.setCopy('fac')
  api.renderDoc()
  assert.match(els.get('#doc').innerHTML, /ขนาดยางเอว<\/span><b>[^<]*2 นิ้ว/)
})

test('ฟอร์มใบยืนยัน: ใบแบบประหยัดกระดาษ ชื่อช่องยาวขึ้นบรรทัดใหม่ ไม่ดันค่าล้นขอบคอลัมน์ (คอลัมน์ชื่อไม่ใช่ auto)', () => {
  const html = readFileSync(new URL('../../production-confirmation.html', import.meta.url), 'utf8')
  const rule = /\.cmp \.kv div\{grid-template-columns:([^;]+);/.exec(html)
  assert.ok(rule)
  assert.match(rule[1], /^fit-content\(\d+%\) minmax\(0,1fr\)$/)
})

test('ฟอร์มใบยืนยัน: ฉบับโรงงาน กล่องหัวข้อเก็บ margin ของหัวข้อไว้ในกล่อง (ตัวประมาณจำนวนหน้าวัดได้ตรงกับ PDF)', () => {
  const html = readFileSync(new URL('../../production-confirmation.html', import.meta.url), 'utf8')
  assert.match(html, /\.fac \.ds,\.fac \.fd-mock,\.fac \.close\{display:flow-root\}/)
})

test('ฟอร์มใบยืนยัน: ช่องเซ็นแบบเส้น · หัว "ในนาม" ชื่อลูกค้าในใบ / บริษัท ภาพพิมพ์142 จำกัด · ชื่อตำแหน่งใต้เส้น · เส้นวันที่ข้างๆ', () => {
  const { api, els, s } = filled()
  s.h.customer = 'บริษัท ตัวอย่าง <จำกัด>'
  api.renderDoc()
  const cust = signBlocks(els.get('#doc').innerHTML)
  assert.deepEqual(Object.keys(cust), ['ลูกค้า', 'ผู้อนุมัติ'])
  assert.equal(cust['ลูกค้า'].party, 'บริษัท ตัวอย่าง &lt;จำกัด&gt;')
  assert.equal(cust['ผู้อนุมัติ'].party, 'บริษัท ภาพพิมพ์142 จำกัด')
  assert.ok(Object.values(cust).every(x => !x.signed && x.mark === '' && x.date === '24/11/2569'))
  assert.equal(els.get('#doc').innerHTML.includes('(......'), false)
  api.setCopy('fac')
  api.renderDoc()
  const fac = signBlocks(els.get('#doc').innerHTML)
  assert.deepEqual(Object.keys(fac), ['ลูกค้า', 'ผู้อนุมัติ', 'ผู้ควบคุมการผลิต'])
  assert.equal(fac['ผู้ควบคุมการผลิต'].party, 'บริษัท ภาพพิมพ์142 จำกัด')
  s.h.customer = '  '
  api.renderDoc()
  assert.equal(signBlocks(els.get('#doc').innerHTML)['ลูกค้า'].party, 'ลูกค้า')
})

test('ฟอร์มใบยืนยัน: เส้นวันที่ทุกช่องเซ็นระบบใส่วันที่ออกใบให้ · ลายเซ็นจากระบบก็ใช้วันที่ออกใบ · ไม่มีวันที่ออกใบ = เว้นว่าง', () => {
  const { api, els, s } = filled()
  api.renderDoc()
  assert.deepEqual(Object.values(signBlocks(els.get('#doc').innerHTML)).map(x => x.date), ['24/11/2569', '24/11/2569'])
  s.h.issue_date = ''
  api.renderDoc()
  assert.deepEqual(Object.values(signBlocks(els.get('#doc').innerHTML)).map(x => x.date), ['', ''])
  const b = boot()
  b.store.set('pp142.confirmation.inbox', JSON.stringify({ view: true, h: { doc_no: 'SC-D', customer: 'ลูกค้า', issue_date: '2026-11-20' }, product: 'tshirt', p: { tshirt: {} },
    customer_sig: { src: 'https://files.test/f/mockups/SC-D/s.png?sig=1', signed_on: '2026-11-26', rev: 0, current_rev: 0 } }))
  b.api.takeInbox()
  const fac = signBlocks(b.els.get('#doc').innerHTML)
  assert.equal(fac['ลูกค้า'].signed, true)
  assert.deepEqual(Object.values(fac).map(x => x.date), ['20/11/2569', '20/11/2569', '20/11/2569'])
})

test('ฟอร์มใบยืนยัน: ชุดนอนเลือก ผู้ใหญ่ / เด็ก · เด็กมีแบบของเด็ก ไม่มีตาราง FS/PS · ชุดไซซ์เปลี่ยนตาม', () => {
  const { api, v } = filled('pajama')
  const field = id => api.allFields().find(f => f.id === id)
  assert.equal(v.wearer, 'ผู้ใหญ่')
  assert.deepEqual(v.size_sets, ['ไซซ์ผู้ใหญ่'])
  assert.ok(api.visible(field('style'), v) && !api.visible(field('kid_style'), v))

  v.wearer = 'เด็ก'
  api.pajamaWearer(v)
  assert.deepEqual(v.size_sets, ['ไซซ์เด็ก'])
  assert.ok(!api.visible(field('style'), v) && api.visible(field('kid_style'), v))
  assert.ok(!field('kid_style').options.includes('Braless') && field('kid_style').options.includes('ชุดหมี (จั๊มสูท)'))
  v.kid_style = 'ชุดหมี (จั๊มสูท)'
  assert.equal(api.visible(field('waist_band'), v), false)
  v.size_sets = ['ไซซ์เด็ก', 'FS']
  assert.deepEqual(field('sizes').chart(v), [])

  v.wearer = 'ผู้ใหญ่'
  api.pajamaWearer(v)
  assert.deepEqual(v.size_sets, ['ไซซ์เด็ก', 'FS'], 'เลือกผสมไว้เอง ไม่เปลี่ยนให้')
  v.size_sets = ['ไซซ์เด็กเล็ก']
  api.pajamaWearer(v)
  assert.deepEqual(v.size_sets, ['ไซซ์ผู้ใหญ่'])
})

test('ฟอร์มใบยืนยัน: ใบชุดนอนเก่าที่ยังไม่มีช่อง "สำหรับ" เปิดแล้วเป็นผู้ใหญ่ แบบเดิมยังอยู่', () => {
  const { api } = boot()
  api.loadData({ h: { doc_no: 'SC-PJ', customer: 'x' }, product: 'pajama', p: { pajama: { style: 'แขนยาว-ขายาว' } } }, 'x')
  const v = api.scope('p')
  assert.equal(v.wearer, 'ผู้ใหญ่')
  assert.equal(v.style, 'แขนยาว-ขายาว')
  assert.equal(api.validate().some(m => m.id === 'fld_p_wearer' || m.id === 'fld_p_style'), false)
})

const INBOX = 'pp142.confirmation.inbox'
const seedOf = over => ({ develop_seed: { no: 'DEV-2612-004', product: 'pajama', job_name: 'ชุดนอน (เด็ก)', wearer: 'เด็ก', material: 'ผ้าซาตินเงา', notes: 'จากงาน R&D DEV-2612-004 · ผลตัวอย่าง: ผ่าน ใช้ได้', ...over } })

test('ฟอร์มใบยืนยัน: เปิดจากงาน R&D ที่ผ่าน → ใบใหม่ สินค้า ชื่องาน ผ้า เด็ก และหมายเหตุมาให้ · ยังไม่ถือว่าบันทึกแล้ว', () => {
  const { api, store } = boot()
  store.set(INBOX, JSON.stringify(seedOf()))
  api.takeInbox()
  assert.equal(store.has(INBOX), false)
  const s = api.state, v = api.scope('p')
  assert.equal(s.product, 'pajama')
  assert.equal(s.pickOpen, false)
  assert.equal(s.h.job_name, 'ชุดนอน (เด็ก)')
  assert.equal(s.h.doc_no, undefined)
  assert.equal(s.reorder, undefined)
  assert.deepEqual([v.fabric, v.fabric__other], ['อื่นๆ', 'ผ้าซาตินเงา'])
  assert.equal(v.wearer, 'เด็ก')
  assert.deepEqual(v.size_sets, ['ไซซ์เด็ก'])
  assert.match(v.notes, /DEV-2612-004/)
  assert.equal(s.develop_seed, undefined)
  assert.notEqual(s.sent_sig, api.formSig(s))
  const sys = api.systemCopy()
  assert.equal(sys.p.pajama.notes, v.notes)
})

test('ฟอร์มใบยืนยัน: งาน R&D ผ้าตรงตัวเลือกใช้ตัวเลือกนั้น · สินค้าที่ไม่มีช่องผ้าใส่ผ้าในหมายเหตุ · เสื้อเด็กใช้ชุดไซซ์เด็ก', () => {
  const a = boot()
  const fabric = a.api.PRODUCTS.tshirt.sections[0].fields.find(f => f.id === 'fabric').options[0]
  a.store.set(INBOX, JSON.stringify(seedOf({ product: 'tshirt', material: fabric })))
  a.api.takeInbox()
  const v = a.api.scope('p')
  assert.equal(v.fabric, fabric)
  assert.deepEqual(v.size_sets, ['ไซซ์เด็ก'])
  assert.doesNotMatch(v.notes, /ผ้า \/ วัสดุ:/)

  const b = boot()
  b.store.set(INBOX, JSON.stringify(seedOf({ product: 'premium', wearer: '', material: 'กระดาษอาร์ต 260 แกรม' })))
  b.api.takeInbox()
  assert.match(b.api.scope('p').notes, /ผ้า \/ วัสดุ: กระดาษอาร์ต 260 แกรม$/)
})

test('ฟอร์มใบยืนยัน: งาน R&D สินค้าใหม่ที่ฟอร์มไม่มี ให้เลือกสินค้าก่อน แล้วเติมรายละเอียดให้ครั้งเดียว', () => {
  const { api, store } = boot()
  store.set(INBOX, JSON.stringify(seedOf({ product: '', job_name: 'เป้สะพายหลัง', wearer: '', material: 'ผ้าใบเคลือบกันน้ำ' })))
  api.takeInbox()
  assert.equal(api.state.pickOpen, true)
  assert.equal(api.state.h.job_name, 'เป้สะพายหลัง')
  assert.equal(api.state.develop_seed.material, 'ผ้าใบเคลือบกันน้ำ')
  assert.equal(api.systemCopy().develop_seed, undefined)
  api.state.product = 'bag'
  api.applyDevelopSeed(api.state.develop_seed)
  const v = api.scope('p')
  assert.deepEqual([v.fabric, v.fabric__other], ['อื่นๆ', 'ผ้าใบเคลือบกันน้ำ'])
  assert.match(v.notes, /DEV-2612-004/)
  assert.equal(api.state.develop_seed, undefined)
})

test('ฟอร์มใบยืนยัน: เปิดจากงาน R&D ทับใบที่กรอกค้าง → เก็บใบเดิมไว้ให้เปิดคืนได้', () => {
  const { api, store } = boot()
  api.state.h.customer = 'ลูกค้าเดิม'
  store.set(INBOX, JSON.stringify(seedOf()))
  api.takeInbox()
  assert.equal(api.state.h.customer, undefined)
  assert.equal(JSON.parse(store.get('phappim-confirm-v1.prev'))[0].form.h.customer, 'ลูกค้าเดิม')
})

test('ฟอร์มใบยืนยัน: เวลานัดส่งงานเลือกเป็นแบบ 24 ชม. (00–23) ไม่ใช้ช่องเวลาของเบราว์เซอร์ที่ขึ้น AM/PM', () => {
  const { api } = boot()
  const field = api.HEADER.flatMap(sec => sec.fields).find(f => f.id === 'due_time')
  const html = api.fieldHTML(field, 'h', { due_time: '14:30' })
  assert.doesNotMatch(html, /type="time"|AM|PM/)
  const hours = [...html.matchAll(/data-part="h"[\s\S]*?<\/select>/g)][0][0]
  assert.deepEqual([...hours.matchAll(/<option value="(\d\d)"/g)].map(m => m[1]), Array.from({ length: 24 }, (_, i) => String(i).padStart(2, '0')))
  assert.match(html, /<option value="14" selected>14<\/option>/)
  assert.match(html, /<option value="30" selected>30<\/option>/)
  assert.match(api.fieldHTML(field, 'h', { due_time: '09:07' }), /<option value="07" selected>07<\/option>/)
  assert.doesNotMatch(api.fieldHTML(field, 'h', {}), /selected/)
})

test('ฟอร์มใบยืนยัน: รวมชั่วโมง + นาทีเป็นเวลา HH:MM · เลือกแค่ชั่วโมงได้ :00 · ไม่เลือกชั่วโมง = ว่าง', () => {
  const { api } = boot()
  assert.equal(api.timeFrom('14', '30'), '14:30')
  assert.equal(api.timeFrom('00', ''), '00:00')
  assert.equal(api.timeFrom('23', '55'), '23:55')
  assert.equal(api.timeFrom('', '30'), '')
  assert.equal(api.timeFrom('24', '00'), '')
  assert.deepEqual(api.timeParts('08:45'), ['08', '45'])
  assert.deepEqual(api.timeParts('2:00 PM'), ['', ''])
})

test('ฟอร์มใบยืนยัน: ช่องวันที่เลือก วัน · เดือนไทย · ปี พ.ศ. ไม่ใช้ช่องวันที่ของเบราว์เซอร์ที่ขึ้น เดือน/วัน/ปี', () => {
  const { api } = boot()
  const field = api.HEADER.flatMap(sec => sec.fields).find(f => f.id === 'due_date')
  const html = api.fieldHTML(field, 'h', { due_date: '2026-12-20' })
  assert.doesNotMatch(html, /type="date"/)
  assert.match(html, /<option value="20" selected>20<\/option>/)
  assert.match(html, /<option value="12" selected>ธ\.ค\.<\/option>/)
  assert.match(html, /<option value="2026" selected>2569<\/option>/)
  assert.doesNotMatch(api.fieldHTML(field, 'h', {}), /selected/)
  const feb = api.fieldHTML(field, 'h', { due_date: '2027-02-10' })
  assert.match(feb, /<option value="28">28<\/option>/)
  assert.doesNotMatch(feb, /<option value="29">/)
})

test('ฟอร์มใบยืนยัน: รวม วัน เดือน ปี เป็น YYYY-MM-DD · เลือกไม่ครบหรือวันไม่มีจริง = ว่าง', () => {
  const { api } = boot()
  assert.equal(api.dateFrom({ y: '2026', m: '12', d: '20' }), '2026-12-20')
  assert.equal(api.dateFrom({ y: '2026', m: '', d: '20' }), '')
  assert.equal(api.dateFrom({ y: '2027', m: '02', d: '29' }), '')
  assert.deepEqual(api.dateParts('2026-02-30'), { y: '', m: '', d: '' })
  assert.deepEqual(api.dateParts('2026-01-05'), { y: '2026', m: '01', d: '05' })
})

const fspsRow = (doc, z) => new RegExp(`<tr><td><b>${z}</b></td>((?:<td>[^<]*</td>){4})</tr>`).exec(doc)?.[1].match(/<td>([^<]*)<\/td>/g).map(c => c.slice(4, -5))

test('ฟอร์มใบยืนยัน: กางเกงช้างเลือก FS กับ PS แยกกัน · ไม่มี Free size', () => {
  const { api } = filled('elephant')
  const sets = api.allFields().find(x => x.id === 'size_sets')
  assert.deepEqual(sets.options, ['FS', 'PS', 'ไซซ์ผู้ใหญ่'])
  assert.deepEqual(api.sizeCols({ size_sets: ['PS'] }), ['PS'])
})

test('ฟอร์มใบยืนยัน: กางเกงช้าง FS / PS มีช่องเอว ยืดได้ถึง สะโพก ยาว ใส่ค่ามาตรฐานไว้ให้ · PDF มีตารางขนาดสำเร็จทั้งฉบับลูกค้าและฝ่ายผลิต', () => {
  const { api, els, v } = filled('elephant')
  v.size_sets = ['FS', 'PS']
  v.sizes = [{ label: 'ลายช้าง', q: { FS: '10', PS: '5' } }]
  const f = api.allFields().find(x => x.id === 'fsps')
  assert.equal(api.visible(f, v), true)
  const html = api.fieldHTML(f, 'p', v)
  for (const [k, val] of [[0, '26'], [1, '32'], [2, '46'], [3, '38'], [4, '30'], [5, '40'], [6, '50'], [7, '39']]) {
    assert.match(html, new RegExp(`data-k="fsps_${k}" value="${val}"`))
  }
  for (const copy of ['cust', 'fac']) {
    api.setCopy(copy)
    api.renderDoc()
    const doc = els.get('#doc').innerHTML
    assert.match(doc, /ขนาดสำเร็จ \(นิ้ว\)/, copy)
    assert.deepEqual(fspsRow(doc, 'FS'), ['26', '32', '46', '38'], copy)
    assert.deepEqual(fspsRow(doc, 'PS'), ['30', '40', '50', '39'], copy)
  }
})

test('ฟอร์มใบยืนยัน: เลือกแค่ FS มีแต่แถว FS ทั้งในฟอร์มและ PDF · แก้ค่าได้ · ระบบได้รับ', () => {
  const { api, els, store, v } = filled('elephant')
  v.size_sets = ['FS']
  v.sizes = [{ label: 'ลายช้าง', q: { FS: '10' } }]
  v.fsps_3 = '37'
  v.fsps_2 = ''
  const html = api.fieldHTML(api.allFields().find(x => x.id === 'fsps'), 'p', v)
  assert.match(html, /data-k="fsps_3" value="37"/)
  assert.doesNotMatch(html, /data-k="fsps_4"/)
  api.setCopy('fac')
  api.renderDoc()
  const doc = els.get('#doc').innerHTML
  assert.deepEqual(fspsRow(doc, 'FS'), ['26', '32', '', '37'])
  assert.equal(fspsRow(doc, 'PS'), undefined)
  api.saveToSystem()
  assert.equal(sent(store).p.elephant.fsps_3, '37')
})

test('ฟอร์มใบยืนยัน: กางเกงช้างขาสั้นไม่มีความยาวมาตรฐาน · ใช้ตารางไซซ์ลูกค้าแล้วไม่มีช่อง FS / PS และไม่ส่งเข้าระบบ', () => {
  const { api, els, store, v } = filled('elephant')
  v.size_sets = ['FS']
  v.sizes = [{ label: 'ลายช้าง', q: { FS: '10' } }]
  v.cut = 'ขาสั้น'
  api.renderDoc()
  assert.deepEqual(fspsRow(els.get('#doc').innerHTML, 'FS'), ['26', '32', '46', ''])
  v.fsps_0 = '27'
  v.size_chart = 'ตารางไซซ์ของลูกค้า (แนบมา)'
  assert.equal(api.visible(api.allFields().find(x => x.id === 'fsps'), v), false)
  api.renderDoc()
  assert.doesNotMatch(els.get('#doc').innerHTML, /ขนาดสำเร็จ \(นิ้ว\)/)
  api.saveToSystem()
  assert.equal('fsps_0' in sent(store).p.elephant, false)
})

test('ฟอร์มใบยืนยัน: ใบกางเกงช้างเก่าที่เลือก "FS / PS" เปิดแล้วเป็น FS และ PS จำนวนไม่หาย · Free size ที่เลือกไว้ยังเห็นและเอาออกได้', () => {
  const store = new Map()
  const { s, v } = filled('elephant')
  v.size_sets = ['FS / PS', 'Free size']
  v.sizes = [{ label: 'ลายช้าง', q: { FS: '10', PS: '5', 'Free size': '2' } }]
  store.set('phappim-confirm-v1', JSON.stringify({ ...s, p: { elephant: v } }))
  const b = boot('', { store })
  const part = b.api.scope('p')
  assert.deepEqual(part.size_sets, ['FS', 'PS', 'Free size'])
  assert.deepEqual(b.api.sizeCols(part), ['FS', 'PS', 'Free size'])
  assert.equal(b.api.totalQty(), 17)
  const html = b.api.fieldHTML(b.api.allFields().find(x => x.id === 'size_sets'), 'p', part)
  assert.match(html, /value="Free size" checked/)
})

test('ฟอร์มใบยืนยัน: ถุงหอมเลือกชนิดผ้าแยกจากลายผ้า · ผ้าลายโรงงานต้องใส่รหัสลาย · ผ้าพื้นต้องใส่สีผ้า · PDF ทั้งสองฉบับเห็นชนิดผ้า', () => {
  const { api, els, v } = filled('sachet')
  const field = id => api.allFields().find(x => x.id === id)
  assert.deepEqual(field('fabric').options, ['ผ้าดิบ', 'ผ้าคอตตอน', 'ผ้าลินิน', 'ผ้าป่าน (กระสอบ)', 'ผ้าไมโคร (ซับลิเมชั่น)', 'ผ้าซาติน', 'ผ้าโปร่ง (ออแกนซ่า)'])
  assert.equal(field('fabric').label, 'ชนิดผ้า')
  assert.deepEqual(field('fabric_pattern').options, ['ผ้าพื้น (ไม่มีลาย)', 'ผ้าลายสำเร็จรูปของโรงงาน', 'ผ้าพิมพ์ลายตามแบบ'])
  assert.ok(api.validate().some(m => m.id === 'fld_p_fabric'), 'ยังไม่เลือกชนิดผ้า')
  assert.ok(api.validate().some(m => m.id === 'fld_p_fabric_pattern'), 'ยังไม่เลือกลายผ้า')
  v.fabric = 'ผ้าคอตตอน'
  v.fabric_pattern = 'ผ้าลายสำเร็จรูปของโรงงาน'
  assert.equal(api.visible(field('pattern_code'), v), true)
  assert.equal(api.visible(field('fabric_color'), v), false)
  assert.ok(api.validate().some(m => m.id === 'fld_p_pattern_code'))
  v.fabric_pattern = 'ผ้าพื้น (ไม่มีลาย)'
  assert.equal(api.visible(field('pattern_code'), v), false)
  assert.ok(api.validate().some(m => m.id === 'fld_p_fabric_color'))
  v.fabric_color = 'ครีม'
  assert.equal(api.validate().some(m => /^fld_p_(fabric|fabric_pattern|fabric_color|pattern_code)$/.test(m.id)), false)
  for (const copy of ['cust', 'fac']) {
    api.setCopy(copy)
    api.renderDoc()
    const doc = els.get('#doc').innerHTML
    assert.match(doc, /ชนิดผ้า/, copy)
    assert.match(doc, /ผ้าคอตตอน/, copy)
    assert.match(doc, /ผ้าพื้น \(ไม่มีลาย\)/, copy)
  }
})

test('ฟอร์มใบยืนยัน: ใบถุงหอมเก่าที่ช่องผ้าเก็บที่มาของลาย เปิดแล้วย้ายไปช่องลายผ้า รหัสลายไม่หาย และบอกให้เลือกชนิดผ้า · ผ้าโปร่งเดิมยังเป็นชนิดผ้า', () => {
  const store = new Map()
  const { s, v } = filled('sachet')
  v.fabric = 'ผ้าลายสำเร็จรูปของโรงงาน'
  v.pattern_code = 'L-12'
  store.set('phappim-confirm-v1', JSON.stringify({ ...s, p: { sachet: v } }))
  const b = boot('', { store })
  const part = b.api.scope('p')
  assert.equal(part.fabric_pattern, 'ผ้าลายสำเร็จรูปของโรงงาน')
  assert.equal(part.fabric, undefined)
  assert.equal(part.pattern_code, 'L-12')
  assert.equal(b.api.visible(b.api.allFields().find(x => x.id === 'pattern_code'), part), true)
  assert.ok(b.api.validate().some(m => m.id === 'fld_p_fabric'))

  const organza = new Map()
  organza.set('phappim-confirm-v1', JSON.stringify({ ...s, p: { sachet: { ...v, fabric: 'ผ้าโปร่ง (ออแกนซ่า)', pattern_code: undefined } } }))
  const o = boot('', { store: organza }).api.scope('p')
  assert.equal(o.fabric, 'ผ้าโปร่ง (ออแกนซ่า)')
  assert.equal(o.fabric_pattern, undefined)
})

test('ฟอร์มใบยืนยัน: ป้ายผ้ามีตาไก่ต้องใส่ขนาดรูตาไก่ (ทศนิยมได้) · ไม่มีตาไก่ไม่ถาม · PDF ทั้งสองฉบับเห็นขนาด', () => {
  const { api, els, v } = filled('banner')
  const size = api.allFields().find(x => x.id === 'eyelet_size')
  v.eyelet = 'ไม่มี'
  assert.equal(api.visible(size, v), false)
  v.eyelet = '4 มุม'
  assert.equal(api.visible(size, v), true)
  assert.equal(size.unit, 'ซม.')
  assert.ok(api.validate().some(m => m.id === 'fld_p_eyelet_size'))
  v.eyelet_size = '1.2'
  assert.equal(api.validate().some(m => m.id === 'fld_p_eyelet_size'), false)
  for (const copy of ['cust', 'fac']) {
    api.setCopy(copy)
    api.renderDoc()
    const doc = els.get('#doc').innerHTML
    assert.match(doc, /<span>ขนาดรูตาไก่<\/span><b>1\.2 ซม\.<\/b>/, copy)
  }
})

test('ฟอร์มใบยืนยัน: งานบริการติ๊ก "ตัดจนผ้าลูกค้าหมด" แล้วใส่ยอดประมาณ → นับจำนวนหลังตัด (ประมาณ …) ในฟอร์ม PDF ทั้งสองฉบับ สรุปไลน์ และส่งเข้าระบบ · ไม่ติ๊กเหมือนเดิม', () => {
  const CUT_ALL = 'ตัดจนผ้าลูกค้าหมด (นับจำนวนหลังตัด)'
  const { api, els, store, v } = filled('service')
  const field = api.allFields().find(x => x.id === 'cut_all')
  assert.deepEqual(field.options, [CUT_ALL])
  v.items = [{ name: 'ตัดเลเซอร์', w: '5.6', h: '11.3', qty: '10000' }]
  const items = api.allFields().find(x => x.id === 'items')
  assert.match(api.fieldHTML(items, 'p', v), /<th>จำนวน \(ชิ้น\)<\/th>/)
  api.renderDoc()
  assert.doesNotMatch(els.get('#doc').innerHTML, /ประมาณ|วิธีนับจำนวน/)
  assert.match(api.lineSummary(), /จำนวนทั้งหมด 10,000 ชิ้น/)

  v.cut_all = [CUT_ALL]
  assert.match(api.fieldHTML(items, 'p', v), /<th>จำนวนโดยประมาณ \(ชิ้น\)<\/th>/)
  for (const copy of ['cust', 'fac']) {
    api.setCopy(copy)
    api.renderDoc()
    const doc = els.get('#doc').innerHTML
    assert.match(doc, /ประมาณ 10,000 ชิ้น/, copy)
    assert.match(doc, /<span>วิธีนับจำนวน<\/span><b>ตัดจนผ้าลูกค้าหมด \(นับจำนวนหลังตัด\)<\/b>/, copy)
    assert.match(doc, /<th>จำนวนโดยประมาณ \(ชิ้น\)<\/th>/, copy)
  }
  assert.match(api.lineSummary(), /จำนวนทั้งหมด นับจำนวนหลังตัด \(ประมาณ 10,000 ชิ้น\)/)
  assert.equal(api.totalQty(), 10000)
  api.saveToSystem()
  assert.deepEqual(sent(store).p.service.cut_all, [CUT_ALL])
})

test('ฟอร์มใบยืนยัน: ติ๊ก "ตัดจนผ้าลูกค้าหมด" แล้วเว้นจำนวนว่างได้ · PDF และสรุปไลน์บอกนับจำนวนหลังตัด · ส่งเข้าระบบได้ · ไม่ติ๊กยังต้องใส่จำนวน', () => {
  const CUT_ALL = 'ตัดจนผ้าลูกค้าหมด (นับจำนวนหลังตัด)'
  const { api, els, store, g, v } = filled('service')
  v.items = [{ name: 'ตัดเลเซอร์ลายดอก', w: '5.6', h: '11.3', qty: '' }]
  const itemIssue = () => api.validate().find(m => m.id === 'fld_p_items')
  assert.ok(itemIssue(), 'ไม่ติ๊ก: ไม่ใส่จำนวนต้องเตือน')
  api.saveToSystem()
  assert.equal(store.has(OUTBOX), false)
  assert.ok(g.alerts.length > 0)

  v.cut_all = [CUT_ALL]
  assert.equal(itemIssue(), undefined)
  assert.equal(api.totalQty(), 0)
  for (const copy of ['cust', 'fac']) {
    api.setCopy(copy)
    api.renderDoc()
    const doc = els.get('#doc').innerHTML
    assert.match(doc, /จำนวน <b>นับจำนวนหลังตัด<\/b>/, copy)
    assert.match(doc, /รวม<\/td><td>นับจำนวนหลังตัด<\/td>/, copy)
    assert.match(doc, /ตัดเลเซอร์ลายดอก/, copy)
    assert.doesNotMatch(doc, /ประมาณ 0|>0 ชิ้น/, copy)
  }
  assert.match(api.lineSummary(), /จำนวนทั้งหมด นับจำนวนหลังตัด$/m)
  api.saveToSystem()
  const out = sent(store)
  assert.deepEqual(out.p.service.cut_all, [CUT_ALL])
  assert.equal(out.summary.qty, 0)
})

test('ฟอร์มใบยืนยัน: ตัวเลือก "ตัดจนผ้าลูกค้าหมด" มีเฉพาะใบที่โรงงานตัดผ้าของลูกค้า', () => {
  const { api } = filled('service')
  const with_ = Object.keys(api.PRODUCTS).filter(k => api.PRODUCTS[k].sections.some(s => s.fields.some(f => f.id === 'cut_all')))
  assert.deepEqual(with_, ['service', 'svc_cut_sew'])
})

const cutSewSheet = () => {
  const b = filled('svc_cut_sew')
  Object.assign(b.v, { garment: b.api.PRODUCTS.polo.name, fabric_kind: 'คอตตอน สีกรม หน้าผ้า 60 นิ้ว', size_sets: ['ไซซ์ผู้ใหญ่'],
    supplied: [{ item: 'ผ้าคอตตอน', qty: '80', unit: 'หลา' }], supply_date: '2026-11-30' })
  return b
}

test('ฟอร์มใบยืนยัน: ใบตัด + เย็บ ส่งรหัสสินค้าที่เย็บ ผ้า และจำนวนเข้าระบบ · PDF บอกผ้าของลูกค้าทั้งสองฉบับ', () => {
  const { api, els, store, v } = cutSewSheet()
  v.sizes = [{ label: 'สีกรม', q: { M: '10', L: '20' } }]
  for (const copy of ['cust', 'fac']) {
    api.setCopy(copy)
    api.renderDoc()
    const doc = els.get('#doc').innerHTML
    assert.match(doc, /ตัด \+ เย็บ/, copy)
    assert.match(doc, /คอตตอน สีกรม หน้าผ้า 60 นิ้ว/, copy)
    assert.match(doc, /ผ้าคอตตอน/, copy)
    assert.match(doc, /<th>รวม<\/th>/, copy)
  }
  api.saveToSystem()
  const out = sent(store)
  assert.equal(out.product, 'svc_cut_sew')
  assert.equal(out.p.svc_cut_sew.garment_code, 'polo')
  assert.equal(out.summary.qty, 30)
})

test('ฟอร์มใบยืนยัน: ใบตัด + เย็บ ตัดจนผ้าหมด ไม่ต้องใส่จำนวน แต่ต้องมีชื่อแบบ / สี · ยอดประมาณแยกไซซ์ใส่ได้', () => {
  const { api, els, store, g, v } = cutSewSheet()
  v.sizes = [{ label: 'สีกรม', q: {} }]
  const sizeIssue = () => api.validate().find(m => m.id === 'fld_p_sizes')
  assert.match(sizeIssue().why, /ยังไม่มีจำนวน/)
  api.saveToSystem()
  assert.equal(store.has(OUTBOX), false)
  assert.ok(g.alerts.length > 0)

  v.cut_all = ['ตัดจนผ้าลูกค้าหมด (นับจำนวนหลังตัด)']
  api.rerender()
  assert.equal(els.get('#qtyBadge').textContent, 'ตัด + เย็บ · นับจำนวนหลังตัด')
  assert.equal(sizeIssue(), undefined)
  v.sizes[0].label = ' '
  assert.match(sizeIssue().why, /ใส่ชื่อแบบ \/ สี/)
  v.sizes[0].label = 'สีกรม'
  for (const copy of ['cust', 'fac']) {
    api.setCopy(copy)
    api.renderDoc()
    const doc = els.get('#doc').innerHTML
    assert.match(doc, /<td class="l">สีกรม<\/td><td><b><\/b><\/td>/, copy)
    assert.match(doc, /รวม<\/td><td>นับจำนวนหลังตัด<\/td>/, copy)
    assert.doesNotMatch(doc, /ประมาณ 0|>0 ตัว/, copy)
  }
  assert.match(api.lineSummary(), /- สีกรม$/m)
  assert.match(api.lineSummary(), /จำนวนทั้งหมด นับจำนวนหลังตัด$/m)

  v.sizes = [{ label: 'สีกรม', q: { M: '10', L: '20' } }]
  api.renderDoc()
  assert.match(els.get('#doc').innerHTML, /<th>จำนวนโดยประมาณ<\/th>/)
  assert.match(api.lineSummary(), /นับจำนวนหลังตัด \(ประมาณ 30 ตัว\)/)
  v.sizes = [{ label: 'สีกรม', q: {} }]
  api.saveToSystem()
  assert.equal(sent(store).summary.qty, 0)
})

test('ฟอร์มใบยืนยัน: ใบตัด + เย็บ เลือกกางเกง ตารางขนาดเป็นเอว / สะโพก / ขา · เลือกเสื้อเป็นอก / ตัว / แขน', () => {
  const { api, v } = cutSewSheet()
  v.size_chart = 'กำหนดขนาดเอง (ตามตารางด้านล่าง)'
  assert.deepEqual(measureColIds(api, v), ['size', 'chest', 'length', 'sleeve'])
  v.garment = Object.values(api.PRODUCTS).find(p => p.cat === 'garment' && p.name.startsWith('กางเกง') && !p.name.replace(/\s*\([^)]*\)/g, '').includes(' / ')).name
  assert.deepEqual(measureColIds(api, v), ['size', 'waist', 'hip', 'leg'])
})

const shownIds = (api, v) => new Set(api.allFields().filter(f => api.visible(f, v)).map(f => f.id))
const measureColIds = (api, v) => api.allFields().find(f => f.id === 'measure_rows' && api.visible(f, v))?.cols.map(c => c.c)

test('ฟอร์มใบยืนยัน: เสื้อวอร์มแบบเสื้อ + กางเกงวอร์ม มีขนาดสำเร็จของกางเกงและตารางกระเป๋ากางเกง · เสื้ออย่างเดียวไม่มี', () => {
  const { api, v } = filled('jacket')
  v.size_chart = 'กำหนดขนาดเอง (ตามตารางด้านล่าง)'
  v.set = 'เสื้อ + กางเกงวอร์ม'
  assert.deepEqual(measureColIds(api, v), ['size', 'chest', 'length', 'sleeve', 'waist', 'hip', 'leg'])
  assert.equal(shownIds(api, v).has('pant_pocket_rows'), true)
  v.set = 'เสื้ออย่างเดียว'
  assert.deepEqual(measureColIds(api, v), ['size', 'chest', 'length', 'sleeve'])
  assert.equal(shownIds(api, v).has('pant_pocket_rows'), false)
})

test('ฟอร์มใบยืนยัน: เสื้อวอร์มมีซิปต้องเลือกความยาวซิป · เบอร์ฟันซิปไม่บังคับ · ฮู้ดไม่มีซิปไม่ถามเรื่องซิปเลย · PDF โรงงานเห็น', () => {
  const { api, els, v } = filled('jacket')
  v.cut = 'ฮู้ดสวมหัว (ไม่มีซิป)'
  for (const id of ['zip_type', 'zip_length', 'zip_gauge', 'zip_color']) assert.equal(shownIds(api, v).has(id), false, id)
  v.cut = 'คอตั้ง ซิปหน้า'
  const missing = () => api.validate().map(m => m.id)
  assert.ok(missing().includes('fld_p_zip_length'))
  assert.equal(missing().includes('fld_p_zip_gauge'), false)
  v.zip_length = 'ซิปครึ่งอก'
  v.zip_gauge = 'เบอร์ 5'
  assert.equal(missing().includes('fld_p_zip_length'), false)
  api.setCopy('fac')
  api.renderDoc()
  const doc = els.get('#doc').innerHTML
  assert.match(doc, /<span>ความยาวซิป<\/span><b>ซิปครึ่งอก<\/b>/)
  assert.match(doc, /<span>เบอร์ฟันซิป<\/span><b>เบอร์ 5<\/b>/)
})

test('ฟอร์มใบยืนยัน: ชุดสครับกางเกงอย่างเดียวไม่มีกระเป๋าเสื้อ ป้ายคอ ป้ายไซซ์ติดคอ · มีกระเป๋ากางเกงและป้ายอื่น · มีเสื้อแสดงครบ', () => {
  const { api, v } = filled('scrub')
  v.set = 'กางเกงอย่างเดียว'
  let ids = shownIds(api, v)
  for (const id of ['pocket_rows', 'neck_label', 'size_label']) assert.equal(ids.has(id), false, id)
  for (const id of ['pant_pocket_rows', 'other_labels', 'attach_rows']) assert.equal(ids.has(id), true, id)
  v.set = 'เสื้อ + กางเกง'
  ids = shownIds(api, v)
  for (const id of ['pocket_rows', 'pant_pocket_rows', 'neck_label', 'size_label']) assert.equal(ids.has(id), true, id)
})

test('ฟอร์มใบยืนยัน: กางเกงมวยไทยไม่มีส่วนป้ายและอุปกรณ์', () => {
  const { api } = filled('muaythai')
  const ids = new Set(api.allFields().map(f => f.id))
  for (const id of ['neck_label', 'size_label', 'other_labels']) assert.equal(ids.has(id), false, id)
})

test('ฟอร์มใบยืนยัน: ฉบับโรงงานแสดงชนิดสินค้าในข้อมูลหัวใบ ไม่ขึ้นหัวข้อ "ชนิดสินค้า" ซ้ำกับชื่อช่อง · ฉบับลูกค้าเหมือนเดิม', () => {
  const { api, els, v } = filled('sport')
  v.kind = 'เสื้อกีฬา'
  api.setCopy('fac')
  api.renderDoc()
  const doc = els.get('#doc').innerHTML
  assert.doesNotMatch(doc, /<h3>\d+\. ชนิดสินค้า<\/h3>/)
  assert.equal(doc.match(/<span>ชนิดสินค้า<\/span><b>เสื้อกีฬา<\/b>/g)?.length, 1)
  assert.ok(doc.indexOf('<span>ชนิดสินค้า</span>') < doc.indexOf('<span>จำนวนรวม</span>'))
  api.setCopy('cust')
  api.renderDoc()
  assert.match(els.get('#doc').innerHTML, /<span>ประเภทสินค้า<\/span><b>เสื้อกีฬา<\/b>/)
})

const loaded = (product, part) => {
  const { api } = boot()
  api.loadData({ h: { doc_no: 'SC-OLD', customer: 'x' }, product, p: { [product]: part } }, 'x')
  return { api, v: api.scope('p') }
}

test('ฟอร์มใบยืนยัน: เสื้อกีฬา / เสื้อวิ่งเลือกคอเสื้อกับแขนแยกกัน · PDF โรงงานเห็นทั้งสองช่อง', () => {
  for (const product of ['sport', 'running']) {
    const { api, els, v } = filled(product)
    const ids = new Set(api.allFields().map(f => f.id))
    assert.ok(ids.has('neck') && ids.has('sleeve') && !ids.has('cut'), product)
    const missing = () => api.validate().map(m => m.id)
    assert.ok(missing().includes('fld_p_neck') && missing().includes('fld_p_sleeve'), product)
    Object.assign(v, { neck: 'คอวี', sleeve: 'แขนยาว' })
    assert.equal(missing().includes('fld_p_neck') || missing().includes('fld_p_sleeve'), false, product)
    api.setCopy('fac')
    api.renderDoc()
    const doc = els.get('#doc').innerHTML
    assert.match(doc, /<span>คอเสื้อ<\/span><b>คอวี<\/b>/, product)
    assert.match(doc, /<span>แขน<\/span><b>แขนยาว<\/b>/, product)
  }
})

test('ฟอร์มใบยืนยัน: ใบเสื้อกีฬา / เสื้อวิ่งเก่าที่รวมคอกับแขนไว้ช่องเดียว เปิดแล้วแยกให้ · แขนกุด / แขนยาวไม่เดาคอ', () => {
  let { api, v } = loaded('sport', { cut: 'คอปก แขนสั้น' })
  assert.deepEqual([v.neck, v.sleeve, 'cut' in v], ['คอปก', 'แขนสั้น', false])
  assert.equal(api.validate().some(m => m.id === 'fld_p_neck' || m.id === 'fld_p_sleeve'), false)
  ;({ api, v } = loaded('running', { cut: 'แขนกุด' }))
  assert.deepEqual([v.neck, v.sleeve], [undefined, 'แขนกุด'])
  assert.ok(api.validate().some(m => m.id === 'fld_p_neck'), 'ต้องเลือกคอใหม่')
  ;({ v } = loaded('running', { cut: 'อื่นๆ', cut__other: 'คอเต่า แขนสามส่วน' }))
  assert.deepEqual([v.neck, v.neck__other, 'cut__other' in v], ['อื่นๆ', 'คอเต่า แขนสามส่วน', false])
  ;({ v } = loaded('sport', { cut: 'คอกลม แขนสั้น', neck: 'คอวี', sleeve: 'แขนยาว' }))
  assert.deepEqual([v.neck, v.sleeve], ['คอวี', 'แขนยาว'], 'ใบที่แยกแล้วไม่แตะ')
})

test('ฟอร์มใบยืนยัน: ชุดนอนแยกไซซ์ FS กับ PS · ขนาดสำเร็จแสดงเฉพาะไซซ์ที่เลือก · ใบเก่า "FS / PS" ได้ทั้งสองไซซ์ จำนวนไม่หาย', () => {
  const { api, v } = filled('pajama')
  const field = id => api.allFields().find(f => f.id === id)
  assert.deepEqual(field('size_sets').options, ['ไซซ์ผู้ใหญ่', 'FS', 'PS', 'ไซซ์เด็ก', 'ไซซ์เด็กเล็ก'])
  v.style = 'แขนสั้น-ขาสั้น'
  v.size_sets = ['PS']
  const chart = field('sizes').chart(v)
  assert.equal(chart.length, 1)
  assert.match(chart[0], /^PS: เสื้อแขนสั้น อก 46/)
  v.size_sets = ['FS', 'PS']
  assert.equal(field('sizes').chart(v).length, 2)
  v.size_sets = ['ไซซ์ผู้ใหญ่']
  assert.deepEqual(field('sizes').chart(v), [])

  const old = loaded('pajama', { size_sets: ['FS / PS'], sizes: [{ label: 'ลายดอก', q: { FS: '10', PS: '4' } }] })
  assert.deepEqual(old.v.size_sets, ['FS', 'PS'])
  assert.equal(old.api.totalQty(), 14)
})

test('ฟอร์มใบยืนยัน: ชุดนอนสลับผู้ใหญ่ ↔ เด็กแล้วยอดเหลือ 0 เตือนให้กรอกจำนวนใหม่ · สลับกลับจำนวนเดิมกลับมา', () => {
  const { api, els, v } = filled('pajama')
  v.sizes = [{ label: 'ลายดอก', q: { M: '10' } }]
  assert.equal(api.totalQty(), 10)
  v.wearer = 'เด็ก'
  api.pajamaWearer(v)
  assert.equal(api.totalQty(), 0)
  assert.match(els.get('#toast').textContent, /เปลี่ยนเป็นไซซ์เด็กแล้ว จำนวนที่กรอกไว้ไม่ได้นับ/)
  els.get('#toast').textContent = ''
  v.wearer = 'ผู้ใหญ่'
  api.pajamaWearer(v)
  assert.equal(api.totalQty(), 10)
  assert.equal(els.get('#toast').textContent, '', 'ยอดไม่เป็น 0 ไม่ต้องเตือน')
})

test('ฟอร์มใบยืนยัน: ชุดนอนเลือกเอวกางเกงแยกช่อง ชุดที่ไม่มีกางเกงไม่ถาม · ใบเก่าที่ติ๊กเชือกผูกไว้ในรายละเอียดย้ายมาช่องเอว', () => {
  const { api, v } = filled('pajama')
  const field = id => api.allFields().find(f => f.id === id)
  assert.deepEqual(field('details').options, ['ขลิบขอบสีตัดกัน'])
  v.style = 'แขนยาว-ขายาว'
  assert.equal(shownIds(api, v).has('waist'), true)
  assert.equal(api.validate().some(m => m.id === 'fld_p_waist'), false, 'ตั้งต้นเอวยางยืด')
  for (const style of ['ชุดนอนกระโปรง (เดรส)', 'สายเดี่ยว', 'Braless']) {
    v.style = style
    assert.equal(shownIds(api, v).has('waist'), false, style)
  }
  const old = loaded('pajama', { style: 'แขนยาว-ขายาว', details: ['ขลิบขอบสีตัดกัน', 'เอวยางยืด + เชือกผูก'], piping_color: 'ดำ' })
  assert.deepEqual(old.v.details, ['ขลิบขอบสีตัดกัน'])
  assert.equal(old.v.waist, 'เอวยางยืด + เชือกผูก')
})

test('ฟอร์มใบยืนยัน: หมวกสัตว์เลี้ยงไม่ถามการพับ · เย็บอย่างเดียวงานกางเกงไม่มีป้ายคอ / ป้ายไซซ์ติดคอ · DTF อย่างเดียวมีตำแหน่งของชิ้นงานที่ไม่ใช่เสื้อ', () => {
  const pet = filled('pet')
  pet.v.item = 'หมวกแก๊ป'
  assert.equal(shownIds(pet.api, pet.v).has('fold'), false)
  pet.v.item = 'เสื้อยืดคอกลม'
  assert.equal(shownIds(pet.api, pet.v).has('fold'), true)

  const sew = filled('svc_sew')
  for (const garment of ['กางเกงช้าง', 'กางเกงมวยไทย']) {
    sew.v.garment = garment
    const ids = shownIds(sew.api, sew.v)
    assert.equal(ids.has('neck_label') || ids.has('size_label'), false, garment)
    assert.equal(ids.has('other_labels'), true, garment)
  }
  sew.v.garment = sew.api.PRODUCTS.tshirt.name
  assert.equal(shownIds(sew.api, sew.v).has('neck_label'), true)

  const dtf = filled('svc_dtf')
  const positions = dtf.api.allFields().find(f => f.id === 'placements').positions
  for (const p of ['หน้าอกซ้าย', 'ด้านหน้า (ชิ้นงานอื่น)', 'ด้านหลัง (ชิ้นงานอื่น)', 'ตำแหน่งอื่น (ระบุในหมายเหตุ)']) assert.ok(positions.includes(p), p)
})

test('ฟอร์มใบยืนยัน: ป้ายผ้า ผ้าพันคอ ผ้าเชียร์ ผ้าห่ม มีช่องสีเนื้อผ้า (ไม่บังคับ) · ผ้ายันต์ติ๊กพู่ต้องบอกแบบและสีพู่', () => {
  for (const product of ['banner', 'scarf', 'cheer', 'blanket']) {
    const { api, v } = filled(product)
    const f = api.allFields().find(x => x.id === 'fabric_color')
    assert.ok(f && api.visible(f, v), product)
    assert.equal(api.validate().some(m => m.id === 'fld_p_fabric_color'), false, product)
  }
  const { api, v } = filled('yan')
  assert.equal(shownIds(api, v).has('tassel_detail'), false)
  v.acc = ['ไม้แขวน', 'พู่']
  assert.ok(api.validate().some(m => m.id === 'fld_p_tassel_detail'))
})

test('ฟอร์มใบยืนยัน: สายคล้องคอมีวัสดุสาย (ตั้งต้นโพลีเอสเตอร์) ความกว้างอื่นๆ และสีอุปกรณ์', () => {
  const { api, v } = filled('lanyard')
  const field = id => api.allFields().find(f => f.id === id)
  assert.equal(api.validate().some(m => m.id === 'fld_p_material'), false)
  assert.equal(v.material, 'ผ้าโพลีเอสเตอร์ (พิมพ์ซับลิเมชั่น)')
  assert.equal(field('width').other, true)
  assert.ok(field('hardware_color') && !field('hardware_color').req)
})

test('ฟอร์มใบยืนยัน: ผ้ากันเปื้อนต้องเลือกการเก็บขอบ · กุ๊นต้องบอกสีกุ๊น · ความยาวสายคล้องคอเฉพาะแบบคล้องคอ · PDF โรงงานเห็น', () => {
  const { api, els, v } = filled('apron')
  const missing = () => api.validate().map(m => m.id)
  assert.ok(missing().includes('fld_p_edge'))
  v.edge = 'กุ๊นขอบ'
  assert.ok(missing().includes('fld_p_edge_color'))
  assert.equal(shownIds(api, v).has('edge_size'), false)
  v.edge_color = 'เทปกุ๊นสีดำ 2 ซม.'
  assert.equal(missing().includes('fld_p_edge_color'), false)
  v.edge = 'พับริมเย็บ'
  assert.equal(shownIds(api, v).has('edge_size'), true)
  v.style = 'ครึ่งตัว ผูกเอว'
  assert.equal(shownIds(api, v).has('neck_len'), false)
  v.style = 'เต็มตัว คล้องคอ'
  v.neck_len = '60'
  assert.equal(shownIds(api, v).has('neck_len'), true)
  api.setCopy('fac')
  api.renderDoc()
  const doc = els.get('#doc').innerHTML
  assert.match(doc, /<span>การเก็บขอบ<\/span><b>พับริมเย็บ<\/b>/)
  assert.match(doc, /class="d-opts"><figure><img src="data:image\/webp[^"]*" alt=""><figcaption>การเก็บขอบ<b>พับริมเย็บ<\/b>/)
  assert.match(doc, /<span>ความยาวสายคล้องคอ<\/span><b>60 ซม\.<\/b>/)
})

test('ฟอร์มใบยืนยัน: ถุงสปันบอนด์มีขนาดและสีหูเมื่อมีหู · ถุงหอมต้องบอกความกว้างเชือก / ริบบิ้น · เหรียญมีสายต้องเลือกหัวเกี่ยว', () => {
  const sp = filled('spunbond')
  sp.v.handle = 'เจาะหู (ไม่มีสาย)'
  let ids = shownIds(sp.api, sp.v)
  assert.equal(ids.has('handle_dims') || ids.has('handle_color'), false)
  sp.v.handle = 'หูหิ้วสั้น'
  ids = shownIds(sp.api, sp.v)
  assert.ok(ids.has('handle_dims') && ids.has('handle_color'))
  assert.equal(sp.api.validate().some(m => m.id === 'fld_p_handle_dims' || m.id === 'fld_p_handle_color'), false, 'ไม่บังคับ')

  const sa = filled('sachet')
  assert.ok(sa.api.validate().some(m => m.id === 'fld_p_closure_w'))
  sa.v.closure_w = '0.6'
  assert.equal(sa.api.validate().some(m => m.id === 'fld_p_closure_w'), false)

  const md = filled('medal')
  md.v.ribbon = 'ไม่มีสาย'
  assert.equal(shownIds(md.api, md.v).has('hook'), false)
  md.v.ribbon = 'มีสายคล้อง'
  assert.ok(md.api.validate().some(m => m.id === 'fld_p_hook'))
  assert.equal(md.api.allFields().find(f => f.id === 'ribbon_w').other, true)
})

test('ฟอร์มใบยืนยัน: งานที่มีกระดุมต้องบอกสีกระดุม จำนวนเม็ด และตำแหน่ง · งานที่ไม่มีกระดุมไม่ถาม', () => {
  const errors = api => new Set(api.validate().map(m => m.id))
  for (const product of ['hawaii', 'gown']) {
    const { api, v } = filled(product)
    const shown = shownIds(api, v)
    for (const id of ['button_color', 'button_count', 'button_pos']) assert.ok(shown.has(id), `${product} ${id}`)
    const e = errors(api)
    assert.ok(e.has('fld_p_button_color') && e.has('fld_p_button_count'), product)
    v.button_color = 'ขาว'
    v.button_count = 6
    v.button_pos = ['สาบหน้า', 'ปลายแขน']
    const after = errors(api)
    assert.ok(!after.has('fld_p_button_color') && !after.has('fld_p_button_count') && !after.has('fld_p_button_pos'), product)
  }

  const cases = [
    ['student', 'cut', 'เสื้อยืดคอกลม', 'เสื้อเชิ้ต'],
    ['mourning', 'cut', 'เสื้อยืดคอกลม', 'เสื้อโปโล'],
    ['pajama', 'collar', 'คอกลม', 'คอปกเชิ้ต (ปกฮาวาย)'],
    ['kids', 'closure', ['ซิป'], ['ซิป', 'กระดุมแป๊ก']],
  ]
  for (const [product, field, without, withButtons] of cases) {
    const { api, v } = filled(product)
    v[field] = without
    assert.equal(shownIds(api, v).has('button_count'), false, `${product} ไม่มีกระดุม`)
    v[field] = withButtons
    const shown = shownIds(api, v)
    assert.ok(shown.has('button_color') && shown.has('button_count') && shown.has('button_pos'), `${product} มีกระดุม`)
  }

  const { api, v } = filled('polo')
  assert.ok(shownIds(api, v).has('button_pos'))
  assert.equal(filled('tshirt').api.allFields().some(f => f.id === 'button_count'), false)
})

test('ฟอร์มใบยืนยัน: ตัวอย่าง 2 ชิ้น หักจากออร์เดอร์ = สรุปไลน์ / PDF / ข้อตกลงบอกผลิตจริงอีก 98 · ส่งเข้าระบบครบ', () => {
  const { api, store, els, s, v } = filled()
  v.size_sets = ['ไซซ์ผู้ใหญ่']
  v.sizes = [{ label: 'ขาว', q: { M: '100' } }]
  Object.assign(s.h, { sample: SAMPLE_YES, sample_qty: '2', sample_order: 'หักจากออร์เดอร์ (ตัวอย่างที่ผ่านนับเป็นของส่งลูกค้า)', sample_note: 'ไซซ์ M กับ XL' })
  assert.match(api.lineSummary(), /มีขึ้นตัวอย่าง 2 ตัว · หักจากออร์เดอร์ \(ตัวอย่างผ่าน = ผลิตจริงอีก 98 ตัว\)/)
  assert.match(api.lineSummary(), /- หมายเหตุตัวอย่าง ไซซ์ M กับ XL/)
  api.renderDoc()
  const doc = els.get('#doc').innerHTML
  assert.match(doc, /ฝ่ายผลิตจะผลิตตัวอย่าง 2 ตัว · หักจากออร์เดอร์/)
  api.saveToSystem()
  const h = sent(store).h
  assert.equal(h.sample_qty, '2')
  assert.match(h.sample_order, /^หักจากออร์เดอร์/)
})

test('ฟอร์มใบยืนยัน: ไม่ใส่จำนวนตัวอย่าง = 1 ชิ้น แยกจากออร์เดอร์ (ใบเดิมไม่ต้องกรอกเพิ่ม)', () => {
  const { api, s, v } = filled()
  v.size_sets = ['ไซซ์ผู้ใหญ่']
  v.sizes = [{ label: 'ขาว', q: { M: '10' } }]
  s.h.sample = SAMPLE_YES
  assert.match(api.lineSummary(), /มีขึ้นตัวอย่าง 1 ตัว ให้ลูกค้ายืนยัน/)
  assert.equal(api.validate().some(m => m.id === 'fld_h_sample_qty'), false)
})

test('ฟอร์มใบยืนยัน: จำนวนตัวอย่างผิด / หักจากออร์เดอร์แต่ตัวอย่างไม่น้อยกว่าจำนวนสั่ง = ต้องแก้', () => {
  const { api, s, v } = filled()
  v.size_sets = ['ไซซ์ผู้ใหญ่']
  v.sizes = [{ label: 'ขาว', q: { M: '2' } }]
  Object.assign(s.h, { sample: SAMPLE_YES, sample_qty: '1.5' })
  assert.ok(api.validate().some(m => m.id === 'fld_h_sample_qty' && m.hard && /จำนวนเต็ม/.test(m.why)))
  Object.assign(s.h, { sample_qty: '2', sample_order: 'หักจากออร์เดอร์ (ตัวอย่างที่ผ่านนับเป็นของส่งลูกค้า)' })
  assert.ok(api.validate().some(m => m.id === 'fld_h_sample_qty' && m.hard && /น้อยกว่าจำนวนสั่ง \(2\)/.test(m.why)))
  s.h.sample_order = 'แยกจากออร์เดอร์ (ไม่นับรวม)'
  assert.equal(api.validate().some(m => m.id === 'fld_h_sample_qty'), false)
})

test('ฟอร์มใบยืนยัน: งาน Develop บอกจำนวนตัวอย่างในสรุปไลน์และข้อตกลง · ไม่มีหักจากออร์เดอร์', () => {
  const { api, els, s, v } = filled()
  v.size_sets = ['ไซซ์ผู้ใหญ่']
  v.sizes = [{ label: 'ขาว', q: { M: '3' } }]
  Object.assign(s.h, { sample: 'ขึ้นตัวอย่าง (งาน Develop · จบที่ตัวอย่าง ไม่ผลิตจริง)', sample_qty: '3', sample_order: 'หักจากออร์เดอร์ (ตัวอย่างที่ผ่านนับเป็นของส่งลูกค้า)' })
  assert.match(api.lineSummary(), /งาน Develop · ทำตัวอย่าง 3 ตัว ให้ลูกค้ายืนยัน/)
  api.renderDoc()
  assert.match(els.get('#doc').innerHTML, /ฝ่ายผลิตทำตัวอย่าง 3 ตัว ให้ลูกค้ายืนยัน งานจบที่ตัวอย่าง/)
  assert.equal(api.validate().some(m => m.id === 'fld_h_sample_qty'), false)
})

test('ฟอร์มใบยืนยัน: แก้ใบหลังรับงาน ล็อกเฉพาะยอดตัวอย่างที่หักจากออร์เดอร์ · ใบเก่าไม่มีช่องนี้เลือก "แยกจากออร์เดอร์" ได้', () => {
  const { api, g } = boot()
  api.loadData({ h: { doc_no: 'SC-S1', customer: 'ลูกค้า', rev: '', sample: SAMPLE_YES, issue_date: '2026-11-24', due_date: '2026-12-20' },
    p: { tshirt: { size_sets: ['ไซซ์ผู้ใหญ่'], sizes: [{ label: 'ขาว', q: { M: '10' } }] } }, product: 'tshirt', from_job: true }, 'x')
  assert.equal(api.revising(), true)
  api.state.pickOpen = false
  api.state.h.rev = '1'
  const lock = () => g.alerts.some(m => /หลังรับงานไม่ได้ \(ระบบใช้นับยอด QC\)/.test(m))
  Object.assign(api.state.h, { sample_order: 'แยกจากออร์เดอร์ (ไม่นับรวม)', sample_qty: '2' })
  api.saveToSystem()
  assert.equal(lock(), false)
  api.state.h.sample_order = 'หักจากออร์เดอร์ (ตัวอย่างที่ผ่านนับเป็นของส่งลูกค้า)'
  api.saveToSystem()
  assert.match(g.alerts.at(-1), /แก้กลับเป็น แยกจากออร์เดอร์ \(ไม่นับรวม\)/)
})

test('ฟอร์มใบยืนยัน: งานที่หักจากออร์เดอร์แล้ว เปลี่ยนจำนวนตัวอย่างหลังรับงานไม่ได้ · บอกค่าเดิม', () => {
  const { api, g } = boot()
  api.loadData({ h: { doc_no: 'SC-S2', customer: 'ลูกค้า', rev: '', sample: SAMPLE_YES, sample_qty: '2', sample_order: 'หักจากออร์เดอร์ (ตัวอย่างที่ผ่านนับเป็นของส่งลูกค้า)', issue_date: '2026-11-24', due_date: '2026-12-20' },
    p: { tshirt: { size_sets: ['ไซซ์ผู้ใหญ่'], sizes: [{ label: 'ขาว', q: { M: '10' } }] } }, product: 'tshirt', from_job: true }, 'x')
  api.state.pickOpen = false
  api.state.h.rev = '1'
  api.state.h.sample_qty = '3'
  api.saveToSystem()
  assert.match(g.alerts.at(-1), /แก้กลับเป็น ตัวอย่าง 2 ชิ้น · หักจากออร์เดอร์/)
  api.state.h.sample_note = 'ไซซ์ M'
  api.state.h.sample_qty = '2'
  const before = g.alerts.length
  api.saveToSystem()
  assert.equal(g.alerts.slice(before).some(m => /หลังรับงานไม่ได้ \(ระบบใช้นับยอด QC\)/.test(m)), false)
})

test('ฟอร์มใบยืนยัน: จำนวนตัวอย่างต้องเป็นตัวเลขล้วนแบบเดียวกับฐานข้อมูล (3.0 / 2e1 ไม่ผ่าน · ว่าง = 1)', () => {
  const { api, s, v } = filled()
  v.size_sets = ['ไซซ์ผู้ใหญ่']
  v.sizes = [{ label: 'ขาว', q: { M: '100' } }]
  s.h.sample = SAMPLE_YES
  s.h.sample_order = 'หักจากออร์เดอร์ (ตัวอย่างที่ผ่านนับเป็นของส่งลูกค้า)'
  const bad = () => api.validate().some(m => m.id === 'fld_h_sample_qty')
  for (const x of ['3.0', '2e1', '+2', '0', '-1']) { s.h.sample_qty = x; assert.equal(bad(), true, x) }
  for (const x of ['', '3', ' 12 ']) { s.h.sample_qty = x; assert.equal(bad(), false, x) }
  s.h.sample_qty = '3'
  assert.match(api.lineSummary(), /ขึ้นตัวอย่าง 3 ตัว · หักจากออร์เดอร์/)
})

const finRow = (doc, z, n) => new RegExp(`<tr><td><b>${z}</b></td>((?:<td>[^<]*</td>){${n}})</tr>`).exec(doc)?.[1].match(/<td>([^<]*)<\/td>/g).map(c => c.slice(4, -5))

test('ฟอร์มใบยืนยัน: สัตว์เลี้ยงไม่มีชุดไซซ์สัตว์เลี้ยงแล้ว · เลือกผ้าพันคอ ได้ชุด S M L XL เอง · เปลี่ยนเป็นเสื้อ ชุดผ้าพันคอออก เหลือไซซ์ที่พิมพ์เอง', () => {
  const { api, v } = filled('pet')
  const f = api.allFields().find(x => x.id === 'size_sets')
  assert.deepEqual(f.options, ['ไซซ์ผ้าพันคอสัตว์เลี้ยง'])
  assert.equal(f.def, undefined)
  v.item = 'ผ้าพันคอ'
  api.petItem(v)
  assert.deepEqual(v.size_sets, ['ไซซ์ผ้าพันคอสัตว์เลี้ยง'])
  assert.deepEqual(api.sizeCols(v), ['S', 'M', 'L', 'XL'])
  v.size_sets = ['ไซซ์ผ้าพันคอสัตว์เลี้ยง', 'อื่นๆ']
  v.item = 'เสื้อยืดคอกลม'
  api.petItem(v)
  assert.deepEqual(v.size_sets, ['อื่นๆ'])
})

test('ฟอร์มใบยืนยัน: ใบเก่าที่เลือกไซซ์สัตว์เลี้ยงไว้ยังเห็นและนับไซซ์เดิม', () => {
  const { api, v } = filled('pet')
  Object.assign(v, { item: 'เสื้อยืดคอกลม', size_sets: ['ไซซ์สัตว์เลี้ยง'] })
  assert.deepEqual(api.sizeCols(v), ['สัตว์ XS', 'สัตว์ S', 'สัตว์ M', 'สัตว์ L', 'สัตว์ XL', 'สัตว์ 2XL'])
  assert.match(api.fieldHTML(api.allFields().find(x => x.id === 'size_sets'), 'p', v), /value="ไซซ์สัตว์เลี้ยง" [^>]*checked/)
})

test('ฟอร์มใบยืนยัน: ผ้าพันคอสัตว์เลี้ยงมีขนาดสำเร็จมาตรฐาน (ยาว × สูง ซม.) · PDF ทั้งฉบับลูกค้าและฝ่ายผลิต แสดงเฉพาะไซซ์ที่สั่ง', () => {
  const { api, els, v } = filled('pet')
  Object.assign(v, { item: 'ผ้าพันคอ', size_sets: ['ไซซ์ผ้าพันคอสัตว์เลี้ยง'], sizes: [{ label: 'ลายหมา', q: { S: '5', XL: '3' } }] })
  const f = api.allFields().find(x => x.id === 'bandana')
  assert.equal(api.visible(f, v), true)
  const html = api.fieldHTML(f, 'p', v)
  for (const [k, val] of [[0, '17'], [1, '38'], [2, '20'], [3, '45'], [4, '23'], [5, '55'], [6, '26'], [7, '65']]) {
    assert.match(html, new RegExp(`data-k="bandana_${k}" value="${val}"`))
  }
  for (const copy of ['cust', 'fac']) {
    api.setCopy(copy)
    api.renderDoc()
    const doc = els.get('#doc').innerHTML
    assert.match(doc, /ขนาดสำเร็จ \(ซม\.\)<\/div><table class="dt"><thead><tr><th>ไซซ์<\/th><th>ยาว<\/th><th>สูง<\/th>/, copy)
    assert.deepEqual(finRow(doc, 'S', 2), ['17', '38'], copy)
    assert.deepEqual(finRow(doc, 'XL', 2), ['26', '65'], copy)
    assert.equal(finRow(doc, 'L', 2), undefined, copy)
  }
})

test('ฟอร์มใบยืนยัน: ผ้าพันคอสัตว์เลี้ยงแก้ขนาดสำเร็จต่องานได้ ระบบได้รับ · เปลี่ยนเป็นเสื้อหรือใช้ตารางลูกค้า = ไม่มีตารางนี้และไม่ส่ง', () => {
  const { api, els, store, v } = filled('pet')
  Object.assign(v, { item: 'ผ้าพันคอ', size_sets: ['ไซซ์ผ้าพันคอสัตว์เลี้ยง'], sizes: [{ label: 'ลายหมา', q: { M: '10' } }], bandana_2: '21' })
  api.setCopy('fac')
  api.renderDoc()
  assert.deepEqual(finRow(els.get('#doc').innerHTML, 'M', 2), ['21', '45'])
  assert.equal(finRow(els.get('#doc').innerHTML, 'S', 2), undefined)
  api.saveToSystem()
  assert.equal(sent(store).p.pet.bandana_2, '21')
  v.size_chart = 'ตารางไซซ์ของลูกค้า (แนบมา)'
  assert.equal(api.visible(api.allFields().find(x => x.id === 'bandana'), v), false)
  api.renderDoc()
  assert.doesNotMatch(els.get('#doc').innerHTML, /ขนาดสำเร็จ \(ซม\.\)/)
})

test('ฟอร์มใบยืนยัน: เสื้อสัตว์เลี้ยงไม่มีตารางขนาดสำเร็จผ้าพันคอ', () => {
  const { api, v } = filled('pet')
  Object.assign(v, { item: 'เสื้อยืดคอกลม', size_sets: ['ไซซ์สัตว์เลี้ยง'], sizes: [{ label: 'ขาว', q: { 'สัตว์ S': '4' } }] })
  assert.equal(api.visible(api.allFields().find(x => x.id === 'bandana'), v), false)
})

test('ฟอร์มใบยืนยัน: ชุดไซซ์ผ้าพันคอขึ้นเฉพาะตอนเลือกผ้าพันคอ', () => {
  const { api, v } = filled('pet')
  const f = api.allFields().find(x => x.id === 'size_sets')
  v.item = 'เสื้อยืดคอกลม'
  assert.doesNotMatch(api.fieldHTML(f, 'p', v), /value="ไซซ์ผ้าพันคอสัตว์เลี้ยง"/)
  v.item = 'ผ้าพันคอ'
  assert.match(api.fieldHTML(f, 'p', v), /value="ไซซ์ผ้าพันคอสัตว์เลี้ยง"/)
})

function ownMeasure() {
  const b = filled()
  Object.assign(b.v, { size_sets: ['ไซซ์ผู้ใหญ่'], sizes: [{ label: 'ขาว', q: { S: '5', M: '5' } }], size_chart: 'กำหนดขนาดเอง (ตามตารางด้านล่าง)' })
  return { ...b, f: () => b.api.allFields().find(x => x.id === 'measure_rows' && b.api.visible(x, b.v)) }
}

test('ฟอร์มใบยืนยัน: ขนาดสำเร็จแต่ละไซซ์ไม่มีคอลัมน์ "อื่นๆ (ระบุ)" · มีปุ่มเพิ่มหัวข้อ', () => {
  const { api, v, f } = ownMeasure()
  const html = api.fieldHTML(f(), 'p', v)
  assert.doesNotMatch(html, /อื่นๆ \(ระบุ\)/)
  assert.match(html, /data-act="addmcol"[^>]*>\+ เพิ่มหัวข้อ</)
})

test('ฟอร์มใบยืนยัน: หัวข้อที่เพิ่มเอง (ไหล่ ต้นแขน) แก้ชื่อได้ · พิมพ์ลง PDF ตามลำดับ · ระบบได้รับ · LINE มีค่า', () => {
  const { api, els, store, v, f } = ownMeasure()
  v.measure_cols = [{ id: 'm1', label: 'ต้นแขน' }, { id: 'm2', label: 'ไหล่' }]
  v.measure_rows = [{ size: 'S', chest: '38', m1: '14', m2: '17' }, { size: 'M', chest: '42', m1: '16', m2: '18.5' }]
  const html = api.fieldHTML(f(), 'p', v)
  assert.match(html, /data-mcol="m1" data-key="measure_cols" value="ต้นแขน"/)
  assert.match(html, /data-t="measure_rows" data-r="1" data-c="m2" value="18.5"/)
  for (const copy of ['cust', 'fac']) {
    api.setCopy(copy)
    api.renderDoc()
    const doc = els.get('#doc').innerHTML
    assert.match(doc, /<th>#<\/th><th>ไซซ์<\/th><th>รอบอก<\/th><th>ต้นแขน<\/th><th>ไหล่<\/th><\/tr>/, copy)
    assert.match(doc, /<td class="l">M<\/td><td class="l">42<\/td><td class="l">16<\/td><td class="l">18\.5<\/td>/, copy)
  }
  assert.equal(api.fieldIssue(f(), v).bad, false)
  api.saveToSystem()
  const p = sent(store).p.tshirt
  assert.deepEqual(p.measure_cols, [{ id: 'm1', label: 'ต้นแขน' }, { id: 'm2', label: 'ไหล่' }])
  assert.equal(p.measure_rows[1].m2, '18.5')
  assert.match(api.lineSummary(), /ไหล่ 18\.5/)
})

test('ฟอร์มใบยืนยัน: หัวข้อที่เพิ่มมีค่าแต่ไม่มีชื่อ ต้องตั้งชื่อก่อน · หัวข้อว่างไม่พิมพ์ลง PDF', () => {
  const { api, els, v, f } = ownMeasure()
  v.measure_cols = [{ id: 'm1', label: '' }, { id: 'm2', label: 'ปลายแขน' }]
  v.measure_rows = [{ size: 'S', chest: '38', m1: '14' }]
  assert.match(api.fieldIssue(f(), v).why, /ตั้งชื่อหัวข้อที่เพิ่ม/)
  v.measure_rows = [{ size: 'S', chest: '38' }]
  api.renderDoc()
  assert.doesNotMatch(els.get('#doc').innerHTML, /ปลายแขน/)
})

test('ฟอร์มใบยืนยัน: ใบเก่าที่กรอกช่อง "อื่นๆ (ระบุ)" ไว้ยังเห็นและพิมพ์ลง PDF', () => {
  const { api, els, v, f } = ownMeasure()
  v.measure_rows = [{ size: 'S', chest: '38', other: 'ซิป 20' }]
  assert.match(api.fieldHTML(f(), 'p', v), /data-c="other" value="ซิป 20"/)
  api.renderDoc()
  assert.match(els.get('#doc').innerHTML, /<th>อื่นๆ \(ระบุ\)<\/th>/)
})

test('ฟอร์มใบยืนยัน: ใช้ตารางไซซ์มาตรฐาน หัวข้อที่เพิ่มไม่ถูกส่งเข้าระบบ', () => {
  const { api, store, v } = ownMeasure()
  v.measure_cols = [{ id: 'm1', label: 'ไหล่' }]
  v.size_chart = 'ตารางไซซ์มาตรฐานโรงงาน'
  api.saveToSystem()
  assert.equal('measure_cols' in sent(store).p.tshirt, false)
})

const pajamaDoc = (api, els) => { api.setCopy('fac'); api.renderDoc(); return els.get('#doc').innerHTML }

test('ฟอร์มใบยืนยัน: ชุดนอนแยกหัวข้อ แบบชุด / เสื้อ / กางเกง · ช่องของเสื้อกับกางเกงอยู่ในหัวข้อของตัวเอง', () => {
  const { api, v } = filled('pajama')
  const secs = api.PRODUCTS.pajama.sections.map(s => [s.title, s.fields.map(f => f.id)])
  const of = t => secs.find(([x]) => x === t)?.[1]
  assert.deepEqual(secs.map(([t]) => t).slice(1, 4), ['แบบชุด', 'เสื้อ', 'กางเกง'])
  for (const id of ['collar', 'button_pos', 'pocket_rows']) assert.ok(of('เสื้อ').includes(id), id)
  for (const id of ['waist', 'waist_band', 'pant_pocket_rows']) assert.ok(of('กางเกง').includes(id), id)
  assert.ok(of('แบบชุด').includes('style'))
  v.style = 'แขนยาว-ขายาว'
  assert.equal(api.allFields().find(f => f.id === 'pocket_rows').label, 'กระเป๋าเสื้อ')
})

test('ฟอร์มใบยืนยัน: ชุดนอน PDF ฝ่ายผลิตขึ้นหัวข้อ เสื้อ และ กางเกง แยกกัน · ชุดเดรสไม่มีหัวข้อกางเกงทั้งในฟอร์มและ PDF', () => {
  const { api, els, v } = filled('pajama')
  Object.assign(v, { style: 'แขนยาว-ขายาว', collar: 'คอกลม', waist: 'เอวยางยืด', waist_band: '1 นิ้ว', pocket_rows: [{ pos: 'อกซ้าย' }], pant_pocket_rows: [{ pos: 'ข้างลำตัว (ซ่อนในตะเข็บ)' }] })
  let doc = pajamaDoc(api, els)
  const top = doc.indexOf('. เสื้อ</h3>'), pants = doc.indexOf('. กางเกง</h3>')
  assert.ok(top > 0 && pants > top, 'มีหัวข้อเสื้อก่อนกางเกง')
  assert.ok(doc.indexOf('คอกลม') > top && doc.indexOf('คอกลม') < pants)
  assert.ok(doc.indexOf('เอวยางยืด') > pants)
  api.rerender()
  assert.match(els.get('#nav').innerHTML, /<span class="t">กางเกง<\/span>/)
  v.style = 'ชุดนอนกระโปรง (เดรส)'
  doc = pajamaDoc(api, els)
  assert.doesNotMatch(doc, /\. กางเกง<\/h3>/)
  api.rerender()
  assert.doesNotMatch(els.get('#nav').innerHTML, /<span class="t">กางเกง<\/span>/)
  assert.match(els.get('#nav').innerHTML, /<span class="t">เสื้อ<\/span>/)
})

const pjMeasure = (api, v) => api.allFields().filter(f => f.measure && api.visible(f, v)).map(f => [f.id, f.label, !!f.req, api.fieldHTML(f, 'p', v)])

test('ฟอร์มใบยืนยัน: ชุดนอนมีตารางขนาดเสื้อและกางเกงแยกกันเสมอ · กำหนดขนาดเองแล้วบังคับกรอก', () => {
  const { api, v } = filled('pajama')
  Object.assign(v, { style: 'แขนยาว-ขายาว', size_chart: 'ตารางไซซ์มาตรฐานโรงงาน' })
  let t = pjMeasure(api, v)
  assert.deepEqual(t.map(([id, label, req]) => [id, label, req]), [['measure_rows', 'ขนาดสำเร็จ เสื้อ', false], ['pant_measure_rows', 'ขนาดสำเร็จ กางเกง', false]])
  assert.match(t[0][3], /รอบอก[\s\S]*ความยาวตัว[\s\S]*ความยาวแขน/)
  assert.doesNotMatch(t[0][3], /รอบเอว/)
  assert.match(t[1][3], /รอบเอว[\s\S]*รอบสะโพก[\s\S]*ความยาวขา/)
  assert.match(t[1][3], /data-act="addmcol" data-key="pant_measure_cols"/)
  v.size_chart = 'กำหนดขนาดเอง (ตามตารางด้านล่าง)'
  t = pjMeasure(api, v)
  assert.deepEqual(t.map(([, , req]) => req), [true, true])
  const top = api.allFields().find(f => f.id === 'measure_rows' && api.visible(f, v))
  v.measure_rows = []
  assert.match(api.fieldIssue(top, v).why, /ใส่ไซซ์และขนาด/)
})

test('ฟอร์มใบยืนยัน: ชุดนอนเดรสมีแค่ตารางขนาดเสื้อ · ไม่ส่งขนาดกางเกงเข้าระบบ', () => {
  const { api, store, v } = filled('pajama')
  Object.assign(v, { size_sets: ['ไซซ์ผู้ใหญ่'], sizes: [{ label: 'ขาว', q: { M: '5' } }], style: 'ชุดนอนกระโปรง (เดรส)', size_chart: 'กำหนดขนาดเอง (ตามตารางด้านล่าง)', measure_rows: [{ size: 'M', chest: '42' }] })
  assert.deepEqual(pjMeasure(api, v).map(([id]) => id), ['measure_rows'])
  api.saveToSystem()
  const p = sent(store).p.pajama
  assert.deepEqual(p.measure_rows, [{ size: 'M', chest: '42' }])
  assert.equal('pant_measure_rows' in p, false)
})

test('ฟอร์มใบยืนยัน: ชุดนอน PDF ขึ้นตารางขนาดเสื้อ และขนาดกางเกงแยกกัน · หัวข้อที่เพิ่มของกางเกงอยู่ตารางกางเกง', () => {
  const { api, els, store, v } = filled('pajama')
  Object.assign(v, { size_sets: ['ไซซ์ผู้ใหญ่'], sizes: [{ label: 'ขาว', q: { M: '5' } }], style: 'แขนยาว-ขายาว', size_chart: 'กำหนดขนาดเอง (ตามตารางด้านล่าง)',
    measure_rows: [{ size: 'M', chest: '42', length: '27' }],
    pant_measure_cols: [{ id: 'm1', label: 'ปลายขา' }], pant_measure_rows: [{ size: 'M', waist: '28', leg: '38', m1: '7' }] })
  for (const copy of ['cust', 'fac']) {
    api.setCopy(copy)
    api.renderDoc()
    const doc = els.get('#doc').innerHTML
    assert.match(doc, /ขนาดสำเร็จ เสื้อ \(นิ้ว\)<\/div><table class="dt"><thead><tr><th>#<\/th><th>ไซซ์<\/th><th>รอบอก<\/th><th>ความยาวตัว<\/th><\/tr>/, copy)
    assert.match(doc, /ขนาดสำเร็จ กางเกง \(นิ้ว\)<\/div><table class="dt"><thead><tr><th>#<\/th><th>ไซซ์<\/th><th>รอบเอว<\/th><th>ความยาวขา<\/th><th>ปลายขา<\/th><\/tr>/, copy)
  }
  api.saveToSystem()
  const p = sent(store).p.pajama
  assert.deepEqual(p.pant_measure_cols, [{ id: 'm1', label: 'ปลายขา' }])
  assert.equal(p.pant_measure_rows[0].m1, '7')
})

test('ฟอร์มใบยืนยัน: ชุดนอนใบเก่าที่กรอกขนาดกางเกงไว้ในตารางเดียว ยังเห็นในตารางเสื้อ', () => {
  const { api, v } = filled('pajama')
  Object.assign(v, { style: 'แขนยาว-ขายาว', size_chart: 'กำหนดขนาดเอง (ตามตารางด้านล่าง)', measure_rows: [{ size: 'M', chest: '42', waist: '28' }] })
  const top = pjMeasure(api, v)[0][3]
  assert.match(top, /data-t="measure_rows" data-r="0" data-c="waist" value="28"/)
})

test('ฟอร์มใบยืนยัน: ใส่ถุงรายตัวเลือกแพ็ค 1/1 รวมเสื้อกางเกงได้ · ขึ้นในใบโรงงาน', () => {
  const { api, els, v } = filled()
  const bag = api.PRODUCTS.tshirt.sections.flatMap(s => s.fields).find(f => f.id === 'bag')
  assert.deepEqual(bag.options, ['แพ็ค 1/1 (ถุงแยกตัว)', 'แพ็ค 1/1 (รวมเสื้อกางเกง)', 'ไม่ใส่ถุง'])
  v.bag = 'แพ็ค 1/1 (รวมเสื้อกางเกง)'
  api.setCopy('fac')
  api.renderDoc()
  assert.match(els.get('#doc').innerHTML, /<span>ใส่ถุงรายตัว<\/span><b>แพ็ค 1\/1 \(รวมเสื้อกางเกง\)<\/b>/)
})

test('ฟอร์มใบยืนยัน: เย็บตามมาตรฐานโรงงานใส่หมายเหตุการเย็บได้ · ขึ้นเฉพาะใบโรงงาน', () => {
  const { api, els, v } = filled()
  assert.equal(v.sew_mode, 'เย็บตามมาตรฐานโรงงาน')
  assert.equal(shownIds(api, v).has('sew_std_note'), true)
  assert.equal(api.validate().some(m => m.id === 'fld_p_sew_std_note'), false)
  v.sew_std_note = 'ติดเทปก้างปลาที่คอหลัง'
  api.setCopy('fac')
  api.renderDoc()
  assert.match(els.get('#doc').innerHTML, /<span>หมายเหตุการเย็บถึงฝ่ายผลิต<\/span><b>ติดเทปก้างปลาที่คอหลัง<\/b>/)
  api.setCopy('cust')
  api.renderDoc()
  assert.equal(els.get('#doc').innerHTML.includes('ติดเทปก้างปลา'), false)
  v.sew_mode = 'ลูกค้ากำหนดวิธีเย็บเอง'
  assert.equal(shownIds(api, v).has('sew_std_note'), false)
})

test('ฟอร์มใบยืนยัน: ช่องตัวเลือกทั่วไปกรอก "อื่นๆ" เองได้ · ช่องที่คุมการคำนวณยังเลือกได้เฉพาะในรายการ', () => {
  const { api, els, v } = filled()
  const fields = Object.values(api.PRODUCTS).flatMap(P => P.sections.flatMap(s => s.fields))
  const field = id => fields.find(f => f.id === id)
  for (const id of ['fold', 'bag', 'hem', 'size_label', 'neck_label', 'sort']) assert.equal(field(id).other, true, id)
  for (const id of ['sew_mode', 'set', 'size_chart', 'sides', 'uv_unit']) assert.equal(field(id).other, undefined, id)
  assert.match(api.fieldHTML(field('fold'), 'p', v), /value="อื่นๆ"/)
  v.fold = 'อื่นๆ'
  assert.ok(api.validate().some(m => m.id === 'fld_p_fold'))
  v.fold__other = 'ม้วนเสื้อใส่ถุง'
  assert.equal(api.validate().some(m => m.id === 'fld_p_fold'), false)
  api.setCopy('fac')
  api.renderDoc()
  assert.match(els.get('#doc').innerHTML, /<span>การพับ<\/span><b>อื่นๆ: ม้วนเสื้อใส่ถุง<\/b>/)
})

test('ฟอร์มใบยืนยัน: ทุกช่องที่มี "อื่นๆ" ในทุกสินค้า · ว่าง = เตือน · กรอกแล้วผ่านและขึ้นในใบโรงงาน', () => {
  const problems = []
  for (const [product, P] of Object.entries(boot().api.PRODUCTS)) {
    for (const f of P.sections.flatMap(s => s.fields).filter(f => (f.type === 'radio' || f.type === 'check') && f.other)) {
      const { api, els } = boot()
      Object.assign(api.state, { pickOpen: false, product })
      Object.assign(api.state.h, { doc_no: 'SC-X', customer: 'ลูกค้า', issue_date: '2026-11-24', due_date: '2026-12-10' })
      const v = api.scope('p')
      for (const g of api.allFields()) if (g.id !== f.id && g.type === 'radio' && g.req && !v[g.id]) v[g.id] = g.options[0]
      v[f.id] = f.type === 'radio' ? 'อื่นๆ' : ['อื่นๆ']
      if (!api.allFields().some(g => g.id === f.id && api.visible(g, v))) continue
      const id = `fld_p_${f.id}`, typed = 'ข้อความทดสอบ ' + f.id
      if (!api.validate().some(m => m.id === id)) problems.push(`${product}.${f.id} ว่างแต่ไม่เตือน`)
      v[f.id + '__other'] = typed
      if (api.validate().some(m => m.id === id)) problems.push(`${product}.${f.id} กรอกแล้วยังเตือน`)
      api.setCopy('fac')
      api.renderDoc()
      if (!els.get('#doc').innerHTML.includes(typed)) problems.push(`${product}.${f.id} ไม่ขึ้นในใบโรงงาน`)
    }
  }
  assert.deepEqual(problems, [])
})

test('ฟอร์มใบยืนยัน: ฉบับลูกค้าพิมพ์ไม่มีหัว-ท้ายกระดาษ · ฉบับโรงงานมีเลขหน้า · ทั้งสองฉบับกันหัวกระดาษของเบราว์เซอร์', () => {
  const { api } = filled()
  api.setCopy('cust')
  const cust = api.pageCss()
  assert.match(cust, /@top-center\{content:""\}/)
  assert.match(cust, /@bottom-center\{content:""\}/)
  assert.equal(/counter\(page\)|ลูกค้า|SC-T1/.test(cust), false)
  api.setCopy('fac')
  const fac = api.pageCss()
  assert.match(fac, /@top-center\{content:""\}/)
  assert.match(fac, /counter\(page\)/)
  assert.match(fac, /SC-T1/)
})

test('ฟอร์มใบยืนยัน: รูปม็อคอัพด้านยาวต่ำกว่า 1200 px ถือว่าเล็ก (พิมพ์แล้วแตก) · รูปที่ไม่รู้ขนาดไม่เตือน', () => {
  const { api } = filled()
  assert.equal(api.smallImg({ name: 'Mock up.jpg', w: 384, h: 212 }), true)
  assert.equal(api.smallImg({ name: 'a', w: 1199, h: 600 }), true)
  assert.equal(api.smallImg({ name: 'ต้นฉบับ', w: 1690, h: 931 }), false)
  assert.equal(api.smallImg({ name: 'แนวตั้ง', w: 800, h: 1400 }), false)
  assert.equal(api.smallImg({ name: 'จากระบบ', src: 'data:image/jpeg;base64,AA' }), false)
})

test('ฟอร์มใบยืนยัน: เปลี่ยนสินค้าที่เย็บ ล้างชนิดเสื้อของสินค้าเดิม ใบลูกค้าไม่แสดงชื่อเก่า', () => {
  for (const product of ['svc_sew', 'svc_cut_sew']) {
    const { api, v } = filled(product)
    Object.assign(v, { garment: 'เสื้อกีฬา / เสื้อองค์กรพิมพ์ลาย', garment_kind: 'เสื้อองค์กรพิมพ์ลาย', garment_kind__other: 'อื่น' })
    v.garment = 'เสื้อยืด'
    api.allFields().find(f => f.id === 'garment').after(v)
    assert.equal('garment_kind' in v || 'garment_kind__other' in v, false, product)
  }
})

test('ฟอร์มใบยืนยัน: พิมพ์อย่างเดียว / DTF ต้องเลือกช่องที่กำหนดขั้นตอนผลิตก่อนบันทึก · กด "ไม่ระบุ" แทนไม่ได้', () => {
  for (const [product, field, value] of [['svc_print', 'print_output', 'พิมพ์แล้วรีดลงผ้าของลูกค้า'], ['svc_dtf', 'film_source', 'โรงงานสั่งฟิล์ม']]) {
    const { api, v } = filled(product)
    const hard = () => api.validate().some(m => m.hard && m.id === `fld_p_${field}`)
    assert.equal(hard(), true, product)
    v[`${field}__na`] = true
    assert.equal(hard(), true, `${product} ไม่ระบุ`)
    delete v[`${field}__na`]
    v[field] = value
    assert.equal(hard(), false, `${product} เลือกแล้ว`)
  }
})

test('ฟอร์มใบยืนยัน: งานเก่าที่รับไปแล้วโดยไม่เลือกช่องที่ถูกล็อก ยังแก้ใบต่อได้', () => {
  const { api, s } = filled('svc_print')
  s.job_no = s.h.doc_no
  s.job_base = JSON.stringify({ product: 'svc_print' })
  assert.equal(api.revising(), true)
  assert.equal(api.validate().some(m => m.hard && m.id === 'fld_p_print_output'), false)
})

test('ฟอร์มใบยืนยัน: ชื่อไซซ์มีเครื่องหมายนิ้ว ช่องจำนวนที่ลูกค้าส่งมายังผูกกับไซซ์ถูกช่อง', () => {
  const { api, v } = filled('svc_sew')
  Object.assign(v, { garment: 'กางเกงขาสั้น', size_sets: ['อื่นๆ'], size_sets__other: '28", 30"', supplied: [{ item: 'ชิ้นหน้า', 'sz:28"': '20', unit: 'ชิ้น' }] })
  const field = api.allFields().find(f => f.id === 'supplied')
  const html = api.fieldHTML(field, 'p', v)
  assert.equal(html.includes('data-c="sz:28""'), false)
  assert.ok(html.includes('data-c="sz:28&quot;"'), html.slice(0, 400))
  assert.match(html, /data-c="sz:28&quot;" value="20"/)
})

test('ฟอร์มใบยืนยัน: หน่วยของใบเย็บตามสินค้าที่เลือก ทั้งยอดรวมและช่องเผื่อเสียของใบตัด + เย็บ', () => {
  for (const product of ['svc_sew', 'svc_cut_sew']) {
    const { api, v } = filled(product)
    const spare = () => (product === 'svc_sew' ? api.PRODUCTS[product].unit : api.allFields().find(f => f.id === 'spare').unit)
    assert.deepEqual([api.PRODUCTS[product].unit, spare()], ['ตัว', 'ตัว'])
    const setProduct = Object.values(api.PRODUCTS).find(p => p.cat === 'garment' && p.unit === 'ชุด')
    v.garment = setProduct.name
    v.sizes = [{ label: 'ฟ้า', q: { M: '5' } }]
    assert.deepEqual([api.PRODUCTS[product].unit, spare()], ['ชุด', 'ชุด'], product)
    assert.match(api.lineSummary(), /5 ชุด/)
  }
})

test('ฟอร์มใบยืนยัน: กำหนดเวลาส่งจากใบเก่าที่มีโค้ด HTML ถูกแสดงเป็นข้อความธรรมดา', () => {
  const { api, s, els } = filled()
  s.h.due_time = '<img src=x onerror=alert(1)>'
  api.setCopy('fac')
  api.renderDoc()
  assert.equal(els.get('#doc').innerHTML.includes('<img src=x'), false)
})

test('ฟอร์มใบยืนยัน: เหรียญอะคริลิค + ไม้ในใบเดียว เลือกวัสดุทีละแถว · ใบ PDF ทั้งสองฉบับและสรุปไลน์บอกวัสดุของแต่ละแถว', () => {
  const ACRYLIC = 'อะคริลิค หนา 0.5 ซม. (พิมพ์ UV)', WOOD = 'ไม้ยางพารา หนา 1 ซม. (สลักเลเซอร์)', BOTH = 'อะคริลิค + ไม้ (ระบุวัสดุในตารางจำนวน)'
  const { api, els, v, s } = filled('medal')
  const items = () => api.allFields().find(f => f.id === 'items')
  const issue = () => api.validate().find(m => m.id === 'fld_p_items')
  const pick = value => { v.material = value; api.allFields().find(f => f.id === 'material').after(v) }

  v.material = ACRYLIC
  v.items = [{ name: 'ลาย A', qty: '100' }]
  assert.equal(issue(), undefined)
  assert.doesNotMatch(api.fieldHTML(items(), 'p', v), /<th>วัสดุ<\/th>/)

  pick(BOTH)
  assert.match(api.fieldHTML(items(), 'p', v), /<th>วัสดุ<\/th>/)
  assert.ok(issue(), 'แถวที่ไม่เลือกวัสดุไม่ผ่าน')
  v.items = [{ name: 'ลาย A', mat: ACRYLIC, qty: '100' }]
  assert.match(issue().why ?? issue().text ?? JSON.stringify(issue()), /ต้องมีทั้งสองวัสดุ/)
  v.items.push({ name: 'ลาย A', mat: WOOD, qty: '50' })
  assert.equal(issue(), undefined)
  assert.equal(api.totalQty(), 150)

  for (const copy of ['cust', 'fac']) {
    api.setCopy(copy)
    api.renderDoc()
    const doc = els.get('#doc').innerHTML
    assert.ok(doc.includes(`<td class="l">${ACRYLIC}</td>`) && doc.includes(`<td class="l">${WOOD}</td>`), copy)
  }
  const line = api.lineSummary()
  assert.ok(line.includes(`- ลาย A · วัสดุ ${WOOD} · 50 เหรียญ`), line)

  v.items[1].mat = 'ไม้ยางพารา หนา 1 ซม. (พิมพ์ UV)'
  assert.equal(issue(), undefined, 'ไม้พิมพ์ UV นับเป็นไม้')
  v.items = [{ name: 'ก', mat: WOOD, qty: '1' }, { name: 'ข', mat: 'ไม้ยางพารา หนา 1 ซม. (พิมพ์ UV)', qty: '1' }]
  assert.ok(issue(), 'ไม้สองแบบแต่ไม่มีอะคริลิค ไม่ผ่าน')

  pick(WOOD)
  assert.equal(v.items.some(r => 'mat' in r), false, 'กลับไปวัสดุเดียว ค่ารายแถวไม่ค้างไปในระบบ')
  assert.equal(issue(), undefined)
  assert.equal(s.product, 'medal')
})

test('ฟอร์มใบยืนยัน: เหรียญอะคริลิคใบเก่าที่เป็น "พิมพ์สี" เปิดแล้วเป็นพิมพ์ UV', () => {
  const { api } = boot()
  api.loadData({ h: { doc_no: 'SC-UV', customer: 'x' }, product: 'medal', p: { medal: { material: 'อะคริลิค หนา 0.5 ซม. (พิมพ์สี)', items: [{ name: 'ก', qty: '10' }] } } }, 'x')
  assert.equal(api.state.p.medal.material, 'อะคริลิค หนา 0.5 ซม. (พิมพ์ UV)')
  assert.equal(api.totalQty(), 10)
})

test('ฟอร์มใบยืนยัน: แก้แค่ชื่อหัวข้อขนาดหรือชื่อไซซ์ ก็นับเป็นช่องที่แก้', () => {
  const { api, s, v } = filled('tshirt')
  Object.assign(v, { size_sets: ['ไซซ์ผู้ใหญ่'], size_chart: 'กำหนดขนาดเอง (ตามตารางด้านล่าง)', measure_cols: [{ id: 'm1', label: 'ต้นแขน' }], measure_rows: [{ size: 'M', chest: '42', m1: '16' }] })
  s.job_no = s.h.doc_no
  s.job_base = api.jobSnapshot()
  assert.deepEqual(api.changedLabels(), [])
  v.measure_cols[0].label = 'ปลายแขน'
  assert.deepEqual(api.changedLabels(), ['ขนาดสำเร็จแต่ละไซซ์'])
  v.measure_cols[0].label = 'ต้นแขน'
  v.size_names = { M: 'M' }
  assert.deepEqual(api.changedLabels(), [], 'ชื่อเดิม = ไม่ได้แก้')
  v.size_names = { M: 'กลาง' }
  const label = api.allFields().find(f => f.id === 'size_sets').label.replace(/ \(.*\)$/, '')
  assert.ok(api.changedLabels().includes(label), api.changedLabels().join())
})
