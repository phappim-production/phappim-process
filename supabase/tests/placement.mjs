import { readFileSync } from 'node:fs'

// ชุดทดสอบอื่นรัน migration เก่าซ้ำ (file_read_allowed ฉบับเก่า) จึงรันไฟล์นี้ซ้ำก่อนทดสอบ
export async function placementTests({ db, ok, as }) {
  for (const file of ['20261224000000_dtf_placement.sql', '20261225000000_placement_flat.sql']) {
    try { await db.exec(readFileSync(new URL(`../migrations/${file}`, import.meta.url), 'utf8')); ok(`รันซ้ำบนฐานที่ลงแล้วได้: ${file}`, true) }
    catch (e) { ok(`รันซ้ำบนฐานที่ลงแล้วได้: ${file}`, false, e.message.split('\n')[0]) }
  }
  const U = {
    owner: '00000000-0000-0000-0000-000000000001', admin: '00000000-0000-0000-0000-0000000007a1',
    prod: '00000000-0000-0000-0000-0000000007a2', staff: '00000000-0000-0000-0000-0000000007a3',
  }
  await db.exec(`
    insert into auth.users values ('${U.admin}','pl1@test'),('${U.prod}','pl2@test'),('${U.staff}','pl3@test');
    insert into public.profiles (user_id, name, role, active) values
      ('${U.admin}','แอดมิน ผัง','admin',true),('${U.prod}','ฝ่ายผลิต ผัง','production',true),('${U.staff}','พนักงาน ผัง','staff',true);`)
  const run = (uid, sql) => as(uid, () => db.query(`select ${sql}`))
  const pass = async (name, uid, sql) => {
    try { const r = await run(uid, sql); ok(name, true); return Object.values(r.rows[0] ?? {})[0] } catch (e) { ok(name, false, e.message.split('\n')[0]) }
  }
  const reject = async (name, uid, sql, re) => {
    try { await run(uid, sql); ok(name, false, 'ควรถูกปฏิเสธแต่ผ่าน') } catch (e) { ok(name, re.test(e.message), e.message.split('\n')[0]) }
  }
  const val = async sql => Object.values((await db.query(sql)).rows[0] ?? {})[0]
  const json = v => `'${JSON.stringify(v).replace(/'/g, "''")}'::jsonb`
  const std = json({ sizes: [{ id: 'M', chest: 96.5, length: 66 }], rules: { fullFront: { w: 28 } } })

  {
    const v1 = await pass('แอดมินบันทึกมาตรฐานวางโลโก้ได้ (ฉบับแรก)', U.admin, `public.save_placement_standard(${std}, 0)`)
    ok('มาตรฐานขึ้นเป็นฉบับ 1', v1 === 1, String(v1))
    await reject('ฉบับเก่าบันทึกทับไม่ได้', U.owner, `public.save_placement_standard(${std}, 0)`, /มีคนบันทึกมาตรฐานก่อนหน้านี้แล้ว/)
    await reject('ฝ่ายผลิตแก้มาตรฐานไม่ได้', U.prod, `public.save_placement_standard(${std}, 1)`, /ทำขั้นนี้ไม่ได้/)
    await reject('มาตรฐานที่ไม่มีตารางไซซ์บันทึกไม่ได้', U.owner, `public.save_placement_standard(${json({ rules: {} })}, 1)`, /ต้องมีตารางไซซ์และกฎการวาง/)
    ok('บันทึกมาตรฐานลงบันทึกการเปลี่ยนแปลง', await val(`select count(*)::int from public.audit_log where table_name = 'placement_standard'`) === 1)
    await as(U.owner, () => db.exec(`update public.placement_standard set version = 99`)).catch(() => {})
    ok('แก้ตารางมาตรฐานตรงไม่ได้ (ต้องผ่าน RPC)', await val(`select version from public.placement_standard`) === 1)
    ok('ทุกคนที่ใช้งานอยู่อ่านมาตรฐานได้', (await as(U.staff, () => db.query(`select count(*)::int n from public.placement_standard`))).rows[0].n === 1)

    const job = (await db.query(`
      insert into public.jobs (confirmation_no, customer_name, job_name, product_type_code, qty, unit, due_date, route_code, confirmation_pdf_path)
      values ('SC-PL-1','ลูกค้าผัง','เสื้อทีม','tshirt',10,'ตัว','2026-12-31','dtf','x.pdf') returning id`)).rows[0].id
    const folder = await val(`select private.mockup_folder('SC-PL-1')`)
    const logo = `${folder}/abc123.png`
    const data = (path = logo) => json({ placements: [{ id: 'p1', preset: 'leftChest', logoId: 'l1', mode: 'group', ov: {} }],
      logos: { l1: { path, aspect: 1.6, name: 'logo.png' } }, standard: { sizes: [], rules: {} } })
    const save = (ver, d = data(), type = 'tee') => `public.save_job_placement('${job}', ${ver}, '${type}', '#FFFFFF', ${d})`

    ok('แอดมินสร้างผังวางโลโก้ของงานได้', await pass('สร้างผัง', U.admin, save(0)) === 1)
    ok('เก็บสีเสื้อเป็นตัวเล็กและเก็บ path โลโก้แยก',
      await val(`select shirt_color = '#ffffff' and logo_paths = array['${logo}'] from public.job_placements where job_id = '${job}'`) === true)
    await reject('สร้างผังซ้ำด้วยฉบับ 0 ไม่ได้ (มีคนบันทึกก่อนแล้ว)', U.owner, save(0), /มีคนบันทึกผังของงานนี้ก่อนหน้านี้แล้ว/)
    ok('บันทึกต่อจากฉบับล่าสุดได้', await pass('แก้ผัง', U.owner, save(1, data(), 'polo')) === 2)
    await reject('ฝ่ายผลิตแก้ผังไม่ได้', U.prod, save(2), /ทำขั้นนี้ไม่ได้/)
    await reject('โลโก้จากโฟลเดอร์งานอื่นใช้ไม่ได้', U.admin, save(2, data('OTHER-1/abc123.png')), /รูปโลโก้ต้องอัปโหลดในงานนี้/)
    await reject('ทรงเสื้อที่ไม่รู้จักบันทึกไม่ได้', U.admin, save(2, data(), 'hoodie'), /check/)
    const flat = (pieces, flatLogos) => json({ placements: [], logos: {}, standard: { sizes: [], rules: {} }, pieces, flatLogos })
    const piece = { id: 'pc1', w: 200, h: 100, qty: 5, joins: 2, dir: 'v', sections: [120, 80], hem: 2, seamGap: 1.5 }
    ok('ผ้าผืน: บันทึกขนาดผืน ผ้าต่อ 2 ตอน และโลโก้บนผืนได้',
      await pass('บันทึกผ้าผืน', U.admin, save(2, flat([piece], [{ id: 'f1', pieceId: 'pc1', w: 30, top: 10, left: 20 }]), 'flat')) === 3)
    ok('ผ้าผืน: เก็บชนิดสินค้าและข้อมูลผืนครบ',
      await val(`select shirt_type = 'flat' and data -> 'pieces' -> 0 ->> 'joins' = '2' from public.job_placements where job_id = '${job}'`) === true)
    await reject('ผ้าผืน: ข้อมูลผืนต้องเป็นรายการ', U.admin, save(3, flat({ id: 'x' }, []), 'flat'), /ข้อมูลผังไม่ครบ/)
    await reject('ผ้าผืน: โลโก้เกิน 40 จุดบันทึกไม่ได้', U.admin,
      save(3, flat([piece], Array.from({ length: 41 }, (_, i) => ({ id: `f${i}`, pieceId: 'pc1', w: 5, top: 5, left: 5 }))), 'flat'), /ไม่เกิน 40 จุด/)
    ok('ผ้าผืน: กลับเป็นเสื้อได้', await pass('กลับเป็นเสื้อ', U.admin, save(3)) === 4)
    await reject('ข้อมูลผังไม่มีมาตรฐานที่ใช้ บันทึกไม่ได้', U.admin,
      `public.save_job_placement('${job}', 2, 'tee', '#ffffff', ${json({ placements: [], logos: {} })})`, /ข้อมูลผังไม่ครบ/)
    const readable = await as(U.prod, () => db.query(`select public.file_read_allowed('mockups', array['${logo}', '${folder}/zzz.png']) a`))
    ok('ฝ่ายผลิตเปิดรูปโลโก้ของผังได้ แต่ไม่เห็นรูปที่ไม่ได้ผูกกับงาน', JSON.stringify(readable.rows[0].a) === JSON.stringify([logo]), JSON.stringify(readable.rows[0].a))
    await db.exec(`update public.jobs set phase = 'cancelled' where id = '${job}'`)
    await reject('งานที่ยกเลิกแล้วแก้ผังไม่ได้', U.admin, save(2), /ถูกยกเลิกแล้ว/)
  }
}
