// คลังแพทเทิร์น + ใบสั่งตัด: สิทธิ์ ข้อมูลชิ้น/ไซซ์ ฉบับทับ จำนวนต่อไซซ์ สำเนาชิ้นในใบ และประวัติงาน
export async function cutOrderTests({ db, ok }) {
  const U = {
    admin: '00000000-0000-0000-0000-00000000c701', prod: '00000000-0000-0000-0000-00000000c702',
    mgr: '00000000-0000-0000-0000-00000000c703', staff: '00000000-0000-0000-0000-00000000c704',
  }
  const one = async (sql, args = []) => (await db.query(sql, args)).rows[0]
  let sp = 0
  const call = async (uid, sql) => {
    const name = 'co' + (++sp)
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
  const lit = v => `'${JSON.stringify(v).replace(/'/g, "''")}'::jsonb`
  const pieces = [
    { key: 'front', th: 'หน้า', per: 1, fabric: 'main' },
    { key: 'back', th: 'หลัง', per: 1, fabric: 'main' },
    { key: 'neck', th: 'ผ้าคอ', per: 1, fabric: 'rib' },
  ]
  const size = (id, h = 78) => ({
    id, w: 150, h,
    shapes: [{ piece: 'front', d: 'M0 0L10 0L10 10Z' }, { piece: 'back', d: 'M20 0L30 0L30 10Z' }, { piece: 'neck', d: 'M0 20H50V25H0Z' }],
  })
  const data = (over = {}) => ({ pieces, sizes: [size('S'), size('M', 79), size('L', 100)], ...over })
  const save = (id, version, name, d = data(), product = 'tshirt') =>
    `public.save_pattern(${id ? `'${id}'` : 'null'}, ${version}, '${name}', ${product ? `'${product}'` : 'null'}, 'เสื้อคอกลม SS-8XL.ai', ${lit(d)})`
  const receive = (no) => call(U.admin, `public.receive_job(p_confirmation_no => '${no}', p_customer_name => 'ลูกค้าใบสั่งตัด', p_job_name => 'เสื้อทีม',
    p_product_type_code => 'tshirt', p_qty => 100, p_unit => 'ตัว', p_due_date => current_date + 30, p_route_code => 'normal',
    p_confirmation_pdf_path => null, p_spare_qty => 0, p_confirmation_rev => 0, p_spec => '{}'::jsonb, p_needs_sample => false)::text`)
  const issue = (job, pattern, version, qty, fabrics = { main: 'คอตตอน 100% · สีดำ', rib: 'ผ้าริบ · สีดำ' }, note = null) =>
    `public.issue_cut_order('${job}', '${pattern}', ${version}, ${lit(qty)}, ${lit(fabrics)}${note === null ? '' : `, '${note}'`})`

  await db.exec('begin')
  try {
    await db.exec(`
      insert into auth.users values ('${U.admin}','co-admin@test'),('${U.prod}','co-prod@test'),('${U.mgr}','co-mgr@test'),('${U.staff}','co-staff@test');
      insert into public.profiles (user_id,name,role,active) values
        ('${U.admin}','แอดมิน ใบสั่งตัด','admin',true),('${U.prod}','ฝ่ายผลิต ใบสั่งตัด','production',true),
        ('${U.mgr}','ผู้บริหาร ใบสั่งตัด','manager',true),('${U.staff}','พนักงาน ใบสั่งตัด','staff',true);
    `)
    const denied = async (uid, sql) => {
      await db.exec(`savepoint direct; set role authenticated; select set_config('request.jwt.claim.sub', '${uid}', true)`)
      try { await db.exec(sql); return false } catch (e) { return /permission denied|row-level security/.test(e.message) } finally { await db.exec('rollback to savepoint direct; reset role') }
    }
    ok('ฝ่ายผลิตเขียนตารางแพทเทิร์นตรงไม่ได้ (ต้องผ่าน RPC)', await denied(U.prod, `insert into public.patterns (name, data) values ('ตรง', '{}')`))
    await reject('ผู้บริหารนำเข้าแพทเทิร์นไม่ได้', U.mgr, save(null, 0, 'เสื้อคอกลม'), /บทบาทของคุณ \(manager\)/)
    await reject('พนักงานสถานีนำเข้าแพทเทิร์นไม่ได้', U.staff, save(null, 0, 'เสื้อคอกลม'), /บทบาทของคุณ \(staff\)/)
    await reject('ไม่ตั้งชื่อแพทเทิร์น บันทึกไม่ได้', U.prod, save(null, 0, '  '), /ตั้งชื่อแพทเทิร์น/)
    await reject('สินค้าที่ไม่มีในระบบ บันทึกไม่ได้', U.prod, save(null, 0, 'เสื้อคอกลม', data(), 'no-such'), /ไม่พบสินค้านี้/)
    await reject('ไม่มีชิ้น บันทึกไม่ได้', U.prod, save(null, 0, 'เสื้อคอกลม', data({ pieces: [] })), /ต้องมีชิ้น 1–20 ชิ้น/)
    await reject('ชิ้นไม่มีชื่อ บันทึกไม่ได้', U.prod, save(null, 0, 'เสื้อคอกลม', data({ pieces: [{ ...pieces[0], th: '' }, pieces[1], pieces[2]] })), /ตั้งชื่อชิ้นให้ครบ/)
    await reject('ชิ้นต่อตัวเกิน 10 บันทึกไม่ได้', U.prod, save(null, 0, 'เสื้อคอกลม', data({ pieces: [{ ...pieces[0], per: 11 }, pieces[1], pieces[2]] })), /จำนวนชิ้นต่อตัวของ "หน้า"/)
    await reject('ไม่เลือกผ้าของชิ้น บันทึกไม่ได้', U.prod, save(null, 0, 'เสื้อคอกลม', data({ pieces: [{ ...pieces[0], fabric: 'x' }, pieces[1], pieces[2]] })), /เลือกผ้าของชิ้น "หน้า"/)
    await reject('ไซซ์นอก SS–10XL บันทึกไม่ได้', U.prod, save(null, 0, 'เสื้อคอกลม', data({ sizes: [size('XS')] })), /ไซซ์ต้องเป็น SS – 10XL/)
    await reject('ไซซ์ซ้ำ บันทึกไม่ได้', U.prod, save(null, 0, 'เสื้อคอกลม', data({ sizes: [size('M'), size('M')] })), /ไซซ์ M ซ้ำกัน/)
    await reject('ไซซ์ที่ขาดชิ้น บันทึกไม่ได้', U.prod, save(null, 0, 'เสื้อคอกลม',
      data({ sizes: [{ ...size('M'), shapes: size('M').shapes.slice(0, 2) }] })), /ไซซ์ M มีชิ้นไม่ครบ/)
    await reject('เส้นอ้างชิ้นที่ไม่มี บันทึกไม่ได้', U.prod, save(null, 0, 'เสื้อคอกลม',
      data({ sizes: [{ ...size('M'), shapes: [...size('M').shapes, { piece: 'ghost', d: 'M0 0Z' }] }] })), /เส้นชิ้นไม่ถูกต้อง/)

    const created = await pass('ฝ่ายผลิตนำเข้าแพทเทิร์น', U.prod, save(null, 0, 'เสื้อคอกลม แขนสั้น'))
    const pid = created?.id
    ok('แพทเทิร์นใหม่เป็นฉบับ 1', created?.version === 1, JSON.stringify(created))
    await reject('ชื่อซ้ำกับแพทเทิร์นที่มีอยู่ บันทึกไม่ได้', U.admin, save(null, 0, ' เสื้อคอกลม  แขนสั้น '), /มีแพทเทิร์นชื่อ "เสื้อคอกลม แขนสั้น" อยู่แล้ว/)
    const edited = await pass('แอดมินแก้แพทเทิร์นได้', U.admin, save(pid, 1, 'เสื้อคอกลม แขนสั้น'))
    ok('แก้แล้วเป็นฉบับ 2', edited?.version === 2)
    await reject('ฉบับเก่าแก้ทับไม่ได้', U.prod, save(pid, 1, 'เสื้อคอกลม แขนสั้น'), /มีคนแก้แพทเทิร์นนี้ก่อนหน้านี้แล้ว/)
    await reject('ไม่ส่งเลขฉบับ แก้ทับไม่ได้', U.prod, save(pid, 'null', 'เสื้อคอกลม แขนสั้น'), /มีคนแก้แพทเทิร์นนี้ก่อนหน้านี้แล้ว/)
    ok('บันทึกการนำเข้าและแก้ลง audit_log', (await one(`select count(*)::int n from public.audit_log where table_name = 'patterns' and row_key = $1`, [pid])).n === 2)

    const job = await receive('SC-CUT-A')
    await reject('แอดมินออกใบสั่งตัดไม่ได้ (ฝ่ายผลิตเป็นคนออก)', U.admin, issue(job, pid, 2, { S: 20 }), /บทบาทของคุณ \(admin\)/)
    await reject('พนักงานสถานีออกใบสั่งตัดไม่ได้', U.staff, issue(job, pid, 2, { S: 20 }), /บทบาทของคุณ \(staff\)/)
    await reject('ฉบับแพทเทิร์นไม่ตรง ออกไม่ได้', U.prod, issue(job, pid, 1, { S: 20 }), /แพทเทิร์นนี้เพิ่งถูกแก้/)
    await reject('ไม่มีจำนวน ออกไม่ได้', U.prod, issue(job, pid, 2, {}), /ใส่จำนวนที่ต้องตัดอย่างน้อย 1 ไซซ์/)
    await reject('ไซซ์ที่แพทเทิร์นไม่มี ออกไม่ได้', U.prod, issue(job, pid, 2, { S: 20, '5XL': 3 }), /แพทเทิร์นนี้ไม่มีไซซ์ 5XL/)
    await reject('จำนวน 0 ออกไม่ได้', U.prod, issue(job, pid, 2, { S: 0 }), /จำนวนไซซ์ S ต้องเป็นจำนวนเต็ม/)
    await reject('จำนวนทศนิยม ออกไม่ได้', U.prod, issue(job, pid, 2, { S: 1.5 }), /จำนวนไซซ์ S ต้องเป็นจำนวนเต็ม/)
    await reject('จำนวนเป็นข้อความ ออกไม่ได้', U.prod, issue(job, pid, 2, { S: '20' }), /จำนวนไซซ์ S ต้องเป็นจำนวนเต็ม/)
    await reject('จำนวนเกินหลัก บอกเป็นภาษาไทย', U.prod, issue(job, pid, 2, { S: 3000000000 }), /จำนวนไซซ์ S ต้องเป็นจำนวนเต็ม 1–100000/)
    await reject('ไม่ส่งเลขฉบับแพทเทิร์น ออกไม่ได้', U.prod, issue(job, pid, 'null', { S: 20 }), /แพทเทิร์นนี้เพิ่งถูกแก้/)

    const seq1 = await pass('ฝ่ายผลิตออกใบสั่งตัด', U.prod, issue(job, pid, 2, { S: 20, L: 30 }, { main: ' คอตตอน · ดำ ', rib: 'ผ้าริบ', bad: 'x' }, 'ตัดผ้าดำก่อน'))
    ok('ใบแรกเป็นฉบับ 1', seq1 === 1)
    const co = await one(`select pattern_name, pattern_version, qty, fabrics, note, data, issued_by::text by from public.job_cut_orders where job_id = $1 and seq = 1`, [job])
    ok('ใบสั่งตัดเก็บชื่อ ฉบับแพทเทิร์น จำนวน และคนออก',
      co?.pattern_name === 'เสื้อคอกลม แขนสั้น' && co.pattern_version === 2 && co.qty.S === 20 && co.qty.L === 30 && co.by === U.prod && co.note === 'ตัดผ้าดำก่อน', JSON.stringify(co))
    ok('ผ้าเก็บเฉพาะชนิดที่รู้จัก และตัดช่องว่าง', JSON.stringify(co?.fabrics) === JSON.stringify({ rib: 'ผ้าริบ', main: 'คอตตอน · ดำ' }) || (co?.fabrics.main === 'คอตตอน · ดำ' && co.fabrics.rib === 'ผ้าริบ' && !('bad' in co.fabrics)), JSON.stringify(co?.fabrics))
    ok('สำเนาชิ้นเก็บเฉพาะไซซ์ที่สั่ง เรียงตามแพทเทิร์น', JSON.stringify(co?.data.sizes.map(s => s.id)) === '["S","L"]' && co.data.pieces.length === 3)
    const ev = await one(`select payload from public.events where job_id = $1 and type = 'cut_order_issued' order by id desc limit 1`, [job])
    ok('ออกใบสั่งตัดบันทึก event พร้อมยอดรวม', ev?.payload.seq === 1 && ev.payload.total === 50 && ev.payload.pattern === 'เสื้อคอกลม แขนสั้น', JSON.stringify(ev))

    await pass('แก้แพทเทิร์นหลังออกใบ', U.prod, save(pid, 2, 'เสื้อคอกลม แขนสั้น', data({ sizes: [size('S', 90), size('M'), size('L')] })))
    ok('ใบที่ออกแล้วไม่เปลี่ยนตามแพทเทิร์นที่แก้', (await one(`select (data -> 'sizes' -> 0 ->> 'h')::numeric h from public.job_cut_orders where job_id = $1 and seq = 1`, [job])).h === '78')
    const seq2 = await pass('ออกใบสั่งตัดใหม่', U.prod, issue(job, pid, 3, { M: 10 }))
    ok('ใบใหม่เป็นฉบับ 2 และฉบับเดิมยังอยู่', seq2 === 2 && (await one(`select count(*)::int n from public.job_cut_orders where job_id = $1`, [job])).n === 2)

    const retry = '00000000-0000-4000-8000-00000000c7a1'
    const again = (uid, qty, req) => call(uid, `public.issue_cut_order(p_job => '${job2}', p_pattern => '${pid}', p_pattern_version => 3, p_qty => ${lit(qty)}, p_fabrics => '{}'::jsonb, p_request => '${req}')`)
    const job2 = await receive('SC-CUT-RETRY')
    const first = await again(U.prod, { M: 7 }, retry)
    const second = await again(U.prod, { M: 7 }, retry)
    const rows2 = async () => (await one(`select count(*)::int n, (select count(*)::int from public.events where job_id = $1 and type = 'cut_order_issued') e from public.job_cut_orders where job_id = $1`, [job2]))
    ok('ส่งซ้ำด้วยรหัสคำขอเดิม ได้ใบเดิม ไม่ออกใบที่ 2', first === 1 && second === 1 && (await rows2()).n === 1 && (await rows2()).e === 1, JSON.stringify([first, second, await rows2()]))
    ok('รหัสคำขอใหม่ออกใบใหม่ได้', await again(U.prod, { M: 7 }, retry.replace('a1', 'a2')) === 2)
    await again(U.admin, { M: 7 }, retry).then(() => ok('คนที่ไม่มีสิทธิ์ใช้รหัสคำขอเดิมไม่ได้', false, 'ควรถูกปฏิเสธแต่ผ่าน'),
      e => ok('คนที่ไม่มีสิทธิ์ใช้รหัสคำขอเดิมไม่ได้', /บทบาทของคุณ \(admin\)/.test(e.message), e.message))
    ok('ส่งโดยไม่มีรหัสคำขอ (หน้าเว็บรุ่นเดิม) ยังออกใบได้', await call(U.prod, issue(job2, pid, 3, { M: 7 })) === 3)

    await pass('ลบแพทเทิร์นออกจากคลัง', U.prod, `public.archive_pattern('${pid}')`)
    await reject('แพทเทิร์นที่ลบแล้ว ออกใบไม่ได้', U.prod, issue(job, pid, 4, { M: 10 }), /ถูกลบออกจากคลังแล้ว/)
    await reject('แพทเทิร์นที่ลบแล้ว แก้ไม่ได้', U.prod, save(pid, 4, 'เสื้อคอกลม แขนสั้น'), /ถูกลบออกจากคลังแล้ว/)
    await reject('ผู้บริหารลบแพทเทิร์นไม่ได้', U.mgr, `public.archive_pattern('${pid}')`, /บทบาทของคุณ \(manager\)/)
    await pass('ชื่อเดิมนำเข้าใหม่ได้หลังลบ', U.admin, save(null, 0, 'เสื้อคอกลม แขนสั้น'))
    await db.exec(`savepoint direct; set role authenticated; select set_config('request.jwt.claim.sub', '${U.prod}', true)`)
    try { await db.exec(`delete from public.job_cut_orders; update public.job_cut_orders set qty = '{}'`) } catch { /* ปฏิเสธก็ถือว่าผ่าน */ }
    await db.exec('release savepoint direct; reset role')
    ok('ฝ่ายผลิตลบ/แก้ใบสั่งตัดตรงไม่ได้ (ต้องผ่าน RPC)', (await one(`select count(*)::int n, min(qty::text) q from public.job_cut_orders where job_id = $1`, [job])).q !== '{}'
      && (await one(`select count(*)::int n from public.job_cut_orders where job_id = $1`, [job])).n === 2)
    ok('ใบที่ออกแล้วยังเปิดได้แม้แพทเทิร์นถูกลบ', (await one(`select count(*)::int n from public.job_cut_orders where job_id = $1`, [job])).n === 2)

    const live = await one(`select id, version from public.patterns where not archived and name = 'เสื้อคอกลม แขนสั้น'`)
    const cancelled = await receive('SC-CUT-X')
    await call(U.mgr, `public.cancel_job('${cancelled}', 'ลูกค้ายกเลิกทดสอบใบสั่งตัด')`)
    await reject('งานที่ยกเลิกแล้ว ออกใบสั่งตัดไม่ได้', U.prod, issue(cancelled, live.id, live.version, { M: 5 }), /งานนี้ถูกยกเลิกแล้ว/)
    ok('ทุกบทบาทที่เห็นงานอ่านใบสั่งตัดได้', await (async () => {
      const n = await call(U.staff, `(select count(*)::int from public.job_cut_orders where job_id = '${job}')`)
      return n === 2
    })())
  } finally {
    await db.exec('rollback')
  }
}
