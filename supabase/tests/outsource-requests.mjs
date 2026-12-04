// ฝ่ายผลิตขอส่งออก → ผู้บริหารอนุมัติ (งานออกจริง) / ไม่อนุมัติ (ต้องมีเหตุผล) · ฝ่ายผลิตยกเลิกคำขอได้ · แอดมินส่งเองได้ทันที
import { readFileSync } from 'node:fs'

export async function outsourceRequestTests({ db, ok }) {
  const file = '20261231110000_outsource_requests.sql'
  try { await db.exec(readFileSync(new URL(`../migrations/${file}`, import.meta.url), 'utf8')); ok(`รันซ้ำบนฐานที่ลงแล้วได้: ${file}`, true) }
  catch (e) { ok(`รันซ้ำบนฐานที่ลงแล้วได้: ${file}`, false, e.message.split('\n')[0]) }
  const U = {
    admin: '00000000-0000-0000-0000-00000000fa01', prod: '00000000-0000-0000-0000-00000000fa02',
    manager: '00000000-0000-0000-0000-00000000fa03', staff: '00000000-0000-0000-0000-00000000fa04',
    qc: '00000000-0000-0000-0000-00000000fa05',
  }
  let sp = 0
  const asUser = async (uid, sql) => {
    const name = 'osr' + (++sp)
    await db.exec(`savepoint ${name}; set role authenticated; select set_config('request.jwt.claim.sub', '${uid}', true)`)
    try {
      const r = await db.query(`select ${sql} as v`)
      await db.exec(`reset role; release savepoint ${name}`)
      return r.rows[0]?.v
    } catch (e) {
      await db.exec(`rollback to savepoint ${name}; reset role`)
      throw e
    }
  }
  const pass = async (name, uid, sql) => { try { const v = await asUser(uid, sql); ok(name, true); return v } catch (e) { ok(name, false, e.message.split('\n')[0]); return null } }
  const reject = async (name, uid, sql, re) => {
    try { await asUser(uid, sql); ok(name, false, 'ควรถูกปฏิเสธแต่ผ่าน') } catch (e) { ok(name, re.test(e.message), e.message.split('\n')[0]) }
  }
  const one = async (sql, args = []) => (await db.query(sql, args)).rows[0]
  const receive = no => asUser(U.admin, `public.receive_job(p_confirmation_no => '${no}', p_customer_name => 'ลูกค้าขอส่งออก', p_job_name => 'เสื้อทีม',
    p_product_type_code => 'tshirt', p_qty => 100, p_unit => 'ตัว', p_due_date => current_date + 30, p_route_code => 'plain',
    p_confirmation_pdf_path => null, p_spare_qty => 0, p_confirmation_rev => 0, p_spec => '{}'::jsonb, p_needs_sample => false)::text`)
  const plan = `now() + interval '1 hour', 2, now() + interval '3 days'`
  const ask = (id, vendor, last = 'cut', extra = '') => `public.request_send_out('${id}', ${vendor}, '${last}', ${plan}, 'รถบริษัทไปส่ง'${extra})`
  const job = id => one('select phase, station_status, current_station from public.job_live where id = $1', [id])
  const req = id => one('select * from public.outsource_requests where id = $1', [id])
  const events = async (id, type) => (await db.query('select payload, by from public.events where job_id = $1 and type = $2 order by id', [id, type])).rows
  const inbox = async (kind, id) => (await db.query('select title, body, audience from public.inbox_messages where kind = $1 and job_id = $2 order by id', [kind, id])).rows

  await db.exec('begin')
  try {
    await db.exec(`
      insert into auth.users values ('${U.admin}','osr1@test'),('${U.prod}','osr2@test'),('${U.manager}','osr3@test'),('${U.staff}','osr4@test'),('${U.qc}','osr5@test');
      insert into public.profiles (user_id, name, role, active) values
        ('${U.admin}','แอดมิน ขอส่งออก','admin',true),('${U.prod}','ฝ่ายผลิต ขอส่งออก','production',true),
        ('${U.manager}','ผู้บริหาร ขอส่งออก','manager',true),('${U.staff}','พนักงาน ขอส่งออก','staff',true),('${U.qc}','QC ขอส่งออก','qc',true);
      insert into public.staff_stations (user_id, station_code) values ('${U.staff}','cut');
      update public.production_settings set materials_check = false;`)
    const vendor = (await one(`insert into public.vendors (name, stations) values ('บริษัทรับตัดทดสอบคำขอ', '{cut}') returning id`)).id
    ok('คนไม่ล็อกอินเรียกขอส่งออกไม่ได้', (await one(`select has_function_privilege('anon', 'public.request_send_out(uuid, bigint, text, timestamptz, numeric, timestamptz, text, uuid)', 'execute') v`)).v === false)
    ok('client เขียนตารางคำขอตรงไม่ได้', (await one(`select has_table_privilege('authenticated', 'public.outsource_requests', 'insert') v`)).v === false)

    const a = await receive('SC-OSR-A')
    await reject('พนักงานสถานีขอส่งออกไม่ได้', U.staff, ask(a, vendor), /บทบาทของคุณ/)
    await reject('QC ขอส่งออกไม่ได้', U.qc, ask(a, vendor), /บทบาทของคุณ/)
    await reject('ผู้บริหารขอส่งออกเองไม่ได้ (เป็นคนอนุมัติ)', U.manager, ask(a, vendor), /บทบาทของคุณ/)
    await reject('ขอส่งออกสถานีที่ทำในโรงงานเท่านั้นไม่ได้ (กติกาเดียวกับแอดมิน)', U.prod, ask(a, vendor, 'qc_pack'), /ทำที่โรงงานเท่านั้น/)
    await reject('ขอส่งออกกับบริษัทที่ไม่มีไม่ได้', U.prod, ask(a, 999999), /ไม่พบบริษัทนี้/)
    ok('คำขอที่ถูกปฏิเสธไม่ค้างในตาราง ไม่ลงประวัติ', Number((await one('select count(*) n from public.outsource_requests where job_id = $1', [a])).n) === 0
      && (await events(a, 'outsource_requested')).length === 0)

    const r1 = await pass('ฝ่ายผลิตขอส่งออกได้', U.prod, ask(a, vendor))
    let s = await job(a)
    ok('ขอแล้วงานยังรออยู่ที่สถานี ไม่ออกไปไหน', s.station_status === 'queued' && s.current_station === 'cut', JSON.stringify(s))
    ok('ไม่มีรอบส่งออกเกิดขึ้นตอนขอ', Number((await one('select count(*) n from public.outsource_runs where job_id = $1', [a])).n) === 0)
    let r = await req(r1)
    ok('คำขอเก็บ สถานี บริษัท กำหนด หมายเหตุ คนขอ', r?.status === 'pending' && r.station_code === 'cut' && r.stations.join() === 'cut'
      && Number(r.vendor_id) === Number(vendor) && Number(r.lead_days) === 2 && r.note === 'รถบริษัทไปส่ง' && r.requested_by === U.prod, JSON.stringify(r))
    const [ev] = await events(a, 'outsource_requested')
    ok('ประวัติ: ขอส่งออก (บริษัท สถานี คนขอ)', ev?.payload.request === Number(r1) && ev.payload.vendor === 'บริษัทรับตัดทดสอบคำขอ' && ev.by === U.prod, JSON.stringify(ev))
    const [msg] = await inbox('outsource_request', a)
    ok('กล่องจดหมายผู้บริหาร: ขอส่งออกรออนุมัติ', msg?.audience.join() === 'manager' && /ขอส่งออก SC-OSR-A/.test(msg.title) && /ฝ่ายผลิต ขอส่งออก/.test(msg.body), JSON.stringify(msg))
    await reject('ขอซ้ำระหว่างรออนุมัติไม่ได้', U.prod, ask(a, vendor), /รอผู้บริหารอนุมัติอยู่แล้ว/)

    await reject('แอดมินอนุมัติไม่ได้ (ผู้บริหารเป็นคนอนุมัติ)', U.admin, `public.approve_send_out(${r1})`, /บทบาทของคุณ/)
    await reject('ฝ่ายผลิตอนุมัติคำขอตัวเองไม่ได้', U.prod, `public.approve_send_out(${r1})`, /บทบาทของคุณ/)
    const run = await pass('ผู้บริหารอนุมัติได้', U.manager, `public.approve_send_out(${r1})`)
    s = await job(a)
    ok('อนุมัติแล้วงานออกไปบริษัทภายนอกจริง', s.station_status === 'out', JSON.stringify(s))
    r = await req(r1)
    ok('คำขอ: อนุมัติ คนอนุมัติ และผูกรอบส่งออก', r.status === 'approved' && r.decided_by === U.manager && Number(r.run_id) === Number(run), JSON.stringify(r))
    const [sent] = await events(a, 'outsource_sent')
    ok('ประวัติส่งออกบอกว่ามาจากคำขอ ใครขอ ใครอนุมัติ', sent?.payload.request === Number(r1) && sent.payload.requested_by === U.prod && sent.by === U.manager, JSON.stringify(sent))
    const [done] = await inbox('outsource_decided', a)
    ok('กล่องจดหมาย: แจ้งฝ่ายผลิตและแอดมินว่าอนุมัติแล้ว', done?.audience.sort().join() === 'admin,production' && /อนุมัติส่งออก/.test(done.title), JSON.stringify(done))
    await reject('อนุมัติซ้ำไม่ได้', U.manager, `public.approve_send_out(${r1})`, /อนุมัติไปแล้ว/)

    const b = await receive('SC-OSR-B')
    const r2 = await pass('ขอส่งออกงานที่สอง', U.prod, ask(b, vendor))
    await reject('ไม่อนุมัติต้องมีเหตุผล', U.manager, `public.reject_send_out(${r2}, '  ')`, /ใส่เหตุผลที่ไม่อนุมัติ/)
    await pass('ผู้บริหารไม่อนุมัติพร้อมเหตุผล', U.manager, `public.reject_send_out(${r2}, 'ตัดในโรงงานทัน ไม่ต้องส่ง')`)
    s = await job(b)
    ok('ไม่อนุมัติ = งานยังรอที่สถานีเดิม', s.station_status === 'queued' && s.current_station === 'cut', JSON.stringify(s))
    r = await req(r2)
    ok('คำขอเก็บเหตุผลที่ไม่อนุมัติ', r.status === 'rejected' && r.reason === 'ตัดในโรงงานทัน ไม่ต้องส่ง' && r.decided_by === U.manager, JSON.stringify(r))
    const [no] = await inbox('outsource_decided', b)
    ok('กล่องจดหมายฝ่ายผลิต: ไม่อนุมัติ + เหตุผล', no?.audience.join() === 'production' && /ตัดในโรงงานทัน/.test(no.body), JSON.stringify(no))
    ok('ประวัติ: ไม่อนุมัติส่งออก', (await events(b, 'outsource_request_rejected'))[0]?.payload.reason === 'ตัดในโรงงานทัน ไม่ต้องส่ง')
    await reject('อนุมัติคำขอที่ไม่อนุมัติไปแล้วไม่ได้', U.manager, `public.approve_send_out(${r2})`, /ไม่อนุมัติไปแล้ว/)

    const r3 = await pass('ไม่อนุมัติแล้วขอใหม่ได้', U.prod, ask(b, vendor))
    await reject('ผู้บริหารยกเลิกคำขอแทนฝ่ายผลิตไม่ได้ (ใช้ไม่อนุมัติ)', U.manager, `public.cancel_send_out_request(${r3})`, /บทบาทของคุณ/)
    await pass('ฝ่ายผลิตยกเลิกคำขอได้', U.prod, `public.cancel_send_out_request(${r3})`)
    ok('ยกเลิกแล้ว: สถานะยกเลิก ประวัติยกเลิกคำขอ', (await req(r3)).status === 'cancelled' && (await events(b, 'outsource_request_cancelled')).length === 1)

    const r4 = await pass('ขออีกครั้งหลังยกเลิก', U.prod, ask(b, vendor))
    await asUser(U.prod, `public.start_in_queue('${b}', 'ลองเริ่มก่อน')`).catch(() => asUser(U.prod, `public.start_station('${b}')`))
    ok('ระหว่างรออนุมัติ สถานียังกดเริ่มงานได้', (await job(b)).station_status === 'doing')
    await reject('งานเริ่มที่สถานีแล้ว อนุมัติไม่ได้ (บอกเหตุผล)', U.manager, `public.approve_send_out(${r4})`, /ยังไม่เริ่มสถานีนี้/)
    ok('อนุมัติไม่สำเร็จ คำขอยังรอให้ผู้บริหารกดไม่อนุมัติ', (await req(r4)).status === 'pending')
    await pass('ผู้บริหารไม่อนุมัติคำขอที่ใช้ไม่ได้แล้ว', U.manager, `public.reject_send_out(${r4}, 'งานเริ่มตัดในโรงงานแล้ว')`)

    const c = await receive('SC-OSR-C')
    const r5 = await pass('ขอส่งออกงานที่สาม', U.prod, ask(c, vendor))
    await pass('แอดมินส่งออกเองได้ทันทีระหว่างคำขอรอ', U.admin, `public.send_out('${c}', ${vendor}, 'cut', ${plan})`)
    r = await req(r5)
    ok('แอดมินส่งเองแล้ว คำขอค้างถูกปิด (ไม่ต้องอนุมัติ)', r.status === 'cancelled' && /แอดมินส่งออกงานนี้แล้ว/.test(r.reason), JSON.stringify(r))
    await reject('อนุมัติคำขอที่ถูกปิดแล้วไม่ได้', U.manager, `public.approve_send_out(${r5})`, /ถูกยกเลิกไปแล้ว/)

    const d = await receive('SC-OSR-D')
    const key = '11111111-2222-3333-4444-55555555fa01'
    const first = await pass('ขอส่งออก (มีรหัสคำขอ)', U.prod, ask(d, vendor, 'cut', `, '${key}'`))
    const again = await pass('ส่งซ้ำรหัสเดิม (เน็ตช้า) ไม่ error', U.prod, ask(d, vendor, 'cut', `, '${key}'`))
    ok('กดซ้ำได้คำขอเดิม ไม่เกิดคำขอใหม่', Number(first) === Number(again)
      && Number((await one('select count(*) n from public.outsource_requests where job_id = $1', [d])).n) === 1)
    await reject('คำขอที่ไม่มีอยู่ อนุมัติไม่ได้', U.manager, 'public.approve_send_out(0)', /ไม่พบคำขอส่งออกนี้/)
  } finally {
    await db.exec('rollback')
  }
}
