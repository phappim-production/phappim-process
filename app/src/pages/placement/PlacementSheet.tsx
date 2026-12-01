import {
  effective, filmSummary, MODE_LABEL, posLabel, PRESETS, refText, SIZE_IDS, sizeRow, TYPE_LABEL, VIEW_LABEL, warnings,
  type Layout, type SizeId, type View,
} from '../../proto/placement'
import type { PlacementJob } from '../../data/placement'
import { ShirtStage } from './ShirtStage'
import { colorName } from './format'

const f1 = (v: number) => (Math.round(v * 10) / 10).toFixed(1)
const thaiDate = (iso: string, time = false) => new Date(iso.length === 10 ? `${iso}T00:00:00+07:00` : iso).toLocaleString('th-TH', {
  timeZone: 'Asia/Bangkok', day: 'numeric', month: 'short', year: 'numeric', ...(time ? { hour: '2-digit', minute: '2-digit' } : {}),
})

export function PlacementSheet({ job, layout, color, urls, refSize, printedOn, savedAt, draft }: {
  job: PlacementJob; layout: Layout; color: string; urls: ReadonlyMap<string, string>; refSize: SizeId
  printedOn: string; savedAt: string | null; draft: boolean
}) {
  const qty = job.spec.qty
  const total = SIZE_IDS.reduce((a, s) => a + (qty[s] ?? 0), 0)
  const views = (['front', 'back', 'sleeve'] as View[]).filter(v => layout.placements.some(p => PRESETS[p.preset].view === v))
  const films = filmSummary(layout, qty)
  return (
    <article className="pl-sheet" aria-label="ใบสั่งผลิตวางโลโก้">
      <header className="pl-sheet-head">
        <div>
          <p className="pl-sheet-brand">ภาพพิมพ์ 142 · ใบสั่งผลิตวางโลโก้ DTF{draft ? ' · ร่าง (ยังไม่ได้บันทึก)' : ''}</p>
          <h1>{job.no} · {job.customer}</h1>
          <p>{job.jobName}</p>
        </div>
        <dl className="pl-sheet-meta">
          <dt>ทรงเสื้อ</dt><dd>{TYPE_LABEL[layout.type]}</dd>
          <dt>สีเสื้อ</dt><dd><span style={{ background: color }} className="inline-block size-3 rounded-full border border-line align-middle" /> {colorName(color)}</dd>
          <dt>จำนวนตามไซซ์</dt><dd>{total.toLocaleString('th-TH')} ตัว</dd>
          <dt>กำหนดส่ง</dt><dd>{thaiDate(job.due)}</dd>
          <dt>ใบยืนยันฉบับ</dt><dd>{job.confirmationRev}</dd>
          <dt>บันทึกผัง</dt><dd>{savedAt ? thaiDate(savedAt, true) : '—'}</dd>
        </dl>
      </header>

      <section className="pl-sheet-views">
        {views.map(v => (
          <figure key={v} className={v === 'sleeve' || views.length === 1 ? 'wide' : ''}>
            <figcaption>{VIEW_LABEL[v]} · ภาพอ้างอิงไซซ์ {refSize} (อก {f1(sizeRow(layout.std, refSize).chest / 2)} ซม. วางราบ)</figcaption>
            <ShirtStage layout={layout} color={color} view={v} size={refSize} selected={null} urls={urls} print dimsFor="all" />
          </figure>
        ))}
      </section>

      <div className="pl-sheet-tables">
        {layout.placements.map((p, i) => {
          const pr = PRESETS[p.preset]
          return (
            <section key={p.id}>
              <h2><span className="pl-sheet-no">{i + 1}</span>{pr.label}</h2>
              <p className="pl-sheet-note">{refText(pr.view, layout.type)} · {MODE_LABEL[p.mode]}{p.note ? ` · ${p.note}` : ''}</p>
              {!layout.logos[p.logoId] && p.aspect <= 0 && <p className="pl-sheet-warn">ยังไม่ได้แนบโลโก้ · ความสูงฟิล์มเป็นค่าประมาณ ใช้ความกว้างและระยะเป็นหลัก</p>}
              <table>
                <thead><tr><th>ไซซ์</th><th>จำนวน</th><th>ฟิล์ม ก × ส (ซม.)</th><th>{posLabel(pr.view)}</th><th>จากกึ่งกลาง</th><th /></tr></thead>
                <tbody>
                  {SIZE_IDS.map(id => {
                    const e = effective(layout, p, id), q = qty[id] ?? 0, w = warnings(layout, p, id)
                    return (
                      <tr key={id} className={q ? 'has' : 'zero'}>
                        <td>{id}</td><td>{q}</td><td>{f1(e.w)} × {f1(e.h)}</td><td>{f1(e.pos)}</td><td>{f1(Math.abs(e.cx))}</td>
                        <td className="pl-sheet-warn" title={w.join(' · ')}>{w.length ? '⚠' : ''}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </section>
          )
        })}
      </div>

      {films.length > 0 && (
        <section>
          <h2>ฟิล์มที่ต้องพิมพ์ · รวม {films.reduce((a, f) => a + f.qty, 0).toLocaleString('th-TH')} แผ่น</h2>
          <table>
            <thead><tr><th>ขนาดฟิล์ม (ซม.)</th><th>ตำแหน่ง</th><th>ไซซ์</th><th>จำนวน</th></tr></thead>
            <tbody>
              {films.map(f => (
                <tr key={`${f.logoId}|${f.w}|${f.h}`}><td>{f1(f.w)} × {f1(f.h)}</td><td>{f.where.join(', ')}</td><td>{f.sizes.join(', ')}</td><td>{f.qty} แผ่น</td></tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      <section className="pl-sheet-note">
        <p><b>วิธีวัด:</b> พับครึ่งเสื้อหาเส้นกึ่งกลาง · หน้า/หลัง วัดจากตะเข็บคอตรงกึ่งกลางลงมาถึงขอบบนโลโก้{layout.type === 'polo' ? ' (โปโล: ด้านหน้าวัดจากหัวสาบกระดุม ด้านหลังพลิกปกขึ้นแล้ววัดจากตะเข็บ)' : ''} · อกซ้าย/ขวา วัดจากเส้นกึ่งกลางถึงกึ่งกลางโลโก้ · แขน วัดจากปลายแขนขึ้นไปถึงขอบล่างโลโก้ · ซ้าย/ขวา = ของผู้สวม · ⚠ = ตรวจก่อนรีด</p>
        {job.spec.otherSizes.length > 0 && <p className="pl-sheet-warn">ไซซ์ที่ไม่มีในมาตรฐาน (วางตามดุลยพินิจ): {job.spec.otherSizes.map(s => `${s.name} ${s.qty} ตัว`).join(' · ')}</p>}
        {(!layout.std.measured.shoulder || !layout.std.measured.sleeve) && <p>ภาพเสื้อ: ความกว้างไหล่/ความยาวแขนเป็นค่าประมาณ ระยะห่างคอและขนาดฟิล์มไม่ขึ้นกับค่านี้</p>}
      </section>

      <footer className="pl-sheet-foot">
        <span>พิมพ์ {thaiDate(printedOn, true)}</span>
        <span>ผู้จัดทำ ______________________</span>
        <span>ผู้รับงาน ______________________</span>
      </footer>
    </article>
  )
}
