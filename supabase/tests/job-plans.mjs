// ฝ่ายผลิตนัดวันเวลาเริ่ม + วันเวลาคาดว่าเสร็จ · เลื่อนต้องมีเหตุผล · เลยวันส่งเตือนแอดมิน · เตือนงานที่ยังไม่นัด / เลยเวลานัด
import { readFileSync } from 'node:fs'

export async function jobPlansTests({ db, ok }) {
  const first = readFileSync(new URL('../migrations/20261231250000_job_plans.sql', import.meta.url), 'utf8')
  await db.exec(first.slice(first.indexOf('alter table public.inbox_messages drop constraint'), first.indexOf('create or replace function public.set_job_plan')))
  await db.exec(first.slice(first.indexOf('revoke all on public.job_plans from anon;'), first.indexOf('do $$')))
  try { await db.exec(readFileSync(new URL('../migrations/20261231260000_job_plan_times.sql', import.meta.url), 'utf8')); ok('รันซ้ำบนฐานที่ลงแล้วได้: job_plan_times', true) }
  catch (e) { ok('รันซ้ำบนฐานที่ลงแล้วได้: job_plan_times', false, e.message.split('\n')[0]) }
  const U = {
    admin: '00000000-0000-0000-0000-00000000f501', prod: '00000000-0000-0000-0000-00000000f502',
    mgr: '00000000-0000-0000-0000-00000000f503', staff: '00000000-0000-0000-0000-00000000f504',
  }
  const one = async (sql, args = []) => (await db.query(sql, args)).rows[0]
  let sp = 0
  const call = async (uid, sql) => {
    const name = 'jp' + (++sp)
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
  const receive = (no, due = 30) => call(U.admin, `public.receive_job(p_confirmation_no => '${no}', p_customer_name => 'ลูกค้านัดวัน', p_job_name => 'เสื้อทีม',
    p_product_type_code => 'tshirt', p_qty => 100, p_unit => 'ตัว', p_due_date => current_date + ${due}, p_route_code => 'normal',
    p_confirmation_pdf_path => null, p_spare_qty => 0, p_confirmation_rev => 0, p_spec => '{}'::jsonb, p_needs_sample => false)::text`)
  const release = async no => {
    const id = await receive(no)
    await call(U.admin, `public.add_job_material('${id}', 'ผ้าคอตตอน 60 หลา', now() + interval '2 days')`)
    await call(U.admin, `public.release_job('${id}')`)
    return id
  }
  const at = (day, time) => `((current_date + ${day}) + time '${time}') at time zone 'Asia/Bangkok'`
  const plan = (id, start, finish, reason = null, startTime = '09:00', finishTime = '17:00') =>
    `public.set_job_plan('${id}', ${at(start, startTime)}, ${at(finish, finishTime)}${reason === null ? '' : `, '${reason}'`})`
  const msgs = (id) => db.query(`select title, body, audience from public.inbox_messages where kind = 'job_plan' and job_id = $1 order by id`, [id]).then(r => r.rows)
  const events = (id) => db.query(`select type, payload from public.events where job_id = $1 and type in ('plan_set', 'plan_changed') order by at, id`, [id]).then(r => r.rows)

  await db.exec('begin')
  try {
    await db.exec(`
      insert into auth.users values ('${U.admin}','jp-admin@test'),('${U.prod}','jp-prod@test'),('${U.mgr}','jp-mgr@test'),('${U.staff}','jp-staff@test');
      insert into public.profiles (user_id,name,role,active) values
        ('${U.admin}','แอดมิน นัดวัน','admin',true),('${U.prod}','ฝ่ายผลิต นัดวัน','production',true),
        ('${U.mgr}','ผู้บริหาร นัดวัน','manager',true),('${U.staff}','พนักงาน นัดวัน','staff',true);
      update public.production_settings set materials_check = true;
    `)
    const w = await receive('SC-JP-W')
    await reject('งานรอผลิต ยังนัดวันไม่ได้', U.prod, plan(w, 0, 5), /นัดวันเริ่มและวันคาดว่าเสร็จได้หลังแอดมินปล่อยเข้าไลน์การผลิต/)

    const a = await release('SC-JP-A')
    await reject('แอดมินนัดวันแทนฝ่ายผลิตไม่ได้', U.admin, plan(a, 0, 5), /บทบาทของคุณ \(admin\)/)
    await reject('ผู้บริหารนัดวันไม่ได้', U.mgr, plan(a, 0, 5), /บทบาทของคุณ \(manager\)/)
    await reject('พนักงานสถานีนัดวันไม่ได้', U.staff, plan(a, 0, 5), /บทบาทของคุณ \(staff\)/)
    await reject('ไม่เลือกวันเสร็จ บันทึกไม่ได้', U.prod, `public.set_job_plan('${a}', now(), null)`, /เลือกวันเวลาเริ่มและวันเวลาคาดว่าเสร็จให้ครบ/)
    await reject('วันเสร็จก่อนวันเริ่ม บันทึกไม่ได้', U.prod, plan(a, 5, 3), /เวลาคาดว่าเสร็จต้องหลังเวลาเริ่ม/)
    await reject('วันเดียวกัน เวลาเสร็จก่อนเวลาเริ่ม บันทึกไม่ได้', U.prod, plan(a, 3, 3, null, '13:00', '10:00'), /เวลาคาดว่าเสร็จต้องหลังเวลาเริ่ม/)
    await reject('เวลาเสร็จเท่าเวลาเริ่ม บันทึกไม่ได้', U.prod, plan(a, 3, 3, null, '10:00', '10:00'), /เวลาคาดว่าเสร็จต้องหลังเวลาเริ่ม/)
    await reject('วันเสร็จก่อนวันนี้ บันทึกไม่ได้', U.prod, plan(a, -5, -1), /เวลาคาดว่าเสร็จต้องไม่ก่อนตอนนี้/)
    await reject('เวลาเสร็จผ่านไปแล้ววันนี้ บันทึกไม่ได้', U.prod, `public.set_job_plan('${a}', now() - interval '3 hours', now() - interval '1 hour')`, /เวลาคาดว่าเสร็จต้องไม่ก่อนตอนนี้/)
    await reject('ปี พ.ศ. บันทึกไม่ได้', U.prod, `public.set_job_plan('${a}', now(), '2570-01-10 10:00+07')`, /ระบบใช้ปี ค\.ศ\./)

    await pass('ฝ่ายผลิตนัดวันครั้งแรก (ทันวันส่ง)', U.prod, plan(a, 1, 10))
    let p = await one(`select (start_at at time zone 'Asia/Bangkok')::date - current_date as s, (finish_at at time zone 'Asia/Bangkok')::date - current_date as f,
      to_char(start_at at time zone 'Asia/Bangkok', 'HH24:MI') as st, to_char(finish_at at time zone 'Asia/Bangkok', 'HH24:MI') as ft,
      set_by::text as by, reason from public.job_plans where job_id = $1`, [a])
    ok('บันทึกวันเวลาเริ่ม วันเวลาเสร็จ (เวลาไทย) และคนนัด', p?.s === 1 && p?.f === 10 && p?.st === '09:00' && p?.ft === '17:00' && p?.by === U.prod && p?.reason === null, JSON.stringify(p))
    let ev = await events(a)
    ok('นัดครั้งแรกบันทึก event plan_set', ev.length === 1 && ev[0].type === 'plan_set' && ev[0].payload.late === false, JSON.stringify(ev))
    ok('นัดครั้งแรกที่ทันวันส่ง ไม่แจ้งแอดมิน', (await msgs(a)).length === 0)
    await pass('กดบันทึกวันเดิมซ้ำ', U.prod, plan(a, 1, 10))
    ok('วันเดิมซ้ำไม่บันทึก event ซ้ำ', (await events(a)).length === 1)

    await reject('เลื่อนวันไม่บอกเหตุผล บันทึกไม่ได้', U.prod, plan(a, 1, 12), /เลื่อนวันต้องบอกเหตุผล/)
    await reject('เหตุผลเป็นช่องว่าง บันทึกไม่ได้', U.prod, plan(a, 1, 12, '   '), /เลื่อนวันต้องบอกเหตุผล/)
    await pass('เลื่อนวันพร้อมเหตุผล', U.prod, plan(a, 1, 12, 'จักรเย็บเสีย 1 ตัว'))
    ev = await events(a)
    ok('เลื่อนวันบันทึก event plan_changed พร้อมวันเดิมและเหตุผล', ev.length === 2 && ev[1].type === 'plan_changed'
      && ev[1].payload.reason === 'จักรเย็บเสีย 1 ตัว' && !!ev[1].payload.from_finish, JSON.stringify(ev[1]))
    let m = await msgs(a)
    ok('เลื่อนวันแจ้งแอดมิน พร้อมวันเวลาเดิมและเหตุผล', m.length === 1 && m[0].audience.join() === 'admin'
      && /^ฝ่ายผลิตเลื่อนวัน SC-JP-A/.test(m[0].title) && /คาดว่าเสร็จ .+ 17:00 น\. \(เดิม .+ 09:00 น\. – .+ 17:00 น\.\) · เหตุผล: จักรเย็บเสีย 1 ตัว/.test(m[0].body), JSON.stringify(m))
    await reject('เลื่อนแค่เวลาไม่บอกเหตุผล บันทึกไม่ได้', U.prod, plan(a, 1, 12, null, '09:00', '15:00'), /เลื่อนวันต้องบอกเหตุผล/)

    await pass('เลื่อนวันเสร็จเลยวันส่งลูกค้า (บันทึกได้)', U.prod, plan(a, 1, 40, 'ผ้ามาช้า'))
    m = await msgs(a)
    ok('เลื่อนเลยวันส่ง แจ้งแอดมินว่าไม่ทันวันส่ง', m.length === 2 && /^เลื่อนวันเสร็จ · ไม่ทันวันส่ง/.test(m[1].title) && /เลยวันส่งลูกค้า/.test(m[1].body), JSON.stringify(m[1]))
    ok('event บอกว่าเลยวันส่ง', (await events(a))[2]?.payload.late === true)

    const d = await release('SC-JP-D')
    const due = Number((await one(`select due_date - current_date as n from public.jobs where id = $1`, [d])).n)
    await pass('เสร็จวันส่งลูกค้าตอนค่ำ (เทียบแค่วัน)', U.prod, plan(d, 0, due, null, '09:00', '23:30'))
    ok('เสร็จวันเดียวกับวันส่ง ไม่นับว่าไม่ทัน', (await msgs(d)).length === 0 && (await events(d))[0]?.payload.late === false, JSON.stringify(await events(d)))

    const b = await release('SC-JP-B')
    await pass('นัดครั้งแรกเลยวันส่งลูกค้า (บันทึกได้)', U.prod, plan(b, 0, 45))
    m = await msgs(b)
    ok('นัดครั้งแรกเลยวันส่ง แจ้งแอดมินทันที', m.length === 1 && /^คาดว่าเสร็จไม่ทันวันส่ง SC-JP-B/.test(m[0].title) && m[0].audience.join() === 'admin', JSON.stringify(m))

    await reject('เขียนตารางนัดวันตรงไม่ได้', U.prod, `(select 1 from (insert into public.job_plans (job_id, start_at, finish_at) values ('${b}', now(), now() + interval '1 day') returning 1) x)`, /.+/)
    try {
      await db.exec(`savepoint jpw; set role authenticated; select set_config('request.jwt.claim.sub', '${U.prod}', true)`)
      await db.query(`update public.job_plans set finish_at = now() + interval '1 day' where job_id = $1`, [b])
      await db.exec('reset role; release savepoint jpw')
      ok('แก้ตารางนัดวันตรงไม่ได้', false, 'ควรถูกปฏิเสธแต่ผ่าน')
    } catch (e) {
      await db.exec('rollback to savepoint jpw; reset role')
      ok('แก้ตารางนัดวันตรงไม่ได้', /permission denied/.test(e.message), e.message.split('\n')[0])
    }
    const seen = await call(U.staff, `(select count(*) from public.job_plans where job_id = '${b}')::int`)
    ok('พนักงานสถานีอ่านวันนัดได้', seen === 1, String(seen))

    const c = await release('SC-JP-C')
    await db.query(`update public.production_settings set materials_check = false`)
    const old = await receive('SC-JP-OLD')
    await db.query(`update public.production_settings set materials_check = true`)
    await db.query(`update public.jobs set created_at = now() - interval '3 days' where id = $1`, [old])
    await db.query(`update public.job_plans set start_at = now() - interval '5 days', finish_at = now() - interval '1 minute' where job_id = $1`, [a])
    await db.query('select private.inbox_scan_all()')
    const missing = await one(`select title, body, audience from public.inbox_messages where kind = 'job_plan' and job_id is null and dedupe_key = 'planmissing:' || to_char((now() at time zone 'Asia/Bangkok')::date, 'YYYY-MM-DD')`)
    ok('มีงานยังไม่นัดวัน เตือนฝ่ายผลิตรวมข้อความเดียว', !!missing && missing.audience.join() === 'production' && /^ยังไม่นัดวันเริ่ม\/วันเสร็จ \d+ งาน/.test(missing.title)
      && (/SC-JP-OLD/.test(missing.body) || /และอีก \d+ งาน/.test(missing.body)) && !/SC-JP-A|SC-JP-B|SC-JP-W/.test(missing.body), JSON.stringify(missing))
    ok('งานที่เพิ่งปล่อยวันนี้ยังไม่เตือน (ให้เวลานัดวันในวันปล่อย)', !/SC-JP-C/.test(missing?.body ?? ''), missing?.body)
    const late = (await msgs(a)).find(x => /^เลยวันที่นัดเสร็จ/.test(x.title))
    ok('เลยเวลานัดเสร็จ (แม้วันเดียวกัน) เตือนแอดมิน + ฝ่ายผลิต', !!late && late.audience.join() === 'admin,production' && /นัดเสร็จ .+ \d\d:\d\d น\./.test(late.body) && /ฝ่ายผลิตเลื่อนวันพร้อมเหตุผล/.test(late.body), JSON.stringify(late))
    ok('ยังไม่ถึงเวลานัดเสร็จ ไม่เตือนเลยเวลา', !(await msgs(d)).some(x => /^เลยวันที่นัดเสร็จ/.test(x.title)))
    const before = Number((await one(`select count(*) n from public.inbox_messages where kind = 'job_plan'`)).n)
    await db.query('select private.inbox_scan_all()')
    ok('สแกนซ้ำวันเดียวกันไม่เตือนซ้ำ', Number((await one(`select count(*) n from public.inbox_messages where kind = 'job_plan'`)).n) === before)
    ok('งาน C ยังไม่มีวันนัด', !(await one('select 1 x from public.job_plans where job_id = $1', [c])))

    await db.query(`update public.jobs set phase = 'cancelled' where id = $1`, [b])
    await reject('งานยกเลิกแล้ว นัดวันไม่ได้', U.prod, plan(b, 0, 5, 'ทดสอบ'), /งานนี้ถูกยกเลิกแล้ว/)
  } finally {
    await db.exec('rollback')
  }
}
