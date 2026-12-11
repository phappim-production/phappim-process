import type { ReactNode } from 'react'
import { translate, type Vars } from '../../i18n/lang'
import { MY } from '../../i18n/my'
import { cutRows, middleSize, orderedSizes, qtyTotal, shapeOf, sheetLayout, usedFabrics } from '../../proto/cutOrder'
import { FABRIC_LABEL, pieceColor } from '../../proto/patternImport'
import type { CutJob, CutOrder } from '../../data/patterns'
import { MarkerSvg, PieceSvg } from './PatternSvg'
import './cutSheet.css'

function Two({ th, vars, className = '' }: { th: string; vars?: Vars; className?: string }) {
  const my = th in MY ? translate('my', th, vars) : null
  const thai = translate('th', th, vars)
  if (!my) return <span className={`cs-two ${className}`}><b>{thai}</b></span>
  return <span className={`cs-two ${className}`}><b>{my}</b><small>{thai}</small></span>
}

const Badge = ({ i, small }: { i: number; small?: boolean }) =>
  <span className={`cs-badge${small ? ' sm' : ''}`} style={{ background: pieceColor(i) }}>{i + 1}</span>

const numDate = (iso: string) => {
  const d = new Date(iso.length === 10 ? `${iso}T00:00:00+07:00` : iso)
  return d.toLocaleDateString('en-GB', { timeZone: 'Asia/Bangkok', day: 'numeric', month: 'numeric', year: 'numeric' })
}
const thaiShort = (iso: string) => new Date(iso.length === 10 ? `${iso}T00:00:00+07:00` : iso)
  .toLocaleDateString('th-TH', { timeZone: 'Asia/Bangkok', day: 'numeric', month: 'short', year: '2-digit' })
const DateTwo = ({ iso }: { iso: string }) => <span className="cs-two"><b>{numDate(iso)}</b><small>{thaiShort(iso)}</small></span>
const chunk = <T,>(list: T[], n: number) => Array.from({ length: Math.ceil(list.length / n) }, (_, i) => list.slice(i * n, i * n + n))

function Page({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <section className={`cs-page ${className}`}>{children}</section>
}

export function CutSheet({ job, order }: { job: CutJob; order: CutOrder }) {
  const { data, qty } = order
  const sizes = orderedSizes(data, qty)
  const rows = cutRows(data, qty)
  const mid = middleSize(data, qty)
  const total = qtyTotal(qty)
  const fabrics = usedFabrics(data)
  const perShirt = data.pieces.reduce((a, p) => a + p.per, 0)
  const layout = sheetLayout(rows.length, sizes.length)
  const head = (
    <header className="cs-head">
      <div className="cs-title">
        <Two th="ใบสั่งตัด" className="cs-big" />
        <div>
          <div className="cs-jobno">{job.no}</div>
          <div className="cs-sub">{job.jobName} · {job.customer}</div>
        </div>
      </div>
      <div className="cs-meta">
        <div><Two th="รวม" /><b className="cs-xl">{total.toLocaleString('en-US')} <small>{MY['ตัว']} · ตัว</small></b></div>
        <div><Two th="กำหนดส่ง" /><DateTwo iso={job.due} /></div>
        <div><Two th="ฉบับที่ {n}" vars={{ n: order.seq }} /><DateTwo iso={order.issuedAt} /></div>
      </div>
    </header>
  )
  return (
    <div className={`cs-sheet${layout.dense ? ' cs-dense' : ''}${layout.wide ? ' cs-wide' : ''}`}
      style={{ ['--cs-num' as string]: layout.wide ? '18px' : sizes.length > 5 ? '24px' : '30px' }}>
      {layout.rowPages.map(([from, to], pi) => (
        <Page key={`t${pi}`}>
          {head}
          <div className="cs-body">
            <div className="cs-left">
              <p className="cs-cap"><Two th="1 ตัว = {n} ชิ้น" vars={{ n: perShirt }} /></p>
              {mid && <MarkerSvg size={mid} pieces={data.pieces} className="cs-marker" />}
              {mid && <p className="cs-dim"><Two th="หน้าผ้า {n} ซม. · ยาว {m} ซม." vars={{ n: Math.round(mid.w), m: Math.round(mid.h) }} /> <span className="cs-szb">{mid.id}</span></p>}
              <div className="cs-fabs">
                {fabrics.map(f => (
                  <div key={f}>
                    <span className="cs-fab-pieces">{data.pieces.map((p, i) => (p.fabric === f ? <Badge key={p.key} i={i} small /> : null))}</span>
                    <Two th={FABRIC_LABEL[f]} />
                    {order.fabrics[f] && <span className="cs-fab-name">{order.fabrics[f]}</span>}
                  </div>
                ))}
              </div>
            </div>
            <table className="cs-table">
              <thead>
                <tr>
                  <th className="cs-pc"><Two th="ไซซ์" /></th>
                  {sizes.map(s => <th key={s.id} className="cs-sz">{s.id}</th>)}
                  <th className="cs-tot"><Two th="รวม" /></th>
                </tr>
              </thead>
              <tbody>
                <tr className="cs-shirts">
                  <td className="cs-pc"><Two th="เสื้อ" /> <span className="cs-unit">({MY['ตัว']} · ตัว)</span></td>
                  {sizes.map(s => <td key={s.id}><span className="cs-n">{qty[s.id]}</span></td>)}
                  <td className="cs-tot"><span className="cs-n">{total}</span></td>
                </tr>
                {rows.slice(from, to).map(r => (
                  <tr key={r.piece.key}>
                    <td className="cs-pc" style={{ borderLeft: `3mm solid ${pieceColor(r.index)}` }}>
                      <span className="cs-pcw">
                        <Badge i={r.index} />
                        {mid && <PieceSvg shape={shapeOf(mid, r.piece.key)} piece={r.piece} index={r.index} className="cs-thumb" />}
                        <span>
                          <Two th={r.piece.th} />
                          <span className="cs-fab">{r.piece.per > 1 && <><Two th="ตัวละ {n} ชิ้น" vars={{ n: r.piece.per }} className="cs-inline" /> · </>}{MY[FABRIC_LABEL[r.piece.fabric]]} · {FABRIC_LABEL[r.piece.fabric]}</span>
                        </span>
                      </span>
                    </td>
                    {r.bySize.map(c => <td key={c.size}><span className="cs-n">{c.count}</span></td>)}
                    <td className="cs-tot"><span className="cs-n">{r.total}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {pi === layout.rowPages.length - 1 && (
            <footer className="cs-foot">
              <div className="cs-note"><Two th="หมายเหตุ" /> <span>{order.note}</span></div>
              <div className="cs-sign"><Two th="ผู้ตัด" /><span className="cs-line" /><Two th="วันที่" /><span className="cs-line short" /></div>
              <div className="cs-sign"><Two th="ผู้ตรวจ" /><span className="cs-line" /></div>
            </footer>
          )}
        </Page>
      ))}
      {chunk(sizes, 4).map((group, gi) => (
        <Page key={gi} className="cs-markers-page">
          <div className="cs-h2">
            <Two th="ผังวางตัดแต่ละไซซ์" className="cs-big" />
            <span className="cs-jobno sm">{job.no}</span>
            <span className="cs-legend">{data.pieces.map((p, i) => <span key={p.key} className="cs-lg"><Badge i={i} small /><Two th={p.th} /></span>)}</span>
          </div>
          <div className="cs-mks">
            {group.map(s => (
              <figure key={s.id} className="cs-mkc">
                <figcaption className="cs-mkh">
                  <span className="cs-szb">{s.id}</span>
                  <Two th="ตัด {n} ตัว" vars={{ n: qty[s.id] ?? 0 }} />
                  <span className="cs-muted"><Two th="หน้าผ้า {n} ซม. · ยาว {m} ซม." vars={{ n: Math.round(s.w), m: Math.round(s.h) }} /></span>
                </figcaption>
                <MarkerSvg size={s} pieces={data.pieces} className="cs-marker" />
              </figure>
            ))}
          </div>
        </Page>
      ))}
    </div>
  )
}
