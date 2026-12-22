// คำขอส่งออกปิดตามงาน · รายการที่ผูกสต็อกแต่ยังไม่ได้ตัดลบได้
import { readFileSync } from 'node:fs'

export async function leftoverTests({ db, ok }) {
  const file = '20261231500000_stuck_requests_materials.sql'
  try { await db.exec(readFileSync(new URL(`../migrations/${file}`, import.meta.url), 'utf8')); ok(`รันซ้ำบนฐานที่ลงแล้วได้: ${file}`, true) }
  catch (e) { ok(`รันซ้ำบนฐานที่ลงแล้วได้: ${file}`, false, e.message.split('\n')[0]) }
  const id = n => `00000000-0000-0000-0000-00000000c10${n}`
  const U = { admin: id(1), mgr: id(2), prod: id(3) }
  const one = async (sql, args = []) => (await db.query(sql, args)).rows[0]
  let sp = 0
  const as = async (uid, sql, args = []) => {
    const name = 'lfx' + (++sp)
    await db.exec(`savepoint ${name}; set role authenticated; select set_config('request.jwt.claim.sub', '${uid}', true)`)
    try {
      const r = await db.query(sql, args)
      await db.exec(`reset role; release savepoint ${name}`)
      return r.rows
    } catch (e) {
      await db.exec(`rollback to savepoint ${name}; reset role`)
      throw e
    }
  }
  const call = async (uid, sql) => (await as(uid, `select ${sql} as r`))[0]?.r
  const reject = async (name, uid, sql, re) => {
    try { await call(uid, sql); ok(name, false, 'ควรถูกปฏิเสธแต่ผ่าน') } catch (e) { ok(name, re.test(e.message), e.message.split('\n')[0]) }
  }
  const receive = async no => call(U.admin, `public.receive_job(p_confirmation_no => '${no}', p_customer_name => 'ลูกค้างานค้าง', p_job_name => 'เสื้อทีม',
      p_product_type_code => 'tshirt', p_qty => 100, p_unit => 'ตัว', p_due_date => current_date + 30, p_route_code => 'normal',
      p_confirmation_pdf_path => null, p_spare_qty => 0, p_confirmation_rev => 0, p_spec => '{}'::jsonb, p_needs_sample => false)::text`)
  const plan = `now() + interval '1 hour', 3, now() + interval '4 days'`
  const request = async job => one('select status, reason, decided_by from public.outsource_requests where job_id = $1 order by id desc limit 1', [job])

  await db.exec('begin')
  try {
    const roles = { admin: 'admin', mgr: 'manager', prod: 'production' }
    for (const [k, uid] of Object.entries(U)) {
      await db.query('insert into auth.users values ($1, $2)', [uid, `lfx-${k}@test`])
      await db.query('insert into public.profiles (user_id, name, role, active) values ($1, $2, $3, true)', [uid, `งานค้าง ${k}`, roles[k]])
    }
    const vendor = await call(U.admin, `public.add_vendor('บ.งานค้าง', array['cut','print','press','sew'])`)

    const a = await receive('SC-LFX-A')
    const b = await receive('SC-LFX-B')
    const c = await receive('SC-LFX-C')
    const reqA = await call(U.prod, `public.request_send_out('${a}', 'cut', ${plan})`)
    await call(U.prod, `public.request_send_out('${b}', 'cut', ${plan})`)
    await call(U.prod, `public.request_send_out('${c}', 'cut', ${plan})`)
    await call(U.mgr, `public.cancel_job('${a}', 'ลูกค้ายกเลิก')`)
    const gone = await request(a)
    ok('ยกเลิกงาน คำขอส่งออกที่รออนุมัติปิดตาม พร้อมเหตุผลและผู้ทำ', gone.status === 'cancelled' && /งานถูกยกเลิก/.test(gone.reason) && gone.decided_by === U.mgr, JSON.stringify(gone))
    ok('คำขอของงานอื่นยังรออนุมัติ', (await request(b)).status === 'pending')
    await reject('อนุมัติคำขอของงานที่ยกเลิกแล้วไม่ได้', U.mgr, `public.approve_send_out(${reqA}, ${vendor})`, /ถูกยกเลิกไปแล้ว/)
    await db.query(`update public.jobs set phase = 'production', station_seq = 1, station_status = 'queued' where id = $1`, [b])
    ok('งานเดินต่อโดยยังไม่จบ คำขอยังอยู่', (await request(b)).status === 'pending')
    await db.query(`update public.jobs set phase = 'done', station_seq = null, station_status = null where id = $1`, [b])
    ok('งานเสร็จแล้ว คำขอปิดตาม', /งานเสร็จแล้ว/.test((await request(b)).reason ?? ''))
    await call(U.mgr, `public.reject_send_out((select id from public.outsource_requests where job_id = '${c}'), 'ทำเองทัน')`)
    await call(U.mgr, `public.cancel_job('${c}', 'ลูกค้ายกเลิก')`)
    ok('คำขอที่ตัดสินไปแล้วไม่ถูกแก้', (await request(c)).status === 'rejected')

    const item = async (name, onHand) => (await one(`insert into public.stock_items (kind, name, on_hand) values ('fabric', $1, $2) returning id`, [name, onHand])).id
    const cloth = await item('ผ้างานค้าง', 500)
    const lining = await item('ผ้าซับงานค้าง', 500)
    const names = async job => (await db.query('select name from public.job_materials where job_id = $1 and key is null order by id', [job])).rows.map(r => r.name)
    const link = (job, name, it) => db.query(`insert into public.job_materials (job_id, name, dept, checked_at, checked_by, stock_item_id, stock_qty) values ($1, $2, 'admin', now(), $3, $4, 60)`, [job, name, U.admin, it])
    const drop = (uid, job, left) => call(uid, `public.set_job_materials('${job}', array[${left.map(n => `'${n}'`).join(',')}]::text[])`)

    const m = await receive('SC-LFX-M')
    await link(m, 'ผ้า 60 หลา', cloth)
    await link(m, 'ผ้าซับ 60 หลา', lining)
    await call(U.admin, `public.send_out('${m}', ${vendor}, 'cut', ${plan})`)
    ok('ส่งออกจากรอผลิตไม่ตัดสต็อก', (await one('select count(*)::int n from public.stock_moves where job_id = $1', [m])).n === 0)
    await drop(U.admin, m, ['ผ้าซับ 60 หลา'])
    ok('รายการที่ผูกสต็อกแต่ยังไม่ได้ตัด ลบได้', JSON.stringify(await names(m)) === '["ผ้าซับ 60 หลา"]')
    ok('ลบแล้วยอดสต็อกไม่เปลี่ยน', Number((await one('select on_hand from public.stock_items where id = $1', [cloth])).on_hand) === 500)
    const issue = await call(U.prod, `public.issue_stock(p_item => ${lining}, p_qty => 60, p_job => '${m}')`)
    await reject('รายการที่ตัดสต็อกไปแล้วยังลบไม่ได้ และบอกชื่อ', U.admin, `public.set_job_materials('${m}', array[]::text[])`, /"ผ้าซับ 60 หลา" ตัดสต็อกไปแล้ว ลบไม่ได้/)

    await db.query(`insert into public.events (job_id, type, payload) values ($1, 'job_split_from', '{"parent":"SC-LFX-M"}')`, [b])
    ok('ส่วนที่แบ่งนับของที่งานเดิมตัดไปแล้วด้วย', Number((await one('select private.stock_out_for($1, $2) n', [b, lining])).n) === 60)
    await call(U.prod, `public.return_stock(${issue}, 60)`)
    await drop(U.admin, m, [])
    ok('คืนเข้าสต็อกครบแล้ว ลบรายการได้', (await names(m)).length === 0)
  } catch (e) {
    ok('ชุดทดสอบงานค้างทำงานจนจบ', false, e.message.split('\n')[0])
  } finally {
    await db.exec('rollback; reset role')
  }
}
