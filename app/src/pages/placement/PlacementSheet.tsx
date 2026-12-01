import type { ReactNode } from 'react'
import {
  effective, filmSummary, MODE_LABEL, presetPosLabel, presetRefText, PRESETS, SIZE_IDS, sizeRow, SLEEVES_LABEL, TYPE_LABEL, VIEW_LABEL, warnings,
  type Layout, type SizeId, type View,
} from '../../proto/placement'
import {
  flatFilmSummary, flatWarnings, JOIN_LABEL, logoHeight, pieceLabel, sectionsOf, type FlatLogo, type Piece,
} from '../../proto/flatPiece'
import type { PlacementJob } from '../../data/placement'
import { ShirtStage } from './ShirtStage'
import { FlatStage } from './FlatStage'
import { colorName } from './format'

const f1 = (v: number) => (Math.round(v * 10) / 10).toFixed(1)
const thaiDate = (iso: string, time = false) => new Date(iso.length === 10 ? `${iso}T00:00:00+07:00` : iso).toLocaleString('th-TH', {
  timeZone: 'Asia/Bangkok', day: 'numeric', month: 'short', year: 'numeric', ...(time ? { hour: '2-digit', minute: '2-digit' } : {}),
})

export function PlacementSheet({ job, layout, color, urls, refSize, printedOn, savedAt, draft, pieces, flatLogos }: {
  job: PlacementJob; layout: Layout; color: string; urls: ReadonlyMap<string, string>; refSize: SizeId
  printedOn: string; savedAt: string | null; draft: boolean; pieces: Piece[]; flatLogos: FlatLogo[]
}) {
  const flat = layout.type === 'flat'
  const total = flat ? pieces.reduce((a, p) => a + p.qty, 0) : SIZE_IDS.reduce((a, s) => a + (job.spec.qty[s] ?? 0), 0)
  return (
    <article className="pl-sheet" aria-label="ใบสั่งผลิตวางโลโก้">
      <header className="pl-sheet-head">
        <div>
          <p className="pl-sheet-brand">ภาพพิมพ์ 142 · ใบสั่งผลิตวางโลโก้ DTF{draft ? ' · ร่าง (ยังไม่ได้บันทึก)' : ''}</p>
          <h1>{job.no} · {job.customer}</h1>
          <p>{job.jobName}</p>
        </div>
        <dl className="pl-sheet-meta">
          <dt>สินค้า</dt><dd>{TYPE_LABEL[layout.type]}{flat ? '' : ` · ${SLEEVES_LABEL[layout.sleeves]}`}</dd>
          <dt>{flat ? 'สีผ้า' : 'สีเสื้อ'}</dt><dd><span style={{ background: color }} className="inline-block size-3 rounded-full border border-line align-middle" /> {colorName(color)}</dd>
          {flat && job.spec.fabric && <><dt>ผ้า</dt><dd>{job.spec.fabric}</dd></>}
          <dt>{flat ? 'จำนวน' : 'จำนวนตามไซซ์'}</dt><dd>{total.toLocaleString('th-TH')} {flat ? 'ผืน' : 'ตัว'}</dd>
          <dt>กำหนดส่ง</dt><dd>{thaiDate(job.due)}</dd>
          <dt>ใบยืนยันฉบับ</dt><dd>{job.confirmationRev}</dd>
          <dt>บันทึกผัง</dt><dd>{savedAt ? thaiDate(savedAt, true) : '—'}</dd>
        </dl>
      </header>
      {flat
        ? <FlatBody pieces={pieces} list={flatLogos} layout={layout} color={color} urls={urls} />
        : <ShirtBody job={job} layout={layout} color={color} urls={urls} refSize={refSize} />}
      <footer className="pl-sheet-foot">
        <span>พิมพ์ {thaiDate(printedOn, true)}</span>
        <span>ผู้จัดทำ ______________________</span>
        <span>ผู้รับงาน ______________________</span>
      </footer>
    </article>
  )
}

function FilmTable({ rows, total }: { rows: ReactNode; total: number }) {
  return (
    <section>
      <h2>ฟิล์มที่ต้องพิมพ์ · รวม {total.toLocaleString('th-TH')} แผ่น</h2>
      <table>
        <thead><tr><th>ขนาดฟิล์ม (ซม.)</th><th>ตำแหน่ง</th><th>จำนวน</th></tr></thead>
        <tbody>{rows}</tbody>
      </table>
    </section>
  )
}

function FlatBody({ pieces, list, layout, color, urls }: { pieces: Piece[]; list: FlatLogo[]; layout: Layout; color: string; urls: ReadonlyMap<string, string> }) {
  const films = flatFilmSummary(pieces, list, layout.logos)
  const numberOf = (l: FlatLogo) => list.indexOf(l) + 1
  return (
    <>
      {pieces.map(p => {
        const onPiece = list.filter(l => l.pieceId === p.id)
        const secs = sectionsOf(p)
        return (
          <section key={p.id} className="grid gap-2">
            <h2>{pieceLabel(p, pieces)} · {f1(p.w)} × {f1(p.h)} ซม. · {p.qty} ผืน</h2>
            <table>
              <tbody>
                <tr><td>ขนาดผืนสำเร็จ</td><td>{f1(p.w)} × {f1(p.h)} ซม. (กว้าง × สูง)</td></tr>
                <tr><td>ขอบพับ / เก็บขอบ</td><td>{f1(p.hem)} ซม. ทุกด้าน</td></tr>
                <tr><td>ผ้าต่อ</td><td>{p.joins > 1 ? `ต่อ ${p.joins} ตอน · ${JOIN_LABEL[p.dir]} · ${secs.map((s, i) => `ตอน ${i + 1} = ${f1(s)}`).join(' · ')} ซม. · ห้ามรีดใกล้ตะเข็บ ${f1(p.seamGap)} ซม. ต่อข้าง` : 'ไม่ต่อ (ผ้าผืนเดียว)'}</td></tr>
              </tbody>
            </table>
            {onPiece.length > 0 && (
              <>
                <figure className="m-0 border border-line"><FlatStage piece={p} list={onPiece} logos={layout.logos} urls={urls} color={color} selected={null} print dimsFor="all" numberOf={numberOf} /></figure>
                <table>
                  <thead><tr><th>โลโก้</th><th>ฟิล์ม ก × ส (ซม.)</th><th>ห่างขอบบน</th><th>ห่างขอบซ้าย</th><th>ห่างขอบขวา</th><th>ห่างขอบล่าง</th><th /></tr></thead>
                  <tbody>
                    {onPiece.map(l => {
                      const h = logoHeight(l, layout.logos), w = flatWarnings(p, l, list, layout.logos)
                      return (
                        <tr key={l.id} className="has">
                          <td>{numberOf(l)}{!layout.logos[l.logoId] ? ' (ยังไม่แนบ)' : ''}</td><td>{f1(l.w)} × {f1(h)}</td><td>{f1(l.top)}</td><td>{f1(l.left)}</td>
                          <td>{f1(p.w - l.left - l.w)}</td><td>{f1(p.h - l.top - h)}</td>
                          <td className="pl-sheet-warn" title={w.join(' · ')}>{w.length ? `⚠ ${w.join(' · ')}` : ''}</td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </>
            )}
          </section>
        )
      })}
      {films.length > 0 && (
        <FilmTable total={films.reduce((a, f) => a + f.qty, 0)} rows={films.map(f => (
          <tr key={`${f.logoId}|${f.w}|${f.h}`}><td>{f1(f.w)} × {f1(f.h)}</td><td>{f.where.join(', ')}</td><td>{f.qty} แผ่น</td></tr>
        ))} />
      )}
      <section className="pl-sheet-note">
        <p><b>วิธีวัด:</b> วัดบนผืนสำเร็จ (เก็บขอบแล้ว) · ขอบบนโลโก้วัดจากขอบบนผืน · ขอบซ้ายโลโก้วัดจากขอบซ้ายผืน (มองด้านที่รีด) · ห้ามรีดทับรอยต่อผ้าและขอบพับ · ⚠ = ตรวจก่อนรีด</p>
      </section>
    </>
  )
}

function ShirtBody({ job, layout, color, urls, refSize }: { job: PlacementJob; layout: Layout; color: string; urls: ReadonlyMap<string, string>; refSize: SizeId }) {
  const qty = job.spec.qty
  const views = (['front', 'back', 'sleeve'] as View[]).filter(v => layout.placements.some(p => PRESETS[p.preset].view === v))
  const films = filmSummary(layout, qty)
  return (
    <>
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
              <p className="pl-sheet-note">{presetRefText(p.preset, layout.type)} · {MODE_LABEL[p.mode]}{p.note ? ` · ${p.note}` : ''}</p>
              {!layout.logos[p.logoId] && p.aspect <= 0 && <p className="pl-sheet-warn">ยังไม่ได้แนบโลโก้ · ความสูงฟิล์มเป็นค่าประมาณ ใช้ความกว้างและระยะเป็นหลัก</p>}
              <table>
                <thead><tr><th>ไซซ์</th><th>จำนวน</th><th>ฟิล์ม ก × ส (ซม.)</th><th>{presetPosLabel(p.preset)}</th><th>จากกึ่งกลาง</th><th /></tr></thead>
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
        <FilmTable total={films.reduce((a, f) => a + f.qty, 0)} rows={films.map(f => (
          <tr key={`${f.logoId}|${f.w}|${f.h}`}><td>{f1(f.w)} × {f1(f.h)}</td><td>{f.where.join(', ')} · ไซซ์ {f.sizes.join(', ')}</td><td>{f.qty} แผ่น</td></tr>
        ))} />
      )}

      <section className="pl-sheet-note">
        <p><b>วิธีวัด:</b> พับครึ่งเสื้อหาเส้นกึ่งกลาง · หน้า/หลัง วัดจากตะเข็บคอตรงกึ่งกลางลงมาถึงขอบบนโลโก้{layout.type === 'polo' ? ' (โปโล: ด้านหน้าวัดจากหัวสาบกระดุม ด้านหลังพลิกปกขึ้นแล้ววัดจากตะเข็บ)' : ''} · อกซ้าย/ขวา วัดจากเส้นกึ่งกลางถึงกึ่งกลางโลโก้ · แขน{layout.sleeves === 'long' ? 'ยาว: ต้นแขนวัดจากตะเข็บไหล่ลงมาถึงขอบบนโลโก้ · ลายไล่ตามแขนวัดจากปลายแขนขึ้นไปถึงขอบล่างลาย' : ' วัดจากปลายแขนขึ้นไปถึงขอบล่างโลโก้'} · ซ้าย/ขวา = ของผู้สวม · ⚠ = ตรวจก่อนรีด</p>
        {job.spec.mappedSizes.length > 0 && <p>ไซซ์ตามรอบอก: {job.spec.mappedSizes.map(m => `${m.name} ใช้ค่าของไซซ์ ${m.to}`).join(' · ')}</p>}
        {layout.sleeves === 'long' && !layout.std.measured.longSleeve && <p>ภาพเสื้อ: ความยาวแขนยาวเป็นค่าประมาณ ระยะที่วัดจากปลายแขน/ตะเข็บไหล่และขนาดฟิล์มไม่ขึ้นกับค่านี้</p>}
        {job.spec.otherSizes.length > 0 && <p className="pl-sheet-warn">ไซซ์ที่ไม่มีในมาตรฐาน (วางตามดุลยพินิจ): {job.spec.otherSizes.map(s => `${s.name} ${s.qty} ตัว`).join(' · ')}</p>}
        {(!layout.std.measured.shoulder || !layout.std.measured.sleeve) && <p>ภาพเสื้อ: ความกว้างไหล่/ความยาวแขนเป็นค่าประมาณ ระยะห่างคอและขนาดฟิล์มไม่ขึ้นกับค่านี้</p>}
      </section>
    </>
  )
}
