// ใบตัด + เย็บ (ลูกค้าส่งผ้ามา)
import { readFileSync } from 'node:fs'

export async function cutSewTests({ db, ok }) {
  const file = '20261231390000_cut_sew_service.sql'
  try { await db.exec(readFileSync(new URL(`../migrations/${file}`, import.meta.url), 'utf8')); ok(`รันซ้ำบนฐานที่ลงแล้วได้: ${file}`, true) }
  catch (e) { ok(`รันซ้ำบนฐานที่ลงแล้วได้: ${file}`, false, e.message.split('\n')[0]) }
  const U = { admin: '00000000-0000-0000-0000-00000000ee11', prod: '00000000-0000-0000-0000-00000000ee12' }
  const q = s => s.replace(/'/g, "''")
  const run = async (uid, sql) => {
    await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${uid}', true);`)
    const r = await db.query(`select ${sql}`)
    await db.exec('reset role')
    return r
  }
  const tryOnly = async (uid, sql) => {
    await db.exec('savepoint sv')
    try { await run(uid, sql); return null } catch (e) { return e.message.split('\n')[0] }
    finally { await db.exec('rollback to savepoint sv; reset role') }
  }
  const keep = async (uid, sql) => {
    await db.exec('savepoint sv')
    try { const r = await run(uid, sql); await db.exec('release savepoint sv'); return r.rows[0] ? Object.values(r.rows[0])[0] : null }
    catch (e) { await db.exec('rollback to savepoint sv; reset role'); throw e }
  }
  const pass = async (name, uid, sql) => { try { await keep(uid, sql); ok(name, true) } catch (e) { ok(name, false, e.message.split('\n')[0]) } }
  const reject = async (name, uid, sql, re) => { const err = await tryOnly(uid, sql); ok(name, !!err && re.test(err), err ?? 'ควรถูกปฏิเสธแต่ผ่าน') }
  const spec = (no, product, part) => ({ app: 'phappim-confirm', v: 1, product, h: { doc_no: no, customer: 'ลูกค้าส่งผ้า' }, p: { [product]: part } })
  const receive = (no, product, route, s, qty = 120) => `public.receive_job(p_confirmation_no => '${no}', p_customer_name => 'ลูกค้าส่งผ้า', p_job_name => 'ตัดเย็บผ้าลูกค้า',
    p_product_type_code => '${product}', p_qty => ${qty}, p_unit => 'ตัว', p_due_date => current_date + 20, p_route_code => '${route}',
    p_confirmation_pdf_path => null, p_spare_qty => 0, p_confirmation_rev => 0, p_spec => '${q(JSON.stringify(s))}'::jsonb, p_needs_sample => false)::text`
  const live = async id => (await db.query('select phase, qty, current_station, route_code, product_type_code from public.job_live where id = $1', [id])).rows[0]
  const revise = (id, s, rev) => `public.revise_job_spec('${id}', '${q(JSON.stringify(s))}'::jsonb, ${rev}, 'ลูกค้าส่งผ้า', 'ตัดเย็บผ้าลูกค้า', 120, 0, current_date + 20, false, array[]::text[])`
  const first = id => db.exec(`update public.jobs set queue_seq = (select min(queue_seq) - 10 from public.jobs) where id = '${id}'`)

  await db.exec('begin')
  try {
    await db.exec(`
      insert into auth.users values ('${U.admin}','cs-admin@test'),('${U.prod}','cs-prod@test');
      insert into public.profiles (user_id,name,role,active) values ('${U.admin}','แอดมิน ตัดเย็บ','admin',true),('${U.prod}','ฝ่ายผลิต ตัดเย็บ','production',true);
      update public.production_settings set materials_check = false;
    `)
    const sew = spec('SC-CS-1', 'svc_sew', { garment: 'เสื้อยืด (คอกลม / คอวี)', garment_code: 'tshirt' })
    const CUT_ALL = 'ตัดจนผ้าลูกค้าหมด (นับจำนวนหลังตัด)'
    const both = (no, part = {}) => spec(no, 'svc_cut_sew', { garment: 'เสื้อยืด (คอกลม / คอวี)', garment_code: 'tshirt', fabric_kind: 'คอตตอน สีกรม', supplied: [{ item: 'ผ้าคอตตอน', qty: 80, unit: 'หลา' }], ...part })
    const bothRoute = (await db.query(`select string_agg(station_code, ' → ' order by seq) s from public.route_stations where route_code = 'cut_sew'`)).rows[0].s
    ok('ตัด + เย็บ: เส้นทาง ตัด → เย็บ → QC', bothRoute === 'cut → sew → qc_pack', bothRoute)
    await reject('ตัด + เย็บ: เลือกเส้นทางอื่นไม่ได้ (บอกเส้นทางที่ถูก)', U.admin, receive('SC-CS-1', 'tshirt', 'plain', both('SC-CS-1')), /ต้องใช้เส้นทาง "ตัด \+ เย็บ"/)
    await reject('ตัด + เย็บ: สินค้าของงานต้องตรงกับสินค้าที่เลือกในใบ', U.admin, receive('SC-CS-1', 'polo', 'cut_sew', both('SC-CS-1')), /สินค้าที่เลือกในใบตัด \+ เย็บ/)
    await reject('ตัด + เย็บ: ยังไม่เลือกสินค้าที่จะเย็บ รับงานไม่ได้', U.admin, receive('SC-CS-1', 'tshirt', 'cut_sew', both('SC-CS-1', { garment_code: '' })), /สินค้าที่เลือกในใบตัด \+ เย็บ/)
    await reject('ใบเสื้อยืดปกติใช้เส้นทางตัด + เย็บไม่ได้', U.admin, receive('SC-CS-TEE2', 'tshirt', 'cut_sew', spec('SC-CS-TEE2', 'tshirt', { fabric: 'คอตตอน' })), /ใช้กับใบงานบริการ/)
    const misc = await tryOnly(U.admin, receive('SC-CS-MISC2', 'service', 'cut_sew', spec('SC-CS-MISC2', 'service', { services: ['ตัดผ้าเลเซอร์'] })))
    ok('ใบงานบริการอื่นๆ เลือกเส้นทางตัด + เย็บได้', misc === null, misc ?? '')
    await pass('ใบเย็บอย่างเดียวยังใช้ได้หลังเพิ่มใบตัด + เย็บ', U.admin, receive('SC-CS-SEW2', 'tshirt', 'sew_only', { ...sew, h: { ...sew.h, doc_no: 'SC-CS-SEW2' } }))
    let j
    const csId = await keep(U.admin, receive('SC-CS-1', 'tshirt', 'cut_sew', both('SC-CS-1')))
    j = await live(csId)
    ok('ตัด + เย็บ: รับงานได้ ใช้สินค้าเสื้อยืด (สูตรจักร) เข้าสถานีตัดก่อน', j.product_type_code === 'tshirt' && j.current_station === 'cut' && j.route_code === 'cut_sew', JSON.stringify(j))
    await pass('แก้ใบตัด + เย็บได้', U.admin, revise(csId, both('SC-CS-1', { cut_detail: 'ตัดตามแนวผ้า' }), 1))
    await reject('แก้ใบตัด + เย็บ เปลี่ยนสินค้าที่เย็บไม่ได้', U.admin, revise(csId, both('SC-CS-1', { garment_code: 'polo' }), 2), /เปลี่ยนชนิดสินค้าหลังรับงานไม่ได้/)
    await reject('แก้ใบเปลี่ยนจากตัด + เย็บ เป็นเย็บอย่างเดียวไม่ได้', U.admin, revise(csId, sew, 2), /เปลี่ยนแบบงานบริการในใบแก้ไม่ได้/)
    const fixed = await keep(U.admin, receive('SC-CS-3', 'tshirt', 'cut_sew', both('SC-CS-3')))
    await first(fixed)
    await pass('ตัด + เย็บ: ฝ่ายผลิตเริ่มตัด', U.prod, `public.start_station('${fixed}')`)
    await pass('ตัด + เย็บ: ตัดเสร็จ', U.prod, `public.finish_station('${fixed}')`)
    ok('ตัด + เย็บ: ตัดเสร็จแล้วไปเย็บ', (await live(fixed)).current_station === 'sew')

    const csAll = await keep(U.admin, receive('SC-CS-2', 'tshirt', 'cut_sew', both('SC-CS-2', { cut_all: [CUT_ALL] }), 0))
    await first(csAll)
    await pass('ตัด + เย็บ ตัดจนผ้าหมด: เริ่มตัดได้โดยไม่มีจำนวน', U.prod, `public.start_station('${csAll}')`)
    await reject('ตัด + เย็บ ตัดจนผ้าหมด: ยังไม่นับ ส่งต่อไปเย็บไม่ได้', U.prod, `public.finish_station('${csAll}')`, /นับ|จำนวน/)
    await pass('ตัด + เย็บ ตัดจนผ้าหมด: บันทึกจำนวนที่ตัดได้', U.prod, `public.record_cut_count('${csAll}', 87)`)
    await pass('ตัด + เย็บ ตัดจนผ้าหมด: นับแล้วส่งต่อได้', U.prod, `public.finish_station('${csAll}')`)
    const counted = await live(csAll)
    ok('ตัด + เย็บ ตัดจนผ้าหมด: ไปเย็บด้วยยอดที่นับจริง', counted.qty === 87 && counted.current_station === 'sew', JSON.stringify(counted))
  } finally {
    await db.exec('rollback')
  }
}
