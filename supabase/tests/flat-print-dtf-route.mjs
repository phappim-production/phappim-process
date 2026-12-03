// เส้นทาง พิมพ์ + DTF ผ้าผืน: พิมพ์ → รีด → ตัด → เย็บ → รีดฟิล์ม → QC · ผ้าผืนเลือก พิมพ์ + DTF แบบเสื้อไม่ได้ · สินค้าอื่นเลือกแบบผ้าผืนไม่ได้
import { readFileSync } from 'node:fs'

export async function flatPrintDtfRouteTests({ db, ok }) {
  const file = '20261231000000_flat_print_dtf_route.sql'
  try { await db.exec(readFileSync(new URL(`../migrations/${file}`, import.meta.url), 'utf8')); ok(`รันซ้ำบนฐานที่ลงแล้วได้: ${file}`, true) }
  catch (e) { ok(`รันซ้ำบนฐานที่ลงแล้วได้: ${file}`, false, e.message.split('\n')[0]) }
  const U = { admin: '00000000-0000-0000-0000-0000000fd801' }
  const one = async (sql, args = []) => (await db.query(sql, args)).rows[0]
  let sp = 0
  const call = async (uid, sql) => {
    const name = 'fp' + (++sp)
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
  const receive = (no, product, route) => `public.receive_job('${no}', 'ลูกค้าธง', 'ธง', '${product}', 10, 'ผืน', '2026-12-31', '${route}', null, 0, 0, '{}'::jsonb, false)::text`

  await db.exec('begin')
  try {
    await db.exec(`
      insert into auth.users values ('${U.admin}','fp-admin@test');
      insert into public.profiles (user_id,name,role,active) values ('${U.admin}','แอดมิน พิมพ์ผ้าผืน','admin',true);
      update public.production_settings set materials_check = false;
    `)
    const path = (await one(`select string_agg(station_code, ' → ' order by seq) p from public.route_stations where route_code = 'print_dtf_flat'`)).p
    ok('พิมพ์ + DTF ผ้าผืน = พิมพ์ → รีด → ตัด → เย็บ → รีดฟิล์ม → QC', path === 'print → press → cut → sew → dtf_press → qc_pack', path)
    ok('พิมพ์ + DTF ผ้าผืนใช้ฟิล์ม · DTF ผ้าผืนยังใช้ฟิล์ม', (await one(`select private.uses_film('print_dtf_flat') and private.uses_film('dtf_flat') v`)).v === true)
    const old = (await one(`select string_agg(station_code, ' → ' order by seq) p from public.route_stations where route_code = 'print_dtf'`)).p
    ok('เสื้อผ้า พิมพ์ + DTF ยังรีดฟิล์มก่อนเย็บ', old === 'print → press → cut → dtf_press → sew → qc_pack', old)

    await reject('ผ้ายันต์ (ผ้าผืน) เลือก พิมพ์ + DTF ไม่ได้ · บอกให้เลือก พิมพ์ + DTF ผ้าผืน', U.admin, receive('SC-FP-1', 'yan', 'print_dtf'), /เย็บก่อน.*"พิมพ์ \+ DTF ผ้าผืน"/)
    await reject('เสื้อยืดเลือก พิมพ์ + DTF ผ้าผืนไม่ได้ · บอกให้เลือก พิมพ์ + DTF', U.admin, receive('SC-FP-2', 'tshirt', 'print_dtf_flat'), /"พิมพ์ \+ DTF ผ้าผืน" ใช้กับสินค้าผ้าผืนเท่านั้น.*"พิมพ์ \+ DTF"/)
    await reject('ป้ายผ้าเลือก DTF ยังไม่ได้เหมือนเดิม', U.admin, receive('SC-FP-3', 'banner', 'dtf'), /"DTF ผ้าผืน"/)
    await reject('เสื้อยืดเลือก DTF ผ้าผืนยังไม่ได้เหมือนเดิม', U.admin, receive('SC-FP-4', 'tshirt', 'dtf_flat'), /"DTF ผ้าผืน" ใช้กับสินค้าผ้าผืนเท่านั้น/)
    await pass('เสื้อยืดยังเลือก พิมพ์ + DTF ได้', U.admin, receive('SC-FP-5', 'tshirt', 'print_dtf'))
    const a = await pass('ผ้ายันต์เลือก พิมพ์ + DTF ผ้าผืนได้', U.admin, receive('SC-FP-6', 'yan', 'print_dtf_flat'))
    const j = a && await one(`select phase, current_station from public.job_live where id = $1`, [a])
    ok('พิมพ์ + DTF ผ้าผืนเริ่มที่พิมพ์', j?.phase === 'production' && j?.current_station === 'print', JSON.stringify(j))
  } finally {
    await db.exec('rollback')
  }
}
