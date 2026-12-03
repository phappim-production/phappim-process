// คอมเมนต์งานที่สถานี: ไม่บังคับ ไม่พักงาน ไม่เปลี่ยนสถานะ · จำกัดตามสถานีที่งานอยู่
export async function stationNoteTests({ db, ok }) {
  const U = {
    prod: '00000000-0000-0000-0000-0000000005e1', qc: '00000000-0000-0000-0000-0000000005e2',
    staff: '00000000-0000-0000-0000-0000000005e3', admin: '00000000-0000-0000-0000-0000000005e4',
    manager: '00000000-0000-0000-0000-0000000005e5', cutter: '00000000-0000-0000-0000-0000000005e6',
  }
  let sp = 0
  const asUser = async (uid, sql, args = []) => {
    const name = 'sn' + (++sp)
    await db.exec(`savepoint ${name}; set role authenticated; select set_config('request.jwt.claim.sub', '${uid}', true)`)
    try {
      const r = await db.query(sql, args)
      await db.exec(`reset role; release savepoint ${name}`)
      return r
    } catch (e) {
      await db.exec(`rollback to savepoint ${name}; reset role`)
      throw e
    }
  }
  const run = (uid, sql) => asUser(uid, `select ${sql}`)
  const pass = async (name, uid, sql) => { try { await run(uid, sql); ok(name, true) } catch (e) { ok(name, false, e.message.split('\n')[0]) } }
  const reject = async (name, uid, sql, re) => {
    try { await run(uid, sql); ok(name, false, 'ควรถูกปฏิเสธแต่ผ่าน') } catch (e) { ok(name, re.test(e.message), e.message.split('\n')[0]) }
  }
  const one = async (sql, args = []) => (await db.query(sql, args)).rows[0]
  const notes = async id => (await db.query(`select station_code, phase, payload, by from public.events where job_id = $1 and type = 'station_note' order by id`, [id])).rows
  const jobAt = async (no, seq, status, phase = 'production') => (await one(`
    insert into public.jobs (confirmation_no, customer_name, job_name, product_type_code, qty, unit, due_date,
      route_code, confirmation_pdf_path, phase, station_seq, station_status, visit, spec)
    values ($1,'ลูกค้าคอมเมนต์','งานทดสอบคอมเมนต์','tshirt',10,'ตัว','2026-12-31','normal','x.pdf',$2,$3,$4,2,'{"product":"tshirt"}')
    returning id`, [no, phase, seq, status])).id
  const seqOf = async code => (await one(`select seq from public.route_stations where route_code = 'normal' and station_code = $1`, [code])).seq

  await db.exec('begin')
  try {
    await db.exec(`
      insert into auth.users values ('${U.prod}','sn1@test'),('${U.qc}','sn2@test'),('${U.staff}','sn3@test'),('${U.admin}','sn4@test'),('${U.manager}','sn5@test'),('${U.cutter}','sn6@test');
      insert into public.profiles (user_id, name, role, active) values
        ('${U.prod}','ฝ่ายผลิต คอมเมนต์','production',true),('${U.qc}','QC คอมเมนต์','qc',true),('${U.staff}','พนักงานพิมพ์ คอมเมนต์','staff',true),
        ('${U.admin}','แอดมิน คอมเมนต์','admin',true),('${U.manager}','ผู้บริหาร คอมเมนต์','manager',true),('${U.cutter}','พนักงานตัด คอมเมนต์','staff',true);
      insert into public.staff_stations (user_id, station_code) values ('${U.staff}','print'),('${U.cutter}','cut');`)
    ok('คนไม่ล็อกอินเรียก add_station_note ไม่ได้', (await one(`select has_function_privilege('anon', 'public.add_station_note(uuid, text, text, uuid)', 'execute') v`)).v === false)

    const print = await seqOf('print')
    const a = await jobAt('SC-SN-1', print, 'doing')
    const before = await one(`select phase, station_seq, station_status, stage_entered_at from public.jobs where id = $1`, [a])
    await pass('พนักงานสถานีพิมพ์คอมเมนต์งานที่กำลังทำ', U.staff, `public.add_station_note('${a}', 'print', E'  สีชมพูเพี้ยนเล็กน้อย · แจ้งแอดมินแล้ว \n')`)
    const after = await one(`select phase, station_seq, station_status, stage_entered_at from public.jobs where id = $1`, [a])
    ok('คอมเมนต์แล้วงานไม่พัก ไม่เปลี่ยนสถานะ', JSON.stringify(before) === JSON.stringify(after), JSON.stringify(after))
    ok('ไม่เปิดปัญหา (issues)', Number((await one(`select count(*) n from public.issues where job_id = $1`, [a])).n) === 0)
    const [n1] = await notes(a)
    ok('บันทึกในประวัติ: สถานี รอบ สถานะ ข้อความตัดช่องว่าง คนกด', n1?.station_code === 'print' && n1.phase === 'production'
      && n1.payload.note === 'สีชมพูเพี้ยนเล็กน้อย · แจ้งแอดมินแล้ว' && n1.payload.visit === 2 && n1.payload.status === 'doing' && n1.by === U.staff, JSON.stringify(n1))

    await reject('คอมเมนต์ว่าง (มีแต่ช่องว่าง) ถูกปฏิเสธ', U.staff, `public.add_station_note('${a}', 'print', E' \n\t ')`, /พิมพ์คอมเมนต์ก่อน/)
    await reject('คอมเมนต์ยาวเกิน 500 ตัวอักษร ถูกปฏิเสธ', U.staff, `public.add_station_note('${a}', 'print', repeat('ก', 501))`, /ยาวเกิน 500/)
    await pass('คอมเมนต์ยาว 500 ตัวอักษรพอดี บันทึกได้', U.staff, `public.add_station_note('${a}', 'print', repeat('ก', 500))`)
    await reject('พนักงานสถานีตัด คอมเมนต์งานที่อยู่สถานีพิมพ์ไม่ได้', U.cutter, `public.add_station_note('${a}', 'print', 'ทดสอบ')`, /ไม่ใช่สถานีของคุณ/)
    await reject('QC คอมเมนต์งานนอก QC + Packing ไม่ได้', U.qc, `public.add_station_note('${a}', 'print', 'ทดสอบ')`, /QC คอมเมนต์ได้เฉพาะสถานี QC/)
    await reject('หน้าสถานีเก่า (งานไปสถานีอื่นแล้ว) คอมเมนต์ไม่ได้', U.prod, `public.add_station_note('${a}', 'cut', 'ทดสอบ')`, /สถานีอื่นแล้ว/)
    await pass('ฝ่ายผลิตคอมเมนต์ได้', U.prod, `public.add_station_note('${a}', 'print', 'ฝ่ายผลิตรับทราบ')`)
    await pass('แอดมินคอมเมนต์ได้', U.admin, `public.add_station_note('${a}', null, 'แอดมินโทรหาลูกค้าแล้ว')`)
    await pass('ผู้บริหารคอมเมนต์ได้', U.manager, `public.add_station_note('${a}', 'print', 'รับทราบ')`)

    const req = '11111111-2222-3333-4444-5555555555e1'
    const count = async () => (await notes(a)).length
    const c0 = await count()
    await pass('ส่งคอมเมนต์ (มีรหัสคำขอ)', U.staff, `public.add_station_note('${a}', 'print', 'กดซ้ำจากเน็ตช้า', '${req}')`)
    await pass('ส่งซ้ำรหัสคำขอเดิม ไม่ error', U.staff, `public.add_station_note('${a}', 'print', 'กดซ้ำจากเน็ตช้า', '${req}')`)
    ok('กดซ้ำจากเน็ตช้าไม่บันทึกซ้ำ', (await count()) === c0 + 1)

    const held = await jobAt('SC-SN-2', print, 'hold')
    await pass('งานที่พักอยู่ คอมเมนต์เพิ่มได้', U.staff, `public.add_station_note('${held}', 'print', 'รอผ้าล็อตใหม่')`)
    ok('คอมเมนต์ตอนพัก เก็บสถานะ hold', (await notes(held))[0]?.payload.status === 'hold')
    const queued = await jobAt('SC-SN-3', print, 'queued')
    await pass('งานในคิวรอเริ่ม คอมเมนต์ได้', U.staff, `public.add_station_note('${queued}', 'print', 'ไฟล์ลายยังไม่ครบ')`)

    const qcJob = await jobAt('SC-SN-4', await seqOf('qc_pack'), 'doing')
    await pass('QC คอมเมนต์งานที่ QC + Packing ได้', U.qc, `public.add_station_note('${qcJob}', 'qc_pack', 'ตะเข็บคอเบี้ยว 2 ตัว ยังไม่ส่งแก้')`)

    const out = await jobAt('SC-SN-5', print, 'out')
    await reject('งานที่อยู่ข้างนอก คอมเมนต์ที่สถานีไม่ได้', U.prod, `public.add_station_note('${out}', null, 'ทดสอบ')`, /บริษัทภายนอก/)
    const done = await one(`insert into public.jobs (confirmation_no, customer_name, job_name, product_type_code, qty, unit, due_date, route_code, confirmation_pdf_path, phase, finished_at, spec)
      values ('SC-SN-6','ลูกค้าคอมเมนต์','งานเสร็จ','tshirt',10,'ตัว','2026-12-31','normal','x.pdf','done',now(),'{"product":"tshirt"}') returning id`)
    await reject('งานเสร็จแล้ว คอมเมนต์ที่สถานีไม่ได้', U.prod, `public.add_station_note('${done.id}', null, 'ทดสอบ')`, /ไม่ได้อยู่ที่สถานีใด/)

    try {
      await asUser(U.prod, `insert into public.events (job_id, type, payload) values ($1, 'station_note', '{"note":"x"}')`, [a])
      ok('เขียน events ตรงไม่ได้ (ต้องผ่านฟังก์ชัน)', false, 'ควรถูกปฏิเสธแต่ผ่าน')
    } catch (e) { ok('เขียน events ตรงไม่ได้ (ต้องผ่านฟังก์ชัน)', /permission|policy|denied/i.test(e.message), e.message.split('\n')[0]) }
  } finally {
    await db.exec('rollback')
  }
}
