import { readFileSync } from 'node:fs'

export async function jobClaimTests({ db, ok }) {
  const roles = { owner: 'owner', admin: 'admin', mgr: 'manager', qc: 'qc', prod: 'production', sup: 'supervisor', buy: 'purchasing', sewer: 'staff', packer: 'staff', printer: 'staff', idle: 'staff' }
  const U = Object.fromEntries(Object.keys(roles).map((k, i) => [k, `00000000-0000-0000-0000-0000000c1a${String(i + 10)}`]))
  const one = async (sql, args = []) => (await db.query(sql, args)).rows[0]
  let sp = 0
  const as = async (uid, sql) => {
    const name = 'jc' + (++sp)
    await db.exec(`savepoint ${name}; set role authenticated; select set_config('request.jwt.claim.sub', '${uid}', true)`)
    try {
      const r = await db.query(sql)
      await db.exec(`reset role; release savepoint ${name}`)
      return r.rows
    } catch (e) {
      await db.exec(`rollback to savepoint ${name}; reset role`)
      throw e
    }
  }
  const call = async (uid, sql) => (await as(uid, `select ${sql} as r`))[0]?.r
  const pass = async (name, uid, sql) => { try { const v = await call(uid, sql); ok(name, true); return v } catch (e) { ok(name, false, e.message.split('\n')[0]); return null } }
  const reject = async (name, uid, sql, re = /บทบาทของคุณ/) => {
    try { await call(uid, sql); ok(name, false, 'ควรถูกปฏิเสธแต่ผ่าน') } catch (e) { ok(name, re.test(e.message), e.message.split('\n')[0]) }
  }
  const flat = v => JSON.stringify(v, (_, x) => x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([p], [r]) => p < r ? -1 : 1)) : x)
  const same = (name, got, want) => ok(name, flat(got) === flat(want), flat(got) === flat(want) ? '' : flat(got))
  const q = v => v == null ? 'null' : typeof v === 'number' ? String(v) : Array.isArray(v) ? `array[${v.map(q).join(',')}]::text[]` : `'${String(v).replace(/'/g, "''")}'`

  const photo = n => `claim-photos/p${n}.jpg`
  const day = n => `((now() at time zone 'Asia/Bangkok')::date + ${n})`
  const receive = (no, qty = 10, route = 'normal', extra = '') => call(U.admin, `public.receive_job(p_confirmation_no => '${no}', p_customer_name => 'ลูกค้าทดสอบเคลม', p_job_name => 'เสื้อทีม',
    p_product_type_code => 'tshirt', p_qty => ${qty}, p_unit => 'ตัว', p_due_date => current_date + 30, p_route_code => '${route}', p_confirmation_pdf_path => null, p_spec => '{"h":{"doc_no":"${no}"}}'::jsonb, p_needs_sample => false${extra})::text`)
  const delivered = async (no, qty = 10, daysAgo = 3, route = 'normal') => {
    const id = await receive(no, qty, route)
    await db.query(`update public.jobs set phase = 'done', station_seq = null, station_status = null, finished_at = now(), delivered_at = now() - make_interval(days => $2) where id = $1`, [id, daysAgo])
    return id
  }
  const open = (job, o = {}) => {
    const v = { on: day(0), qty: 4, sizes: 'M 2 · L 2', symptoms: ['seam'], detail: null, goods: 'here', photos: [photo(1)], req: null, ...o }
    return `public.open_claim('${job}', ${v.on}, ${v.qty}, ${q(v.sizes)}, ${q(v.symptoms)}, ${q(v.detail)}, ${q(v.goods)}, ${q(v.photos)}, ${q(v.req)})`
  }
  const inspect = (id, o = {}) => {
    const v = { got: 4, bad: 3, station: 'sew', finding: 'ฝีเข็มห่าง', advice: 'fix', photos: [], req: null, ...o }
    return `public.inspect_claim(${id}, ${v.got}, ${v.bad}, ${q(v.station)}, ${q(v.finding)}, ${q(v.advice)}, ${v.photos.length ? q(v.photos) : `'{}'::text[]`}, ${q(v.req)})`
  }
  const decide = (id, decision, o = {}) => {
    const v = { station: decision === 'fix' ? 'sew' : null, on: decision === 'reject' ? 'null' : day(5), reason: null, req: null, ...o }
    return `public.decide_claim(${id}, ${q(decision)}, ${q(v.station)}, ${v.on}, ${q(v.reason)}, ${q(v.req)})`
  }
  const claim = id => one('select * from public.job_claims where id = $1', [id])
  const jobOf = id => one('select * from public.jobs where claim_id = $1 order by confirmation_no limit 1', [id])
  const live = id => one('select * from public.job_live where id = $1', [id])
  const events = async id => (await db.query('select type from public.events where job_id = $1 order by id', [id])).rows.map(e => e.type)
  const mail = async (kind, like) => (await db.query('select title, body, audience from public.inbox_messages where kind = $1 and title like $2', [kind, `%${like}%`])).rows
  const finish = id => db.query(`update public.jobs set phase = 'done', station_seq = null, station_status = null, is_rework = false, rework_qty = null, finished_at = now() where id = $1`, [id])

  await db.exec('begin')
  try {
    for (const file of ['20261231450000_job_claims.sql', '20261231460000_claim_report.sql']) await db.exec(readFileSync(new URL(`../migrations/${file}`, import.meta.url), 'utf8'))
    ok('รันไฟล์ฐานข้อมูลงานเคลมซ้ำได้', true)
    for (const [k, role] of Object.entries(roles)) {
      await db.query('insert into auth.users values ($1, $2)', [U[k], `claim-${k}@test`])
      await db.query('insert into public.profiles (user_id, name, role, section, active) values ($1, $2, $3, $4, true)', [U[k], `เคลม ${k}`, role, role === 'supervisor' ? 1 : null])
    }
    await db.exec(`insert into public.staff_stations (user_id, station_code) values ('${U.sewer}', 'sew'), ('${U.packer}', 'qc_pack'), ('${U.printer}', 'dtf_press')`)
    await db.exec('update public.production_settings set materials_check = true; update public.stations set machines = null')
    if (!(await one('select private.r2_enabled() r')).r) await db.exec("insert into private.file_settings (record_secret) values (repeat('c', 40))")
    for (let n = 1; n <= 8; n++) await db.query("insert into private.file_objects (kind, path, size, content_type) values ('mockups', $1, 40, 'image/jpeg')", [photo(n)])

    // รับเคลม
    const a = await delivered('SC-CLM-A', 10)
    const active = await receive('SC-CLM-ACTIVE')
    const waiting = await delivered('SC-CLM-WAIT')
    await db.query('update public.jobs set delivered_at = null where id = $1', [waiting])
    await reject('งานที่ยังผลิตอยู่รับเคลมไม่ได้', U.admin, open(active), /ยังไม่ได้บันทึกจัดส่ง/)
    await reject('งานเสร็จแต่ยังไม่ส่งรับเคลมไม่ได้', U.admin, open(waiting), /ยังไม่ได้บันทึกจัดส่ง/)
    for (const k of ['mgr', 'qc', 'prod', 'sup', 'buy', 'sewer', 'packer']) await reject(`${k} รับเคลมไม่ได้`, U[k], open(a))
    await reject('แจ้งก่อนวันส่งไม่ได้', U.admin, open(a, { on: day(-4) }), /ไม่ก่อนวันจัดส่ง/)
    await reject('แจ้งวันพรุ่งนี้ไม่ได้', U.admin, open(a, { on: day(1) }), /เกินวันนี้/)
    await reject('ไม่ใส่วันที่แจ้งไม่ได้', U.admin, open(a, { on: 'null' }), /ใส่วันที่ลูกค้าแจ้ง/)
    await reject('จำนวน 0 ไม่ได้', U.admin, open(a, { qty: 0 }), /มากกว่า 0/)
    await reject('เคลมเกินจำนวนที่ส่งไม่ได้', U.admin, open(a, { qty: 11 }), /ไม่เกิน 10 ตัว/)
    await reject('ไม่เลือกอาการไม่ได้', U.admin, open(a, { symptoms: [] }), /เลือกอาการ/)
    await reject('อาการนอกรายการไม่ได้', U.admin, open(a, { symptoms: ['xx'] }), /อาการที่เลือกไม่ถูกต้อง/)
    await reject('อื่นๆ ต้องมีรายละเอียด', U.admin, open(a, { symptoms: ['other'], detail: '​ ' }), /ต้องเขียนรายละเอียด/)
    await reject('ของขาดจำนวนรวมกับอาการอื่นไม่ได้', U.admin, open(a, { symptoms: ['short', 'seam'], goods: 'none' }), /เปิดเป็นใบเคลมแยก/)
    await reject('ของขาดจำนวนต้องเลือกไม่ส่งคืน', U.admin, open(a, { symptoms: ['short'], goods: 'here' }), /เปิดเป็นใบเคลมแยก/)
    await reject('ไม่เลือกว่าของอยู่ไหนไม่ได้', U.admin, open(a, { goods: null }), /อยู่ที่ไหน/)
    await reject('ไม่มีรูปไม่ได้', U.admin, open(a, { photos: [null] }), /อย่างน้อย 1 รูป/)
    await reject('รูปที่ยังไม่อัปโหลดใช้ไม่ได้', U.admin, open(a, { photos: ['claim-photos/none.jpg'] }), /อัปโหลดไม่สำเร็จ/)
    await reject('อ้างรูปนอกโฟลเดอร์เคลมไม่ได้', U.admin, open(a, { photos: ['expense-receipts/bill1.jpg'] }), /อัปโหลดไม่สำเร็จ/)
    await reject('รูปเกิน 6 ไม่ได้', U.admin, open(a, { photos: [1, 2, 3, 4, 5, 6, 7].map(photo) }), /ไม่เกิน 6 รูป/)
    ok('รับไม่สำเร็จไม่เหลือใบเคลมหรือประวัติ', (await one('select count(*)::int n from public.job_claims')).n === 0 && !(await events(a)).includes('claim_opened'))

    const req = '00000000-0000-4000-8000-0000000c1a01'
    const c1 = await pass('แอดมินรับเคลม', U.admin, open(a, { req, photos: [photo(2), photo(1), photo(2)] }))
    ok('กดซ้ำด้วยรหัสเดิมได้ใบเดิม', await call(U.admin, open(a, { req, photos: [photo(2), photo(1)] })) === c1 && (await one('select count(*)::int n from public.job_claims')).n === 1)
    const row = await claim(c1)
    same('ได้เลข -C1 และยังอยู่ขั้นรับเคลม', [row.claim_no, row.status, row.late, row.qty, row.unit], ['SC-CLM-A-C1', 'received', false, 4, 'ตัว'])
    same('รูปเรียงตามที่เลือกและไม่ซ้ำ', (await db.query('select path from public.job_claim_photos where claim_id = $1 order by id', [c1])).rows.map(p => p.path), [photo(2), photo(1)])
    ok('ยังไม่เปิดงานผลิตก่อนตัดสิน และงานเดิมยังเสร็จ', !(await jobOf(c1)) && (await live(a)).phase === 'done' && (await live(a)).claim === null)
    ok('ประวัติอยู่ที่งานเดิม และแจ้ง QC', (await events(a)).includes('claim_opened') && (await mail('claim_new', 'SC-CLM-A-C1'))[0]?.audience.join() === 'qc')
    await reject('งานเดิมที่มีใบเคลมยกเลิกการจัดส่งไม่ได้', U.admin, `public.undo_delivery('${a}', 'กดผิด')`, /มีใบเคลม SC-CLM-A-C1/)
    await reject('รวมทุกใบเกินจำนวนที่ส่งไม่ได้', U.admin, open(a, { qty: 7 }), /ไม่เกิน 6 ตัว .*เคลมไปแล้ว 4/)
    const c2 = await pass('เคลมครั้งที่สองของงานเดียวกัน', U.admin, open(a, { qty: 6, goods: 'coming', on: day(-1) }))
    ok('ใบที่สองได้เลข -C2', (await claim(c2)).claim_no === 'SC-CLM-A-C2')
    await reject('เคลมครบแล้วบอกให้เคลมจากใบเดิม', U.admin, open(a, { qty: 1 }), /เคลมครบทุกชิ้นแล้ว.*-C/)

    const lateJob = await delivered('SC-CLM-LATE', 10, 20)
    const edge = await pass('แจ้งวันที่ 7 ยังอยู่ในเงื่อนไข', U.admin, open(lateJob, { on: day(-13), qty: 2 }))
    const lateClaim = await pass('แจ้งเกิน 7 วันยังรับเรื่องได้', U.admin, open(lateJob, { on: day(-12), qty: 2 }))
    ok('ขึ้นป้ายเกิน 7 วันเฉพาะวันที่ 8 เป็นต้นไป', (await claim(edge)).late === false && (await claim(lateClaim)).late === true)

    // QC ตรวจ
    for (const k of ['admin', 'mgr', 'prod', 'sup', 'sewer', 'idle']) await reject(`${k} ตรวจของคืนไม่ได้`, U[k], inspect(c1))
    await reject('ตัดสินก่อน QC ตรวจไม่ได้', U.mgr, decide(c1, 'fix'), /QC ยังไม่ได้ตรวจ/)
    await reject('ได้รับเกินที่แจ้งไม่ได้', U.qc, inspect(c1, { got: 5 }), /มากกว่าที่แจ้งเคลม/)
    await reject('เสียเกินที่ได้รับไม่ได้', U.qc, inspect(c1, { got: 2, bad: 3 }), /ไม่เกินจำนวนที่ได้รับจริง/)
    await reject('จำนวนติดลบไม่ได้', U.qc, inspect(c1, { bad: -1 }), /ใส่จำนวน/)
    await reject('ของยังไม่ถึงบันทึกผลตรวจไม่ได้', U.qc, inspect(c2, { got: 0, bad: 0, advice: 'not_fault' }), /ยังไม่ได้รับของ/)
    await reject('ไม่เลือกว่าแก้ได้ไหมไม่ได้', U.qc, inspect(c1, { advice: null }), /แก้ได้ไหม/)
    await reject('ไม่พบของเสียแต่ให้แก้ไม่ได้', U.qc, inspect(c1, { bad: 0 }), /ไม่พบของเสีย/)
    await reject('ต้องเลือกสถานีต้นเหตุ', U.qc, inspect(c1, { station: null }), /สถานีต้นเหตุ/)
    await reject('สถานีนอกเส้นทางไม่ได้', U.qc, inspect(c1, { station: 'dtf_press' }), /อยู่ในเส้นทาง/)
    await reject('ไม่เขียนสิ่งที่พบไม่ได้', U.qc, inspect(c1, { finding: '​' }), /สิ่งที่ตรวจพบ/)
    await pass('QC ส่งผลตรวจ', U.qc, inspect(c1, { photos: [photo(3), photo(1)] }))
    await pass('พนักงานที่จับคู่ QC แก้ผลตรวจก่อนตัดสินได้', U.packer, inspect(c1, { finding: 'ด้ายขาดใต้วงแขน', photos: [photo(3)] }))
    const seen = await claim(c1)
    same('เก็บผลตรวจล่าสุด', [seen.status, seen.received_qty, seen.defective_qty, seen.source_station, seen.finding, seen.advice], ['inspected', 4, 3, 'sew', 'ด้ายขาดใต้วงแขน', 'fix'])
    same('แก้ผลตรวจเปลี่ยนเฉพาะรูป QC', (await db.query('select kind, path from public.job_claim_photos where claim_id = $1 order by id', [c1])).rows.map(p => p.kind + p.path), ['customer' + photo(2), 'customer' + photo(1), 'qc' + photo(3)])
    ok('แจ้งผู้บริหารครั้งเดียว', (await mail('claim_inspected', 'SC-CLM-A-C1')).length === 1 && (await mail('claim_inspected', 'SC-CLM-A-C1'))[0].audience.join() === 'manager')

    // ตัดสิน: แก้ของเดิม
    for (const k of ['admin', 'qc', 'prod', 'sup', 'packer']) await reject(`${k} ตัดสินไม่ได้`, U[k], decide(c1, 'fix'))
    await reject('ไม่เลือกผลตัดสินไม่ได้', U.mgr, decide(c1, null), /เลือกว่าจะ/)
    await reject('ไม่ใส่วันรับปากไม่ได้', U.mgr, decide(c1, 'fix', { on: 'null' }), /วันที่รับปาก/)
    await reject('วันรับปากย้อนหลังไม่ได้', U.mgr, decide(c1, 'fix', { on: day(-1) }), /ไม่ก่อนวันนี้/)
    await reject('เริ่มแก้ที่ QC ไม่ได้', U.mgr, decide(c1, 'fix', { station: 'qc_pack' }), /สถานีที่เริ่มแก้/)
    await reject('เริ่มแก้ที่สถานีนอกเส้นทางไม่ได้', U.mgr, decide(c1, 'fix', { station: 'emb' }), /สถานีที่เริ่มแก้/)
    await reject('ไม่รับเคลมต้องมีเหตุผล', U.mgr, decide(c1, 'reject'), /เหตุผลที่ไม่รับเคลม/)
    const before = await one('select max(queue_seq) q from public.jobs')
    await pass('ผู้บริหารให้แก้ของเดิม', U.mgr, decide(c1, 'fix'))
    await reject('ตัดสินซ้ำไม่ได้', U.mgr, decide(c1, 'remake'), /ตัดสินไปแล้ว/)
    await reject('ตรวจซ้ำหลังตัดสินไม่ได้', U.qc, inspect(c1), /ตัดสินหรือยกเลิกไปแล้ว/)
    await reject('ยกเลิกใบหลังตัดสินไม่ได้', U.admin, `public.cancel_claim(${c1}, 'กดผิด')`, /ตัดสินใบเคลม .* แล้ว/)
    const fix = await jobOf(c1)
    const fixLive = await live(fix.id)
    same('เปิดงาน -C1 เฉพาะตัวที่เสีย ที่สถานีที่เลือก', [fix.confirmation_no, fix.qty, fix.phase, fixLive.current_station, fix.station_status, fix.is_rework, fix.rework_qty, fix.needs_sample], ['SC-CLM-A-C1', 3, 'production', 'sew', 'queued', true, 3, false])
    ok('ต่อท้ายคิว ไม่แซงงานอื่น', Number(fix.queue_seq) > Number(before.q))
    same('งานที่สถานีได้ข้อมูลเคลมครบ', fixLive.claim, { id: c1, no: 'SC-CLM-A-C1', job_id: a, sheet_id: a, sizes: 'M 2 · L 2', detail: null, job_no: 'SC-CLM-A', photos: [photo(3), photo(2), photo(1)], finding: 'ด้ายขาดใต้วงแขน', station: 'sew', decision: 'fix', symptoms: ['seam'] })
    ok('แจ้งแอดมินและฝ่ายผลิต', (await mail('claim_decided', 'SC-CLM-A-C1'))[0]?.audience.join() === 'admin,production')
    ok('ตัวที่ไม่พบปัญหากลับไปเคลมได้อีก', (await one('select private.claimed_qty($1) n', [a])).n === 9)

    // สถานีทำงานตามปกติ
    await reject('งานเคลมปิดด้วยปุ่มจัดส่งปกติไม่ได้', U.admin, `public.mark_delivered('${fix.id}', null)`, /หน้างานเคลม/)
    await reject('ส่งคืนก่อนผลิตเสร็จไม่ได้', U.admin, `public.return_claim(${c1})`, /ยังผลิตไม่เสร็จ/)
    await reject('แก้ใบยืนยันที่งานเคลมไม่ได้', U.admin, `public.revise_job_spec('${fix.id}', '{"product":"tshirt","h":{"doc_no":"SC-CLM-A-C1"},"p":{}}'::jsonb, 1, 'ลูกค้าทดสอบเคลม', 'เสื้อทีม', 3, 0, ${day(5)}, false, array['x'])`, /ใช้ใบยืนยันของงานเดิม/)
    await db.query("update public.jobs set queue_seq = -1421 where id = $1", [fix.id])
    await pass('สถานีเริ่มแก้', U.prod, `public.start_sewing('${fix.id}')`)
    await pass('สถานีแก้เสร็จ', U.prod, `public.finish_sewing('${fix.id}')`)
    ok('แก้เสร็จกลับไป QC ทันที', (await live(fix.id)).current_station === 'qc_pack')
    await pass('QC เริ่มตรวจซ้ำ', U.qc, `public.start_station('${fix.id}')`)
    await pass('QC ตรวจซ้ำไม่ผ่านส่งกลับแก้ได้ตามปกติ', U.qc, `public.send_rework('${fix.id}', 1, 'ยังหลุด', 'sew')`)
    await pass('แก้รอบสอง', U.prod, `public.start_sewing('${fix.id}')`)
    await pass('แก้รอบสองเสร็จ', U.prod, `public.finish_sewing('${fix.id}')`)
    await pass('QC เริ่มรอบสอง', U.qc, `public.start_station('${fix.id}')`)
    await reject('QC ยังไม่ครบปิดไม่ได้', U.qc, `public.finish_station('${fix.id}')`, /ยังไม่ครบ/)
    await pass('QC ผ่านครบ', U.qc, `public.record_qc('${fix.id}', 3)`)
    ok('ยังไม่แจ้งส่งคืนก่อนงานเสร็จ', (await mail('claim_ready', 'SC-CLM-A-C1')).length === 0)
    await pass('QC + Packing เสร็จ', U.qc, `public.finish_station('${fix.id}')`)
    ok('แจ้งแอดมินให้ส่งคืน และป้ายงานเคลมยังอยู่หลังเสร็จ', (await mail('claim_ready', 'SC-CLM-A-C1'))[0]?.audience.join() === 'admin' && (await live(fix.id)).claim?.id === c1)

    // ส่งคืน
    for (const k of ['mgr', 'qc', 'prod', 'packer']) await reject(`${k} ส่งคืนไม่ได้`, U[k], `public.return_claim(${c1})`)
    const back = '00000000-0000-4000-8000-0000000c1a02'
    await pass('แอดมินส่งคืนลูกค้า', U.admin, `public.return_claim(${c1}, ' ลูกค้ามารับเอง ', '${back}')`)
    await pass('กดส่งคืนซ้ำด้วยรหัสเดิมไม่พัง', U.admin, `public.return_claim(${c1}, 'ลูกค้ามารับเอง', '${back}')`)
    await reject('ส่งคืนซ้ำไม่ได้', U.admin, `public.return_claim(${c1})`, /ปิดแล้ว/)
    const closed = await claim(c1)
    ok('ใบเคลมปิดพร้อมวิธีส่ง และงาน -C1 ถือว่าส่งแล้ว', closed.status === 'closed' && closed.return_note === 'ลูกค้ามารับเอง' && (await jobOf(c1)).delivered_at !== null)
    ok('ประวัติส่งคืนนับทั้งตัวที่แก้และตัวที่ไม่พบปัญหา', (await one(`select payload ->> 'qty' q from public.events where job_id = $1 and type = 'claim_returned'`, [a])).q === '4')
    await reject('ยกเลิกการส่งคืนต้องมีเหตุผล', U.admin, `public.undo_claim_return(${c1}, ' ')`, /ใส่เหตุผล/)
    await reject('งาน -C1 ใช้ปุ่มยกเลิกจัดส่งปกติไม่ได้', U.admin, `public.undo_delivery('${fix.id}', 'กดผิด')`, /หน้างานเคลม/)
    await pass('ยกเลิกการส่งคืนได้', U.admin, `public.undo_claim_return(${c1}, 'กดผิดใบ')`)
    ok('กลับไปรอส่งคืน', (await claim(c1)).status === 'decided' && (await jobOf(c1)).delivered_at === null)
    await pass('ส่งคืนอีกครั้ง', U.admin, `public.return_claim(${c1})`)
    const again = await pass('เคลมซ้ำตัวที่แก้แล้วจากใบ -C1', U.admin, open(fix.id, { qty: 2 }))
    ok('เลขใบถัดไปไม่ซ้อน -C1-C1', (await claim(again)).claim_no === 'SC-CLM-A-C3')
    await reject('ใบ -C1 มีใบเคลมต่อแล้ว ยกเลิกการส่งคืนไม่ได้', U.admin, `public.undo_claim_return(${c1}, 'กดผิด')`, /มีใบเคลม SC-CLM-A-C3/)

    // ยกเลิกใบเคลม
    for (const k of ['mgr', 'qc', 'prod']) await reject(`${k} ยกเลิกใบเคลมไม่ได้`, U[k], `public.cancel_claim(${again}, 'x')`)
    await reject('ยกเลิกใบต้องมีเหตุผล', U.admin, `public.cancel_claim(${again}, null)`, /ใส่เหตุผล/)
    await pass('ยกเลิกใบก่อนตัดสินได้', U.admin, `public.cancel_claim(${again}, 'ลูกค้าแจ้งผิดงาน')`)
    await reject('ยกเลิกซ้ำไม่ได้', U.admin, `public.cancel_claim(${again}, 'x')`, /ยกเลิกไปแล้ว/)
    await reject('ตรวจใบที่ยกเลิกไม่ได้', U.qc, inspect(again, { got: 2, bad: 1 }), /ยกเลิกไปแล้ว/)
    await pass('ใบที่ยกเลิกแล้วไม่ขวางการยกเลิกส่งคืน', U.admin, `public.undo_claim_return(${c1}, 'กดผิด')`)
    await pass('ปิดใบ -C1 อีกครั้ง', U.admin, `public.return_claim(${c1})`)
    const c4 = await call(U.admin, open(fix.id, { qty: 1 }))
    ok('เลขของใบที่ยกเลิกไม่ถูกใช้ซ้ำ', (await claim(c4)).claim_no === 'SC-CLM-A-C4')
    await call(U.qc, inspect(c4, { got: 1, bad: 1 }))
    await call(U.mgr, decide(c4, 'fix'))
    const refix = await live((await jobOf(c4)).id)
    same('เคลมซ้ำของงานเคลมย้อนถึงม็อคอัพของงานแรก', [refix.claim.job_no, refix.claim.job_id, refix.claim.sheet_id], ['SC-CLM-A-C1', fix.id, a])

    // ผลิตใหม่
    await pass('ของที่กำลังส่งมาถึงแล้ว QC ตรวจ', U.qc, inspect(c2, { got: 6, bad: 6, advice: 'remake', station: 'cut' }))
    await pass('ผู้บริหารให้ผลิตใหม่', U.mgr, decide(c2, 'remake'))
    const remake = await jobOf(c2)
    same('ผลิตใหม่เริ่มที่เช็ควัตถุดิบ ไม่ขึ้นตัวอย่าง', [remake.confirmation_no, remake.qty, remake.phase, remake.is_rework, remake.needs_sample], ['SC-CLM-A-C2', 6, 'materials', false, false])
    ok('ใช้สเปกและรูปของงานเดิม', JSON.stringify(remake.spec) === JSON.stringify((await one('select spec from public.jobs where id = $1', [a])).spec))
    await db.query(`insert into public.job_materials (job_id, name, dept, checked_at) values ($1, 'ผ้า', 'production', now())`, [remake.id])
    await pass('ปล่อยงานผลิตใหม่เข้าไลน์ตามขั้นตอนปกติ', U.admin, `public.release_job('${remake.id}')`)
    ok('เริ่มจากสถานีแรก', (await live(remake.id)).station_seq === 1)
    const part = await pass('แบ่งงานผลิตใหม่ได้', U.admin, `public.split_job('${remake.id}', 2)::text`)
    ok('ใบแบ่งยังเป็นงานเคลมใบเดียวกัน', (await live(part)).claim?.id === c2)
    await finish(part)
    await reject('เสร็จแค่บางส่วนยังส่งคืนไม่ได้', U.admin, `public.return_claim(${c2})`, /SC-CLM-A-C2 ยังผลิตไม่เสร็จ/)
    ok('เสร็จบางส่วนยังไม่แจ้ง', (await mail('claim_ready', 'SC-CLM-A-C2')).length === 0)
    await pass('ยกเลิกส่วนที่เหลือ', U.mgr, `public.cancel_job('${remake.id}', 'ลูกค้ารับแค่ส่วนแรก')`)
    ok('เหลือส่วนที่เสร็จ ใบเคลมยังเปิดและแจ้งส่งคืน', (await claim(c2)).status === 'decided' && (await mail('claim_ready', 'SC-CLM-A-C2'))[0].body.includes('2 ตัว'))
    await pass('ส่งคืนส่วนที่เสร็จ', U.admin, `public.return_claim(${c2})`)
    ok('ส่วนที่ยกเลิกเคลมใหม่จากงานเดิมได้', (await one('select private.claimed_qty($1) n', [a])).n === 5)
    ok('งานที่ยกเลิกไม่ถูกนับว่าส่ง', (await one('select delivered_at from public.jobs where id = $1', [remake.id])).delivered_at === null && (await one('select delivered_at from public.jobs where id = $1', [part])).delivered_at !== null)

    // เกิน 7 วัน และไม่รับเคลม
    await pass('QC ตรวจใบเกิน 7 วัน', U.qc, inspect(lateClaim, { got: 2, bad: 1 }))
    await reject('เกิน 7 วันรับเคลมต้องมีเหตุผล', U.mgr, decide(lateClaim, 'fix'), /เกิน 7 วัน/)
    await pass('ไม่รับเคลมพร้อมเหตุผล', U.mgr, decide(lateClaim, 'reject', { reason: 'เกินเงื่อนไข' }))
    ok('ไม่รับเคลมไม่เปิดงาน และรอส่งของคืน', !(await jobOf(lateClaim)) && (await claim(lateClaim)).status === 'decided')
    ok('ไม่รับเคลมไม่นับจำนวน', (await one('select private.claimed_qty($1) n', [lateJob])).n === 2)
    await reject('ไม่รับเคลมซ้ำไม่ได้', U.mgr, decide(lateClaim, 'reject', { reason: 'ซ้ำ' }), /ไม่รับเคลมไปแล้ว/)
    await pass('เปลี่ยนใจรับเคลมก่อนส่งคืนได้', U.mgr, decide(lateClaim, 'fix', { reason: 'ลูกค้าประจำ' }))
    ok('เปลี่ยนใจแล้วเปิดงาน', (await jobOf(lateClaim))?.qty === 1)
    await pass('ยกเลิกงานเคลมทั้งใบ', U.mgr, `public.cancel_job('${(await jobOf(lateClaim)).id}', 'ลูกค้าไม่เอาแล้ว')`)
    ok('ใบเคลมปิดตามงานที่ยกเลิก และคืนจำนวน', (await claim(lateClaim)).status === 'cancelled' && (await one('select private.claimed_qty($1) n', [lateJob])).n === 2 && (await events(lateJob)).includes('claim_cancelled'))

    await pass('QC ไม่พบของเสีย', U.qc, inspect(edge, { got: 2, bad: 0, station: null, advice: 'not_fault' }))
    await reject('ไม่พบของเสียสั่งแก้ไม่ได้', U.mgr, decide(edge, 'fix'), /ไม่รับเคลม/)
    await reject('ไม่พบของเสียสั่งผลิตใหม่ไม่ได้', U.mgr, decide(edge, 'remake'), /ไม่รับเคลม/)
    await pass('ไม่รับเคลมแล้วรอส่งคืน', U.mgr, decide(edge, 'reject', { reason: 'ของปกติ' }))
    const other = await pass('ใบที่ไม่รับไม่กินจำนวนของใบใหม่', U.admin, open(lateJob, { on: day(-1), qty: 10 }))
    await pass('แอดมินส่งของที่ไม่รับเคลมคืน', U.admin, `public.return_claim(${edge}, 'ขนส่ง')`)
    await reject('ส่งคืนแล้วเปลี่ยนใจไม่ได้', U.mgr, decide(edge, 'remake'), /ตัดสินไปแล้ว/)
    await pass('ยกเลิกใบที่กินจำนวนเต็ม', U.admin, `public.cancel_claim(${other}, 'ทดสอบ')`)

    const twoJob = await delivered('SC-CLM-TWO', 5)
    const r1 = await call(U.admin, open(twoJob, { qty: 5 }))
    await call(U.qc, inspect(r1, { got: 5, bad: 5 }))
    await call(U.mgr, decide(r1, 'reject', { reason: 'ลูกค้าซักผิดวิธี' }))
    const r2 = await call(U.admin, open(twoJob, { qty: 4 }))
    await reject('กลับมารับใบเก่าเกินจำนวนที่ส่งไม่ได้', U.mgr, decide(r1, 'fix'), /เหลือเคลมได้ 1 ตัว/)
    ok('ใบที่สองยังเปิดอยู่', (await claim(r2)).status === 'received')

    // เปลี่ยนวันรับปาก และลดจำนวนตัวที่แก้ไม่ได้
    const cutJob = await delivered('SC-CLM-CUT', 5)
    const cc = await call(U.admin, open(cutJob, { qty: 5 }))
    const shift = (id, on, why = 'ลูกค้าขอเลื่อน') => `public.change_claim_date(${id}, ${on}, ${q(why)})`
    const reduce = (id, n, why = 'ผ้าขาดซ่อมไม่ได้') => `public.reduce_claim_job('${id}', ${n}, ${q(why)})`
    await reject('ยังไม่ตัดสินเปลี่ยนวันรับปากไม่ได้', U.mgr, shift(cc, day(9)), /ไม่มีวันรับปาก/)
    await call(U.qc, inspect(cc, { got: 5, bad: 5 }))
    await call(U.mgr, decide(cc, 'fix'))
    const cut = await jobOf(cc)
    for (const k of ['admin', 'qc', 'prod', 'buy', 'sewer']) {
      await reject(`${k} เปลี่ยนวันรับปากไม่ได้`, U[k], shift(cc, day(9)))
      await reject(`${k} ลดจำนวนงานเคลมไม่ได้`, U[k], reduce(cut.id, 4))
    }
    await reject('เปลี่ยนเป็นวันที่ผ่านมาแล้วไม่ได้', U.mgr, shift(cc, day(-1)), /ไม่ก่อนวันนี้/)
    await reject('เปลี่ยนเป็นวันเดิมไม่ได้', U.mgr, shift(cc, day(5)), /เลือกวันใหม่/)
    await reject('เปลี่ยนวันรับปากต้องมีเหตุผล', U.mgr, shift(cc, day(9), ' '), /ใส่เหตุผล/)
    await pass('ผู้บริหารเปลี่ยนวันรับปาก', U.mgr, shift(cc, day(9)))
    ok('กำหนดส่งของงานผลิตเปลี่ยนตาม', (await one(`select c.promised_on = ${day(9)} and j.due_date = ${day(9)} x from public.job_claims c join public.jobs j on j.claim_id = c.id where c.id = $1`, [cc])).x)
    ok('การเปลี่ยนวันอยู่ในประวัติทั้งสองงาน', (await events(cutJob)).includes('claim_date_changed') && (await events(cut.id)).includes('claim_date_changed'))
    await reject('ลดจำนวนของงานปกติไม่ได้', U.mgr, reduce(active, 5), /ไม่ใช่งานเคลม/)
    await reject('ลดเหลือ 0 ไม่ได้', U.mgr, reduce(cut.id, 0), /อย่างน้อย 1/)
    await reject('เพิ่มจำนวนไม่ได้', U.mgr, reduce(cut.id, 6), /น้อยกว่า 5 ตัว/)
    await reject('ลดจำนวนต้องมีเหตุผล', U.mgr, reduce(cut.id, 4, ''), /ใส่เหตุผล/)
    await pass('ลดจำนวนระหว่างอยู่สถานีแก้', U.mgr, reduce(cut.id, 4))
    same('จำนวนส่งแก้ลดตาม', await one('select qty, rework_qty, is_rework from public.jobs where id = $1', [cut.id]), { qty: 4, rework_qty: 4, is_rework: true })
    const toQc = () => db.query("update public.jobs set station_seq = private.last_seq(route_code), station_status = 'doing', station_started_at = now() where id = $1", [cut.id])
    await toQc()
    await call(U.qc, `public.record_qc('${cut.id}', 3)`)
    await reject('ลดต่ำกว่าที่ QC ผ่านแล้วไม่ได้', U.mgr, reduce(cut.id, 2), /QC ผ่านไปแล้ว 3/)
    await call(U.qc, `public.send_rework('${cut.id}', 1, 'ยังห่าง', 'sew')`)
    await reject('ตัวสุดท้ายยังอยู่สถานีแก้ ต้องส่งกลับ QC ก่อน', U.mgr, reduce(cut.id, 3), /ส่งกลับ QC ก่อน/)
    await toQc()
    await reject('QC ผ่านไม่ครบ กดเสร็จไม่ได้', U.qc, `public.finish_station('${cut.id}')`, /ยังกดเสร็จไม่ได้/)
    await pass('ตัวที่แก้ไม่ได้ ลดออกที่ QC', U.mgr, reduce(cut.id, 3))
    same('ไม่เหลือชิ้นส่งแก้', await one('select qty, rework_qty, is_rework from public.jobs where id = $1', [cut.id]), { qty: 3, rework_qty: null, is_rework: false })
    await pass('QC กดเสร็จได้หลังลดจำนวน', U.qc, `public.finish_station('${cut.id}')`)
    await reject('งานเสร็จแล้วลดจำนวนไม่ได้', U.mgr, reduce(cut.id, 2), /เสร็จหรือยกเลิก/)
    ok('ตัวที่ลดออกเคลมใหม่จากงานเดิมได้', (await one('select private.claimed_qty($1) n', [cutJob])).n === 3)
    await pass('รับเคลมใหม่เท่าที่ลดออก', U.admin, open(cutJob, { qty: 2 }))
    await pass('ส่งคืนตัวที่แก้เสร็จ', U.admin, `public.return_claim(${cc})`)
    await reject('ส่งคืนแล้วเปลี่ยนวันรับปากไม่ได้', U.mgr, shift(cc, day(12)), /ไม่มีวันรับปาก/)

    // ไม่ส่งคืน / ของขาดจำนวน
    const b = await delivered('SC-CLM-B', 10)
    const short = await pass('รับเคลมของขาดจำนวน', U.admin, open(b, { qty: 3, symptoms: ['short'], goods: 'none' }))
    await reject('ของขาดจำนวนแก้ของเดิมไม่ได้', U.qc, inspect(short, { got: 0, bad: 3, advice: 'fix' }), /ไม่มีของให้แก้/)
    await reject('ขาดเกินที่แจ้งไม่ได้', U.qc, inspect(short, { got: 0, bad: 4, advice: 'remake' }), /ไม่เกินจำนวนที่แจ้งเคลม/)
    await pass('QC ยืนยันของขาด ต้นเหตุ QC + Packing', U.qc, inspect(short, { got: 3, bad: 3, advice: 'remake', station: 'qc_pack' }))
    ok('ไม่มีของคืน จำนวนที่ได้รับเป็น 0 เสมอ', (await claim(short)).received_qty === 0)
    await reject('ผู้บริหารสั่งแก้ของที่ไม่มีไม่ได้', U.mgr, decide(short, 'fix'), /ไม่มีของให้แก้/)
    await pass('ผลิตเพิ่มส่วนที่ขาด', U.mgr, decide(short, 'remake'))
    const pic = await call(U.admin, open(b, { qty: 2, goods: 'none' }))
    await call(U.qc, inspect(pic, { got: 0, bad: 1, advice: 'not_fault', station: null }))
    await pass('ไม่รับเคลมใบที่ดูจากรูป', U.mgr, decide(pic, 'reject', { reason: 'ใช้งานผิดวิธี' }))
    ok('ไม่มีของต้องส่งคืน ปิดใบทันที', (await claim(pic)).status === 'closed')
    await reject('ใบที่ไม่มีของคืนไม่ต้องยกเลิกการส่งคืน', U.admin, `public.undo_claim_return(${pic}, 'x')`, /ยังไม่ได้บันทึกส่งคืน/)
    await pass('ใบที่ปิดทันทีเปลี่ยนใจได้', U.mgr, decide(pic, 'remake'))

    // งานเดิมก่อนมีกฎเส้นทาง และงานที่เคลมไม่ได้
    const legacy = await delivered('SC-CLM-OLD', 5, 3, 'dtf')
    await db.exec('alter table public.jobs disable trigger user')
    await db.query(`update public.jobs set route_code = 'sew_only', product_type_code = 'tshirt' where id = $1`, [legacy])
    await db.exec('alter table public.jobs enable trigger user')
    const old = await call(U.admin, open(legacy, { qty: 2 }))
    await call(U.qc, inspect(old, { got: 2, bad: 2 }))
    await pass('งานเก่าที่ไม่ตรงกฎเส้นทางปัจจุบันยังผลิตใหม่ได้', U.mgr, decide(old, 'remake'))
    const film = await delivered('SC-CLM-FILM', 5, 3, 'dtf')
    const fc = await call(U.admin, open(film, { qty: 1, symptoms: ['peel'] }))
    await call(U.qc, inspect(fc, { got: 1, bad: 1, station: 'dtf_press' }))
    await call(U.mgr, decide(fc, 'fix', { station: 'dtf_press' }))
    await db.query('update public.jobs set queue_seq = -1422 where id = $1', [(await jobOf(fc)).id])
    await pass('งานแก้ที่รีดฟิล์มเริ่มได้ ไม่ติดรอฟิล์ม', U.printer, `public.start_station('${(await jobOf(fc)).id}')`)
    const own = await delivered('SC-CLM-OWN', 5)
    await db.query(`alter table public.jobs disable trigger user`)
    await db.query(`update public.jobs set route_code = 'dtf_only', product_type_code = 'service', spec = '{"h":{"doc_no":"SC-CLM-OWN"},"product":"svc_dtf","p":{"svc_dtf":{"film_source":"ลูกค้าส่งฟิล์มมาเอง"}}}'::jsonb where id = $1`, [own])
    await db.query(`alter table public.jobs enable trigger user`)
    const oc = await call(U.admin, open(own, { qty: 2 }))
    await call(U.qc, inspect(oc, { got: 2, bad: 2, advice: 'remake', station: 'dtf_press' }))
    await call(U.mgr, decide(oc, 'remake'))
    ok('ลูกค้าส่งฟิล์มมาเอง ผลิตใหม่ไม่ต้องสั่งฟิล์ม', !!(await jobOf(oc)).dtf_film_received_at)
    const dev = await delivered('SC-CLM-DEV')
    await db.query('update public.jobs set needs_sample = true, develop = true where id = $1', [dev])
    await reject('งาน Develop รับเคลมไม่ได้', U.admin, open(dev), /R&D รับเคลมไม่ได้/)

    // เลข -C
    for (const no of ['SC-X-C1', 'sc-x-c12', 'SC-X-C2-3', 'SC-X-C1 ']) await reject(`พิมพ์รับงานเลข "${no}" เองไม่ได้`, U.admin,
      `public.receive_job('${no}', 'ล', 'ง', 'tshirt', 1, 'ตัว', current_date + 7, 'normal', null, 0, 0, '{}'::jsonb, false)`, /ใช้กับงานเคลมเท่านั้น/)
    await reject('บันทึกร่างใบยืนยันเลข -C ไม่ได้', U.admin, `public.save_confirmation_draft('{"h":{"doc_no":"SC-X-C1"},"p":{}}'::jsonb)`, /ใช้กับงานเคลมเท่านั้น/)
    ok('เลขปกติที่มี C ยังใช้ได้', (await one(`select bool_or(private.is_claim_no(x)) r from unnest(array['SC691138', 'SC-C', 'ABC1', 'SC-CLM-A', 'SC-0002']) x`)).r === false)

    // สิทธิ์อ่าน
    const visible = async uid => (await as(uid, 'select id from public.job_claims order by id')).map(r => r.id)
    const all = (await db.query('select id from public.job_claims order by id')).rows.map(r => r.id)
    for (const k of ['owner', 'admin', 'mgr', 'qc', 'prod', 'sup', 'packer']) same(`${k} เห็นทุกใบเคลม`, await visible(U[k]), all)
    for (const k of ['buy', 'idle']) same(`${k} ไม่เห็นใบเคลม`, await visible(U[k]), [])
    same('พนักงานสถานีเห็นเฉพาะงานที่ผ่านสถานีตัวเอง', await visible(U.printer), [fc, oc])
    same('รูปเคลมตามสิทธิ์ใบเคลม', [(await as(U.printer, 'select distinct claim_id from public.job_claim_photos')).map(r => r.claim_id), (await as(U.buy, 'select id from public.job_claim_photos')).length], [[fc, oc], 0])
    const canOpen = async (k, p) => call(U[k], `public.file_read_allowed('mockups', array['${p}'])`)
    same('เปิดรูปเคลมได้เฉพาะคนที่เห็นใบ', [(await canOpen('sewer', photo(1))).length, (await canOpen('buy', photo(1))).length], [1, 0])
    same('จัดซื้อเห็นงานแต่ไม่เห็นข้อมูลเคลม', (await as(U.buy, `select claim from public.job_live where id = '${fix.id}'`))[0], { claim: null })
    for (const sql of ["update public.job_claims set status = 'closed'", 'delete from public.job_claim_photos', "insert into public.job_claim_photos (claim_id, kind, path) values (1, 'qc', 'x')"]) {
      let blocked = false
      try { blocked = !(await as(U.owner, sql + ' returning id')).length } catch { blocked = true }
      ok(`เขียนตรงไม่ได้: ${sql.slice(0, 34)}`, blocked)
    }
    const upload = k => `public.file_upload_allowed('mockups', 'claim-photos/new1.jpg', 100, 'image/jpeg')`
    for (const k of ['admin', 'qc', 'packer', 'owner']) await pass(`${k} อัปโหลดรูปเคลมได้`, U[k], upload(k))
    for (const k of ['mgr', 'prod', 'buy', 'sewer', 'idle']) await reject(`${k} อัปโหลดรูปเคลมไม่ได้`, U[k], upload(k))
    ok('ประวัติไม่มีจำนวนเงิน', (await one(`select count(*)::int n from public.events where type like 'claim%' and payload::text ~ 'amount|price|cost'`)).n === 0)
    ok('แจ้งเตือนไม่มีข้อผิดพลาด', (await one(`select count(*)::int n from public.inbox_errors where source like 'claim%'`)).n === 0)
    ok('คนไม่ล็อกอินเรียกฟังก์ชันเคลมไม่ได้', (await one(`select bool_or(has_function_privilege('anon', p.oid, 'execute')) x from pg_proc p
      where p.pronamespace = 'public'::regnamespace and p.proname like '%claim%'`)).x === false)
    ok('ผู้ใช้เรียกตัวช่วยภายในไม่ได้', (await one(`select string_agg(p.proname, ',') x from pg_proc p where p.pronamespace = 'private'::regnamespace
      and p.proname in ('claimed_qty', 'next_claim_no', 'claim_lock', 'claim_save_photos', 'claim_notify', 'claim_job_closed', 'claim_text') and has_function_privilege('authenticated', p.oid, 'execute')`)).x === null)
    same('ต้นทุนของเคลมอยู่คนละใบกับงานเดิม', await (async () => {
      await call(U.admin, `public.add_job_expense('${fix.id}', 'shipping', 50, ${day(0)})`)
      const cost = async id => (await call(U.mgr, `public.job_costs(p_job => '${id}')`))[0].lines.filter(l => l.amount).length
      return [await cost(fix.id), await cost(a)]
    })(), [1, 0])

    {
      const report = (uid = U.mgr, from = day(-60), to = day(0)) => call(uid, `public.claim_report(${from}, ${to})`)
      for (const k of ['owner', 'mgr']) await pass(`${k} ดูรายงานงานเคลมได้`, U[k], `public.claim_report(${day(-1)}, ${day(0)})`)
      for (const k of ['admin', 'qc', 'prod', 'sup', 'buy', 'packer', 'idle']) await reject(`${k} ดูรายงานงานเคลมไม่ได้`, U[k], `public.claim_report(${day(-1)}, ${day(0)})`)
      await reject('รายงานงานเคลมต้องมีช่วงวันที่', U.mgr, 'public.claim_report(null, null)', /เลือกช่วงวันที่/)
      await reject('รายงานงานเคลมวันที่สลับ', U.mgr, `public.claim_report(${day(0)}, ${day(-1)})`, /ไม่ก่อนวันเริ่ม/)
      await reject('รายงานงานเคลมเกิน 1 ปี', U.mgr, `public.claim_report(${day(-400)}, ${day(0)})`, /ไม่เกิน 1 ปี/)
      const full = await report()
      same('รายงานมีทุกใบที่แจ้งในช่วง', full.claims.map(c => c.id).sort((x, y) => x - y),
        (await db.query(`select id from public.job_claims where reported_on between ${day(-60)} and ${day(0)} order by id`)).rows.map(r => Number(r.id)))
      const fixJob = full.claims.flatMap(c => c.jobs).find(j => j.id === fix.id)
      same('รายงานมีค่าใช้จ่ายของงานเคลม', fixJob.lines.filter(l => l.amount).map(l => [l.category, Number(l.amount)]), [['shipping', 50]])
      const inDay = async () => (await report()).delivered.reduce((s, d) => [s[0] + d.qty, s[1] + d.claimed], [0, 0])
      const before = await inDay()
      const sent = await delivered('SC-CLM-RPT', 20, 4)
      same('งานที่ส่งแล้วเพิ่มยอดส่ง', await inDay(), [before[0] + 20, before[1]])
      const rc = Number(await call(U.admin, open(sent, { qty: 5 })))
      same('ใบที่ยังไม่ตัดสินนับตามที่แจ้ง', await inDay(), [before[0] + 20, before[1] + 5])
      await call(U.qc, inspect(rc, { got: 5, bad: 3 }))
      await call(U.mgr, decide(rc, 'fix'))
      same('ตัดสินแล้วนับเฉพาะตัวที่แก้ · งานเคลมไม่เพิ่มยอดส่ง', await inDay(), [before[0] + 20, before[1] + 3])
      const redo = await one('select id from public.jobs where claim_id = $1', [rc])
      await db.query("update public.jobs set phase = 'done', station_seq = null, station_status = null, finished_at = now() where id = $1", [redo.id])
      await call(U.admin, `public.return_claim(${rc})`)
      const again = Number(await call(U.admin, open(redo.id, { qty: 1 })))
      same('ส่งคืนแล้วเคลมซ้ำ ไม่นับเป็นของส่งใหม่และไม่นับชิ้นเดิมสองครั้ง', await inDay(), [before[0] + 20, before[1] + 3])
      const rows = (await report()).claims
      same('ใบเคลมซ้ำอยู่ในรายงานพร้อมชื่อลูกค้า', [rows.find(c => c.id === again)?.jobs, rows.find(c => c.id === again)?.customer], [[], 'ลูกค้าทดสอบเคลม'])
      same('นอกช่วงไม่แสดง', (await report(U.mgr, day(-60), day(-50))).claims.filter(c => c.id === rc || c.id === again), [])
      const filmGap = async (no, decision) => {
        const src = await delivered(no, 5, 1, 'dtf')
        await db.query("update public.jobs set dtf_film_ordered_at = now(), dtf_film_received_at = now() where id = $1", [src])
        const id = Number(await call(U.admin, open(src, { qty: 2 })))
        await call(U.qc, inspect(id, { got: 2, bad: 2, advice: decision }))
        await call(U.mgr, decide(id, decision))
        const [job] = (await db.query('select id from public.jobs where claim_id = $1', [id])).rows
        await db.query("update public.jobs set dtf_film_received_at = now() where id = $1", [job.id])
        return (await call(U.mgr, `public.job_cost_gaps('${job.id}')`)).filter(l => l.source === 'film').length
      }
      same('แก้ของเดิมไม่ถามราคาฟิล์ม · ผลิตใหม่ยังถาม', [await filmGap('SC-CLM-FG1', 'fix'), await filmGap('SC-CLM-FG2', 'remake')], [0, 1])
      ok('คนไม่ล็อกอินดูรายงานงานเคลมไม่ได้', (await one(`select has_function_privilege('anon', 'public.claim_report(date, date)', 'execute') x`)).x === false)
    }
  } finally {
    await db.exec('rollback')
  }
}
