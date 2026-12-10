// เวลาคาดว่าเสร็จรายสถานี: คนกดเริ่มใส่ · เลื่อนต้องมีเหตุผล + แจ้งแอดมิน · ต่อรอบสถานี
export async function stationEtaTests({ db, ok }) {
  const U = {
    prod: '00000000-0000-0000-0000-0000000006e1', qc: '00000000-0000-0000-0000-0000000006e2',
    staff: '00000000-0000-0000-0000-0000000006e3', admin: '00000000-0000-0000-0000-0000000006e4',
    manager: '00000000-0000-0000-0000-0000000006e5', cutter: '00000000-0000-0000-0000-0000000006e6',
  }
  let sp = 0
  const run = async (uid, sql) => {
    const name = 'se' + (++sp)
    await db.exec(`savepoint ${name}; set role authenticated; select set_config('request.jwt.claim.sub', '${uid}', true)`)
    try {
      const r = await db.query(`select ${sql}`)
      await db.exec(`reset role; release savepoint ${name}`)
      return r
    } catch (e) {
      await db.exec(`rollback to savepoint ${name}; reset role`)
      throw e
    }
  }
  const pass = async (name, uid, sql) => { try { await run(uid, sql); ok(name, true) } catch (e) { ok(name, false, e.message.split('\n')[0]) } }
  const reject = async (name, uid, sql, re) => {
    try { await run(uid, sql); ok(name, false, 'ควรถูกปฏิเสธแต่ผ่าน') } catch (e) { ok(name, re.test(e.message), e.message.split('\n')[0]) }
  }
  const one = async (sql, args = []) => (await db.query(sql, args)).rows[0]
  const etas = async id => (await db.query(`select station_code, phase, payload, by from public.events where job_id = $1 and type = 'station_eta' order by id`, [id])).rows
  const msgs = async id => (await db.query(`select title, body, audience from public.inbox_messages where kind = 'job_plan' and job_id = $1 order by id`, [id])).rows
  const seqOf = async code => (await one(`select seq from public.route_stations where route_code = 'normal' and station_code = $1`, [code])).seq
  const jobAt = async (no, code, status, phase = 'production') => (await one(`
    insert into public.jobs (confirmation_no, customer_name, job_name, product_type_code, qty, unit, due_date,
      route_code, confirmation_pdf_path, phase, station_seq, station_status, visit, spec)
    values ($1,'ลูกค้าเวลาสถานี','งานทดสอบเวลาสถานี','tshirt',10,'ตัว','2026-12-31','normal','x.pdf',$2,$3,$4,2,'{"product":"tshirt"}')
    returning id`, [no, phase, await seqOf(code), status])).id
  const at = (hours, station = 'print', reason = null) =>
    `public.set_station_eta(p_job => $$J$$, p_station => ${station === null ? 'null' : `'${station}'`}, p_finish => date_trunc('minute', now()) + interval '${hours} hours'${reason === null ? '' : `, p_reason => '${reason}'`})`
  const on = (id, sql) => sql.replace('$$J$$', `'${id}'`)

  await db.exec('begin')
  try {
    await db.exec(`
      insert into auth.users values ('${U.prod}','se1@test'),('${U.qc}','se2@test'),('${U.staff}','se3@test'),('${U.admin}','se4@test'),('${U.manager}','se5@test'),('${U.cutter}','se6@test');
      insert into public.profiles (user_id, name, role, active) values
        ('${U.prod}','ฝ่ายผลิต เวลาสถานี','production',true),('${U.qc}','QC เวลาสถานี','qc',true),('${U.staff}','พนักงานพิมพ์ เวลาสถานี','staff',true),
        ('${U.admin}','แอดมิน เวลาสถานี','admin',true),('${U.manager}','ผู้บริหาร เวลาสถานี','manager',true),('${U.cutter}','พนักงานตัด เวลาสถานี','staff',true);
      insert into public.staff_stations (user_id, station_code) values ('${U.staff}','print'),('${U.cutter}','cut');`)
    ok('คนไม่ล็อกอินเรียก set_station_eta ไม่ได้', (await one(`select has_function_privilege('anon', 'public.set_station_eta(uuid, text, timestamptz, text)', 'execute') v`)).v === false)

    const q = await jobAt('SC-SE-Q', 'print', 'queued')
    await reject('งานยังรอคิว ใส่เวลาไม่ได้', U.staff, on(q, at(4)), /หลังกดเริ่มที่สถานีนี้/)

    const a = await jobAt('SC-SE-1', 'print', 'doing')
    await reject('แอดมินใส่เวลาสถานีไม่ได้', U.admin, on(a, at(4)), /บทบาทของคุณ \(admin\)/)
    await reject('ผู้บริหารใส่เวลาสถานีไม่ได้', U.manager, on(a, at(4)), /บทบาทของคุณ \(manager\)/)
    await reject('พนักงานสถานีตัด ใส่เวลางานที่อยู่สถานีพิมพ์ไม่ได้', U.cutter, on(a, at(4)), /ไม่ใช่สถานีของคุณ/)
    await reject('QC ใส่เวลางานนอก QC + Packing ไม่ได้', U.qc, on(a, at(4)), /QC ใส่เวลาคาดว่าเสร็จได้เฉพาะสถานี QC/)
    await reject('หน้าจอเก่าส่งสถานีผิด ถูกปฏิเสธ', U.staff, on(a, at(4, 'cut')), /งานนี้ไปอยู่สถานีอื่นแล้ว/)
    await reject('ไม่เลือกเวลา ถูกปฏิเสธ', U.staff, `public.set_station_eta('${a}', 'print', null)`, /เลือกวันเวลาคาดว่าสถานีนี้จะเสร็จ/)
    await reject('เวลาผ่านไปแล้ว ถูกปฏิเสธ', U.staff, on(a, at(-2)), /ต้องไม่ก่อนตอนนี้/)
    await reject('ปี พ.ศ. ถูกปฏิเสธ', U.staff, `public.set_station_eta('${a}', 'print', '2570-01-10 10:00+07')`, /ระบบใช้ปี ค\.ศ\./)

    const before = await one(`select phase, station_seq, station_status, stage_entered_at from public.jobs where id = $1`, [a])
    await pass('พนักงานสถานีใส่เวลาคาดว่าเสร็จครั้งแรก', U.staff, on(a, at(4)))
    const after = await one(`select phase, station_seq, station_status, stage_entered_at from public.jobs where id = $1`, [a])
    ok('ใส่เวลาแล้วสถานะงานไม่เปลี่ยน', JSON.stringify(before) === JSON.stringify(after), JSON.stringify(after))
    let ev = await etas(a)
    ok('บันทึก event station_eta: สถานี รอบ เวลา คนกด', ev.length === 1 && ev[0].station_code === 'print' && ev[0].phase === 'production'
      && ev[0].payload.visit === 2 && !!ev[0].payload.finish && ev[0].payload.from === null && ev[0].by === U.staff, JSON.stringify(ev))
    ok('ใส่ครั้งแรกไม่แจ้งแอดมิน', (await msgs(a)).length === 0)
    await pass('กดบันทึกเวลาเดิมซ้ำ', U.staff, on(a, at(4)))
    ok('เวลาเดิมซ้ำไม่บันทึกซ้ำ', (await etas(a)).length === 1)

    await reject('เลื่อนเวลาไม่บอกเหตุผล ถูกปฏิเสธ', U.staff, on(a, at(6)), /เลื่อนเวลาคาดว่าเสร็จต้องบอกเหตุผล/)
    await reject('เหตุผลเป็นช่องว่าง ถูกปฏิเสธ', U.staff, on(a, at(6, 'print', '   ')), /เลื่อนเวลาคาดว่าเสร็จต้องบอกเหตุผล/)
    await pass('เลื่อนเวลาพร้อมเหตุผล', U.staff, on(a, at(6, 'print', 'หมึกหมด รอเติม')))
    ev = await etas(a)
    ok('เลื่อนเวลาบันทึกเวลาเดิมและเหตุผล', ev.length === 2 && ev[1].payload.from === ev[0].payload.finish && ev[1].payload.reason === 'หมึกหมด รอเติม', JSON.stringify(ev[1]))
    const m = await msgs(a)
    ok('เลื่อนเวลาแจ้งแอดมิน พร้อมสถานี เวลาเดิม เหตุผล', m.length === 1 && m[0].audience.join() === 'admin'
      && /^เลื่อนเวลาเสร็จ.+ SC-SE-1$/.test(m[0].title) && /\(เดิม .+\) · เหตุผล: หมึกหมด รอเติม$/.test(m[0].body), JSON.stringify(m))
    await pass('ฝ่ายผลิตเลื่อนเวลาแทนได้ (มีเหตุผล)', U.prod, on(a, at(8, null, 'ช่างลา')))

    await db.query(`update public.jobs set station_status = 'hold' where id = $1`, [a])
    await pass('งานพักอยู่ ยังเลื่อนเวลาได้', U.staff, on(a, at(10, 'print', 'รอผ้าเพิ่ม')))
    await db.query(`update public.jobs set station_status = 'doing', visit = 3 where id = $1`, [a])
    await pass('รอบสถานีใหม่ (งานแก้) ใส่ครั้งแรกไม่ต้องมีเหตุผล', U.staff, on(a, at(3)))
    ok('รอบใหม่นับเป็นครั้งแรก ไม่แจ้งแอดมินเพิ่ม', (await msgs(a)).length === 3 && (await etas(a)).at(-1)?.payload.from === null)
    await db.query(`update public.jobs set station_status = 'out' where id = $1`, [a])
    await reject('งานอยู่ข้างนอก ใส่เวลาไม่ได้', U.staff, on(a, at(12, 'print', 'x')), /หลังกดเริ่มที่สถานีนี้/)

    const s = await jobAt('SC-SE-S', 'print', 'doing', 'sample')
    await pass('งานขึ้นตัวอย่างใส่เวลาได้', U.staff, on(s, at(2)))
    const qc = await jobAt('SC-SE-QC', 'qc_pack', 'doing')
    await pass('QC ใส่เวลาที่ QC + Packing ได้', U.qc, `public.set_station_eta('${qc}', 'qc_pack', now() + interval '3 hours')`)

    await db.query(`update public.jobs set phase = 'cancelled' where id = $1`, [s])
    await reject('งานยกเลิกแล้ว ใส่เวลาไม่ได้', U.prod, on(s, at(5, 'print', 'x')), /ถูกยกเลิกแล้ว/)
  } finally {
    await db.exec('rollback')
  }
}
