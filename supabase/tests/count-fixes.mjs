// จำนวนที่บริษัทภายนอกตามใบแก้ · งานที่แบ่งใช้ม็อคอัพกำกับสเปกของงานที่แบ่งมา
import { readFileSync } from 'node:fs'

export async function countFixTests({ db, ok }) {
  const file = '20261231490000_out_qty_split_mockup.sql'
  try { await db.exec(readFileSync(new URL(`../migrations/${file}`, import.meta.url), 'utf8')); ok(`รันซ้ำบนฐานที่ลงแล้วได้: ${file}`, true) }
  catch (e) { ok(`รันซ้ำบนฐานที่ลงแล้วได้: ${file}`, false, e.message.split('\n')[0]) }
  const id = n => `00000000-0000-0000-0000-00000000bf0${n}`
  const U = { admin: id(1), mgr: id(2), qc: id(3), sup: id(4), print: id(5), emb: id(6) }
  const one = async (sql, args = []) => (await db.query(sql, args)).rows[0]
  let sp = 0
  const as = async (uid, sql, args = []) => {
    const name = 'cfx' + (++sp)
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
  const spec = no => `'${JSON.stringify({ h: { doc_no: no, sample: 'ไม่ขึ้นตัวอย่าง' }, p: {}, product: 'tshirt' })}'::jsonb`
  const receive = async no => {
    const job = await call(U.admin, `public.receive_job(p_confirmation_no => '${no}', p_customer_name => 'ลูกค้านับจำนวน', p_job_name => 'เสื้อทีม',
      p_product_type_code => 'tshirt', p_qty => 100, p_unit => 'ตัว', p_due_date => current_date + 30, p_route_code => 'normal',
      p_confirmation_pdf_path => null, p_spare_qty => 0, p_confirmation_rev => 0, p_spec => ${spec(no)}, p_needs_sample => false)::text`)
    await db.query(`update public.jobs set phase = 'production', station_seq = 1, station_status = 'queued' where id = $1`, [job])
    return job
  }
  const revise = (job, no, qty, rev = 1) => call(U.admin, `public.revise_job_spec('${job}', ${spec(no)}, ${rev}, 'ลูกค้านับจำนวน', 'เสื้อทีม', ${qty}, 0, current_date + 30, false)`)
  const plan = `now() + interval '1 hour', 3, now() + interval '4 days'`
  const runs = async job => (await db.query('select qty, closed_at is null as open from public.outsource_runs where job_id = $1 order by id', [job])).rows
  const sheetsOf = async (uid, job) => as(uid, 'select id, rev, from_job, from_no from public.job_spec_sheets where job_id = $1', [job])

  await db.exec('begin')
  try {
    const roles = { admin: 'admin', mgr: 'manager', qc: 'qc', sup: 'supervisor', print: 'staff', emb: 'staff' }
    for (const [k, uid] of Object.entries(U)) {
      await db.query('insert into auth.users values ($1, $2)', [uid, `cfx-${k}@test`])
      await db.query('insert into public.profiles (user_id, name, role, active) values ($1, $2, $3, true)', [uid, `นับจำนวน ${k}`, roles[k]])
    }
    await db.exec(`insert into public.staff_stations (user_id, station_code) values ('${U.print}', 'print'), ('${U.emb}', 'emb')`)
    const vendorA = await call(U.admin, `public.add_vendor('บ.นับ A', array['print','press','cut'])`)
    const vendorB = await call(U.admin, `public.add_vendor('บ.นับ B', array['press','cut','sew'])`)

    const x = await receive('SC-CFX-A')
    const run = await call(U.admin, `public.send_out('${x}', ${vendorA}, 'print', ${plan})`)
    await revise(x, 'SC-CFX-A', 80)
    ok('ลดจำนวนในใบแก้ตอนงานอยู่ข้างนอก รอบส่งออกเปลี่ยนตาม', (await runs(x))[0].qty === 80)
    const ev = (await one(`select payload from public.events where job_id = $1 and type = 'outsource_qty'`, [x]))?.payload
    ok('บันทึกประวัติพร้อมชื่อบริษัทและจำนวนเดิม', ev?.vendor === 'บ.นับ A' && ev?.from === 100 && ev?.to === 80, JSON.stringify(ev))
    await call(U.admin, `public.forward_out(${run}, ${vendorB}, 'cut', ${plan})`)
    ok('ส่งต่อบริษัทถัดไปใช้จำนวนใหม่', JSON.stringify((await runs(x)).map(r => r.qty)) === '[80,80]')
    await revise(x, 'SC-CFX-A', 90, 2)
    ok('รอบที่ปิดแล้วไม่เปลี่ยน เปลี่ยนเฉพาะรอบที่เปิดอยู่', JSON.stringify((await runs(x)).map(r => r.qty)) === '[80,90]')
    const count = async () => (await one(`select count(*)::int n from public.events where job_id = $1 and type = 'outsource_qty'`, [x])).n
    const before = await count()
    await call(U.admin, `public.revise_job_spec('${x}', ${spec('SC-CFX-A')}, 3, 'ลูกค้านับจำนวน', 'เสื้อทีมใหม่', 90, 0, current_date + 30, false)`)
    ok('แก้อย่างอื่นโดยจำนวนเท่าเดิม ไม่บันทึกว่าจำนวนเปลี่ยน', await count() === before)

    const w = await receive('SC-CFX-R')
    await db.query(`update public.jobs set is_rework = true, rework_qty = 30, station_seq = 1 where id = $1`, [w])
    await call(U.admin, `public.send_out('${w}', ${vendorA}, 'print', ${plan})`)
    ok('งานแก้ส่งออกเท่าจำนวนที่ส่งแก้', (await runs(w))[0].qty === 30)
    await revise(w, 'SC-CFX-R', 95)
    ok('ลดยอดงานแต่ชิ้นที่แก้ยังเท่าเดิม รอบส่งออกไม่เปลี่ยน', (await runs(w))[0].qty === 30)
    await revise(w, 'SC-CFX-R', 20, 2)
    ok('ลดยอดจนชิ้นที่แก้ลดลง รอบส่งออกเปลี่ยนตามชิ้นที่แก้', (await runs(w))[0].qty === 20)

    const p = await receive('SC-CFX-P')
    const approve = async (job, rev) => {
      await db.query(`update public.mockup_sheets set status = 'superseded' where job_id = $1 and status = 'approved'`, [job])
      return (await one(`insert into public.mockup_sheets (job_id, rev, status, created_by) values ($1, $2, 'approved', $3) returning id`, [job, rev, U.admin])).id
    }
    const s1 = await approve(p, 1)
    const child = await call(U.admin, `public.split_job('${p}', 40)::text`)
    const grandchild = await call(U.admin, `public.split_job('${child}', 10)::text`)
    ok('งานที่แบ่งเห็นม็อคอัพของงานที่แบ่งมา', JSON.stringify(await sheetsOf(U.qc, child)) === JSON.stringify([{ id: s1, rev: 1, from_job: p, from_no: 'SC-CFX-P' }]))
    ok('แบ่งซ้อนก็เห็นฉบับเดียวกัน', (await sheetsOf(U.qc, grandchild))[0]?.id === s1)
    ok('พนักงานสถานีในเส้นทางเห็น · สถานีนอกเส้นทางไม่เห็น', (await sheetsOf(U.print, child)).length === 1 && (await sheetsOf(U.emb, child)).length === 0)
    ok('งานที่ไม่ได้แบ่งและไม่มีม็อคอัพ ไม่ได้ฉบับของงานอื่น', (await sheetsOf(U.admin, x)).length === 0)
    const s2 = await approve(p, 2)
    ok('งานที่แบ่งมาได้ฉบับใหม่ ส่วนที่แบ่งใช้ฉบับใหม่ด้วย', (await sheetsOf(U.qc, child))[0]?.id === s2)
    await call(U.print, `public.ack_mockup_sheet('${s2}', 'print')`)
    ok('รับทราบแล้วนับทุกส่วนที่ใช้ฉบับเดียวกัน', (await as(U.qc, `select job_id from public.job_spec_acks where job_id in ($1, $2, $3)`, [p, child, grandchild])).length === 3)

    await call(U.mgr, `public.cancel_job('${p}', 'ลูกค้าลดออเดอร์')`)
    ok('ยกเลิกงานที่แบ่งมา ส่วนที่ผลิตอยู่ยังมีม็อคอัพใช้', (await sheetsOf(U.qc, child))[0]?.id === s2)
    let acked = true
    try { await call(U.sup, `public.ack_mockup_sheet('${s2}', 'print')`) } catch { acked = false }
    ok('ส่วนที่ยังผลิตกดรับทราบได้ แม้งานที่แบ่งมาถูกยกเลิก', acked)

    await reject('ทำฉบับใหม่ของส่วนที่แบ่งต้องใส่เหตุผล', U.admin, `public.start_mockup_sheet('${child}')`, /ใส่เหตุผล/)
    const own = await call(U.admin, `public.start_mockup_sheet('${child}', 'ลูกค้าย้ายโลโก้')`)
    const made = await one('select job_id, rev, based_on, status from public.mockup_sheets where id = $1', [own])
    ok('ฉบับของส่วนที่แบ่งต่อเลขจากฉบับที่ใช้อยู่', made.job_id === child && made.rev === 3 && made.based_on === s2 && made.status === 'draft')
    ok('ฉบับใหม่ยังไม่อนุมัติ ใช้ฉบับเดิมไปก่อน', (await sheetsOf(U.qc, child))[0]?.id === s2)
    await db.query(`update public.mockup_sheets set status = 'approved' where id = $1`, [own])
    ok('มีฉบับของตัวเองที่อนุมัติแล้ว ใช้ฉบับของตัวเอง และส่วนที่แบ่งต่อใช้ตาม', (await sheetsOf(U.qc, child))[0]?.id === own && (await sheetsOf(U.qc, grandchild))[0]?.id === own)

    const q = await receive('SC-CFX-Q')
    const alone = await approve(q, 1)
    await call(U.mgr, `public.cancel_job('${q}', 'ลูกค้ายกเลิก')`)
    await reject('งานที่ยกเลิกและไม่มีส่วนอื่นผลิตอยู่ รับทราบไม่ได้', U.sup, `public.ack_mockup_sheet('${alone}', 'print')`, /ถูกยกเลิกแล้ว/)

    let anon = 'อ่านได้'
    await db.exec('savepoint cfx_anon; set role anon')
    try { await db.query('select 1 from public.job_spec_sheets limit 1') } catch (e) { anon = e.message }
    await db.exec('rollback to savepoint cfx_anon; reset role')
    ok('ยังไม่เข้าสู่ระบบ อ่านรายการม็อคอัพไม่ได้', /permission denied/.test(anon), anon)
  } catch (e) {
    ok('ชุดทดสอบจำนวนและม็อคอัพทำงานจนจบ', false, e.message.split('\n')[0])
  } finally {
    await db.exec('rollback; reset role')
  }
}
