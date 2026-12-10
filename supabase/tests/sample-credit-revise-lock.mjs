import { readFileSync } from 'node:fs'

export async function sampleCreditReviseLockTests({ db, ok }) {
  const file = '20261231300000_sample_credit_revise_lock.sql'
  try { await db.exec(readFileSync(new URL(`../migrations/${file}`, import.meta.url), 'utf8')); ok(`รันซ้ำบนฐานที่ลงแล้วได้: ${file}`, true) }
  catch (e) { ok(`รันซ้ำบนฐานที่ลงแล้วได้: ${file}`, false, e.message) }
  const admin = '00000000-0000-0000-0000-000000000b61'
  let sp = 0
  const run = async sql => {
    const name = 'scl' + (++sp)
    await db.exec(`savepoint ${name}; set role authenticated; select set_config('request.jwt.claim.sub', '${admin}', true)`)
    try {
      const r = await db.query(`select ${sql} as r`)
      await db.exec(`reset role; release savepoint ${name}`)
      return r.rows[0].r
    } catch (e) {
      await db.exec(`rollback to savepoint ${name}; reset role`)
      throw e
    }
  }
  const pass = async (name, sql) => { try { await run(sql); ok(name, true) } catch (e) { ok(name, false, e.message.split('\n')[0]) } }
  const reject = async (name, sql, re) => {
    try { await run(sql); ok(name, false, 'ควรถูกปฏิเสธแต่ผ่าน') } catch (e) { ok(name, re.test(e.message), e.message.split('\n')[0]) }
  }
  const q = s => s.replace(/'/g, "''")
  const YES = 'ขึ้นตัวอย่าง (ลูกค้าจ่ายค่าตัวอย่าง)'
  const IN = 'หักจากออร์เดอร์ (ตัวอย่างที่ผ่านนับเป็นของส่งลูกค้า)'
  const APART = 'แยกจากออร์เดอร์ (ไม่นับรวม)'
  const spec = (no, h) => ({ app: 'phappim-confirm', v: 1, product: 'tshirt', h: { doc_no: no, customer: 'ลูกค้าล็อกตัวอย่าง', sample: YES, ...h }, p: { tshirt: {} } })
  const job = async (no, h) => (await db.query(`
    insert into public.jobs (confirmation_no, customer_name, job_name, product_type_code, qty, spare_qty, unit, due_date,
      route_code, confirmation_pdf_path, phase, needs_sample, spec)
    values ($1,'ลูกค้าล็อกตัวอย่าง','เสื้อทีม','tshirt',100,0,'ตัว','2026-12-20','normal','x.pdf','sample_review',true,$2)
    returning id`, [no, spec(no, h)])).rows[0].id
  const revise = (id, no, h) => `public.revise_job_spec('${id}', '${q(JSON.stringify(spec(no, { rev: 1, ...h })))}'::jsonb, 1,
    'ลูกค้าล็อกตัวอย่าง', 'เสื้อทีม', 100, 0, '2026-12-20', true, '{}'::text[])`

  await db.exec('begin')
  try {
    await db.exec(`
      insert into auth.users values ('${admin}','scl@test');
      insert into public.profiles (user_id, name, role, active) values ('${admin}','แอดมิน ล็อกตัวอย่าง','admin',true);`)

    const a = await job('SC-SCL-1', { sample_qty: '2', sample_order: IN })
    await reject('หักจากออร์เดอร์ → แยก ถูกปฏิเสธ', revise(a, 'SC-SCL-1', { sample_qty: '2', sample_order: APART }), /หลังรับงานไม่ได้.*"หักจากออร์เดอร์" 2 ชิ้น/)
    await reject('เปลี่ยนจำนวนที่หัก 2 → 3 ถูกปฏิเสธ', revise(a, 'SC-SCL-1', { sample_qty: '3', sample_order: IN }), /หลังรับงานไม่ได้/)
    await pass('ยอดหักเท่าเดิม แก้ช่องอื่นได้', revise(a, 'SC-SCL-1', { sample_qty: '2', sample_order: IN, note: 'แก้หมายเหตุ' }))

    const b = await job('SC-SCL-2', {})
    await reject('ใบเก่าไม่มีช่อง → หักจากออร์เดอร์ ถูกปฏิเสธ', revise(b, 'SC-SCL-2', { sample_qty: '2', sample_order: IN }), /แก้กลับเป็น "แยกจากออร์เดอร์"/)
    await pass('ใบเก่าไม่มีช่อง → แยกจากออร์เดอร์ ได้', revise(b, 'SC-SCL-2', { sample_qty: '8', sample_order: APART }))

    const c = await job('SC-SCL-3', { sample_qty: '2', sample_order: APART })
    await pass('แยกจากออร์เดอร์ เปลี่ยนจำนวนตัวอย่างได้', revise(c, 'SC-SCL-3', { sample_qty: '5', sample_order: APART }))
  } finally {
    await db.exec('rollback')
  }
}
