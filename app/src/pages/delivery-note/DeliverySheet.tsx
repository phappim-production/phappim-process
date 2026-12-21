import { FACTORY_NAME } from '../../data/purchase'
import { inColumns, PICKUP, SHEET_FITS, TOTAL_ONLY, type DeliveryInfo, type Recipient } from '../../data/deliveryNote'

export type DeliveryMockup = { name: string; url: string }
export type DeliveryJob = { no: string; customer: string; jobName: string; product: string; qty: number; unit: string; mockups: DeliveryMockup[] }
export type DeliveryExtra = { boxes: string; note: string }
export type SheetCopy = 'original' | 'copy'
export type SheetData = { job: DeliveryJob; info: DeliveryInfo; to: Recipient; extra: DeliveryExtra }

// ชื่อนิติบุคคลเดียวกับช่องเซ็นในใบยืนยัน (COMPANY_LEGAL ใน production-confirmation.html)
const COMPANY_LEGAL = 'บริษัท ภาพพิมพ์142 จำกัด'
const COPY: Record<SheetCopy, string> = { original: 'ต้นฉบับ (ตัวจริง)', copy: 'สำเนา' }

const Blank = ({ lines = 1 }: { lines?: number }) => <>{Array.from({ length: lines }, (_, i) => <span key={i} className="dn-blank" />)}</>

export function DeliverySheet({ copy, fit, job, info, to, extra }: SheetData & { copy: SheetCopy; fit: number }) {
  const pickup = info.method === PICKUP
  const { pt, cols, dense } = SHEET_FITS[fit]
  const title = job.jobName || job.product
  const whole = { name: title, color: '', sizes: fit === TOTAL_ONLY && info.items.length > 0 ? `แยกตามใบยืนยันการผลิตเลขที่ ${job.no}` : '', qty: job.qty }
  const rows = (fit === TOTAL_ONLY || info.items.length === 0 ? [whole] : info.items).map((r, i) => ({ ...r, no: i + 1 }))
  const qty = (n: number) => `${n.toLocaleString('th-TH')} ${job.unit}`
  return (
    <div className={`po-sheet dn-sheet ${dense ? 'dn-dense' : ''}`}>
      <div className="po-head">
        <div className="po-brand">
          <img className="po-logo" src="/logo.webp" alt={FACTORY_NAME} />
          <div className="dn-title"><h1>ใบจัดส่งสินค้า</h1><div>{COMPANY_LEGAL}</div></div>
        </div>
        <div className={`dn-copy dn-copy-${copy}`}>{COPY[copy]}</div>
      </div>
      <div className="dn-doc"><span>เลขที่ <b className="dn-no">{job.no}</b></span><span>งาน <b>{title}</b></span></div>

      <div className="dn-to">
        <div className="dn-who">
          <div className="dn-customer">{pickup ? 'ลูกค้า' : 'ส่งถึง'}: {job.customer}</div>
          <div><b>ผู้ติดต่อ:</b> {to.contact.trim() || <Blank />}</div>
          <div className="dn-phone"><b>โทร:</b> {to.phone.trim() || <Blank />}</div>
          {!pickup && <div className="dn-address"><b>ที่อยู่:</b> {to.address.trim() || <Blank lines={2} />}</div>}
        </div>
        <div className={`dn-mockups ${job.mockups.length > 1 ? 'dn-many' : ''}`}>
          {job.mockups.map((m, i) => <img key={m.url} src={m.url} alt={`ม็อคอัพ ${i + 1} ${m.name}`} />)}
          {job.mockups.length === 0 && <span>ไม่มีรูปม็อคอัพ</span>}
        </div>
        <div className="dn-note"><b>หมายเหตุ:</b> {extra.note.trim() || <Blank lines={2} />}</div>
      </div>

      <div className="po-meta">
        <div><b>การรับสินค้า:</b> {info.method || <Blank />}</div>
        <div><b>จำนวนกล่อง / ถุง:</b> {extra.boxes || <Blank />}</div>
        <div className="dn-wide"><b>ติดต่อโรงงาน:</b> {info.admin || info.adminPhone ? <>{info.admin} <span className="dn-tel">{info.adminPhone}</span></> : <Blank />}</div>
      </div>

      <div className="dn-goods" style={{ fontSize: `${pt}pt`, gridTemplateColumns: `repeat(${Math.max(1, cols)}, minmax(0, 1fr))` }}>
        {inColumns(rows, cols).map(part => (
          <table key={part[0].no}>
            <thead><tr><th className="w-no">ที่</th><th>รายการ</th><th className="num w-qty">จำนวน</th></tr></thead>
            <tbody>
              {part.map(r => (
                <tr key={r.no}>
                  <td>{r.no}</td>
                  <td>{[[r.name, r.color].filter(Boolean).join(' · ') || title, r.sizes].filter(Boolean).join(' : ')}</td>
                  <td className="num">{qty(r.qty)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ))}
      </div>
      <div className="dn-total"><span>รวมทั้งหมด</span><span>{qty(job.qty)}</span></div>

      <div className="dn-check">
        <span>☐ ได้รับสินค้าตามรายการข้างต้นครบถ้วน สภาพเรียบร้อย</span>
        <span>☐ ไม่ครบ / เสียหาย ระบุ <Blank /></span>
      </div>
      <div className="dn-signs">
        {(['ผู้ส่งสินค้า', 'ผู้รับสินค้า'] as const).map(who => (
          <div key={who}>
            <div>ลงชื่อ <span className="dn-blank" /> {who}</div>
            <div>( <span className="dn-blank" /> )</div>
            <div>วันที่ ____/____/______ เวลา ______ น.</div>
          </div>
        ))}
      </div>
      <p className="dn-foot">เอกสารนี้ทำขึ้น 2 ฉบับ มีข้อความตรงกัน · ต้นฉบับให้ลูกค้า · สำเนาเก็บที่โรงงาน · ลงชื่อทั้ง 2 ฉบับ</p>
    </div>
  )
}

/** ระยะขอบกระดาษมาจากแถวว่างหัว-ท้ายเหมือนใบจัดซื้อ (ดู poSheet.css) */
export function DeliveryPrintPage(props: SheetData & { copy: SheetCopy; fit: number }) {
  return (
    <table className="po-page dn-page">
      <thead><tr><td className="po-gap" /></tr></thead>
      <tfoot><tr><td className="po-gap" /></tr></tfoot>
      <tbody><tr><td className="po-body"><DeliverySheet {...props} /></td></tr></tbody>
    </table>
  )
}
