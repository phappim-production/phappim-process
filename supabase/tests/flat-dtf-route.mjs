// เส้นทาง DTF ผ้าผืน: ตัด → เย็บ → รีดฟิล์ม → QC · ผ้าผืนรีด DTF ต้องใช้เส้นทางนี้ · สินค้าอื่นใช้ไม่ได้ · งานเดิมเดินต่อได้
import { readFileSync } from 'node:fs'

export async function flatDtfRouteTests({ db, ok }) {
  const file = '20261230000000_flat_dtf_route.sql'
  try { await db.exec(readFileSync(new URL(`../migrations/${file}`, import.meta.url), 'utf8')); ok(`รันซ้ำบนฐานที่ลงแล้วได้: ${file}`, true) }
  catch (e) { ok(`รันซ้ำบนฐานที่ลงแล้วได้: ${file}`, false, e.message.split('\n')[0]) }
  const U = { admin: '00000000-0000-0000-0000-0000000fd701', prod: '00000000-0000-0000-0000-0000000fd702' }
  const one = async (sql, args = []) => (await db.query(sql, args)).rows[0]
  let sp = 0
  const call = async (uid, sql) => {
    const name = 'fd' + (++sp)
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
  const raw = async (sql, args = []) => {
    const name = 'fdr' + (++sp)
    await db.exec(`savepoint ${name}`)
    try { await db.query(sql, args); await db.exec(`release savepoint ${name}`) }
    catch (e) { await db.exec(`rollback to savepoint ${name}`); throw e }
  }
  const receive = (no, product, route) => `public.receive_job('${no}', 'ลูกค้าป้ายผ้า', 'ป้าย', '${product}', 10, 'ผืน', '2026-12-31', '${route}', null, 0, 0, '{}'::jsonb, false)::text`

  await db.exec('begin')
  try {
    await db.exec(`
      insert into auth.users values ('${U.admin}','fd-admin@test'),('${U.prod}','fd-prod@test');
      insert into public.profiles (user_id,name,role,active) values ('${U.admin}','แอดมิน ผ้าผืน','admin',true),('${U.prod}','ฝ่ายผลิต ผ้าผืน','production',true);
      update public.production_settings set materials_check = false;
      update public.outsource_runs set closed_at = now() where closed_at is null;
      alter table public.jobs disable trigger jobs_guard_outsourced;
      update public.jobs set station_status = null, station_seq = null, phase = 'done', finished_at = coalesce(finished_at, now())
        where phase not in ('done', 'cancelled');
      alter table public.jobs enable trigger jobs_guard_outsourced;
    `)
    const path = (await one(`select string_agg(station_code, ' → ' order by seq) p from public.route_stations where route_code = 'dtf_flat'`)).p
    ok('เส้นทาง DTF ผ้าผืน = ตัด → เย็บ → รีดฟิล์ม → QC', path === 'cut → sew → dtf_press → qc_pack', path)
    ok('DTF ผ้าผืนใช้ฟิล์ม · เส้นทางเดิมไม่เปลี่ยน', (await one(`select private.uses_film('dtf_flat') and private.uses_film('dtf') and private.uses_film('print_dtf') and not private.uses_film('plain') v`)).v === true)
    const dtf = (await one(`select string_agg(station_code, ' → ' order by seq) p from public.route_stations where route_code = 'dtf'`)).p
    ok('เสื้อผ้า DTF ยังรีดฟิล์มก่อนเย็บ', dtf === 'cut → dtf_press → sew → qc_pack', dtf)

    await reject('ป้ายผ้าเลือกเส้นทาง DTF (รีดก่อนเย็บ) ไม่ได้', U.admin, receive('SC-FD-1', 'banner', 'dtf'), /ผ้าผืนรีด DTF ต้องเย็บก่อน.*DTF ผ้าผืน/)
    await reject('ผ้าเชียร์ (ผ้าผืน) เลือกเส้นทาง DTF ไม่ได้', U.admin, receive('SC-FD-2', 'cheer', 'dtf'), /DTF ผ้าผืน/)
    await reject('เสื้อยืดเลือกเส้นทาง DTF ผ้าผืนไม่ได้', U.admin, receive('SC-FD-3', 'tshirt', 'dtf_flat'), /ใช้กับสินค้าผ้าผืนเท่านั้น/)
    await pass('เสื้อยืดยังเลือก DTF ได้', U.admin, receive('SC-FD-4', 'tshirt', 'dtf'))
    const a = await pass('ป้ายผ้าเลือก DTF ผ้าผืนได้', U.admin, receive('SC-FD-5', 'banner', 'dtf_flat'))
    const j = a && await one(`select phase, current_station from public.job_live where id = $1`, [a])
    ok('ป้ายผ้า DTF ผ้าผืนเริ่มที่ตัด', j?.phase === 'production' && j?.current_station === 'cut', JSON.stringify(j))
    try { await raw(`update public.jobs set product_type_code = 'tshirt' where id = $1`, [a]); ok('เปลี่ยนสินค้าของงาน DTF ผ้าผืนเป็นเสื้อผ้า ถูกปฏิเสธ', false, 'ผ่าน') }
    catch (e) { ok('เปลี่ยนสินค้าของงาน DTF ผ้าผืนเป็นเสื้อผ้า ถูกปฏิเสธ', /ใช้กับสินค้าผ้าผืนเท่านั้น/.test(e.message), e.message.split('\n')[0]) }

    await db.exec('alter table public.jobs disable trigger jobs_guard_flat_dtf')
    const old = (await one(`insert into public.jobs (confirmation_no, customer_name, job_name, product_type_code, qty, unit, due_date, route_code, phase, station_seq, station_status, queue_seq)
      values ('SC-FD-OLD', 'ลูกค้าเดิม', 'ป้ายเดิม', 'banner', 20, 'ผืน', '2026-12-31', 'dtf', 'production', 1, 'queued', nextval('public.job_queue_seq')) returning id`)).id
    await db.exec('alter table public.jobs enable trigger jobs_guard_flat_dtf')
    try { await raw(`update public.jobs set qty = 19, due_date = '2027-01-05' where id = $1`, [old]); ok('งานป้ายผ้า DTF ที่รับไว้ก่อนหน้า แก้จำนวน/กำหนดส่งได้ (เดินต่อได้)', true) }
    catch (e) { ok('งานป้ายผ้า DTF ที่รับไว้ก่อนหน้า แก้จำนวน/กำหนดส่งได้ (เดินต่อได้)', false, e.message.split('\n')[0]) }
    await pass('งานป้ายผ้า DTF ที่รับไว้ก่อนหน้า แบ่งงานได้', U.admin, `public.split_job('${old}', 5)::text`)
    try { await raw(`update public.jobs set route_code = 'dtf' where id = $1`, [a]); ok('ย้ายงานผ้าผืนกลับเส้นทาง DTF ถูกปฏิเสธ', false, 'ผ่าน') }
    catch (e) { ok('ย้ายงานผ้าผืนกลับเส้นทาง DTF ถูกปฏิเสธ', /ผ้าผืนรีด DTF ต้องเย็บก่อน/.test(e.message), e.message.split('\n')[0]) }
  } finally {
    await db.exec('rollback')
  }
}
