import { useState } from 'react'
import { fieldClass, secondaryBtn } from '../../components/Dialog'
import { IconPackage } from '../../components/icons'
import { digitsOnly, numericText } from '../../components/numericInput'
import { Card, CardHeader } from '../../components/ui'
import { useT } from '../../i18n/lang'
import { Tr } from '../../i18n/Tr'
import { boxCount, MAX_BOXES, PACK_KIND_MAX, PACK_KINDS, splitBoxes, type PackKind } from './boxes'

const choice = (on: boolean) => `min-h-12 rounded-xl px-3 font-semibold disabled:opacity-50 ${on ? 'bg-brand text-white' : 'border border-line text-brand hover:bg-brand-soft'}`
const number = new Intl.NumberFormat('th-TH')

interface Props {
  total: number | null
  unit: string
  kind: PackKind
  boxes: string[]
  picked: number
  busy: boolean
  onKind: (kind: PackKind) => void
  onBoxes: (boxes: string[]) => void
  onPick: (box: number) => void
}

export function BoxSplit({ total, unit, kind, boxes, picked, busy, onKind, onBoxes, onPick }: Props) {
  const t = useT()
  const [count, setCount] = useState(String(boxes.length))
  const change = (text: string) => {
    setCount(text)
    const n = boxCount(text)
    if (n !== null && n !== boxes.length) onBoxes(total === null ? Array.from({ length: n }, () => '') : splitBoxes(total, n).map(q => q ? String(q) : ''))
  }
  const sum = boxes.reduce((all, q) => all + Number(q), 0)
  const empty = boxes.findIndex(q => !Number(q))
  const pack = { th: kind.name.trim() || 'แพ็ค' }
  const vars = { sum: number.format(sum), unit: { th: unit }, total: number.format(total ?? 0), n: number.format(Math.abs(sum - (total ?? 0))) }

  return (
    <Card>
      <CardHeader icon={IconPackage} title={<Tr th="แพ็คหลายกล่อง หลายถุง" />} sub={<Tr th="ได้สติกเกอร์แยกใบ บอกลำดับและจำนวนข้างใน" />} />
      <div className="grid gap-3 px-5 pb-5">
        <div role="group" aria-labelledby="pack-kind" className="flex flex-wrap items-center gap-2">
          <span id="pack-kind" className="w-full font-medium"><Tr inline th="แพ็คใส่อะไร" /></span>
          {PACK_KINDS.map(name => (
            <button key={name} type="button" aria-pressed={!kind.custom && kind.name === name} disabled={busy} onClick={() => onKind({ name, custom: false })} className={choice(!kind.custom && kind.name === name)}>
              <Tr inline th={name} />
            </button>
          ))}
          <button type="button" aria-pressed={kind.custom} disabled={busy} onClick={() => { if (!kind.custom) onKind({ name: '', custom: true }) }} className={choice(kind.custom)}>
            <Tr inline th="ระบุเอง" />
          </button>
          {kind.custom && (
            <input type="text" autoFocus={!kind.name} aria-label={t('ชื่อสิ่งที่ใช้แพ็ค')} placeholder={t('เช่น ตะกร้า ลัง ห่อ')} maxLength={PACK_KIND_MAX} disabled={busy} value={kind.name}
              onChange={e => onKind({ name: e.target.value, custom: true })} className={fieldClass} />
          )}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span id="box-count" className="font-medium"><Tr inline th="จำนวน{kind}" vars={{ kind: pack }} /></span>
          <div className="flex items-center gap-2">
            <button type="button" aria-label={t('ลดจำนวน{kind}', { kind: pack })} disabled={busy || boxes.length <= 1} onClick={() => change(String(boxes.length - 1))} className={`${secondaryBtn} w-12 px-0! text-xl`}>−</button>
            <input {...numericText} aria-labelledby="box-count" maxLength={2} disabled={busy} value={count} onChange={e => change(digitsOnly(e.target.value))} className={`${fieldClass} w-20! text-center font-semibold`} />
            <button type="button" aria-label={t('เพิ่มจำนวน{kind}', { kind: pack })} disabled={busy || boxes.length >= MAX_BOXES} onClick={() => change(String(boxes.length + 1))} className={`${secondaryBtn} w-12 px-0! text-xl`}>+</button>
          </div>
        </div>
        {boxCount(count) === null && <p role="alert" className="text-danger"><Tr th="ใส่จำนวน{kind} 1–{max}" vars={{ kind: pack, max: MAX_BOXES }} /></p>}
        {boxes.length > 1 && (
          <>
            <ul className="grid gap-2 sm:grid-cols-2">
              {boxes.map((qty, i) => (
                <li key={i} className="flex items-center gap-2">
                  <button type="button" aria-pressed={picked === i} disabled={busy} onClick={() => onPick(i)}
                    className={`${choice(picked === i)} min-w-24 shrink-0`}>
                    <Tr inline th="{kind} {n}" vars={{ kind: pack, n: i + 1 }} />
                  </button>
                  <input {...numericText} aria-label={t('จำนวนใน{kind} {n}', { kind: pack, n: i + 1 })} maxLength={6} disabled={busy} value={qty} onFocus={() => onPick(i)}
                    onChange={e => onBoxes(boxes.map((q, k) => k === i ? digitsOnly(e.target.value) : q))} className={`${fieldClass} flex-1`} />
                  <span className="shrink-0 text-muted"><Tr inline th={unit} /></span>
                </li>
              ))}
            </ul>
            {!kind.name.trim()
              ? <p role="status" className="rounded-xl bg-warn-soft px-3 py-2 font-medium text-warn"><Tr th="พิมพ์ชื่อสิ่งที่ใช้แพ็คก่อน เช่น ตะกร้า" /></p>
              : empty >= 0
              ? <p role="status" className="rounded-xl bg-warn-soft px-3 py-2 font-medium text-warn"><Tr th="ใส่จำนวนใน{kind} {n} ก่อนพิมพ์" vars={{ kind: pack, n: empty + 1 }} /></p>
              : total === null ? <p role="status" className="text-muted"><Tr th="รวม {sum} {unit} · งานนี้ยังไม่ได้นับหลังตัด" vars={vars} /></p>
              : sum === total ? <p role="status" className="rounded-xl bg-ok-soft px-3 py-2 font-medium text-ok"><Tr th="รวม {sum} {unit} · ครบตามจำนวนงาน" vars={vars} /></p>
              : <p role="status" className="rounded-xl bg-warn-soft px-3 py-2 font-medium text-warn">
                  {sum < total ? <Tr th="รวม {sum} {unit} · ขาด {n} จากจำนวนงาน {total}" vars={vars} /> : <Tr th="รวม {sum} {unit} · เกิน {n} จากจำนวนงาน {total}" vars={vars} />}
                </p>}
            <p className="text-muted"><Tr th="แตะ{kind}ที่ต้องการเพื่อดูหรือพิมพ์ทีละใบ · จำนวนที่แก้ตรงนี้อยู่บนสติกเกอร์เท่านั้น ไม่เปลี่ยนจำนวนในระบบ" vars={{ kind: pack }} /></p>
          </>
        )}
      </div>
    </Card>
  )
}
