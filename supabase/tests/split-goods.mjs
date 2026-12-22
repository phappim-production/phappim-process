// ยกเลิกงานที่แบ่งแล้ว ของที่สั่งย้ายไปส่วนที่ยังผลิต · ใบร่างเลขเดิมของลูกค้าอื่นไม่ถูกทับ
import { readFileSync } from 'node:fs'

export async function splitGoodsTests({ db, ok }) {
  const file = '20261231480000_split_goods_draft_owner.sql'
  const migrate = () => db.exec(readFileSync(new URL(`../migrations/${file}`, import.meta.url), 'utf8'))
  try { await migrate(); ok(`รันซ้ำบนฐานที่ลงแล้วได้: ${file}`, true) }
  catch (e) { ok(`รันซ้ำบนฐานที่ลงแล้วได้: ${file}`, false, e.message.split('\n')[0]) }
  const U = {
    admin: '00000000-0000-0000-0000-00000000be01', prod: '00000000-0000-0000-0000-00000000be02',
    buy: '00000000-0000-0000-0000-00000000be03', mgr: '00000000-0000-0000-0000-00000000be04', qc: '00000000-0000-0000-0000-00000000be05',
  }
  const one = async (sql, args = []) => (await db.query(sql, args)).rows[0]
  let sp = 0
  const call = async (uid, sql) => {
    const name = 'spg' + (++sp)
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
  const at = days => `(date_trunc('hour', now()) + interval '${days} days')`
  const receive = no => call(U.admin, `public.receive_job(p_confirmation_no => '${no}', p_customer_name => 'ลูกค้าแบ่งงาน', p_job_name => 'เสื้อทีม',
    p_product_type_code => 'tshirt', p_qty => 100, p_unit => 'ตัว', p_due_date => current_date + 30, p_route_code => 'normal',
    p_confirmation_pdf_path => null, p_spare_qty => 0, p_confirmation_rev => 0, p_spec => '{}'::jsonb, p_needs_sample => false)::text`)
  const add = (job, name) => call(U.admin, `public.add_job_material('${job}', '${name}', ${at(5)})`)
  const lines = ids => `'${JSON.stringify(ids.map(id => ({ material_id: Number(id), qty: 10, unit: 'หลา' })))}'::jsonb`
  const issue = async (job, ids, supplier = 'ร้านผ้าจำลอง') => (await call(U.admin, `public.issue_purchase_order('${job}', ${lines(ids)}, '${supplier}')`)).id
  const lineOf = async (po, mat) => (await one('select id from public.purchase_order_lines where po_id = $1 and material_id = $2', [po, mat])).id
  const phaseOf = async po => one(`select po.status, j.confirmation_no as no, (select count(*)::int from public.purchase_order_lines l join public.job_materials m on m.id = l.material_id and m.job_id = po.job_id where l.po_id = po.id) as lines
    from public.purchase_orders po join public.jobs j on j.id = po.job_id where po.id = $1`, [po])
  const names = async job => (await db.query('select name from public.job_materials where job_id = $1 and key is null order by id', [job])).rows.map(r => r.name)
  const draft = (no, customer, extra = {}) => `public.save_confirmation_draft('${JSON.stringify({ product: 'tshirt', h: { doc_no: no, customer }, p: {}, ...extra })}'::jsonb)`
  const cancel = job => call(U.mgr, `public.cancel_job('${job}', 'ลูกค้าลดออเดอร์')`)

  await db.exec('begin')
  try {
    await db.exec(`
      insert into auth.users values ('${U.admin}','spg-admin@test'),('${U.prod}','spg-prod@test'),('${U.buy}','spg-buy@test'),('${U.mgr}','spg-mgr@test'),('${U.qc}','spg-qc@test');
      insert into public.profiles (user_id,name,role,active) values
        ('${U.admin}','แอดมิน แบ่งงาน','admin',true),('${U.prod}','ฝ่ายผลิต แบ่งงาน','production',true),
        ('${U.buy}','จัดซื้อ แบ่งงาน','purchasing',true),('${U.mgr}','ผู้บริหาร แบ่งงาน','manager',true),('${U.qc}','QC แบ่งงาน','qc',true);`)

    const a = await receive('SC-SPG-A')
    const [fabric, label, thread] = [await add(a, 'ผ้าคอตตอน'), await add(a, 'ป้ายคอ'), await add(a, 'ด้าย')]
    const ordered = await issue(a, [fabric])
    const part = await issue(a, [label, thread])
    await call(U.buy, `public.mark_po_ordered(${ordered}, ${at(3)})`)
    await call(U.buy, `public.mark_po_ordered(${part}, ${at(3)})`)
    await call(U.buy, `public.receive_po_line(${await lineOf(part, label)})`)
    await db.query(`update public.jobs set phase = 'production', station_seq = 1, station_status = 'queued' where id = $1`, [a])
    const child = await call(U.admin, `public.split_job('${a}', 40)::text`)
    const third = await call(U.admin, `public.split_job('${a}', 10)::text`)

    const shared = async (uid, job) => { await db.exec(`set local role authenticated; select set_config('request.jwt.claim.sub', '${uid}', true)`); const r = (await db.query(`select no, name, checked_at is not null as got from public.split_materials('${job}')`)).rows; await db.exec('reset role'); return r }
    const seen = await shared(U.qc, child)
    ok('ส่วนที่แบ่งเห็นรายการของงานแม่ครบ', seen.length === 3 && seen.every(r => r.no === 'SC-SPG-A') && seen.filter(r => r.got).length === 1, JSON.stringify(seen))
    ok('งานแม่ไม่เห็นรายการตัวเองซ้ำ', (await shared(U.qc, a)).length === 0)
    await reject('คนไม่มีบทบาทอ่านรายการของส่วนอื่นไม่ได้', '00000000-0000-0000-0000-00000000be99', `count(*) from public.split_materials('${child}')`, /บัญชีที่ใช้งานอยู่/)

    await cancel(a)
    const moved = [await phaseOf(ordered), await phaseOf(part)]
    ok('ยกเลิกงานแม่ ใบจัดซื้อย้ายไปส่วนที่ยังผลิต ไม่ถูกยกเลิก', moved.every(m => m.status === 'ordered' && m.no === 'SC-SPG-A-2') && moved[0].lines === 1 && moved[1].lines === 2, JSON.stringify(moved))
    ok('รายการวัตถุดิบย้ายไปด้วยครบ', (await names(child)).join() === 'ผ้าคอตตอน,ป้ายคอ,ด้าย' && (await names(a)).length === 0)
    ok('อีกส่วนเห็นรายการที่งานใหม่ถือ', (await shared(U.qc, third)).every(r => r.no === 'SC-SPG-A-2') && (await shared(U.qc, third)).length === 3)
    ok('บันทึกประวัติทั้งสองงาน', (await one(`select count(*)::int as n from public.events where type = 'goods_moved' and job_id in ('${a}', '${child}')`)).n === 2)
    ok('ไม่แจ้งจัดซื้อว่ายกเลิก', (await one(`select count(*)::int as n from public.inbox_messages where dedupe_key in ('po:cancelled:${ordered}', 'po:cancelled:${part}')`)).n === 0)
    await pass('จัดซื้อรับของต่อได้หลังงานแม่ถูกยกเลิก', U.buy, `public.receive_po_line(${await lineOf(ordered, fabric)})`)
    await pass('รับของที่เหลือของใบที่รับไปบางส่วนได้', U.buy, `public.receive_po_line(${await lineOf(part, thread)})`)

    await cancel(child)
    ok('ยกเลิกต่อ ของย้ายไปส่วนที่เหลือ', (await phaseOf(ordered)).no === 'SC-SPG-A-3' && (await names(third)).length === 3)

    const b = await receive('SC-SPG-B')
    const zip = await add(b, 'ซิป')
    const poB = await issue(b, [zip])
    await call(U.buy, `public.mark_po_ordered(${poB}, ${at(3)})`)
    await db.query(`update public.jobs set phase = 'production', station_seq = 1, station_status = 'queued' where id = $1`, [b])
    const bChild = await call(U.admin, `public.split_job('${b}', 40)::text`)
    await db.query(`update public.jobs set phase = 'done', station_seq = null, station_status = null, finished_at = now() where id = $1`, [bChild])
    await cancel(b)
    ok('ส่วนที่เหลือเสร็จหมดแล้ว ใบจัดซื้อยกเลิกตามเดิม', (await phaseOf(poB)).status === 'cancelled' && (await names(b)).length === 1)

    const c = await receive('SC-SPG-C')
    const poC = await issue(c, [await add(c, 'ผ้ายืด')])
    await cancel(c)
    ok('งานที่ไม่ได้แบ่ง ใบจัดซื้อยกเลิกตามเดิม', (await phaseOf(poC)).status === 'cancelled')

    await pass('บันทึกใบร่างใบแรก', U.admin, draft('SC-SPG-D', 'ร้าน ก'))
    await reject('เลขเดิมของลูกค้าอื่นถูกปฏิเสธ', U.admin, draft('SC-SPG-D', 'ร้าน ข'), /เป็นใบของลูกค้า "ร้าน ก"/)
    await reject('ใบของลูกค้าอื่นที่ไม่ใส่ชื่อก็ถูกปฏิเสธ', U.admin, draft('SC-SPG-D', ''), /เป็นใบของลูกค้า/)
    await reject('อ้างใบเลขอื่นไม่ได้', U.admin, draft('SC-SPG-D', 'ร้าน ข', { draft_no: 'SC-SPG-X' }), /เป็นใบของลูกค้า/)
    ok('ใบเดิมไม่ถูกแก้', (await one(`select customer_name as c from public.confirmation_drafts where confirmation_no = 'SC-SPG-D'`)).c === 'ร้าน ก')
    await pass('ลูกค้าเดิม เว้นวรรคต่างกัน บันทึกซ้ำได้', U.admin, draft('SC-SPG-D', ' ร้าน   ก '))
    await pass('เปิดใบจากระบบแล้วแก้ชื่อลูกค้าได้', U.admin, draft('SC-SPG-D', 'ร้าน กขค', { draft_no: 'SC-SPG-D' }))
    const saved = await one(`select customer_name as c, data ? 'draft_no' as marker from public.confirmation_drafts where confirmation_no = 'SC-SPG-D'`)
    ok('ชื่อใหม่เข้าใบเดิม และไม่เก็บเครื่องหมายไว้ในใบ', saved.c === 'ร้าน กขค' && !saved.marker)
    await reject('ข้อมูลที่ไม่ใช่ใบได้ข้อความไทย', U.admin, `public.save_confirmation_draft('5'::jsonb)`, /ข้อมูลใบยืนยันไม่ถูกต้อง/)
  } finally {
    await db.exec('rollback')
  }
}
