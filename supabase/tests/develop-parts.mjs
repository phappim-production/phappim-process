import { readFileSync } from 'node:fs'

export async function developPartTests({ db, ok }) {
  const file = '20261231200000_develop_parts.sql'
  try { await db.exec(readFileSync(new URL(`../migrations/${file}`, import.meta.url), 'utf8')); ok(`รันซ้ำบนฐานที่ลงแล้วได้: ${file}`, true) }
  catch (e) { ok(`รันซ้ำบนฐานที่ลงแล้วได้: ${file}`, false, e.message.split('\n')[0]) }
  const admin = '00000000-0000-0000-0000-00000000d901'
  const prod = '00000000-0000-0000-0000-00000000d902'
  let sp = 0
  const call = async (uid, sql) => {
    const name = 'dp' + (++sp)
    await db.exec(`savepoint ${name}; set role authenticated; select set_config('request.jwt.claim.sub', '${uid}', true)`)
    try {
      const r = await db.query(`select ${sql} as r`)
      await db.exec(`reset role; release savepoint ${name}`)
      return r.rows[0]?.r
    } catch (e) {
      await db.exec(`rollback to savepoint ${name}; reset role`)
      throw e
    }
  }
  const pass = async (name, sql, uid = admin) => { try { const v = await call(uid, sql); ok(name, true); return v } catch (e) { ok(name, false, e.message.split('\n')[0]); return null } }
  const reject = async (name, sql, re) => {
    try { await call(admin, sql); ok(name, false, 'ควรถูกปฏิเสธแต่ผ่าน') } catch (e) { ok(name, re.test(e.message), e.message.split('\n')[0]) }
  }
  const q = s => s.replace(/'/g, "''")
  const save = items => `public.save_develop_order(null, 'normal', null, '${q(JSON.stringify({ purpose: [], items }))}'::jsonb, '{}'::text[])`
  const part = (name, over = {}) => ({ name, tasks: ['ขึ้นตัวอย่าง'], ...over })
  const set = parts => [{ product: 'ชุดนอน', product_code: 'pajama', qty: 2, unit: 'ชุด', parts }]

  await db.exec('begin')
  try {
    await db.exec(`
      insert into auth.users values ('${admin}','dp-admin@test'),('${prod}','dp-prod@test');
      insert into public.profiles (user_id,name,role,active) values ('${admin}','แอดมิน DP','admin',true),('${prod}','ฝ่ายผลิต DP','production',true);
    `)
    const id = await pass('ชุดนอน: เสื้อกับกางเกงแยกสเปกในใบเดียวได้', save(set([
      part('เสื้อ', { tasks: ['แกะแพทเทิร์นจากของจริง'], prod_kind: 'top', prod: { chest: '44' } }),
      part('กางเกง', { tasks: [], task_other: 'ปรับเป้ให้ลึกขึ้น', prod_kind: 'pants', prod: { waist: '28' } }),
    ])))
    if (id) {
      const [{ spec }] = (await db.query('select spec from public.develop_orders where id = $1', [id])).rows
      ok('เก็บชิ้นครบตามลำดับ', spec.items[0].parts.map(p => p.name).join(',') === 'เสื้อ,กางเกง')
    }
    await pass('งานชิ้นเดียวไม่ต้องตั้งชื่อชิ้น', save([{ product: 'เสื้อยืด', parts: [part('')] }]))
    await pass('ใบรูปแบบเดิม (งานอยู่ที่ระดับงาน) ยังบันทึกได้', save([{ product: 'หมวก', tasks: ['ขึ้นตัวอย่าง'] }]))
    await reject('หลายชิ้นแต่ไม่ใส่ชื่อชิ้น = ปฏิเสธ', save(set([part('เสื้อ'), part(' ')])), /งานที่ 1: ใส่ชื่อชิ้นที่ 2/)
    await reject('ชิ้นที่ไม่มีงานที่ต้องทำ = ปฏิเสธพร้อมชื่อชิ้น', save(set([part('เสื้อ'), part('กางเกง', { tasks: [] })])), /งานที่ 1 ชิ้นกางเกง: เลือกงานที่ต้องทำ/)
    await reject('งานชิ้นเดียวไม่มีงานที่ต้องทำ = ปฏิเสธ', save([{ product: 'เสื้อยืด', parts: [part('', { tasks: [] })] }]), /งานที่ 1: เลือกงานที่ต้องทำ/)
    await reject('เกิน 6 ชิ้น = ปฏิเสธ', save(set(Array.from({ length: 7 }, (_, i) => part(`ชิ้น ${i + 1}`)))), /ไม่เกิน 6 ชิ้น/)
    await reject('ชื่อชิ้นยาวเกิน 60 ตัวอักษร = ปฏิเสธ', save(set([part('ก'.repeat(61)), part('กางเกง')])), /ชื่อชิ้นยาวเกิน 60/)
    await reject('parts ว่าง = ปฏิเสธ', save([{ product: 'เสื้อยืด', parts: [] }]), /ข้อมูลงานที่ 1 ไม่ถูกต้อง/)
    await reject('parts ไม่ใช่รายการ = ปฏิเสธ', save([{ product: 'เสื้อยืด', parts: { name: 'เสื้อ' } }]), /ข้อมูลงานที่ 1 ไม่ถูกต้อง/)
    if (id) {
      await pass('ฝ่ายผลิตรับงานชุดแล้วส่งเข้าไลน์เป็นตัวอย่าง 1 งาน', `public.take_develop_order(${id}, '${q(JSON.stringify([{ item: 1, product: 'pajama', route: 'plain', qty: 2, note: '[เสื้อ]\nงาน: แกะแพทเทิร์นจากของจริง\n\n[กางเกง]\nงาน: ปรับเป้ให้ลึกขึ้น' }]))}'::jsonb, (now() at time zone 'Asia/Bangkok')::date + 7)`, prod)
      const jobs = (await db.query('select job_name, unit, qty, spec from public.jobs where develop_order_id = $1', [id])).rows
      ok('ตัวอย่างชุด = 1 งาน หน่วยชุด และมีรายละเอียดทั้งสองชิ้น', jobs.length === 1 && jobs[0].unit === 'ชุด' && jobs[0].qty === 2
        && /\[กางเกง\]/.test(jobs[0].spec.develop_order.note), JSON.stringify(jobs))
    }
  } finally {
    await db.exec('rollback')
  }
}
