// เส้นทาง ปัก + DTF: ตัด → ส่งปัก → รีดฟิล์ม → เย็บ → QC · ผ้าผืน: ตัด → ส่งปัก → เย็บ → รีดฟิล์ม → QC · เลือกตามหมวดสินค้า
import { readFileSync } from 'node:fs'

export async function embDtfRouteTests({ db, ok }) {
  const file = '20261231310000_emb_dtf_route.sql'
  try { await db.exec(readFileSync(new URL(`../migrations/${file}`, import.meta.url), 'utf8')); ok(`รันซ้ำบนฐานที่ลงแล้วได้: ${file}`, true) }
  catch (e) { ok(`รันซ้ำบนฐานที่ลงแล้วได้: ${file}`, false, e.message.split('\n')[0]) }
  const U = { admin: '00000000-0000-0000-0000-0000000ed801' }
  const one = async (sql, args = []) => (await db.query(sql, args)).rows[0]
  let sp = 0
  const call = async (uid, sql) => {
    const name = 'ed' + (++sp)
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
      insert into auth.users values ('${U.admin}','ed-admin@test');
      insert into public.profiles (user_id,name,role,active) values ('${U.admin}','แอดมิน ปัก DTF','admin',true);
      update public.production_settings set materials_check = false;
    `)
    const path = async code => (await one(`select string_agg(station_code, ' → ' order by seq) p from public.route_stations where route_code = $1`, [code])).p
    const garment = await path('emb_dtf'), flat = await path('emb_dtf_flat')
    ok('ปัก + DTF = ตัด → ส่งปัก → รีดฟิล์ม → เย็บ → QC', garment === 'cut → emb → dtf_press → sew → qc_pack', garment)
    ok('ปัก + DTF ผ้าผืน = ตัด → ส่งปัก → เย็บ → รีดฟิล์ม → QC', flat === 'cut → emb → sew → dtf_press → qc_pack', flat)
    ok('ปัก + DTF ทั้งสองแบบใช้ฟิล์ม DTF', (await one(`select private.uses_film('emb_dtf') and private.uses_film('emb_dtf_flat') and private.film_key('emb_dtf') = 'dtf_film' and not private.uses_film('emb') v`)).v === true)

    await reject('ผ้ากันเปื้อน (ผ้าผืน) เลือก ปัก + DTF ไม่ได้ · บอกให้เลือก ปัก + DTF ผ้าผืน', U.admin, receive('SC-ED-1', 'apron', 'emb_dtf'), /เย็บก่อน.*"ปัก \+ DTF ผ้าผืน"/)
    await reject('เสื้อโปโลเลือก ปัก + DTF ผ้าผืนไม่ได้ · บอกให้เลือก ปัก + DTF', U.admin, receive('SC-ED-2', 'polo', 'emb_dtf_flat'), /"ปัก \+ DTF ผ้าผืน" ใช้กับสินค้าผ้าผืนเท่านั้น.*"ปัก \+ DTF"/)
    await reject('ป้ายผ้าเลือก พิมพ์ + DTF ยังไม่ได้เหมือนเดิม', U.admin, receive('SC-ED-3', 'banner', 'print_dtf'), /"พิมพ์ \+ DTF ผ้าผืน"/)
    await reject('เสื้อยืดเลือก DTF ผ้าผืนยังไม่ได้เหมือนเดิม', U.admin, receive('SC-ED-4', 'tshirt', 'dtf_flat'), /"DTF ผ้าผืน" ใช้กับสินค้าผ้าผืนเท่านั้น.*"DTF"/)
    const a = await pass('เสื้อโปโลเลือก ปัก + DTF ได้', U.admin, receive('SC-ED-5', 'polo', 'emb_dtf'))
    const j = a && await one(`select phase, current_station from public.job_live where id = $1`, [a])
    ok('ปัก + DTF เริ่มที่ตัด', j?.phase === 'production' && j?.current_station === 'cut', JSON.stringify(j))
    await pass('ผ้ากันเปื้อนเลือก ปัก + DTF ผ้าผืนได้', U.admin, receive('SC-ED-6', 'apron', 'emb_dtf_flat'))
    await pass('หมวก (ไม่ใช่ผ้าผืน) เลือก ปัก + DTF ได้', U.admin, receive('SC-ED-7', 'hat', 'emb_dtf'))
  } finally {
    await db.exec('rollback')
  }
}
