// รายการวัตถุดิบจากสต็อก: ชื่อตามของใหม่เฉพาะรายการที่เพิ่มจากสต็อก · ของปิดใช้ไม่กันการปล่อยเมื่อเบิกครบแล้ว
import { readFileSync } from 'node:fs'

export async function materialStockFixesTests({ db, ok }) {
  const file = '20261228000000_material_stock_fixes.sql'
  const rerun = async label => {
    try { await db.exec(readFileSync(new URL(`../migrations/${file}`, import.meta.url), 'utf8')); ok(label, true) }
    catch (e) { ok(label, false, e.message.split('\n')[0]) }
  }
  await rerun(`รันซ้ำบนฐานที่ลงแล้วได้: ${file}`)
  const U = { admin: '00000000-0000-0000-0000-00000000ca02', prod: '00000000-0000-0000-0000-00000000ca03' }
  const val = async (sql, args = []) => Object.values((await db.query(sql, args)).rows[0] ?? {})[0]
  let sp = 0
  const call = async (uid, sql) => {
    const name = 'mf' + (++sp)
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
  const pass = async (name, uid, sql) => { try { const v = await call(uid, sql); ok(name, true); return v } catch (e) { ok(name, false, e.message.split('\n')[0]); return null } }
  const reject = async (name, uid, sql, re) => {
    try { await call(uid, sql); ok(name, false, 'ควรถูกปฏิเสธแต่ผ่าน') } catch (e) { ok(name, re.test(e.message), e.message.split('\n')[0]) }
  }
  const newJob = async no => {
    await db.exec('update public.production_settings set materials_check = true')
    const id = await call(U.admin, `public.receive_job(p_confirmation_no => '${no}', p_customer_name => 'ลูกค้าแก้สต็อก', p_job_name => 'เสื้อ',
      p_product_type_code => 'tshirt', p_qty => 50, p_unit => 'ตัว', p_due_date => current_date + 30, p_route_code => 'plain',
      p_confirmation_pdf_path => null, p_spare_qty => 0, p_confirmation_rev => 0, p_spec => '{}'::jsonb, p_needs_sample => false)::text`)
    await db.exec('update public.production_settings set materials_check = false')
    return id
  }
  const row = id => db.query('select name, stock_item_id, from_stock from public.job_materials where id = $1', [id]).then(r => r.rows[0])

  await db.exec('begin')
  try {
    await db.exec(`
      insert into auth.users values ('${U.admin}','mf-admin@test'),('${U.prod}','mf-prod@test');
      insert into public.profiles (user_id,name,role,active) values ('${U.admin}','แอดมิน มฟ','admin',true),('${U.prod}','ฝ่ายผลิต มฟ','production',true);
    `)
    const a = await call(U.admin, `public.save_stock_item(null, 'fabric', 'ผ้าแก้ A', 'ขาว', null, 0)`)
    const b = await call(U.admin, `public.save_stock_item(null, 'fabric', 'ผ้าแก้ B', 'ดำ', null, 0)`)
    await call(U.prod, `public.count_stock(${a}, 50)`)
    await call(U.prod, `public.count_stock(${b}, 50)`)

    const j1 = await newJob('SC-MF-1')
    const m1 = await call(U.admin, `public.add_stock_material('${j1}', ${a}, 5)`)
    ok('เพิ่มจากสต็อก = จำว่าเพิ่มจากสต็อก', (await row(m1)).from_stock === true)
    await call(U.admin, `public.save_stock_item(${a}, 'fabric', 'ผ้าแก้ A ใหม่', 'ขาว', null, 0)`)
    await pass('ของถูกเปลี่ยนชื่อที่หน้าสต็อกแล้ว เปลี่ยนเป็นของอื่นได้', U.admin, `public.set_material_stock(${m1}, ${b}, 3)`)
    ok('ชื่อรายการตามของใหม่ แม้ชื่อเดิมไม่ตรงกับชื่อของในสต็อกแล้ว', (await row(m1)).name === 'ผ้าแก้ B · ดำ')
    await pass('เปลี่ยนแค่จำนวน', U.admin, `public.set_material_stock(${m1}, ${b}, 4)`)
    ok('เปลี่ยนแค่จำนวน ชื่อไม่เปลี่ยน', (await row(m1)).name === 'ผ้าแก้ B · ดำ')

    const typed = await call(U.admin, `public.add_job_material('${j1}', 'ผ้าที่พิมพ์เอง', null, true)`)
    await call(U.admin, `public.set_material_stock(${typed}, ${a}, 1)`)
    ok('รายการพิมพ์เองที่ผูกสต็อก ไม่นับว่าเพิ่มจากสต็อก', (await row(typed)).from_stock === false)
    await call(U.admin, `public.set_material_stock(${m1}, null, null)`)
    ok('เลิกตัดสต็อกรายการที่เพิ่มจากสต็อก = เป็นรายการธรรมดา', (await row(m1)).from_stock === false)
    await call(U.admin, `public.set_material_stock(${typed}, null, null)`)
    await call(U.admin, `public.set_material_stock(${m1}, ${a}, 1)`)
    ok('รายการธรรมดาที่ผูกใหม่ ชื่อเดิมไม่ถูกแทน', (await row(m1)).name === 'ผ้าแก้ B · ดำ')

    const j2 = await newJob('SC-MF-2')
    await call(U.admin, `public.add_stock_material('${j2}', ${b}, 10)`)
    await call(U.prod, `public.issue_stock(${b}, 10, '${j2}')`)
    await call(U.prod, `public.count_stock(${b}, 0)`)
    await call(U.admin, `public.save_stock_item(${b}, 'fabric', 'ผ้าแก้ B', 'ดำ', null, 0, false)`)
    await pass('ของปิดใช้แต่เบิกให้งานครบแล้ว ปล่อยได้', U.admin, `public.release_job('${j2}')`)
    ok('ไม่ตัดเพิ่ม', await val('select count(*)::int from public.stock_moves where job_id = $1', [j2]) === 1)

    const j3 = await newJob('SC-MF-3')
    const m3 = await call(U.admin, `public.add_stock_material('${j3}', ${a}, 10)`)
    await db.query('update public.stock_items set active = false where id = $1', [a])
    await reject('ของปิดใช้และยังต้องตัด ปล่อยไม่ได้', U.admin, `public.release_job('${j3}')`, /ปิดใช้ในสต็อกแล้ว/)
    await db.query('update public.stock_items set active = true where id = $1', [a])

    await db.query(`update public.job_materials set from_stock = false where id = $1`, [m3])
    await rerun('รันซ้ำแล้วรายการเดิมที่ชื่อตรงของในสต็อกถูกจำว่าเพิ่มจากสต็อก')
    ok('ข้อมูลเดิม: ชื่อตรงของในสต็อก = เพิ่มจากสต็อก', (await row(m3)).from_stock === true)
  } finally {
    await db.exec('rollback')
  }
}
