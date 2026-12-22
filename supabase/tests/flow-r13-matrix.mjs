import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

export async function roleMatrix({ check, rows, rpc, skipQueue, point, receive, intake, walk, roster, vendor, dates, reason }) {
  const routes = await readFile(new URL('../../docs/api-workflow.md', import.meta.url), 'utf8')
  const documented = routes.slice(0, routes.indexOf('| \x60job_live\x60 (view)')).split(/\r?\n/)
    .filter(line => line.startsWith('| \x60'))
    .flatMap(line => [...line.split('|')[1].matchAll(/\x60([a-z_]+)\x60/g)].map(match => match[1]))
  const admin = ['owner', 'admin']
  const production = ['owner', 'production', 'production2']
  const plant = [...production, 'phase1', 'multi']
  const qc = [...production, 'phase2', 'qc', 'staffQc']
  const plan = [...production, 'manager', 'phase1']
  const floor = [...production, 'phase2']
  const all = Object.keys(roster).filter(actor => actor !== 'disabled')
  const stationHands = [...production, 'phase1', 'phase2', 'qc', 'multi', 'single', 'staffQc']
  const result = []
  const begin = async (actor, name, id) => {
    await skipQueue(actor, id)
    return rpc(actor, name, [id])
  }
  await check('A2 ตารางสิทธิ์คำสั่งตามเอกสาร', async () => {
    const queued = await receive('MATRIX-QUEUED', 'plain')
    const later = await receive('MATRIX-NEXT', 'plain')
    const doing = await receive('MATRIX-DOING', 'plain')
    await begin('production', 'start_station', doing)
    const hold = await receive('MATRIX-HOLD', 'cut_only')
    await rpc('admin', 'open_issue', [hold, reason])
    const out = await receive('MATRIX-OUT', 'plain')
    const outRun = await rpc('admin', 'send_out', [out, vendor, 'cut', ...dates])
    const asked = await receive('MATRIX-ASKED', 'plain')
    const askId = await rpc('production', 'request_send_out', [asked, 'cut', ...dates])
    const developSpec = { items: [{ product: 'เสื้อโปโล', tasks: ['แกะแพทเทิร์นจากของจริง'] }] }
    const developOpen = await rpc('admin', 'save_develop_order', [null, 'normal', null, developSpec])
    const developDoing = await rpc('admin', 'save_develop_order', [null, 'normal', null, developSpec])
    await rpc('production', 'take_develop_order', [developDoing])
    const nextVendor = await rpc('admin', 'add_vendor', ['บริษัทเย็บจำลอง C15', ['sew']])
    const film = await receive('MATRIX-FILM', 'dtf')
    const filmOrdered = await receive('MATRIX-FILM-ORDERED', 'dtf')
    await rpc('admin', 'order_film', [filmOrdered, '2099-01-06'])
    const sample = await receive('MATRIX-SAMPLE', 'cut_only', true)
    await walk(sample, ['cut', 'qc_pack'], 'sample')
    const sew = await receive('MATRIX-SEW', 'plain')
    await begin('production', 'start_station', sew)
    await rpc('production', 'finish_station', [sew, 'cut'])
    const sewDoing = await receive('MATRIX-SEW-DOING', 'plain')
    await begin('production', 'start_station', sewDoing)
    await rpc('production', 'finish_station', [sewDoing, 'cut'])
    const sewingMachines = await begin('production', 'start_sewing', sewDoing)
    const holding = await receive('MATRIX-SEW-HOLD', 'plain')
    await begin('production', 'start_station', holding)
    await rpc('production', 'finish_station', [holding, 'cut'])
    await begin('production', 'start_sewing', holding)
    await rpc('production', 'report_sewing_issue', [holding, reason, true])
    const [extra] = await rows("insert into public.sewing_machines(code,type_code) select prefix||'-914',code from public.machine_types where code='single' returning code")
    const [broken] = await rows("insert into public.sewing_machines(code,type_code) select prefix||'-915',code from public.machine_types where code='single' returning code")
    const qcDoing = await receive('MATRIX-QC', 'cut_only')
    await begin('production', 'start_station', qcDoing)
    await rpc('production', 'finish_station', [qcDoing, 'cut'])
    await begin('staffQc', 'start_station', qcDoing)
    const done = await receive('MATRIX-DONE', 'cut_only')
    await walk(done, ['cut', 'qc_pack'], 'production')
    const delivered = await receive('MATRIX-DELIVERED', 'cut_only')
    await walk(delivered, ['cut', 'qc_pack'], 'production')
    await rpc('admin', 'mark_delivered', [delivered, reason])
    await rows("insert into private.file_objects (kind, path, size, content_type) values ('mockups', 'claim-photos/matrix.jpg', 40, 'image/jpeg')")
    const [today] = await rows("select (now() at time zone 'Asia/Bangkok')::date::text as day")
    const claimAt = async (no, step) => {
      const job = await receive(no, 'cut_only')
      await rows("update public.jobs set phase = 'done', station_seq = null, station_status = null, finished_at = now(), delivered_at = now() where id = $1", [job])
      const id = await rpc('admin', 'open_claim', [job, today.day, 2, null, ['seam'], null, 'here', ['claim-photos/matrix.jpg']])
      if (step > 0) await rpc('qc', 'inspect_claim', [id, 2, 2, 'cut', reason, 'fix'])
      if (step === 1 || step === 2) await rpc('manager', 'decide_claim', step === 1 ? [id, 'fix', 'cut', '2099-01-09'] : [id, 'reject', null, null, reason])
      return id
    }
    const claimNew = await claimAt('MATRIX-CLAIM-NEW', 0)
    const claimMade = await claimAt('MATRIX-CLAIM-MADE', 1)
    const claimReady = await claimAt('MATRIX-CLAIM-READY', 2)
    const claimSeen = await claimAt('MATRIX-CLAIM-SEEN', 3)
    const claimBack = await claimAt('MATRIX-CLAIM-BACK', 2)
    await rpc('admin', 'return_claim', [claimBack])
    const [{ id: claimJob }] = await rows('select id from public.jobs where claim_id = $1', [claimMade])
    await rows('update public.production_settings set materials_check = true')
    const waiting = await rpc('admin', 'receive_job', intake('MATRIX-MATERIALS', 'plain', false))
    const ready = await rpc('admin', 'receive_job', intake('MATRIX-READY', 'plain', false))
    await rows('update public.production_settings set materials_check = false')
    const [item] = await rows("insert into public.job_materials (job_id,name,dept) values ($1,'ผ้า','admin') returning id", [waiting])
    await rows("insert into public.job_materials (job_id,name,dept,checked_at) values ($1,'ผ้า','admin',now())", [ready])
    const materialPhoto = 'TEST-R13-MATRIX-MATERIALS/abc123.jpg'
    await rows("insert into private.file_objects (kind,path,size,content_type) values ('mockups',$1,40,'image/jpeg')", [materialPhoto])
    const [readyPhoto] = await rows("insert into public.job_material_photos (job_id,path) values ($1,'TEST-R13-MATRIX-READY/abc123.jpg') returning id", [ready])
    const data = { app: 'phappim-confirm', v: 1, product: 'tshirt', h: { doc_no: 'TEST-R13-MATRIX-DRAFT' } }
    const draft = await rpc('admin', 'save_confirmation_draft', [data])
    const path = 'TEST-R13-MATRIX-QUEUED/cafe.pdf'
    await rows("insert into private.file_objects (kind,path,size,content_type) values ('confirmations',$1,40,'application/pdf')", [path])
    const signature = 'TEST-R13-MATRIX-QUEUED/sigab12.png'
    await rows("insert into private.file_objects (kind,path,size,content_type) values ('mockups',$1,40,'image/png')", [signature])
    await rows("insert into private.file_settings(record_secret) values(repeat('r',32)) on conflict do nothing")
    const [event] = await rows('select id from public.events where job_id=$1 order by id limit 1', [queued])
    const [code] = await rows('select code from public.reason_codes where active order by code limit 1')
    const [window] = await rows("select (date_trunc('week',now() at time zone 'Asia/Bangkok') + interval '7 days 9 hours') at time zone 'Asia/Bangkok' starts," +
      "(date_trunc('week',now() at time zone 'Asia/Bangkok') + interval '7 days 10 hours') at time zone 'Asia/Bangkok' ends")
    await rpc('production', 'set_machine_status', [broken.code, 'broken', reason, window.ends])
    await rpc('production', 'book_machines', [sewDoing, window.starts, window.ends])
    const baseStep = (await rows("select value->>'key' key from public.stations s, jsonb_array_elements(s.substeps) where s.code='cut' and value->>'kind'='num' limit 1"))[0].key
    const [stockItem] = await rows("insert into public.stock_items (kind,name,on_hand) values ('fabric','ผ้าทดสอบสิทธิ์',100) returning id")
    const [stockIssue] = await rows("insert into public.stock_moves (item_id,type,qty,balance,reason) values ($1,'issue',-1,99,'ทดสอบ') returning id", [stockItem.id])
    const [stockReceive] = await rows("insert into public.stock_moves (item_id,type,qty,balance) values ($1,'receive',1,100) returning id", [stockItem.id])
    const [stockReturnable] = await rows("insert into public.stock_moves (item_id,type,qty,balance,reason) values ($1,'issue',-10,90,'ทดสอบคืน') returning id", [stockItem.id])
    await rows('update public.stock_items set on_hand = 100 where id = $1', [stockItem.id])
    const stockBill = 'stock-bills/matrix1.jpg'
    await rows("insert into private.file_objects (kind,path,size,content_type) values ('mockups',$1,40,'image/jpeg')", [stockBill])
    await rows("insert into private.file_objects (kind,path,size,content_type) values ('mockups','stock-bills/matrix0.jpg',40,'image/jpeg')")
    const [stockPriced] = await rows("insert into public.stock_moves (item_id,type,qty,balance) values ($1,'receive',1,101) returning id", [stockItem.id])
    await rows('insert into public.stock_costs (move_id, unit_price) values ($1, 10) returning move_id', [stockPriced.id])
    const [stockPhoto] = await rows("insert into public.stock_move_photos (move_id,path) values ($1,'stock-bills/matrix0.jpg') returning id", [stockReceive.id])
    const stock = [...production, 'admin']
    const [orderedItem] = await rows("insert into public.stock_items (kind,name,on_hand,ordered_at,order_eta) values ('fabric','ผ้าสั่งแล้วทดสอบสิทธิ์',0,now(),current_date + 3) returning id")
    const orderEta = new Date(Date.now() + 7 * 3600_000 + 7 * 86400_000).toISOString().slice(0, 10)
    const [{ version: standardVersion }] = await rows('select version from public.placement_standard')
    const cutAllSpec = { app: 'phappim-confirm', v: 1, product: 'service', h: { doc_no: 'TEST-R13-MATRIX-CUT-ALL' },
      p: { service: { services: ['ตัดผ้าเลเซอร์'], cut_all: ['ตัดจนผ้าลูกค้าหมด (นับจำนวนหลังตัด)'] } } }
    const cutAllIntake = intake('MATRIX-CUT-ALL', 'plain', false)
    cutAllIntake[11] = JSON.stringify(cutAllSpec)
    const cutAll = await rpc('admin', 'receive_job', cutAllIntake)
    await begin('production', 'start_station', cutAll)
    assert.deepEqual(await rows('select count_after_cut from public.jobs where id = $1', [cutAll]), [{ count_after_cut: true }])
    const pattern = await rpc('owner', 'save_pattern', [null, 0, 'แพทเทิร์นตารางสิทธิ์', 'tshirt', null, { pieces: [{ key: "front", th: "หน้า", per: 1, fabric: "main" }], sizes: [{ id: "M", w: 150, h: 80, shapes: [{ piece: "front", d: "M0 0L10 0L10 10Z" }] }] }])
    const poLine = id => [{ material_id: Number(id), qty: 1, unit: 'หลา' }]
    const poEta = '2099-01-06T10:00:00+07:00'
    const [poNewItem] = await rows("insert into public.job_materials (job_id,name,dept,eta) values ($1,'ผ้าซื้อใหม่','admin',now() + interval '2 days') returning id", [waiting])
    const [poItem] = await rows("insert into public.job_materials (job_id,name,dept,eta) values ($1,'ผ้าซื้อรอสั่ง','admin',now() + interval '2 days') returning id", [waiting])
    const [poOrderedItem] = await rows("insert into public.job_materials (job_id,name,dept,eta) values ($1,'ผ้าซื้อสั่งแล้ว','admin',now() + interval '2 days') returning id", [waiting])
    const pendingPo = await rpc('admin', 'issue_purchase_order', [waiting, poLine(poItem.id)])
    const orderedPo = await rpc('admin', 'issue_purchase_order', [waiting, poLine(poOrderedItem.id)])
    await rpc('admin', 'mark_po_ordered', [orderedPo.id, poEta])
    const [orderedLine] = await rows('select id from public.purchase_order_lines where po_id = $1', [orderedPo.id])
    const buyers = [...production, 'admin', 'buyer']
    const expense = await rpc('admin', 'add_job_expense', [queued, 'shipping', 10, '2026-11-01'])
    const rowsToTest = {
      save_confirmation_draft: [admin, [data]],
      cancel_confirmation_draft: [admin, [draft]],
      receive_job: [admin, intake('MATRIX-NEW', 'outside', false)],
      attach_confirmation_pdf: [admin, [queued, path]],
      revise_job_spec: [admin, [queued, { product: 'tshirt', h: { doc_no: 'TEST-R13-MATRIX-QUEUED' }, p: {} }, 1, 'ลูกค้าจำลอง', 'งานจำลอง', 10, 0, '2099-01-06', false, ['ทดสอบ']]],
      ack_confirmation_revision: [plant, [queued, 'cut']],
      confirmation_revision_flags: [all, []],
      move_job_ahead: [plan, [later, queued, reason]],
      start_in_queue: [plant, [queued, null]],
      note_queue_skip: [plant, [later, reason]],
      add_vendor: [admin, ['บริษัททดสอบสิทธิ์ C15', ['outside']]],
      send_out: [admin, [queued, vendor, 'cut', ...dates]],
      request_send_out: [production, [queued, 'cut', ...dates]],
      approve_send_out: [['owner', 'manager'], [askId, vendor]],
      reject_send_out: [['owner', 'manager'], [askId, reason]],
      cancel_send_out_request: [production, [askId]],
      save_develop_order: [[...production, 'admin', 'manager'], [null, 'normal', null, developSpec]],
      take_develop_order: [production, [developOpen]],
      finish_develop_order: [production, [developDoing, 'pass', null, null]],
      cancel_develop_order: [['owner', 'admin', 'manager'], [developOpen, reason]],
      forward_out: [admin, [outRun, nextVendor, 'sew', ...dates]],
      receive_back: [admin, [outRun]],
      update_out_plan: [admin, [outRun, ...dates]],
      split_job: [admin, [queued, 2]],
      cancel_job: [['owner', 'manager'], [queued, reason]],
      mark_delivered: [admin, [done, reason]],
      undo_delivery: [admin, [delivered, reason]],
      open_claim: [admin, [delivered, today.day, 1, null, ['seam'], null, 'here', ['claim-photos/matrix.jpg']]],
      inspect_claim: [['owner', 'qc', 'staffQc'], [claimNew, 1, 1, 'cut', reason, 'fix']],
      decide_claim: [['owner', 'manager'], [claimSeen, 'fix', 'cut', '2099-01-09']],
      return_claim: [admin, [claimReady]],
      undo_claim_return: [admin, [claimBack, reason]],
      cancel_claim: [admin, [claimNew, reason]],
      change_claim_date: [['owner', 'manager'], [claimMade, '2099-01-12', reason]],
      reduce_claim_job: [['owner', 'manager'], [claimJob, 1, reason]],
      start_station: [plant, [queued]],
      finish_station: [plant, [doing, 'cut']],
      open_issue: [[...plant, 'admin', 'qc'], [queued, reason]],
      add_station_note: [[...plant, 'admin', 'manager'], [doing, 'cut', reason]],
      set_station_eta: [plant, [doing, 'cut', '2099-01-07T10:00:00+07:00', null]],
      close_issue: [[...production, 'phase1', 'manager'], [hold]],
      job_sla_flags: [all, []],
      submit_delay_report: [[...plant, 'admin', 'qc'], [doing, [code.code], reason, '2099-01-03T03:00:00Z']],
      correct_event: [[...production, 'phase1', 'phase2'], [queued, event.id, reason]],
      complete_substep: [plant, [doing, baseStep, '1']],
      record_sample_result: [admin, [sample, true]],
      order_film: [admin, [film, '2099-01-06']],
      receive_film: [admin, [filmOrdered]],
      start_sewing: [[...production, 'phase2'], [sew]],
      finish_sewing: [[...production, 'phase2'], [sewDoing]],
      report_sewing_issue: [[...production, 'phase2'], [sewDoing, reason, false]],
      resume_sewing: [floor, [holding]],
      book_machines: [production, [sew, window.starts, window.ends]],
      cancel_booking: [production, [sewDoing]],
      assign_machines: [floor, [sewDoing, [extra.code]]],
      release_machines: [floor, [sewDoing, [extra.code]]],
      set_machine_status: [[...production, 'phase2'], [sewingMachines[0], 'broken', reason, window.ends]],
      set_repair_eta: [production, [broken.code, window.ends, reason]],
      record_cut_count: [[...production, 'admin', 'phase1', 'multi'], [cutAll, 8]],
      record_qc: [qc, [qcDoing, 1]],
      send_rework: [qc, [qcDoing, 1, reason, 'cut']],
      ack_mockup_sheet: [stationHands, ['00000000-0000-4000-8000-000000000013', 'cut']],
      submit_first_piece: [stationHands, [doing, 'cut', ['TEST-R13-MATRIX-DOING/station/cut-1.jpg'], null]],
      add_finish_photos: [stationHands, [doing, 'cut', ['TEST-R13-MATRIX-DOING/station/cut-2.jpg']]],
      decide_first_piece: [['owner', 'admin', 'manager'], [0, true, null]],
      set_station_photos_enabled: [['owner'], [false, null]],
      station_photo_flags: [all, []],
      split_materials: [all, [queued]],
      set_job_materials: [admin, [waiting, ['ผ้า']]],
      check_material: [admin, [item.id]],
      add_material_photos: [admin, [waiting, [materialPhoto]]],
      remove_material_photo: [admin, [readyPhoto.id]],
      release_job: [admin, [ready]],
      add_job_material: [admin, [waiting, 'ด้าย', null, true]],
      set_material_eta: [admin, [item.id, '2099-01-05T03:00:00Z']],
      set_customer_signature: [admin, [queued, signature, '2026-11-01']],
      set_approver_signature: [admin, [queued, signature, '2026-11-01']],
      job_customer_signature: [all, [queued]],
      save_stock_item: [stock, [null, 'fabric', 'ผ้าสิทธิ์ใหม่']],
      count_stock: [[...stock, 'qc'], [stockItem.id, 5]],
      receive_stock: [admin, [stockItem.id, 1, null, 'ร้านทดสอบสิทธิ์', 1]],
      issue_stock: [[...production, 'qc'], [stockItem.id, 1, null, 'ทดสอบ']],
      void_stock_move: [[...production, 'qc'], [stockIssue.id, 'ทดสอบ']],
      add_stock_photos: [admin, [stockReceive.id, [stockBill]]],
      remove_stock_photo: [admin, [stockPhoto.id]],
      set_material_stock: [admin, [item.id, stockItem.id, 1]],
      add_stock_material: [admin, [waiting, stockItem.id, 1]],
      return_stock: [[...production, 'qc'], [stockReturnable.id, 1]],
      stock_usage: [[...admin, 'manager'], ['2026-01-01', '2026-12-31']],
      stock_count_diff: [[...admin, 'manager'], ['2026-01-01', '2026-12-31']],
      save_stock_kind: [admin, [null, 'หมึกทดสอบสิทธิ์', 'ขวด']],
      set_stock_cost: [admin, [stockReceive.id, 10, 'ร้านทดสอบสิทธิ์']],
      fix_stock_cost: [admin, [stockPriced.id, 12, 'ทดสอบสิทธิ์']],
      stock_opening_unpriced: [admin, []],
      stock_unpriced: [[...stock, 'manager', 'qc', 'phase1', 'phase2', 'buyer'], []],
      mark_stock_ordered: [admin, [stockItem.id, orderEta]],
      cancel_stock_order: [admin, [orderedItem.id]],
      save_placement_standard: [admin, [{ sizes: [{ id: 'M' }], rules: {} }, standardVersion]],
      save_job_placement: [admin, [queued, 0, 'tee', '#ffffff', { placements: [], logos: {}, standard: {} }]],
      set_job_plan: [production, [queued, '2099-01-02', '2099-01-05', 'ทดสอบสิทธิ์']],
      save_pattern: [[...production, 'admin'], [null, 0, 'แพทเทิร์นทดสอบสิทธิ์', 'tshirt', null, { pieces: [{ key: "front", th: "หน้า", per: 1, fabric: "main" }], sizes: [{ id: "M", w: 150, h: 80, shapes: [{ piece: "front", d: "M0 0L10 0L10 10Z" }] }] }]],
      archive_pattern: [[...production, 'admin'], [pattern.id]],
      issue_cut_order: [production, [queued, pattern.id, pattern.version, { M: 1 }, {}, null]],
      issue_purchase_order: [[...production, 'admin'], [waiting, poLine(poNewItem.id)]],
      update_purchase_order: [[...production, 'admin'], [pendingPo.id, poLine(poItem.id)]],
      cancel_purchase_order: [[...production, 'admin'], [pendingPo.id, reason]],
      mark_po_ordered: [buyers, [pendingPo.id, poEta]],
      receive_po_line: [buyers, [orderedLine.id]],
      set_po_price: [['owner', 'admin', 'buyer'], [orderedLine.id, 10]],
      add_job_expense: [['owner', 'admin', 'buyer'], [queued, 'shipping', 10, '2026-11-01']],
      expense_receipt_uses: [['owner', 'admin', 'buyer'], ['IV-1']],
      void_job_expense: [['owner', 'admin', 'buyer'], [expense, reason]],
      job_cost_gaps: [['owner', 'admin', 'buyer', 'manager'], [queued]],
      job_costs: [['owner', 'manager'], ['active']],
      claim_report: [['owner', 'manager'], ['2026-01-01', '2026-12-31']],
    }
    const probes = [...Object.keys(roster), 'anon']
    const discrepancies = []
    for (const [name, [expected, args]] of Object.entries(rowsToTest)) {
      const cells = {}
      for (const actor of probes) {
        const state = await point('r13_matrix', async () => {
          try {
            if (name === 'release_machines') await rpc('owner', 'assign_machines', [sewDoing, [extra.code]])
            const input = name === 'set_machine_status' && actor === 'phase2' ? [...args.slice(0, 3), null] : args
            await rpc(actor, name, input)
            return '✓'
          } catch (error) {
            if (['40001', '40P01'].includes(error.code)) return error.code
            if (error.code === '42501') return '–'
            if (!/[\u0e00-\u0e7f]/.test(error.message)) return error.code ?? 'ไม่ทราบ'
            return 'สถานะ'
          }
        }, true)
        cells[actor] = state
        if ((state === '✓' && !expected.includes(actor)) || ['40001', '40P01'].includes(state)) {
          discrepancies.push({ name, actor, state })
        }
      }
      result.push({ name, expected, cells })
    }
    console.log('R13_MATRIX ' + JSON.stringify({ probes, result, discrepancies }))
    assert.equal(result.length, 115)
    assert.deepEqual(discrepancies.filter(item => item.actor === 'buyer'), [])
    assert.equal(discrepancies.filter(item => ['anon', 'disabled'].includes(item.actor)).length, 0)
    assert.deepEqual(documented.sort(), Object.keys(rowsToTest).sort())
    return result.length + ' RPC × ' + probes.length + ' บัญชี'
  })
}
