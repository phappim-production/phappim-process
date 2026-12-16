// อ่านสลิปในหน้าค่าใช้จ่าย: กรอกให้ · ไม่ทับที่คนใส่ · ต้องตรวจก่อนบันทึก · รูปที่อ่านไม่ได้ไม่เดา · ระบบจำลองในเครื่องเท่านั้น
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { drawSlip } from './slip-fixture.mjs'
import assert from 'node:assert/strict'
import { startLocalStack } from './server.mjs'
import { openChrome, waitFor } from './chrome.mjs'
import { createClient } from '../qa-suite/lib/client.mjs'

const stack = await startLocalStack()
const chrome = await openChrome({ origin: stack.origin, filesOrigin: stack.filesOrigin })
const tab = chrome.main
const t = chrome.wrap(tab)
const results = []
const step = async (id, fn) => {
  try { console.log(`PASS ${id} ${(await fn()) ?? ''}`); results.push(true) } catch (e) { console.log(`FAIL ${id} · ${e.message}`); results.push(false) }
}
const sql = async (query, params = []) => (await stack.db.execSuper(query, params)).rows
const client = createClient(stack)
const call = async (who, fn, args) => { const r = await client.rpc(who, fn, args); assert.ok(r.ok, `${fn}: ${JSON.stringify(r.body)}`); return r.body }
const noSideScroll = async () => assert.ok(await t.ev(() => document.documentElement.scrollWidth <= window.innerWidth), 'หน้าล้นด้านข้าง')
const dir = mkdtempSync(join(tmpdir(), 'pp142-slip-'))
const day = n => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() + n * 86_400_000))
const AMOUNT = '[data-expense-form] input[inputmode="decimal"]'
const small = () => t.ev(() => [...document.querySelectorAll('main button, main input:not([type=file])')].filter(b => b.getClientRects().length && b.getBoundingClientRect().height < 47.5).map(b => b.textContent || b.placeholder))
const okLayout = async () => { await noSideScroll(); assert.deepEqual(await small(), [], 'ปุ่มหรือช่องเตี้ยกว่า 48 px') }
const slip = (name, data) => drawSlip(t, join(dir, name + '.jpg'), data)
const pick = async (file, want = 'read') => {
  await t.uploadFiles('[data-receipt-file]', [file])
  await waitFor(() => t.ev(() => document.querySelector('[data-slip]')?.dataset.slip === 'reading'), 'เริ่มอ่าน', 20000, 20).catch(() => {})
  await waitFor(() => t.ev(() => { const s = document.querySelector('[data-slip]'); return s && s.dataset.slip !== 'reading' }), 'อ่านจบ', 90000)
  assert.ok([want].flat().includes(await t.ev(() => document.querySelector('[data-slip]').dataset.slip)), `ผลอ่านต้องเป็น ${want}`)
}
const form = () => t.ev(amount => ({
  amount: document.querySelector(amount).value, no: document.querySelector('[data-receipt-no]').value, payee: document.querySelector('[data-payee]').value, payer: document.querySelector('[data-payer]').value,
  states: Object.fromEntries([...document.querySelectorAll('[data-slip-field]')].map(x => [x.dataset.slipField, x.dataset.state])),
}), AMOUNT)
const open = async (width = 375) => {
  await t.goto('manager', `#/expenses?id=${job}`, width)
  await t.clickButton('บันทึกค่าใช้จ่าย', { exact: true })
  await t.clickButton('ขนส่ง', { inside: '[data-expense-form]' })
}
const submit = () => t.ev(() => document.querySelector('[data-expense-form]').requestSubmit())
const saved = async no => (await sql('select amount::float8 amount, spent_on::text as day, payee, payer, voided_at is null live from public.job_expenses where receipt_no = $1 order by id', [no]))
const ENGINE_NOISE = /Parameter not found|Estimating resolution|Detected \d+ diacritics|Image too small|Line cannot be recognized|box .* too|Empty page/i
let job

try {
  await fetch(stack.origin + '/__qa/reset', { method: 'POST' })
  job = await call('admin1', 'receive_job', {
    p_confirmation_no: 'SC790701', p_customer_name: 'ลูกค้าทดสอบสลิป', p_job_name: 'เสื้อทีม', p_product_type_code: 'tshirt', p_qty: 50, p_unit: 'ตัว', p_due_date: day(20),
    p_route_code: 'plain', p_confirmation_pdf_path: null, p_spare_qty: 0, p_confirmation_rev: 0, p_spec: {}, p_needs_sample: false,
  })
  await t.goto('manager', '#/expenses', 375)

  for (const [i, width] of [375, 768, 1440].entries()) {
    await step(`fill-check-save-${width}`, async () => {
      const no = `A000000000000010${i}`, amount = ['1,250.50', '93.00', '16,060.00'][i], want = [1250.5, 93, 16060][i]
      const file = await slip(`ok${i}`, { ref: no, amount, date: day(-1) })
      await open(width)
      await pick(file)
      const f = await form()
      assert.deepEqual([Number(f.amount), f.no, f.payee, f.payer], [want, no, 'ABC Trading', 'นายทดสอบ ก***'])
      assert.deepEqual(f.states, { amount: 'filled', spentOn: 'filled', receiptNo: 'filled', payee: 'filled', payer: i === 0 ? 'check' : 'filled' })
      await okLayout()
      await t.screenshot(`slip-read-${width}`, { fullPage: true })
      await submit()
      await t.waitText('เลือกว่ายอดนี้รวม VAT หรือไม่รวม VAT')
      await t.clickButton('ไม่รวม VAT', { inside: '[data-expense-form]' })
      await submit()
      await t.waitText('เทียบกับรูปสลิปก่อน')
      assert.equal((await saved(no)).length, 0, 'บันทึกทั้งที่ยังไม่ตรวจ')
      await t.clickButton('ตรวจแล้ว ตรงกับสลิป')
      await t.waitText('ตรวจเทียบกับสลิปแล้ว')
      await submit()
      await t.waitText('ผู้โอน นายทดสอบ ก***')
      assert.deepEqual(await saved(no), [{ amount: want, day: day(-1), payee: 'ABC Trading', payer: 'นายทดสอบ ก***', live: true }])
      await okLayout()
    })
  }

  await step('edit-after-check-asks-again', async () => {
    await open()
    await pick(await slip('edit', { ref: 'A0000000000000201', amount: '70.00', date: day(0) }))
    await t.clickButton('ไม่รวม VAT', { inside: '[data-expense-form]' })
    await t.clickButton('ตรวจแล้ว ตรงกับสลิป')
    await t.fillInput(AMOUNT, '700')
    await t.waitText('ไม่ตรงกับที่ใส่')
    await t.waitText('ในฟอร์มเป็น 700 บาท')
    await submit()
    await t.waitText('เทียบกับรูปสลิปก่อน')
    assert.equal((await saved('A0000000000000201')).length, 0)
    await okLayout()
    await t.screenshot('slip-differs-375', { fullPage: true })
    await t.clickButton('ใช้ค่าในสลิป')
    assert.equal((await form()).amount, '70')
  })

  await step('typed-values-are-kept', async () => {
    await open()
    await t.fillInput(AMOUNT, '50')
    await t.fillInput('[data-payee]', 'ร้านที่พิมพ์เอง')
    await pick(await slip('typed', { ref: 'A0000000000000202', amount: '93.00', date: day(0) }))
    const f = await form()
    assert.deepEqual([f.amount, f.payee, f.no, f.states.amount, f.states.payee], ['50', 'ร้านที่พิมพ์เอง', 'A0000000000000202', 'differs', 'differs'])
  })

  await step('new-photo-drops-old-values', async () => {
    await open()
    await pick(await slip('first', { ref: 'A0000000000000203', amount: '888.00', date: day(-2) }))
    await pick(await slip('plain', { ref: 'x', amount: '999.00', date: day(-2), payload: null }), 'not-slip')
    let f = await form()
    assert.deepEqual([f.amount, f.no, f.payee, f.payer], ['', '', '', ''], 'ค่าของสลิปเดิมค้างกับรูปใหม่')
    await t.waitText('ไม่พบ QR ของสลิปธนาคาร')
    await okLayout()
    await pick(await slip('third', { ref: 'A0000000000000204', amount: '12.25', date: day(-2) }))
    f = await form()
    assert.deepEqual([f.amount, f.no], ['12.25', 'A0000000000000204'])
    await t.clickButton('เอารูปออก')
    f = await form()
    assert.deepEqual([f.amount, f.no, f.payer, Object.keys(f.states).length], ['', '', '', 0])
  })

  await step('unknown-photos-are-not-guessed', async () => {
    await open()
    await pick(await slip('badcrc', { ref: 'A1', amount: '60.00', date: day(0), payload: '0038000600000101030060217A00000000000002055102TH91040000' }), 'not-slip')
    assert.equal((await form()).amount, '')
    await pick(await slip('promptpay', { ref: 'x', amount: '60.00', date: day(0), payload: 'https://example.com' }), 'not-slip')
    await pick(await slip('kbank', { bank: '004', ref: '016350000000ABC00001', amount: '60.00', date: day(0) }), 'other-bank')
    const f = await form()
    assert.deepEqual([f.amount, f.no, f.payee], ['', '016350000000ABC00001', ''])
    await t.waitText('อ่านได้เฉพาะสลิปกรุงไทย')
    await t.screenshot('slip-other-bank-375', { fullPage: true })
    await okLayout()
    await t.fillInput(AMOUNT, '60')
    await t.clickButton('ไม่รวม VAT', { inside: '[data-expense-form]' })
    await submit()
    await t.waitText('เทียบกับรูปสลิปก่อน')
    assert.equal((await saved('016350000000ABC00001')).length, 0)
    await t.clickButton('ตรวจแล้ว ตรงกับสลิป')
    await submit()
    await t.waitText('บันทึกขนส่ง 60 บาทแล้ว')
  })

  await step('two-slips-in-one-photo-fill-nothing', async () => {
    await open()
    for (const [i, scale] of [1, 0.5].entries()) {
      const a = await slip(`pair-a${i}`, { ref: 'A0000000000000301', amount: '10.00', date: day(0) }), b = await slip(`pair-b${i}`, { ref: 'A0000000000000302', amount: '20.00', date: day(0) })
      const urls = [a, b].map(p => 'data:image/jpeg;base64,' + readFileSync(p).toString('base64'))
      const both = await t.ev(async (src, k) => {
        const pics = await Promise.all(src.map(async u => { const i = new Image(); i.src = u; await i.decode(); return i }))
        const c = Object.assign(document.createElement('canvas'), { width: 984 * (1 + k), height: 1426 }), g = c.getContext('2d')
        g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(pics[0], 0, 0); g.drawImage(pics[1], 984, 0, 984 * k, 1426 * k)
        return c.toDataURL('image/jpeg', 0.9)
      }, urls, scale)
      const file = join(dir, `pair${i}.jpg`)
      writeFileSync(file, Buffer.from(both.split(',')[1], 'base64'))
      await pick(file, ['many', 'not-slip'])
      const f = await form()
      assert.deepEqual([f.amount, f.no, f.payee, f.payer], ['', '', '', ''], 'เลือกสลิปให้เองไม่ได้')
      await okLayout()
    }
  })

  await step('sideways-photo-says-so', async () => {
    await open()
    const src = 'data:image/jpeg;base64,' + readFileSync(await slip('side', { ref: 'A0000000000000303', amount: '30.00', date: day(0) })).toString('base64')
    const turned = await t.ev(async u => {
      const i = new Image(); i.src = u; await i.decode()
      const c = Object.assign(document.createElement('canvas'), { width: i.height, height: i.width }), g = c.getContext('2d')
      g.translate(i.height, 0); g.rotate(Math.PI / 2); g.drawImage(i, 0, 0)
      return c.toDataURL('image/jpeg', 0.9)
    }, src)
    const file = join(dir, 'turned.jpg')
    writeFileSync(file, Buffer.from(turned.split(',')[1], 'base64'))
    await pick(file)
    const f = await form()
    assert.deepEqual([f.amount, f.no, f.payee, f.payer], ['', 'A0000000000000303', '', ''])
    await t.waitText('อ่านตัวหนังสือในสลิปไม่ออก')
    await okLayout()
  })

  await step('future-date-left-blank', async () => {
    await open()
    await pick(await slip('future', { ref: 'A0000000000000206', amount: '60.00', date: day(3) }))
    const f = await form()
    assert.deepEqual([f.amount, f.states.spentOn], ['60', 'unread'])
    await t.waitText('ในฟอร์มเป็น')
  })

  await step('reader-unavailable-keeps-photo-and-ref', async () => {
    await open()
    await t.ev(() => { window.__Worker = window.Worker; window.Worker = class { constructor() { throw new Error('ตัวอ่านเปิดไม่ได้') } } })
    await pick(await slip('offline', { ref: 'A0000000000000207', amount: '44.00', date: day(0) }), 'failed')
    let f = await form()
    assert.deepEqual([f.amount, f.no], ['', 'A0000000000000207'])
    await okLayout()
    await t.screenshot('slip-failed-375', { fullPage: true })
    await t.ev(() => { window.Worker = window.__Worker })
    await t.fillInput(AMOUNT, '44')
    await t.clickButton('ไม่รวม VAT', { inside: '[data-expense-form]' })
    await t.clickButton('ตรวจแล้ว ตรงกับสลิป')
    await t.waitText('ตรวจเทียบกับสลิปแล้ว')
    await t.clickButton('ลองอ่านอีกครั้ง')
    await waitFor(() => t.ev(() => document.querySelector('[data-slip]')?.dataset.slip === 'read'), 'อ่านซ้ำได้', 60000)
    f = await form()
    assert.deepEqual([f.amount, f.no], ['44', 'A0000000000000207'])
    await submit()
    await t.waitText('เทียบกับรูปสลิปก่อน')
    assert.equal((await saved('A0000000000000207')).length, 0, 'อ่านใหม่แล้วต้องตรวจใหม่')
  })

  await step('reader-download-fails-fast-and-old-ref-is-dropped', async () => {
    await open()
    await tab.send('Network.enable')
    await tab.send('Network.setBlockedURLs', { urls: ['*/slip-lang/*'] })
    const t0 = Date.now()
    await pick(await slip('nodownload', { ref: 'A0000000000000210', amount: '45.00', date: day(0) }), 'failed')
    assert.ok(Date.now() - t0 < 15000, 'ต้องบอกทันที ไม่รอครบ 60 วินาที')
    assert.equal((await form()).no, 'A0000000000000210')
    await tab.send('Network.setBlockedURLs', { urls: [] })
    tab.logs.length = 0
    await t.clickButton('ลองอ่านอีกครั้ง')
    await waitFor(() => t.ev(() => document.querySelector('[data-slip]')?.dataset.slip === 'read'), 'อ่านซ้ำได้', 60000)
    await pick(await slip('paper', { ref: 'x', amount: '9.00', date: day(0), payload: null }), 'not-slip')
    const f = await form()
    assert.deepEqual([f.amount, f.no, f.payee, f.payer], ['', '', '', ''], 'เลขอ้างอิงใบเก่าค้าง')
  })

  await step('skip-waiting', async () => {
    await open()
    const file = await slip('skip', { ref: 'A0000000000000208', amount: '55.00', date: day(0) })
    await t.uploadFiles('[data-receipt-file]', [file])
    await waitFor(() => t.ev(() => document.querySelector('[data-slip]')?.dataset.slip === 'reading'), 'กำลังอ่าน', 20000, 10)
    await t.clickButton('ไม่รอ พิมพ์เอง')
    await t.fillInput(AMOUNT, '54')
    await new Promise(r => setTimeout(r, 6000))
    const f = await form()
    assert.deepEqual([f.amount, f.no, Object.keys(f.states).length], ['54', '', 0], 'ผลที่มาทีหลังต้องไม่ทับ')
    await t.clickButton('ไม่รวม VAT', { inside: '[data-expense-form]' })
    await submit()
    await t.waitText('บันทึกขนส่ง 54 บาทแล้ว')
    assert.equal((await sql('select receipt_path is not null ok from public.job_expenses where amount = 54'))[0].ok, true, 'รูปต้องยังแนบอยู่')
  })

  await step('same-slip-twice-warns', async () => {
    await open()
    await pick(await slip('again', { ref: 'A0000000000000100', amount: '1,250.50', date: day(-1) }))
    await t.clickButton('ไม่รวม VAT', { inside: '[data-expense-form]' })
    await t.clickButton('ตรวจแล้ว ตรงกับสลิป')
    await submit()
    await t.waitText('ใบเสร็จนี้อาจบันทึกไปแล้ว')
    assert.equal((await saved('A0000000000000100')).length, 1)
  })

  await step('close-name-is-only-offered', async () => {
    await sql("insert into public.job_expenses (job_id, category, amount, spent_on, payee) values ($1, 'shipping', 1, current_date, 'นายสมชาย ใจดีมากครับ')", [job])
    await open()
    await waitFor(() => t.ev(() => [...document.querySelectorAll('datalist option')].some(o => o.value === 'นายสมชาย ใจดีมากครับ')), 'ชื่อที่เคยบันทึก')
    await pick(await slip('near', { ref: 'A0000000000000209', amount: '20.00', date: day(0), payee: 'นายสมชาย ใจดีนากครับ' }))
    const f = await form()
    assert.equal(f.states.payee, 'check')
    assert.notEqual(f.payee, 'นายสมชาย ใจดีมากครับ', 'ต้องไม่แก้ชื่อให้เอง')
    await t.clickButton(/^ใช้ชื่อที่เคยบันทึก/)
    assert.equal((await form()).payee, 'นายสมชาย ใจดีมากครับ')
  })

  assert.deepEqual(chrome.externalAttempts, [])
  assert.deepEqual(tab.logs.filter(l => !ENGINE_NOISE.test(l.text ?? '')), [])
} finally {
  await chrome.close()
  await stack.close()
  rmSync(dir, { recursive: true, force: true })
}
console.log(`${results.filter(Boolean).length}/${results.length} ผ่าน`)
if (results.some(r => !r)) process.exitCode = 1
