import { FACTORY_NAME, qtyText, thaiBuddhistDate, type PurchaseOrder } from '../../data/purchase'

// ใบที่ส่งร้าน/เก็บแฟ้ม ไม่มีราคาและชื่อลูกค้า (เห็นเฉพาะในระบบ)
export function PoSheet({ po, product, names }: { po: PurchaseOrder; product: string; names: ReadonlyMap<string, string> }) {
  const issuer = po.issuedBy ? names.get(po.issuedBy) ?? '' : ''
  return (
    <table className="po-page">
      <thead><tr><td className="po-gap" /></tr></thead>
      <tfoot><tr><td className="po-gap" /></tr></tfoot>
      <tbody>
        <tr>
          <td className="po-body">
            <div className="po-sheet">
              <div className="po-head">
                <div className="po-brand">
                  <img className="po-logo" src="/logo.webp" alt={FACTORY_NAME} />
                  <h1>ใบจัดซื้อ</h1>
                </div>
                <div className="po-right">
                  <div className="po-no">{po.docNo}</div>
                  <div>วันที่ {thaiBuddhistDate(new Date(po.issuedAt))}</div>
                </div>
              </div>
              <div className="po-meta">
                <div><b>ร้าน / คู่ค้า:</b> {po.supplier ?? '-'}</div>
                <div><b>งาน:</b> {po.job?.no ?? '-'}</div>
                <div><b>สินค้า:</b> {product || '-'}</div>
                <div><b>ส่งที่:</b> โรงงาน{FACTORY_NAME}</div>
                <div><b>ผู้ออกใบ:</b> {issuer || '-'}</div>
              </div>
              <table>
                <thead>
                  <tr><th className="w-no">ที่</th><th>วัตถุดิบ</th><th>รายละเอียด</th><th className="num w-qty">จำนวน</th><th className="w-got">ได้รับ</th></tr>
                </thead>
                <tbody>
                  {po.lines.map((l, i) => (
                    <tr key={l.id}>
                      <td>{i + 1}</td>
                      <td>{l.name}</td>
                      <td>{l.note ?? ''}</td>
                      <td className="num">{qtyText(l.qty)} {l.unit}</td>
                      <td>{l.receivedAt ? '✓' : ''}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {po.note && <p className="po-note"><b>หมายเหตุ:</b> {po.note}</p>}
              <div className="po-sign">
                <div>ผู้ออกใบ</div>
                <div>ผู้สั่งซื้อ / จัดซื้อ</div>
              </div>
            </div>
          </td>
        </tr>
      </tbody>
    </table>
  )
}
