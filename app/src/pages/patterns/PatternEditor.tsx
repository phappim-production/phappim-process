import { useMemo, useState } from 'react'
import { Card } from '../../components/ui'
import { fieldClass, primaryBtn, secondaryBtn } from '../../components/Dialog'
import { IconAlert, IconCheck } from '../../components/icons'
import type { ProductRow } from '../../data/live'
import { savePattern, type PatternFile } from '../../data/patterns'
import type { PatternRow } from '../../proto/cutOrder'
import {
  buildPatternData, FABRIC_LABEL, guessPieces, guessSizes, PATTERN_SIZES, patternIssues, pieceColor,
  type Board, type Fabric, type PatternSize, type PieceDef,
} from '../../proto/patternImport'

const r2 = (n: number) => Math.round(n * 100) / 100
const PER = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]
const stripExt = (name: string) => name.replace(/\.(ai|pdf)$/i, '').trim().slice(0, 120)

function BoardSvg({ board, assign, pieces }: { board: Board; assign: (string | null)[]; pieces: PieceDef[] }) {
  const index = new Map(pieces.map((p, i) => [p.key, i]))
  const badge = Math.min(4.5, Math.max(2.5, board.w / 32))
  return (
    <svg viewBox={`-1 -1 ${r2(board.w + 2)} ${r2(board.h + 2)}`} className="max-h-72 w-full text-muted" role="img" aria-label="เส้นชิ้นในหน้านี้">
      <rect x={0} y={0} width={board.w} height={board.h} fill="white" stroke="currentColor" strokeOpacity={0.4} strokeWidth={0.3} strokeDasharray="1.5 1" />
      {board.shapes.map((s, k) => {
        const i = assign[k] ? index.get(assign[k] as string) ?? -1 : -1
        const color = i >= 0 ? pieceColor(i) : 'currentColor'
        return <path key={k} d={s.d} fill={color} fillOpacity={i >= 0 ? 0.22 : 0.05} stroke={color} strokeWidth={0.4} strokeDasharray={i >= 0 ? undefined : '1 1'} />
      })}
      {board.shapes.map((s, k) => (
        <g key={`n${k}`}>
          <circle cx={s.box.x + s.box.w / 2} cy={s.box.y + s.box.h / 2} r={badge} fill="currentColor" />
          <text x={s.box.x + s.box.w / 2} y={s.box.y + s.box.h / 2} dy="0.36em" textAnchor="middle" fontSize={badge * 1.2} fontWeight={700} fill="white">{k + 1}</text>
        </g>
      ))}
    </svg>
  )
}

export function PatternEditor({ source, pattern, products, takenNames, onCancel, onSaved }: {
  source: { file: PatternFile; fileName: string } | null; pattern: PatternRow | null; products: ProductRow[]; takenNames: string[]
  onCancel: () => void; onSaved: (name: string) => void
}) {
  const boards = useMemo(() => source?.file.boards ?? [], [source])
  const guess = useMemo(() => guessPieces(boards), [boards])
  const [name, setName] = useState(pattern?.name ?? (source ? stripExt(source.fileName) : ''))
  const [product, setProduct] = useState(pattern?.product ?? (guess.pieces[0]?.key === 'front' ? products.find(p => p.code === 'tshirt')?.code ?? '' : ''))
  const [pieces, setPieces] = useState<PieceDef[]>(() => pattern?.data.pieces.map(p => ({ ...p })) ?? guess.pieces)
  const [sizes, setSizes] = useState<(PatternSize | '')[]>(() => {
    return guessSizes(boards, source?.fileName)
  })
  const [assign, setAssign] = useState<(string | null)[][]>(() => guess.assign)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const importing = !!source
  const tee = importing && guess.pieces[0]?.key === 'front'

  const nameClean = name.trim().replace(/\s+/g, ' ')
  const issues = [
    ...(nameClean ? [] : ['ตั้งชื่อแพทเทิร์น']),
    ...(takenNames.some(n => n.trim().toLowerCase() === nameClean.toLowerCase()) ? [`มีแพทเทิร์นชื่อ "${nameClean}" อยู่แล้ว ให้ตั้งชื่ออื่น`] : []),
    ...(importing ? patternIssues(boards, sizes, pieces, assign) : pieces.flatMap((p, i) => (p.th.trim() ? [] : [`ตั้งชื่อชิ้นที่ ${i + 1}`]))),
  ]

  const setPiece = (i: number, next: Partial<PieceDef>) => setPieces(list => list.map((p, k) => (k === i ? { ...p, ...next } : p)))
  const addPiece = () => {
    let n = pieces.length + 1
    while (pieces.some(p => p.key === `p${n}`)) n++
    setPieces(list => [...list, { key: `p${n}`, th: `ชิ้น ${list.length + 1}`, per: 1, fabric: 'main' }])
  }
  const removePiece = (key: string) => {
    setPieces(list => list.filter(p => p.key !== key))
    setAssign(a => a.map(row => row.map(v => (v === key ? null : v))))
  }

  const save = async () => {
    if (issues.length) return
    setBusy(true)
    setError(null)
    const data = importing ? buildPatternData(boards, sizes, pieces, assign) : { pieces: pieces.map(p => ({ ...p, th: p.th.trim() })), sizes: pattern?.data.sizes ?? [] }
    const res = await savePattern({ id: pattern?.id ?? null, version: pattern?.version ?? 0, name: nameClean, product: product || null, source: source?.fileName ?? null, data })
    setBusy(false)
    if (res.ok) onSaved(nameClean)
    else setError(res.reason)
  }

  return (
    <div data-unsaved className="grid gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="mr-auto text-xl font-bold">{importing ? 'นำเข้าแพทเทิร์น' : `แก้แพทเทิร์น · ${pattern?.name}`}</h1>
        <button type="button" className={secondaryBtn} onClick={onCancel} disabled={busy}>ยกเลิก</button>
      </div>
      {importing && <p className="text-muted">ไฟล์ {source.fileName} · {boards.length} หน้า (Artboard)</p>}

      <Card className="grid gap-3 p-4 sm:grid-cols-2 sm:p-5">
        <label className="grid gap-1">
          <span className="font-semibold">ชื่อแพทเทิร์น</span>
          <input value={name} maxLength={120} onChange={e => setName(e.target.value)} placeholder="เช่น เสื้อคอกลม แขนสั้น" className={fieldClass} />
        </label>
        <label className="grid gap-1">
          <span className="font-semibold">ใช้กับสินค้า <span className="font-normal text-muted">(ช่วยเลือกให้ตอนออกใบ)</span></span>
          <select value={product} onChange={e => setProduct(e.target.value)} className={fieldClass}>
            <option value="">ไม่ระบุ</option>
            {products.map(p => <option key={p.code} value={p.code}>{p.name}</option>)}
          </select>
        </label>
      </Card>

      <Card className="grid gap-3 p-4 sm:p-5">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="mr-auto text-lg font-bold">ชิ้นของแพทเทิร์น</h2>
          {importing && pieces.length < 20 && <button type="button" className={secondaryBtn} onClick={addPiece}>เพิ่มชิ้น</button>}
        </div>
        {tee && (
          <p className="flex items-start gap-2 rounded-xl bg-brand-soft p-3 text-brand">
            <IconCheck className="mt-0.5 size-5 shrink-0" />
            <span>ระบบเดาชิ้นเสื้อยืดให้แล้ว (ตัวหน้า = คอลึกกว่า) · ตรวจสีบนผังแต่ละไซซ์ข้างล่างว่าตรง ถ้าไม่ตรงเปลี่ยนที่ช่อง "เส้น"</span>
          </p>
        )}
        <ul className="grid gap-2">
          {pieces.map((p, i) => (
            <li key={p.key} className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-2 rounded-xl border border-line p-2 sm:grid-cols-[auto_minmax(0,1fr)_9rem_10rem_auto]">
              <span className="grid size-9 place-items-center rounded-full font-bold text-white" style={{ background: pieceColor(i) }}>{i + 1}</span>
              <input value={p.th} maxLength={40} aria-label={`ชื่อชิ้นที่ ${i + 1}`} onChange={e => setPiece(i, { th: e.target.value })} className={fieldClass} />
              <label className="col-span-2 flex items-center gap-2 sm:col-span-1">
                <span className="shrink-0 text-sm text-muted">ต่อตัว</span>
                <select value={p.per} onChange={e => setPiece(i, { per: Number(e.target.value) })} className={fieldClass}>
                  {PER.map(n => <option key={n} value={n}>{n} ชิ้น</option>)}
                </select>
              </label>
              <select value={p.fabric} aria-label={`ผ้าของชิ้นที่ ${i + 1}`} onChange={e => setPiece(i, { fabric: e.target.value as Fabric })} className={`${fieldClass} col-span-2 sm:col-span-1`}>
                {(Object.keys(FABRIC_LABEL) as Fabric[]).map(f => <option key={f} value={f}>{FABRIC_LABEL[f]}</option>)}
              </select>
              {importing && pieces.length > 1
                ? <button type="button" className={`${secondaryBtn} col-span-2 sm:col-span-1`} onClick={() => removePiece(p.key)}>ลบชิ้น</button>
                : <span className="hidden sm:block" />}
            </li>
          ))}
        </ul>
      </Card>

      {importing && (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {boards.map((b, i) => (
            <Card key={i} className={`grid content-start gap-2 p-3 ${sizes[i] ? '' : 'opacity-70'}`}>
              <div className="flex items-center gap-2">
                <span className="font-semibold whitespace-nowrap">หน้า {i + 1}</span>
                <select value={sizes[i]} aria-label={`ไซซ์ของหน้า ${i + 1}`} className={`${fieldClass} ml-auto w-auto font-bold`}
                  onChange={e => setSizes(list => list.map((v, k) => (k === i ? e.target.value as PatternSize | '' : v)))}>
                  <option value="">ไม่ใช้หน้านี้</option>
                  {PATTERN_SIZES.map(s => <option key={s} value={s}>ไซซ์ {s}</option>)}
                </select>
              </div>
              {b.label && <p className="m-0 text-sm text-muted">ในไฟล์เขียนว่า “{b.label}”</p>}
              <div className="grid grid-cols-[5rem_minmax(0,1fr)] items-start gap-2">
                <figure className="m-0 grid gap-0.5 text-center text-xs text-muted">
                  <img src={source.file.thumbs[i]} alt={`ไฟล์จริงหน้า ${i + 1}`} className="w-full rounded border border-line bg-white" />
                  <figcaption>ไฟล์จริง</figcaption>
                </figure>
                <BoardSvg board={b} assign={assign[i] ?? []} pieces={pieces} />
              </div>
              <p className="text-sm text-muted">หน้าผ้า {Math.round(b.w)} ซม. · ยาว {Math.round(b.h)} ซม. · {b.shapes.length} เส้น</p>
              {sizes[i] && b.shapes.length > 0 && (
                <div className="grid grid-cols-2 gap-2">
                  {b.shapes.map((_, k) => (
                    <label key={k} className="grid gap-0.5">
                      <span className="text-sm font-semibold">เส้น {k + 1}</span>
                      <select value={assign[i]?.[k] ?? ''} className={fieldClass}
                        onChange={e => setAssign(a => a.map((row, r) => (r === i ? row.map((v, c) => (c === k ? e.target.value || null : v)) : row)))}>
                        <option value="">ไม่ใช่ชิ้น</option>
                        {pieces.map((p, n) => <option key={p.key} value={p.key}>{n + 1}. {p.th || 'ไม่มีชื่อ'}</option>)}
                      </select>
                    </label>
                  ))}
                </div>
              )}
            </Card>
          ))}
        </div>
      )}

      <Card className="grid gap-2 p-4 sm:p-5">
        {issues.length > 0 && (
          <div role="alert" className="flex items-start gap-2 rounded-xl bg-warn-soft p-3 text-warn">
            <IconAlert className="mt-0.5 size-5 shrink-0" />
            <ul className="grid gap-0.5">{issues.slice(0, 8).map(t => <li key={t}>{t}</li>)}{issues.length > 8 && <li>และอีก {issues.length - 8} ข้อ</li>}</ul>
          </div>
        )}
        {error && <p role="alert" className="text-danger">{error}</p>}
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className={primaryBtn} disabled={busy || issues.length > 0} onClick={() => void save()}>
            {busy ? 'กำลังบันทึก…' : importing ? `บันทึกเข้าคลัง · ${sizes.filter(Boolean).length} ไซซ์` : 'บันทึก'}
          </button>
          {issues.length > 0 && <span className="text-muted">แก้ข้อที่เตือนก่อนจึงบันทึกได้</span>}
        </div>
      </Card>
    </div>
  )
}
