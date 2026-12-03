// ฟิล์มเช็คครั้งเดียวที่รายการวัตถุดิบ: รายการฟิล์มขึ้นเอง ลบไม่ได้ · ติ๊กแล้วปล่อย = ได้รับฟิล์ม รีดฟิล์มเริ่มได้ · สั่ง/รับแยกใช้ตอนรอผลิตไม่ได้
import { readFileSync } from 'node:fs'
import { requiredSteps, substepSql } from './steps.mjs'

export async function filmInMaterialsTests({ db, ok }) {
  const file = '20261229000000_film_in_materials.sql'
  const rerun = async label => {
    try { await db.exec(readFileSync(new URL(`../migrations/${file}`, import.meta.url), 'utf8')); ok(label, true) }
    catch (e) { ok(label, false, e.message.split('\n')[0]) }
  }
  await rerun(`รันซ้ำบนฐานที่ลงแล้วได้: ${file}`)
  const U = { admin: '00000000-0000-0000-0000-0000000f1a01', prod: '00000000-0000-0000-0000-0000000f1a02' }
  const one = async (sql, args = []) => (await db.query(sql, args)).rows[0]
  let sp = 0
  const call = async (uid, sql) => {
    const name = 'fm' + (++sp)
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
  const receive = (no, route) => `public.receive_job('${no}', 'ลูกค้าฟิล์ม', 'เสื้อทีม', 'tshirt', 10, 'ตัว', '2026-12-31', '${route}', null, 0, 0, '{}'::jsonb, false)::text`
  const filmRows = id => db.query(`select id, name, key, checked_at, eta from public.job_materials where job_id = $1 and key is not null order by id`, [id]).then(r => r.rows)
  const photo = async (id, no) => {
    const folder = (await one(`select private.mockup_folder($1) f`, [no])).f
    const p = `${folder}/f11m${no.replace(/[^0-9]/g, '')}.jpg`
    await db.query(`insert into private.file_objects (kind, path, size, content_type) values ('mockups', $1, 10, 'image/jpeg')`, [p])
    await call(U.admin, `public.add_material_photos('${id}', array['${p}'])`)
  }
  const station = async (id, s) => {
    await call(U.prod, `public.start_station('${id}')`)
    for (const [k, v] of await requiredSteps(db, s, 'production')) await call(U.prod, substepSql(id, k, v))
    await call(U.prod, `public.finish_station('${id}', '${s}')`)
  }

  await db.exec('begin')
  try {
    await db.exec(`
      insert into auth.users values ('${U.admin}','fm-admin@test'),('${U.prod}','fm-prod@test');
      insert into public.profiles (user_id,name,role,active) values ('${U.admin}','แอดมิน ฟิล์ม','admin',true),('${U.prod}','ฝ่ายผลิต ฟิล์ม','production',true);
      update public.production_settings set materials_check = true;
      update public.outsource_runs set closed_at = now() where closed_at is null;
      alter table public.jobs disable trigger jobs_guard_outsourced;
      update public.jobs set station_status = null, station_seq = null, phase = 'done', finished_at = coalesce(finished_at, now())
        where phase not in ('done', 'cancelled');
      alter table public.jobs enable trigger jobs_guard_outsourced;
    `)

    const a = await pass('รับงาน DTF (เปิดเช็ควัตถุดิบ)', U.admin, receive('SC-FM-1', 'dtf'))
    let rows = await filmRows(a)
    ok('งาน DTF มีรายการ "ฟิล์ม DTF" ในเช็คลิสต์ให้เอง ยังไม่ติ๊ก', rows.length === 1 && rows[0].name === 'ฟิล์ม DTF' && rows[0].key === 'dtf_film' && !rows[0].checked_at, JSON.stringify(rows))
    const g = await call(U.admin, receive('SC-FM-2', 'dtg'))
    ok('งาน DTG ได้รายการ "งาน DTG"', (await filmRows(g)).map(r => r.name).join() === 'งาน DTG')
    const plain = await call(U.admin, receive('SC-FM-3', 'emb'))
    ok('เส้นทางที่ไม่ใช้ฟิล์ม ไม่มีรายการฟิล์ม', (await filmRows(plain)).length === 0)

    await pass('แอดมินลบรายการอื่นทั้งหมด (ส่งรายการว่าง)', U.admin, `public.set_job_materials('${a}', array[]::text[], array['ฟิล์ม DTF'])`)
    ok('รายการฟิล์มลบไม่ได้ ยังอยู่', (await filmRows(a)).length === 1)
    await reject('เพิ่ม "ฟิล์ม dtf" ซ้ำไม่ได้', U.admin, `public.add_job_material('${a}', 'ฟิล์ม dtf', null, true)`, /มี "ฟิล์ม dtf" ในรายการแล้ว/)

    await reject('งานรอผลิต บันทึกสั่งฟิล์มแยกไม่ได้ (เช็คที่รายการวัตถุดิบ)', U.admin, `public.order_film('${a}', current_date + 2)`, /งานรอผลิต: เช็คฟิล์ม DTF ที่รายการวัตถุดิบ/)
    await reject('งานรอผลิต บันทึกได้รับฟิล์มแยกไม่ได้', U.admin, `public.receive_film('${a}')`, /งานรอผลิต: ติ๊กฟิล์ม DTF ที่รายการวัตถุดิบ/)

    await photo(a, 'SC-FM-1')
    await reject('ฟิล์มยังไม่ติ๊ก ปล่อยเข้าไลน์ไม่ได้', U.admin, `public.release_job('${a}')`, /ยังไม่ได้ติ๊กวัตถุดิบ: ฟิล์ม DTF/)
    const filmId = (await filmRows(a))[0].id
    await pass('แอดมินติ๊กฟิล์มเมื่อได้รับ', U.admin, `public.check_material(${filmId}, true)`)
    const ticked = (await filmRows(a))[0].checked_at
    await pass('ปล่อยเข้าไลน์', U.admin, `public.release_job('${a}')`)
    const j = await one(`select phase, dtf_film_received_at, dtf_film_ordered_at from public.jobs where id = $1`, [a])
    ok('ปล่อยแล้ว = ได้รับฟิล์มตามเวลาที่ติ๊ก', j.phase === 'production' && +j.dtf_film_received_at === +ticked && +j.dtf_film_ordered_at === +ticked, JSON.stringify(j))
    const ev = await one(`select payload, phase from public.events where job_id = $1 and type = 'film_received'`, [a])
    ok('บันทึก event ได้รับฟิล์ม (มาจากรายการวัตถุดิบ)', ev?.payload?.from === 'materials' && ev?.phase === 'materials', JSON.stringify(ev))
    try { await station(a, 'cut'); ok('ตัด: เริ่ม → เสร็จ', true) } catch (e) { ok('ตัด: เริ่ม → เสร็จ', false, e.message.split('\n')[0]) }
    try { await station(a, 'dtf_press'); ok('รีดฟิล์มเริ่มและเสร็จได้เลย ไม่ต้องกดได้รับฟิล์มซ้ำ', true) } catch (e) { ok('รีดฟิล์มเริ่มและเสร็จได้เลย ไม่ต้องกดได้รับฟิล์มซ้ำ', false, e.message.split('\n')[0]) }

    await db.exec('update public.production_settings set materials_check = false')
    const off = await call(U.admin, receive('SC-FM-4', 'dtf'))
    const o = await one(`select phase, dtf_film_received_at from public.jobs where id = $1`, [off])
    ok('ปิดขั้นรอผลิต: ปล่อยทันที ฟิล์มยังไม่ได้รับ', o.phase === 'production' && o.dtf_film_received_at === null, JSON.stringify(o))
    ok('ปิดขั้นรอผลิต: ไม่มีรายการฟิล์มค้าง', (await filmRows(off)).length === 0)
    await pass('ปิดขั้นรอผลิต: สั่งฟิล์มแยกได้เหมือนเดิม', U.admin, `public.order_film('${off}', current_date + 2)`)
    await pass('ปิดขั้นรอผลิต: รับฟิล์มแยกได้เหมือนเดิม', U.admin, `public.receive_film('${off}')`)

    await db.exec('update public.production_settings set materials_check = true')
    const skip = await call(U.admin, receive('SC-FM-5', 'dtf'))
    await db.exec('update public.production_settings set materials_check = false')
    await pass('ปิดขั้นภายหลัง: ปล่อยงานที่ค้างได้โดยไม่ติ๊กฟิล์ม', U.admin, `public.release_job('${skip}')`)
    ok('ไม่ได้ติ๊กฟิล์ม = ยังไม่ได้รับฟิล์ม (รีดฟิล์มยังรอเหมือนเดิม)', (await one(`select dtf_film_received_at r from public.jobs where id = $1`, [skip])).r === null)
  } finally {
    await db.exec('rollback')
  }

  await db.exec('begin')
  try {
    await db.exec(`
      insert into auth.users values ('${U.admin}','fm-admin@test');
      insert into public.profiles (user_id,name,role,active) values ('${U.admin}','แอดมิน ฟิล์ม','admin',true);
      update public.production_settings set materials_check = true;
      alter table public.jobs disable trigger jobs_film_material;
    `)
    const typed = await call(U.admin, receive('SC-FM-6', 'dtf'))
    const ordered = await call(U.admin, receive('SC-FM-7', 'print_dtf'))
    await db.exec('alter table public.jobs enable trigger jobs_film_material')
    await call(U.admin, `public.add_job_material('${typed}', 'ฟิล์มโลโก้หน้าอก', null, true)`)
    await call(U.admin, `public.add_job_material('${typed}', 'ผ้า', null, true)`)
    await db.query(`update public.jobs set dtf_film_ordered_at = now(), dtf_film_eta = date '2026-12-20' where id = $1`, [ordered])
    await rerun('ย้ายงานที่รอผลิตอยู่มาใช้รายการฟิล์ม')
    const t = await filmRows(typed)
    ok('งานที่พิมพ์รายการฟิล์มไว้เอง: รายการเดิมกลายเป็นรายการฟิล์ม (ยังติ๊กอยู่) ไม่เพิ่มซ้ำ',
      t.length === 1 && t[0].name === 'ฟิล์มโลโก้หน้าอก' && !!t[0].checked_at, JSON.stringify(t))
    const od = await filmRows(ordered)
    const oj = await one(`select dtf_film_eta from public.jobs where id = $1`, [ordered])
    ok('งานที่สั่งฟิล์มไว้แล้ว: ได้รายการฟิล์มพร้อมวันคาดว่าได้รับเดิม (17:00 น.) · ไม่เตือนฟิล์มเลยกำหนดซ้ำ',
      od.length === 1 && od[0].eta?.toISOString() === '2026-12-20T10:00:00.000Z' && oj.dtf_film_eta === null, JSON.stringify({ od, oj }))
    await rerun('รันซ้ำหลังย้ายแล้ว ไม่เพิ่มรายการซ้ำ')
    ok('รันซ้ำแล้วรายการฟิล์มยังมีรายการเดียว', (await filmRows(typed)).length === 1 && (await filmRows(ordered)).length === 1)
  } finally {
    await db.exec('rollback')
  }
}
