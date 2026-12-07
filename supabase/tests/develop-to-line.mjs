// รับใบ R&D แล้วส่งตัวอย่างเข้าคิว "ขึ้นตัวอย่าง" · บันทึกผลใบ = ปิดงานตัวอย่าง · ยกเลิกใบ = ยกเลิกงานในไลน์
import { readFileSync } from 'node:fs'

export async function developToLineTests({ db, ok }) {
  const file = '20261231180000_develop_to_line.sql'
  try { await db.exec(readFileSync(new URL(`../migrations/${file}`, import.meta.url), 'utf8')); ok(`รันซ้ำบนฐานที่ลงแล้วได้: ${file}`, true) }
  catch (e) { ok(`รันซ้ำบนฐานที่ลงแล้วได้: ${file}`, false, e.message.split('\n')[0]) }
  const U = {
    admin: '00000000-0000-0000-0000-00000000df02', mgr: '00000000-0000-0000-0000-00000000df03',
    prod: '00000000-0000-0000-0000-00000000df04', prod2: '00000000-0000-0000-0000-00000000df05',
  }
  let sp = 0
  const call = async (uid, sql) => {
    const name = 'dl' + (++sp)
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
  const order = async id => (await db.query('select * from public.develop_orders where id = $1', [id])).rows[0]
  const jobsOf = async id => (await db.query('select * from public.jobs where develop_order_id = $1 order by confirmation_no', [id])).rows
  const items = [
    { product: 'เสื้อยืด (คอกลม / คอวี)', product_code: 'tshirt', tasks: ['ขึ้นตัวอย่าง'], qty: 2, unit: 'ตัว' },
    { product: 'กระเป๋าทรงใหม่', product_code: null, wearer: 'เด็ก', tasks: ['ขึ้นตัวอย่าง'] },
    { product: 'เสื้อโปโล', product_code: 'polo', tasks: ['แกะแพทเทิร์นจากของจริง'] },
  ]
  const save = (uid, list = items) => call(uid, `public.save_develop_order(null, 'normal', null, '${JSON.stringify({ purpose: [], items: list })}'::jsonb, '{}'::text[])`)
  const take = (id, lines, due = 'current_date + 5') => `public.take_develop_order(${id}, '${JSON.stringify(lines)}'::jsonb, ${due})`
  const toReview = id => db.exec(`update public.jobs set phase = 'sample_review', station_seq = null, station_status = null where develop_order_id = ${id} and phase = 'sample'`)
  const L1 = { item: 1, product: 'tshirt', route: 'cut_only', qty: 2, note: 'ไซซ์ M · ผ้า TK' }
  const L2 = { item: 2, product: 'bag', route: 'dtf', qty: 1 }

  await db.exec('begin')
  try {
    await db.exec(`
      insert into auth.users values ('${U.admin}','dl-admin@test'),('${U.mgr}','dl-mgr@test'),('${U.prod}','dl-prod@test'),('${U.prod2}','dl-prod2@test');
      insert into public.profiles (user_id,name,role,active) values ('${U.admin}','แอดมิน DL','admin',true),('${U.mgr}','ผู้บริหาร DL','manager',true),
        ('${U.prod}','ฝ่ายผลิต DL','production',true),('${U.prod2}','ฝ่ายผลิต DL2','production',true);
      update public.production_settings set materials_check = true;
    `)
    const a = await save(U.prod)
    const doc = (await order(a)).doc_no

    await reject('แอดมินรับงานส่งเข้าไลน์ไม่ได้ (ฝ่ายผลิตรับ)', U.admin, take(a, [L1]), /บทบาทของคุณ/)
    await reject('ส่งเข้าไลน์ไม่ใส่วันที่ต้องการ = ปฏิเสธ', U.prod, take(a, [L1], 'null'), /วันที่ต้องการตัวอย่าง/)
    await reject('วันที่ต้องการก่อนวันนี้ = ปฏิเสธ', U.prod, take(a, [L1], 'current_date - 1'), /ต้องไม่ก่อนวันนี้/)
    await reject('ไม่เลือกชนิดสินค้าในไลน์ = ปฏิเสธ', U.prod, take(a, [{ ...L2, product: null }]), /งานที่ 2: เลือกชนิดสินค้า/)
    await reject('เส้นทางที่ไม่มี = ปฏิเสธ', U.prod, take(a, [{ ...L1, route: 'nope' }]), /งานที่ 1: เลือกเส้นทางผลิต/)
    await reject('จำนวนตัวอย่าง 0 = ปฏิเสธ', U.prod, take(a, [{ ...L1, qty: 0 }]), /1–1,000/)
    await reject('จำนวนตัวอย่างทศนิยม = ปฏิเสธ', U.prod, take(a, [{ ...L1, qty: 1.5 }]), /1–1,000/)
    await reject('งานที่ไม่มีในใบ = ปฏิเสธ', U.prod, take(a, [{ ...L1, item: 9 }]), /ไม่พบงานที่เลือก/)
    await reject('เลือกงานเดิมซ้ำ = ปฏิเสธ', U.prod, take(a, [L1, L1]), /ถูกเลือกซ้ำ/)
    await reject('ผ้าผืนใช้เส้นทาง DTF เสื้อผ้า = ปฏิเสธ (กฎเดิมของไลน์)', U.prod, take(a, [{ ...L1, product: 'banner', route: 'dtf' }]), /ผ้าผืน|เส้นทาง/)
    ok('ถูกปฏิเสธแล้วใบยังรอรับงาน ไม่มีงานค้างในไลน์', (await order(a)).status === 'open' && (await jobsOf(a)).length === 0)

    await pass('ฝ่ายผลิตรับงานและส่ง 2 งานเข้าไลน์', U.prod, take(a, [L1, L2]))
    const js = await jobsOf(a)
    ok('ได้ 1 งานต่อสินค้า เลขงาน = เลขใบ R&D-ลำดับ', js.map(j => j.confirmation_no).join() === `${doc}-1,${doc}-2`, js.map(j => j.confirmation_no).join())
    ok('งานตัวอย่าง R&D = งาน Develop ขึ้นตัวอย่าง ข้ามรอผลิต อยู่คิวสถานีแรก', js.every(j => j.develop && j.needs_sample && j.phase === 'sample'
      && j.station_seq === 1 && j.station_status === 'queued' && j.customer_name === 'งาน R&D (ภายใน)'), js.map(j => `${j.phase}/${j.station_seq}`).join())
    ok('ชื่องาน หน่วย จำนวน มาจากใบ R&D (สินค้าใหม่ใช้หน่วยของชนิดที่เลือก)', js[0].job_name === 'เสื้อยืด (คอกลม / คอวี)' && js[0].qty === 2 && js[0].unit === 'ตัว'
      && js[1].job_name === 'กระเป๋าทรงใหม่ (เด็ก)' && js[1].product_type_code === 'bag' && js[1].unit === 'ใบ', `${js[1].job_name} ${js[1].unit}`)
    ok('สเปกงานเก็บเลขใบและหมายเหตุให้สถานีอ่าน', js[0].spec.develop_order?.doc_no === doc && js[0].spec.develop_order?.item === 1 && js[0].spec.develop_order?.note === 'ไซซ์ M · ผ้า TK')
    ok('ไม่มีเช็คลิสต์วัตถุดิบค้าง (รวมรายการฟิล์มของเส้นทาง DTF)', (await db.query(`select count(*)::int n from public.job_materials where job_id = any($1)`, [js.map(j => j.id)])).rows[0].n === 0)
    ok('job_live มีคอลัมน์ผูกใบ R&D', Number((await db.query(`select develop_order_id from public.job_live where id = $1`, [js[0].id])).rows[0]?.develop_order_id) === Number(a))
    const ev = (await db.query(`select type from public.events where job_id = $1 order by id`, [js[0].id])).rows.map(r => r.type)
    ok('events: รับงาน + ปล่อยเข้าไลน์', ev.join() === 'received,released', ev.join())
    const taken = (await db.query(`select data from public.develop_order_events where order_id = $1 and kind = 'taken'`, [a])).rows[0]?.data
    ok('ประวัติใบจดงานที่ส่งเข้าไลน์', taken?.jobs?.join() === `${doc}-1,${doc}-2`, JSON.stringify(taken))
    ok('ใบ = กำลังทำ', (await order(a)).status === 'doing')

    await reject('บันทึกผลใบตอนตัวอย่างยังเดินไลน์ = ปฏิเสธ', U.prod, `public.finish_develop_order(${a}, 'pass', null, null)`, new RegExp(`ยังเดินไลน์ไม่ครบ: ${doc}-1 \\(ตัดงาน\\)`))
    await toReview(a)
    await reject('แอดมินบันทึกผลตัวอย่างงานจากใบ R&D ไม่ได้', U.admin, `public.record_sample_result('${js[0].id}', true, null, null)`, new RegExp(`มาจากใบ R&D ${doc}`))
    await pass('บันทึกผลใบ R&D "ผ่าน" หลังตัวอย่างเดินครบ', U.prod2, `public.finish_develop_order(${a}, 'pass', 'ชั้นตัวอย่าง', null)`)
    const done = await jobsOf(a)
    ok('งานตัวอย่างปิดเป็นเสร็จ และปิดการจัดส่ง (ไม่ค้างรอส่ง)', done.every(j => j.phase === 'done' && j.finished_at && j.delivered_at && j.station_seq === null), done.map(j => j.phase).join())
    ok('ผลตัวอย่างบันทึกตามผลใบ R&D', (await db.query(`select result from public.sample_results where job_id = any($1)`, [done.map(j => j.id)])).rows.every(r => r.result === 'pass'))
    ok('ใบ R&D เสร็จแล้ว', (await order(a)).status === 'done' && (await order(a)).result === 'pass')

    const b = await save(U.prod, [items[0]])
    await pass('รับใบที่สอง ส่งเข้าไลน์', U.prod, take(b, [L1]))
    await toReview(b)
    await pass('บันทึกผล "ไม่ผ่าน" ปิดงานตัวอย่างเหมือนกัน', U.prod, `public.finish_develop_order(${b}, 'fail', null, 'ผ้าย้วย')`)
    const bj = (await jobsOf(b))[0]
    ok('ผล "ไม่ผ่าน" = ผลตัวอย่าง fail · งานเสร็จ ไม่ขึ้นรอบใหม่', bj.phase === 'done' && bj.sample_round === 1
      && (await db.query(`select result, note from public.sample_results where job_id = $1`, [bj.id])).rows[0]?.note === 'ผ้าย้วย')

    const c = await save(U.prod, [items[0]])
    await pass('รับใบโดยไม่ส่งเข้าไลน์ (เรียกแบบเดิม) ได้', U.prod, `public.take_develop_order(${c})`)
    ok('รับแบบไม่ส่งเข้าไลน์ = ไม่มีงานในไลน์', (await order(c)).status === 'doing' && (await jobsOf(c)).length === 0)
    await pass('ใบที่ไม่ได้ส่งเข้าไลน์บันทึกผลได้ทันที', U.prod, `public.finish_develop_order(${c}, 'pass', null, null)`)

    const d = await save(U.prod, [items[0]])
    await pass('รับใบที่จะยกเลิก ส่งเข้าไลน์', U.prod, take(d, [L1]))
    await pass('คนสั่งยกเลิกใบที่มีงานในไลน์', U.prod, `public.cancel_develop_order(${d}, 'เปลี่ยนแบบ')`)
    const dj = (await jobsOf(d))[0]
    ok('ยกเลิกใบ = ยกเลิกงานตัวอย่างในไลน์', dj.phase === 'cancelled' && dj.station_seq === null, dj.phase)
    ok('ยกเลิกงานแจ้งสถานีในกล่องจดหมาย', (await db.query(`select 1 from public.inbox_messages where dedupe_key = $1`, [`cancel:${dj.id}`])).rows.length === 1)
    ok('ประวัติงานจดเหตุผลยกเลิกจากใบ R&D', (await db.query(`select payload->>'reason' r from public.events where job_id = $1 and type = 'job_cancelled'`, [dj.id])).rows[0]?.r?.includes('เปลี่ยนแบบ'))
  } finally {
    await db.exec('rollback')
  }
}
