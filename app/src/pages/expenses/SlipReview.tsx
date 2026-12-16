import { primaryBtn, secondaryBtn } from '../../components/Dialog'
import { IconAlertCircle, IconCheck } from '../../components/icons'
import { baht, thaiDay, type ExpenseDraft } from '../../data/expenses'
import { parseAmount } from '../../data/purchase'
import { slipProblem, slipRows, type SlipRow, type SlipState } from '../../data/slipFill'
import type { PastPeople } from '../../data/slipReader'
import { similarName, type SlipField, type SlipRead } from '../../data/slipText'

const FIELD_LABEL: Record<SlipField, string> = { amount: 'จำนวนเงิน', spentOn: 'วันที่จ่าย', receiptNo: 'เลขอ้างอิง', payee: 'ผู้รับเงิน', payer: 'ผู้โอน' }
const STATE_TEXT: Record<SlipRow['state'], string> = { filled: 'กรอกให้แล้ว', check: 'อ่านไม่ชัด ตรวจตัวสะกด', differs: 'ไม่ตรงกับที่ใส่', same: 'ตรงกับที่ใส่', unread: 'ไม่ได้อ่านให้ พิมพ์เอง' }

const shown = (field: SlipField, value: string) => {
  if (field === 'spentOn') return thaiDay(value)
  const n = field === 'amount' ? parseAmount(value) : null
  return n === null ? value : `${baht(n)} บาท`
}

type SlipFieldsProps = {
  slip: SlipState; draft: ExpenseDraft; past: PastPeople; disabled: boolean
  onUse: (field: SlipField, value: string) => void; onConfirm: () => void
}

export function SlipReview({ onRetry, onSkip, ...fields }: SlipFieldsProps & { onRetry: () => void; onSkip: () => void }) {
  const { slip: { result }, disabled } = fields
  if (!result) {
    return (
      <div className="flex flex-wrap items-center gap-3 rounded-xl bg-info-soft p-3 text-info" data-slip="reading">
        <p role="status" className="min-w-0 flex-1 font-semibold">กำลังอ่านสลิป… ครั้งแรกอาจใช้เวลาสักครู่</p>
        <button type="button" className={secondaryBtn} onClick={onSkip}>ไม่รอ พิมพ์เอง</button>
      </div>
    )
  }
  if (result.kind === 'skipped') return null
  if (result.kind === 'failed') {
    return (
      <div className="grid gap-3" data-slip="failed">
        <div className="flex flex-wrap items-center gap-3 rounded-xl bg-warn-soft p-3 text-warn">
          <p role="status" className="min-w-[14rem] flex-1 font-semibold">อ่านสลิปไม่สำเร็จ · รูปเก็บไว้แล้ว · พิมพ์ข้อมูลเองได้</p>
          <button type="button" disabled={disabled} className={secondaryBtn} onClick={onRetry}>ลองอ่านอีกครั้ง</button>
        </div>
        {result.read && <SlipFields {...fields} read={result.read} />}
      </div>
    )
  }
  if (result.kind === 'many') return <p role="status" className="rounded-xl bg-warn-soft p-3 text-warn" data-slip="many">รูปนี้มีมากกว่า 1 สลิป ระบบจึงไม่กรอกให้ · เปลี่ยนเป็นรูปที่มีสลิปเดียว หรือพิมพ์ข้อมูลเองด้านล่าง</p>
  if (result.kind === 'not-slip') return <p role="status" className="rounded-xl bg-paper p-3 text-muted" data-slip="not-slip">ไม่พบ QR ของสลิปธนาคารในรูปนี้ · รูปเก็บไว้แล้ว พิมพ์ข้อมูลเองด้านล่าง · ถ้าเป็นสลิป ให้ใช้รูปที่มีสลิปเดียวและเห็น QR เต็ม</p>
  if (result.kind === 'other-bank') {
    return (
      <div className="grid gap-3" data-slip="other-bank">
        <p role="status" className="rounded-xl bg-warn-soft p-3 text-warn">ตอนนี้อ่านได้เฉพาะสลิปกรุงไทย · ใบนี้ได้เลขอ้างอิงจาก QR อย่างเดียว ช่องอื่นพิมพ์เอง</p>
        <SlipFields {...fields} read={result.read} />
      </div>
    )
  }
  const { amount, spentOn, payee, payer } = result.read
  const blank = !amount && !spentOn && !payee && !payer
  return (
    <div className="grid gap-3" data-slip="read">
      {blank && <p role="status" className="rounded-xl bg-warn-soft p-3 text-warn">อ่านตัวหนังสือในสลิปไม่ออก · ลองใช้รูปที่ตั้งตรงและชัด หรือพิมพ์ข้อมูลเอง</p>}
      <SlipFields {...fields} read={result.read} />
    </div>
  )
}

function SlipFields({ slip, draft, past, disabled, read, onUse, onConfirm }: SlipFieldsProps & { read: SlipRead }) {
  const rows = slipRows(draft, read, slip.filled)
  const done = slipProblem(slip, draft) === null
  return (
    <section aria-label="ข้อมูลที่อ่านจากสลิป" className="grid gap-3 rounded-xl border border-line p-3 sm:grid-cols-[minmax(0,14rem)_minmax(0,1fr)]">
      <a href={slip.photo} target="_blank" rel="noreferrer" className="justify-self-center"><img src={slip.photo} alt="สลิปที่แนบ กดเพื่อดูรูปเต็ม" className="max-h-[70vh] w-full rounded-lg border border-line object-contain" /></a>
      <div className="grid content-start gap-2">
        <h3 className="font-bold">เทียบกับรูปสลิปทุกช่อง</h3>
        <ul className="grid gap-1.5">
          {rows.map(r => {
            const warn = r.state === 'check' || r.state === 'differs' || r.state === 'unread'
            const near = r.read && r.state === 'check' && (r.field === 'payee' || r.field === 'payer') ? similarName(r.read, r.field === 'payee' ? past.payees : past.payers) : null
            return (
              <li key={r.field} data-slip-field={r.field} data-state={r.state} className={`grid gap-1 rounded-lg px-3 py-2 ${warn ? 'bg-warn-soft' : 'bg-paper'}`}>
                <p className="flex flex-wrap items-baseline justify-between gap-x-3">
                  <span className="text-muted">{FIELD_LABEL[r.field]}</span>
                  <span className={`text-sm font-semibold ${warn ? 'text-warn' : 'text-ok'}`}>{STATE_TEXT[r.state]}</span>
                </p>
                {r.read !== null && <p className="text-lg font-bold [overflow-wrap:anywhere]">{shown(r.field, r.read)}</p>}
                {(r.state === 'differs' || r.state === 'unread') && draft[r.field].trim() && <p className="font-semibold text-warn [overflow-wrap:anywhere]">ในฟอร์มเป็น {shown(r.field, draft[r.field])}</p>}
                {r.state === 'differs' && r.read !== null && <button type="button" disabled={disabled} className={`${secondaryBtn} justify-self-start`} onClick={() => onUse(r.field, r.read ?? '')}>ใช้ค่าในสลิป</button>}
                {near && <button type="button" disabled={disabled} className={`${secondaryBtn} justify-self-start text-left [overflow-wrap:anywhere]`} onClick={() => onUse(r.field, near)}>ใช้ชื่อที่เคยบันทึก: {near}</button>}
              </li>
            )
          })}
        </ul>
        {done
          ? <p role="status" className="flex items-center gap-2 rounded-xl bg-ok-soft p-3 font-semibold text-ok"><IconCheck className="size-5 shrink-0" />ตรวจเทียบกับสลิปแล้ว</p>
          : <button type="button" disabled={disabled} className={primaryBtn} onClick={onConfirm} data-slip-confirm><IconAlertCircle className="size-5" />ตรวจแล้ว ตรงกับสลิป</button>}
      </div>
    </section>
  )
}
