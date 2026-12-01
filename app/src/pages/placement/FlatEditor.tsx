import { useState } from 'react'
import { Card, pillGroup, pillItem, pillOff, pillOn } from '../../components/ui'
import { dangerBtn, secondaryBtn } from '../../components/Dialog'
import {
  centerLogo, defaultFlatLogo, flatWarnings, JOIN_LABEL, logoAspect, logoHeight, newPiece, pieceLabel, sectionsMismatch, sectionsOf, setJoins, setSection,
  type FlatLogo, type JoinDir, type Piece,
} from '../../proto/flatPiece'
import type { Logo } from '../../proto/placement'
import { FlatStage } from './FlatStage'
import { cm } from './format'

const uid = (p: string) => `${p}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
const f1 = (v: number) => (Math.round(v * 10) / 10).toFixed(1)

const MAX_PIECES = 20
const MAX_FLAT_LOGOS = 40

// ค่าที่ใช้ไม่ได้ต้องเด้งกลับเป็นค่าจริง ไม่งั้นช่องแสดงตัวเลขที่ไม่ได้บันทึก
function NumInput({ label, value, unit = 'ซม.', disabled, min = 0, step = 0.1, onCommit, hint }: {
  label: string; value: number; unit?: string; disabled?: boolean; min?: number; step?: number; onCommit: (v: number) => string | void; hint?: string
}) {
  const [error, setError] = useState('')
  const shown = (v: number) => (unit === 'ผืน' ? String(v) : f1(v))
  const commit = (el: HTMLInputElement) => {
    const raw = el.value, v = Number(raw)
    if (raw.trim() !== '' && Number.isFinite(v) && v === value) { setError(''); return }
    const valid = raw.trim() !== '' && Number.isFinite(v) && v >= min
    const reason = valid ? onCommit(v) : (min > 0 ? `ต้องเป็นตัวเลขตั้งแต่ ${min} ขึ้นไป` : 'ต้องเป็นตัวเลข')
    if (!reason) { setError(''); return }
    el.value = shown(value)
    setError(`ใช้ ${raw || 'ค่าว่าง'} ไม่ได้ · ${reason}`)
  }
  return (
    <label className="grid gap-1 text-sm font-semibold text-muted">
      <span>{label}</span>
      <span className="flex items-center rounded-xl border border-line bg-card">
        <input key={`${label}-${value}`} type="number" inputMode="decimal" step={step} min={min} defaultValue={shown(value)} disabled={disabled}
          className="min-h-12 w-full min-w-0 rounded-xl bg-transparent px-3 text-base font-semibold text-ink tabular-nums disabled:text-muted"
          onBlur={e => commit(e.target)} onKeyDown={e => { if (e.key === 'Enter') commit(e.currentTarget) }} />
        <span className="px-3 text-sm">{unit}</span>
      </span>
      {error && <span role="alert" className="text-xs font-normal text-danger">{error}</span>}
      {hint && <span className="text-xs font-normal">{hint}</span>}
    </label>
  )
}

export function FlatEditor({ pieces, list, logos, urls, color, canEdit, busy, onChange, onUpload, onAssignLogo }: {
  pieces: Piece[]; list: FlatLogo[]; logos: Record<string, Logo>; urls: ReadonlyMap<string, string>; color: string
  canEdit: boolean; busy: boolean
  onChange: (pieces: Piece[], list: FlatLogo[]) => void
  onUpload: (file: File) => Promise<string | null>
  onAssignLogo: (flatLogoId: string, logoId: string) => void
}) {
  const [pieceId, setPieceId] = useState(pieces[0]?.id ?? '')
  const piece = pieces.find(p => p.id === pieceId) ?? pieces[0] ?? null
  const onPiece = piece ? list.filter(l => l.pieceId === piece.id) : []
  const [sel, setSel] = useState<string | null>(onPiece[0]?.id ?? null)
  const logo = onPiece.find(l => l.id === sel) ?? null
  const numberOf = (l: FlatLogo) => list.indexOf(l) + 1

  const putPiece = (p: Piece) => onChange(pieces.map(x => (x.id === p.id ? p : x)), list)
  const putLogo = (l: FlatLogo) => onChange(pieces, list.map(x => (x.id === l.id ? l : x)))
  const addPiece = () => {
    const p = newPiece(uid('pc'), piece?.w ?? 100, piece?.h ?? 60, piece?.qty ?? 1)
    onChange([...pieces, { ...p, hem: piece?.hem ?? 2 }], list)
    setPieceId(p.id)
    setSel(null)
  }
  const addLogo = () => {
    if (!piece) return
    const l = defaultFlatLogo(piece, uid('fl'), logo?.logoId ?? '', 0, logos)
    onChange(pieces, [...list, l])
    setSel(l.id)
  }
  const upload = async (file: File) => {
    if (!logo) return
    const target = logo.id
    const id = await onUpload(file)
    if (id) onAssignLogo(target, id)
  }

  if (!piece) {
    return (
      <Card className="grid justify-items-start gap-3 p-5">
        <p>ยังไม่มีขนาดผืน{canEdit ? ' · เริ่มจากเพิ่มขนาดผืนที่จะรีด' : ''}</p>
        {canEdit && <button type="button" className={secondaryBtn} onClick={addPiece}>+ เพิ่มขนาดผืน</button>}
      </Card>
    )
  }
  const h = logo ? logoHeight(logo, logos) : 0
  const warns = logo ? flatWarnings(piece, logo, list, logos) : []
  const mismatch = sectionsMismatch(piece)

  return (
    <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_380px]">
      <div className="grid min-w-0 content-start gap-3">
        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="ขนาดผืน">
          {pieces.map(p => {
            const nW = list.filter(l => l.pieceId === p.id && flatWarnings(p, l, list, logos).length).length
            return (
              <button key={p.id} type="button" role="radio" aria-checked={p.id === piece.id} onClick={() => { setPieceId(p.id); setSel(list.find(l => l.pieceId === p.id)?.id ?? null) }}
                className={`relative grid min-h-12 rounded-xl border px-3 py-1 text-left leading-tight ${p.id === piece.id ? 'border-ink bg-ink text-white' : 'border-line bg-card'}`}>
                <span className="font-bold">{pieceLabel(p, pieces)}</span>
                <span className={`text-xs ${p.id === piece.id ? 'text-white/80' : 'text-muted'}`}>{f1(p.w)} × {f1(p.h)} ซม. · {p.qty} ผืน{p.joins > 1 ? ` · ต่อ ${p.joins} ตอน` : ''}</span>
                {nW > 0 && <span className="absolute -right-1 -top-1 size-3 rounded-full border-2 border-card bg-warn" aria-label="มีคำเตือน" />}
              </button>
            )
          })}
          {canEdit && <button type="button" className={`${secondaryBtn} min-h-12 px-4`} onClick={addPiece} disabled={pieces.length >= MAX_PIECES}>
            {pieces.length >= MAX_PIECES ? `ครบ ${MAX_PIECES} ขนาดแล้ว` : '+ เพิ่มขนาดผืน'}</button>}
        </div>
        <div className="relative overflow-hidden rounded-2xl">
          <FlatStage piece={piece} list={onPiece} logos={logos} urls={urls} color={color} selected={sel} dimsFor="selected" numberOf={numberOf}
            onSelect={setSel} onChange={canEdit ? putLogo : undefined} />
          <p className="pointer-events-none absolute bottom-2 left-3 text-xs text-white/70">
            เส้นแดง = รอยต่อผ้า (พื้นแดงจาง = ห้ามรีดทับ) · เส้นประในผืน = ขอบพับ{canEdit ? ' · ลากโลโก้เพื่อย้าย ลากมุมเพื่อย่อ/ขยาย' : ''}
          </p>
        </div>
      </div>

      <div className="grid min-w-0 content-start gap-3">
        <Card className="grid gap-3 p-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-lg font-bold">① ขนาดผืน · {pieceLabel(piece, pieces)}</h2>
            {canEdit && pieces.length > 1 && (
              <button type="button" className={`${dangerBtn} min-h-11 px-4`}
                onClick={() => { onChange(pieces.filter(p => p.id !== piece.id), list.filter(l => l.pieceId !== piece.id)); setPieceId(pieces.find(p => p.id !== piece.id)?.id ?? '') }}>ลบผืนนี้</button>
            )}
          </div>
          <label className="grid gap-1 text-sm font-semibold text-muted">ชื่อ (ไม่บังคับ)
            <input key={piece.id} defaultValue={piece.name} disabled={!canEdit} placeholder="เช่น ป้ายหน้าร้าน" className="min-h-12 rounded-xl border border-line bg-card px-3 text-base text-ink"
              onBlur={e => { if (e.target.value.trim() !== piece.name) putPiece({ ...piece, name: e.target.value.trim() }) }} />
          </label>
          <div className="grid grid-cols-2 gap-2">
            <NumInput label="กว้าง" value={piece.w} min={1} disabled={!canEdit} onCommit={v => putPiece({ ...piece, w: v, sections: piece.dir === 'v' ? [] : piece.sections })} />
            <NumInput label="สูง" value={piece.h} min={1} disabled={!canEdit} onCommit={v => putPiece({ ...piece, h: v, sections: piece.dir === 'h' ? [] : piece.sections })} />
            <NumInput label="จำนวน" value={piece.qty} unit="ผืน" step={1} disabled={!canEdit} onCommit={v => putPiece({ ...piece, qty: Math.floor(v) })} />
            <NumInput label="ขอบพับ / เก็บขอบ" value={piece.hem} disabled={!canEdit} onCommit={v => putPiece({ ...piece, hem: v })} hint="โลโก้ต้องห่างขอบอย่างน้อยเท่านี้" />
          </div>
          <div className="grid gap-1">
            <span className="text-sm font-semibold text-muted">ผ้าต่อไหม</span>
            <span className={pillGroup} role="radiogroup" aria-label="ผ้าต่อไหม">
              <button type="button" role="radio" aria-checked={piece.joins === 1} disabled={!canEdit} className={`${pillItem} ${piece.joins === 1 ? pillOn : pillOff}`} onClick={() => putPiece(setJoins(piece, 1))}>ไม่ต่อ (ผ้าผืนเดียว)</button>
              <button type="button" role="radio" aria-checked={piece.joins > 1} disabled={!canEdit} className={`${pillItem} ${piece.joins > 1 ? pillOn : pillOff}`} onClick={() => { if (piece.joins === 1) putPiece(setJoins(piece, 2)) }}>ต่อผ้า</button>
            </span>
          </div>
          {piece.joins > 1 && (
            <div className="grid gap-3 rounded-xl bg-paper p-3">
              <div className="flex items-center gap-2">
                <span className="font-semibold">ต่อกัน</span>
                <button type="button" aria-label="ลดจำนวนตอน" disabled={!canEdit || piece.joins <= 2} className={`${secondaryBtn} min-h-11 w-11 px-0`} onClick={() => putPiece(setJoins(piece, piece.joins - 1))}>−</button>
                <span className="min-w-16 text-center text-lg font-bold tabular-nums">{piece.joins} ตอน</span>
                <button type="button" aria-label="เพิ่มจำนวนตอน" disabled={!canEdit || piece.joins >= 10} className={`${secondaryBtn} min-h-11 w-11 px-0`} onClick={() => putPiece(setJoins(piece, piece.joins + 1))}>+</button>
              </div>
              <span className={`${pillGroup} flex-wrap`} role="radiogroup" aria-label="แนวต่อผ้า">
                {(['v', 'h'] as JoinDir[]).map(d => (
                  <button key={d} type="button" role="radio" aria-checked={piece.dir === d} disabled={!canEdit} className={`${pillItem} text-sm ${piece.dir === d ? pillOn : pillOff}`}
                    onClick={() => putPiece({ ...piece, dir: d, sections: [] })}>{JOIN_LABEL[d]}</button>
                ))}
              </span>
              <div className="grid grid-cols-2 gap-2">
                {sectionsOf(piece).map((s, i, all) => i < all.length - 1
                  ? <NumInput key={`${piece.id}-${i}`} label={`ตอน ${i + 1}`} value={s} min={1} disabled={!canEdit} onCommit={v => { const next = setSection(piece, i, v); if (next === piece) return `ตอนที่เหลือต้องยาวกว่า 0 ซม. (ผืนยาว ${f1(piece.dir === 'v' ? piece.w : piece.h)} ซม.)`; putPiece(next) }} />
                  : <div key={`${piece.id}-${i}`} className="grid gap-1 text-sm font-semibold text-muted"><span>ตอน {i + 1} (ที่เหลือ)</span><span className="flex min-h-12 items-center rounded-xl bg-card px-3 text-base text-ink tabular-nums">{cm(s)}</span></div>)}
              </div>
              {mismatch !== 0 && <p className="text-sm text-danger">ผลรวมตอนไม่เท่าผืน ({mismatch > 0 ? '+' : ''}{mismatch} ซม.) ระบบแบ่งเท่ากันให้แทน</p>}
              <NumInput label="ห้ามรีดใกล้ตะเข็บ (แต่ละข้าง)" value={piece.seamGap} disabled={!canEdit} onCommit={v => putPiece({ ...piece, seamGap: v })} />
            </div>
          )}
        </Card>

        <Card className="grid gap-3 p-4">
          <h2 className="text-lg font-bold">② โลโก้บนผืนนี้</h2>
          <div className="grid gap-2">
            {onPiece.map(l => {
              const nW = flatWarnings(piece, l, list, logos).length
              const url = logos[l.logoId] ? urls.get(logos[l.logoId].path) : undefined
              return (
                <button key={l.id} type="button" aria-pressed={l.id === sel} onClick={() => setSel(l.id)}
                  className={`flex min-h-14 items-center gap-3 rounded-xl border px-3 text-left ${l.id === sel ? 'border-brand bg-brand-soft' : 'border-line bg-card'}`}>
                  <span className="grid size-7 shrink-0 place-items-center rounded-full bg-st-print text-sm font-bold text-white">{numberOf(l)}</span>
                  {url ? <img src={url} alt="" className="h-8 w-10 shrink-0 object-contain" /> : <span className="h-8 w-10 shrink-0 rounded border border-dashed border-st-print" />}
                  <span className="min-w-0 flex-1 text-sm"><b className="block text-base">{f1(l.w)} × {f1(logoHeight(l, logos))} ซม.</b><span className="text-muted">ห่างขอบบน {f1(l.top)} · ขอบซ้าย {f1(l.left)}</span></span>
                  {nW > 0 && <span className="text-sm font-semibold text-warn">⚠ {nW}</span>}
                </button>
              )
            })}
            {!onPiece.length && <p className="text-muted">ยังไม่มีโลโก้บนผืนนี้</p>}
          </div>
          {canEdit && <button type="button" className={secondaryBtn} onClick={addLogo} disabled={list.length >= MAX_FLAT_LOGOS}>
            {list.length >= MAX_FLAT_LOGOS ? `ครบ ${MAX_FLAT_LOGOS} โลโก้ต่องานแล้ว` : '+ เพิ่มโลโก้ (วางกลางผืน)'}</button>}
        </Card>

        {logo && (
          <Card className="grid gap-3 p-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-lg font-bold">③ โลโก้ {numberOf(logo)}</h2>
              {canEdit && <button type="button" className={`${dangerBtn} min-h-11 px-4`} onClick={() => { onChange(pieces, list.filter(l => l.id !== logo.id)); setSel(null) }}>ลบ</button>}
            </div>
            {canEdit && (
              <div className="flex flex-wrap items-center gap-2">
                <label className={`${secondaryBtn} cursor-pointer`}>
                  {busy ? 'กำลังอัปโหลด…' : logos[logo.logoId] ? 'เปลี่ยนโลโก้' : 'อัปโหลดโลโก้'}
                  <input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" disabled={busy}
                    onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void upload(f) }} />
                </label>
                {Object.keys(logos).length > 0 && (
                  <select aria-label="ใช้โลโก้ที่อัปโหลดแล้ว" className="min-h-12 min-w-0 flex-1 rounded-xl border border-line bg-card px-3" value={logo.logoId}
                    onChange={e => putLogo({ ...logo, logoId: e.target.value })}>
                    <option value="">ยังไม่เลือกโลโก้</option>
                    {Object.entries(logos).map(([id, l]) => <option key={id} value={id}>{l.name || id}</option>)}
                  </select>
                )}
              </div>
            )}
            {!logos[logo.logoId] && <p className="rounded-lg bg-info-soft px-3 py-1.5 text-sm text-info">ยังไม่ได้แนบโลโก้ · ความสูงเป็นค่าประมาณ (สัดส่วน 1.6 : 1)</p>}
            <div className="grid grid-cols-2 gap-2">
              <NumInput label="กว้าง" value={logo.w} min={1} disabled={!canEdit} onCommit={v => putLogo({ ...logo, w: v })} />
              <NumInput label="สูง" value={h} min={1} disabled={!canEdit} onCommit={v => putLogo({ ...logo, w: Math.round(v * logoAspect(logo, logos) * 10) / 10 })} />
              <NumInput label="ห่างขอบบน" value={logo.top} disabled={!canEdit} onCommit={v => putLogo({ ...logo, top: v })} />
              <NumInput label="ห่างขอบซ้าย" value={logo.left} disabled={!canEdit} onCommit={v => putLogo({ ...logo, left: v })} />
            </div>
            {canEdit && (
              <div className="flex flex-wrap gap-2">
                <button type="button" className={`${secondaryBtn} min-h-11 px-4 text-sm`} onClick={() => putLogo(centerLogo(piece, logo, logos, 'x'))}>จัดกึ่งกลางซ้าย–ขวา</button>
                <button type="button" className={`${secondaryBtn} min-h-11 px-4 text-sm`} onClick={() => putLogo(centerLogo(piece, logo, logos, 'y'))}>จัดกึ่งกลางบน–ล่าง</button>
              </div>
            )}
            <dl className="grid gap-1 rounded-xl bg-paper p-3 text-sm">
              <div className="flex justify-between gap-3"><dt className="text-muted">ฟิล์ม DTF</dt><dd className="font-semibold tabular-nums">{cm(logo.w)} × {cm(h)}</dd></div>
              <div className="flex justify-between gap-3"><dt className="text-muted">ห่างขอบขวา</dt><dd className="font-semibold tabular-nums">{cm(piece.w - logo.left - logo.w)}</dd></div>
              <div className="flex justify-between gap-3"><dt className="text-muted">ห่างขอบล่าง</dt><dd className="font-semibold tabular-nums">{cm(piece.h - logo.top - h)}</dd></div>
              <div className="flex justify-between gap-3"><dt className="text-muted">จุดวัด</dt><dd className="text-right">ขอบบนโลโก้ ← ขอบบนผืน · ขอบซ้ายโลโก้ ← ขอบซ้ายผืน (ผืนสำเร็จ)</dd></div>
            </dl>
            <div className="grid gap-1" aria-live="polite">
              {warns.length ? warns.map(x => <p key={x} className="rounded-lg bg-warn-soft px-3 py-1.5 text-sm text-warn">⚠ {x}</p>)
                : <p className="text-sm text-ok">✓ วางได้ ไม่ทับรอยต่อและขอบพับ</p>}
            </div>
          </Card>
        )}
      </div>
    </div>
  )
}
