// ปล่อยเข้าไลน์โดยของยังไม่ครบ · หลังปล่อยแอดมิน/ฝ่ายผลิตอัปเดตรายการ · ฟิล์มตามรายการ · เตือนของเลยกำหนดหลังปล่อย
import { readFileSync } from 'node:fs'

export async function materialsAfterReleaseTests({ db, ok }) {
  for (const file of ['20261231230000_materials_after_release.sql', '20261231240000_materials_line_alert_key.sql']) {
    try { await db.exec(readFileSync(new URL(`../migrations/${file}`, import.meta.url), 'utf8')); ok(`รันซ้ำบนฐานที่ลงแล้วได้: ${file}`, true) }
    catch (e) { ok(`รันซ้ำบนฐานที่ลงแล้วได้: ${file}`, false, e.message.split('\n')[0]) }
  }
  const U = {
    admin: '00000000-0000-0000-0000-00000000f401', prod: '00000000-0000-0000-0000-00000000f402',
    mgr: '00000000-0000-0000-0000-00000000f403', staff: '00000000-0000-0000-0000-00000000f404',
  }
  const one = async (sql, args = []) => (await db.query(sql, args)).rows[0]
  let sp = 0
  const call = async (uid, sql) => {
    const name = 'mar' + (++sp)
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
  const receive = (no, route = 'normal') => call(U.admin, `public.receive_job(p_confirmation_no => '${no}', p_customer_name => 'ลูกค้าของยังไม่ครบ', p_job_name => 'เสื้อทีม',
    p_product_type_code => 'tshirt', p_qty => 100, p_unit => 'ตัว', p_due_date => current_date + 30, p_route_code => '${route}',
    p_confirmation_pdf_path => null, p_spare_qty => 0, p_confirmation_rev => 0, p_spec => '{}'::jsonb, p_needs_sample => false)::text`)
  const item = async (job, name) => (await one('select id from public.job_materials where job_id = $1 and name = $2', [job, name]))?.id
  const job = id => one('select phase, station_seq, station_status, dtf_film_ordered_at, dtf_film_eta::text as film_eta, dtf_film_received_at from public.jobs where id = $1', [id])

  await db.exec('begin')
  try {
    await db.exec(`
      insert into auth.users values ('${U.admin}','mar-admin@test'),('${U.prod}','mar-prod@test'),('${U.mgr}','mar-mgr@test'),('${U.staff}','mar-staff@test');
      insert into public.profiles (user_id,name,role,active) values
        ('${U.admin}','แอดมิน ของไม่ครบ','admin',true),('${U.prod}','ฝ่ายผลิต ของไม่ครบ','production',true),
        ('${U.mgr}','ผู้บริหาร ของไม่ครบ','manager',true),('${U.staff}','พนักงาน ของไม่ครบ','staff',true);
      update public.production_settings set materials_check = true;
    `)
    const a = await receive('SC-MAR-A')
    await reject('ยังไม่มีรายการวัตถุดิบ ปล่อยเข้าไลน์ไม่ได้', U.admin, `public.release_job('${a}')`, /เพิ่มรายการวัตถุดิบที่ต้องเช็คอย่างน้อย 1 รายการ/)
    await reject('ก่อนปล่อย ฝ่ายผลิตเพิ่มรายการไม่ได้ (แอดมินคนเดียว)', U.prod, `public.add_job_material('${a}', 'ผ้า', now() + interval '2 days')`, /บทบาทของคุณ \(production\)/)
    await pass('แอดมินเพิ่มผ้า (ยังไม่มา)', U.admin, `public.add_job_material('${a}', 'ผ้าคอตตอน 60 หลา', now() + interval '2 days')`)
    await pass('แอดมินเพิ่มป้ายคอ (ยังไม่มา)', U.admin, `public.add_job_material('${a}', 'ป้ายคอ', now() + interval '3 days')`)
    await pass('ยังไม่ได้รับของสักรายการ ปล่อยเข้าไลน์ได้', U.admin, `public.release_job('${a}')`)
    let s = await job(a)
    ok('ปล่อยแล้วเข้าสถานีแรก', s.phase === 'production' && s.station_seq === 1 && s.station_status === 'queued', JSON.stringify(s))
    const ev = (await one(`select payload from public.events where job_id = $1 and type = 'released'`, [a]))?.payload
    ok('event ปล่อยงานบอกจำนวนที่ยังไม่ได้รับ', ev?.materials === 2 && ev?.pending === 2, JSON.stringify(ev))

    await pass('หลังปล่อย ฝ่ายผลิตติ๊กว่าได้รับผ้าแล้ว', U.prod, `public.check_material(${await item(a, 'ผ้าคอตตอน 60 หลา')}, true)`)
    ok('ติ๊กแล้วบันทึกเวลาได้รับ', !!(await one('select checked_at from public.job_materials where id = $1', [await item(a, 'ผ้าคอตตอน 60 หลา')])).checked_at)
    await pass('หลังปล่อย ฝ่ายผลิตเลื่อนวันที่ป้ายคอ', U.prod, `public.set_material_eta(${await item(a, 'ป้ายคอ')}, now() + interval '5 days')`)
    await pass('หลังปล่อย ฝ่ายผลิตเพิ่มรายการใหม่', U.prod, `public.add_job_material('${a}', 'ด้ายสีดำ', now() + interval '1 day')`)
    await pass('หลังปล่อย แอดมินเพิ่มรายการใหม่', U.admin, `public.add_job_material('${a}', 'ถุงแพ็ค', null, true)`)
    const evPhase = (await one(`select phase from public.events where job_id = $1 and type = 'material_added' order by at desc, id desc limit 1`, [a]))?.phase
    ok('event เพิ่มรายการหลังปล่อยบันทึกขั้นที่งานอยู่', evPhase === 'production', evPhase)
    await reject('ผู้บริหารติ๊กรายการไม่ได้', U.mgr, `public.check_material(${await item(a, 'ด้ายสีดำ')}, true)`, /บทบาทของคุณ \(manager\)/)
    await reject('พนักงานสถานีติ๊กรายการไม่ได้', U.staff, `public.check_material(${await item(a, 'ด้ายสีดำ')}, true)`, /บทบาทของคุณ \(staff\)/)
    await pass('หลังปล่อย ฝ่ายผลิตลบรายการที่ไม่ใช่ของสต็อก', U.prod,
      `public.set_job_materials('${a}', array['ผ้าคอตตอน 60 หลา', 'ป้ายคอ', 'ถุงแพ็ค'], array['ผ้าคอตตอน 60 หลา', 'ป้ายคอ', 'ด้ายสีดำ', 'ถุงแพ็ค'])`)
    ok('ลบแล้วเหลือ 3 รายการ', Number((await one('select count(*) n from public.job_materials where job_id = $1', [a])).n) === 3)

    const fabric = (await one(`insert into public.stock_items (kind, name, on_hand) values ('fabric', 'ผ้าสต็อกหลังปล่อย', 100) returning id`)).id
    await db.query(`insert into public.job_materials (job_id, name, dept, stock_item_id, stock_qty, eta) values ($1, 'ผ้าสต็อกหลังปล่อย', 'admin', $2, 10, now() + interval '1 day')`, [a, fabric])
    await call(U.prod, `public.issue_stock(p_item => ${fabric}, p_qty => 10, p_job => '${a}')`)
    await reject('หลังปล่อย ลบรายการที่ตัดสต็อกแล้วไม่ได้', U.prod,
      `public.set_job_materials('${a}', array['ผ้าคอตตอน 60 หลา', 'ป้ายคอ', 'ถุงแพ็ค'])`, /ตัดสต็อกไปแล้ว/)

    await db.query(`update public.job_materials set eta = now() - interval '1 day' where id = $1`, [await item(a, 'ป้ายคอ')])
    await db.query('select private.inbox_scan_all()')
    const late = await one(`select body, audience from public.inbox_messages where kind = 'materials_late' and job_id = $1`, [a])
    ok('หลังปล่อย ของเลยกำหนดยังเตือน แอดมิน + ฝ่ายผลิต', !!late && late.audience.join() === 'admin,production' && /อยู่ในไลน์การผลิตแล้ว · ยังไม่ได้รับ 1 รายการ: ป้ายคอ/.test(late.body), JSON.stringify(late))

    const d = await receive('SC-MAR-D')
    await call(U.admin, `public.add_job_material('${d}', 'ซิป', now() + interval '1 day')`)
    await db.query(`update public.job_materials set eta = now() - interval '1 day' where job_id = $1`, [d])
    await db.query('select private.inbox_scan_all()')
    await pass('ของเลยกำหนดตอนรอผลิต (เตือนแอดมินแล้ว) ปล่อยเข้าไลน์', U.admin, `public.release_job('${d}')`)
    await db.query('select private.inbox_scan_all()')
    const sameDay = (await db.query(`select audience from public.inbox_messages where kind = 'materials_late' and job_id = $1 order by id`, [d])).rows.map(r => r.audience.join())
    ok('ปล่อยวันเดียวกับที่แอดมินได้เตือน ฝ่ายผลิตยังได้เตือน', sameDay.join('|') === 'admin|admin,production', JSON.stringify(sameDay))

    const w = await receive('SC-MAR-W')
    await db.query(`update public.jobs set stage_entered_at = now() - interval '6 days' where id = $1`, [w])
    await db.query('select private.inbox_scan_all()')
    const wait = await one(`select body from public.inbox_messages where kind = 'materials_late' and job_id = $1`, [w])
    ok('รอผลิตนาน: บอกให้ใส่รายการแล้วปล่อยได้เลย ไม่ต้องรอของครบ', /ยังไม่มีรายการวัตถุดิบ · ใส่รายการวัตถุดิบพร้อมวันที่ของจะมา แล้วกดปล่อยเข้าไลน์ได้เลย ไม่ต้องรอของครบ/.test(wait?.body ?? ''), wait?.body)

    await db.query(`update public.jobs set phase = 'done', station_status = null, station_seq = null, finished_at = now() where id = $1`, [a])
    await reject('งานเสร็จแล้วแก้รายการไม่ได้', U.prod, `public.check_material(${await item(a, 'ถุงแพ็ค')}, false)`, /เสร็จแล้ว แก้รายการวัตถุดิบไม่ได้/)

    const f = await receive('SC-MAR-F', 'dtf')
    const film = (await one(`select id from public.job_materials where job_id = $1 and key = 'dtf_film'`, [f]))?.id
    ok('งาน DTF มีรายการฟิล์มให้เอง', !!film)
    await pass('แอดมินใส่วันที่ฟิล์มจะมา', U.admin, `public.set_material_eta(${film}, '2027-01-08 17:00+07')`)
    await pass('ฟิล์มยังไม่มา ปล่อยเข้าไลน์ได้', U.admin, `public.release_job('${f}')`)
    s = await job(f)
    ok('ปล่อยแล้วนับว่าสั่งฟิล์มแล้ว วันที่ตามรายการ ยังไม่ได้รับ', !!s.dtf_film_ordered_at && s.film_eta === '2027-01-08' && !s.dtf_film_received_at, JSON.stringify(s))
    await pass('หลังปล่อย เลื่อนวันที่ฟิล์ม', U.prod, `public.set_material_eta(${film}, '2027-01-10 17:00+07')`)
    ok('เลื่อนวันที่รายการฟิล์ม = วันที่ฟิล์มของงานเปลี่ยนตาม', (await job(f)).film_eta === '2027-01-10')
    await pass('แอดมินบันทึกสั่งฟิล์มวันใหม่จากแผงฟิล์ม', U.admin, `public.order_film('${f}', '2027-01-12')`)
    ok('สั่งฟิล์มวันใหม่ = วันที่ของรายการฟิล์มเปลี่ยนตาม', (await one(`select (eta at time zone 'Asia/Bangkok')::date::text d from public.job_materials where id = $1`, [film])).d === '2027-01-12')
    await pass('หลังปล่อย ฝ่ายผลิตติ๊กรายการฟิล์ม', U.prod, `public.check_material(${film}, true)`)
    ok('ติ๊กรายการฟิล์ม = บันทึกได้รับฟิล์ม', !!(await job(f)).dtf_film_received_at)
    ok('บันทึก event ได้รับฟิล์มจากรายการ', !!(await one(`select 1 x from public.events where job_id = $1 and type = 'film_received' and payload->>'from' = 'materials'`, [f])))
    await reject('ได้รับฟิล์มแล้ว ยกเลิกติ๊กไม่ได้', U.prod, `public.check_material(${film}, false)`, /บันทึกได้รับฟิล์ม DTF แล้ว ยกเลิกติ๊กไม่ได้/)

    const g = await receive('SC-MAR-G', 'dtf')
    const gFilm = (await one(`select id from public.job_materials where job_id = $1 and key = 'dtf_film'`, [g]))?.id
    await pass('ฟิล์มยังไม่ใส่วันที่ ปล่อยเข้าไลน์ได้', U.admin, `public.release_job('${g}')`)
    ok('ไม่มีวันที่ฟิล์ม = ยังไม่นับว่าสั่ง (แผงฟิล์มให้บันทึกสั่ง)', !(await job(g)).dtf_film_ordered_at)
    await pass('แอดมินบันทึกสั่งฟิล์ม', U.admin, `public.order_film('${g}', '2027-01-09')`)
    await pass('แอดมินบันทึกได้รับฟิล์มจากแผงฟิล์ม', U.admin, `public.receive_film('${g}')`)
    ok('ได้รับฟิล์มจากแผงฟิล์ม = รายการฟิล์มติ๊กตาม', !!(await one('select checked_at from public.job_materials where id = $1', [gFilm])).checked_at)
  } finally {
    await db.exec('rollback')
  }
}
