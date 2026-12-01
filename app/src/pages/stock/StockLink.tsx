import { useId } from 'react'
import { fieldClass } from '../../components/Dialog'
import { TONE } from '../../components/tone'
import { LEVEL, UNIT, fmtQty, itemLabel, sortItems, stockLevel, type StockItem } from '../../data/stock'

type Act = (name: string, args: Record<string, unknown>, ok: string, withJob?: boolean) => Promise<boolean>

// ดูยอดในสต็อกจากเช็คลิสต์รอผลิต · ไม่ตัดสต็อก (ฝ่ายผลิตเบิกที่หน้าสต็อก)
export function StockLink({ materialId, name, linked, stock, admin, busy, act }: {
  materialId: number; name: string; linked: number | null; stock: readonly StockItem[]; admin: boolean; busy: boolean; act: Act
}) {
  const id = useId()
  const item = stock.find(s => s.id === linked)
  if (!stock.length) return null
  const balance = item && (
    <span className={`text-sm font-medium ${TONE[LEVEL[stockLevel(item)].tone].text}`}>
      ในสต็อก: {itemLabel(item)} เหลือ {fmtQty(item.on_hand)} {UNIT[item.kind]}{stockLevel(item) !== 'ok' ? ` (${LEVEL[stockLevel(item)].label})` : ''}
    </span>
  )
  if (!admin) return balance ?? null
  const options = sortItems(stock).filter(s => s.active || s.id === linked)
  return (
    <div className="grid gap-1 pl-1">
      <label htmlFor={id} className="text-sm text-muted">ดูยอดในสต็อก (ไม่ตัดสต็อก · ฝ่ายผลิตเบิกที่หน้าสต็อก)</label>
      <select id={id} value={linked ?? ''} disabled={busy} className={fieldClass}
        onChange={e => {
          const next = e.target.value ? Number(e.target.value) : null
          const picked = stock.find(s => s.id === next)
          void act('link_material_stock', { p_material_id: materialId, p_item: next },
            picked ? `ผูก "${name}" กับ ${itemLabel(picked)} แล้ว` : `ยกเลิกการผูก "${name}" แล้ว`, false)
        }}>
        <option value="">ไม่ผูกกับของในสต็อก</option>
        {options.map(s => <option key={s.id} value={s.id}>{itemLabel(s)} · เหลือ {fmtQty(s.on_hand)} {UNIT[s.kind]}</option>)}
      </select>
      {balance}
    </div>
  )
}
