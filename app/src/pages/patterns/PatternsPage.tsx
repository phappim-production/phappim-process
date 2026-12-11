import { useCallback, useEffect, useRef, useState } from 'react'
import { Card } from '../../components/ui'
import { dangerBtn, primaryBtn, secondaryBtn } from '../../components/Dialog'
import { IconScissors } from '../../components/icons'
import { canEditPatterns, type EmployeeRole } from '../../auth/access'
import { thaiError, type ProductRow } from '../../data/live'
import { boardStatics } from '../../data/lookups'
import { archivePattern, loadPatterns, readPatternFile, type PatternFile } from '../../data/patterns'
import { middleSize, sizeRange, type PatternRow } from '../../proto/cutOrder'
import { FABRIC_LABEL, pieceColor } from '../../proto/patternImport'
import { MarkerSvg } from '../cut-order/PatternSvg'
import { PatternEditor } from './PatternEditor'

type Load = { status: 'loading' } | { status: 'error'; message: string } | { status: 'ready'; patterns: PatternRow[]; products: ProductRow[] }
type Editing = { kind: 'import'; file: PatternFile; fileName: string } | { kind: 'edit'; pattern: PatternRow }

export default function PatternsPage({ role }: { role: EmployeeRole }) {
  const canEdit = canEditPatterns(role)
  const [load, setLoad] = useState<Load>({ status: 'loading' })
  const [nonce, setNonce] = useState(0)
  const [editing, setEditing] = useState<Editing | null>(null)
  const [reading, setReading] = useState(false)
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const reload = useCallback(() => setNonce(n => n + 1), [])

  useEffect(() => {
    let live = true
    void (async () => {
      try {
        const [patterns, statics] = await Promise.all([loadPatterns(), boardStatics.get().catch(() => ({ products: [] as ProductRow[] }))])
        if (live) setLoad({ status: 'ready', patterns, products: statics.products })
      } catch (e) {
        if (live) setLoad({ status: 'error', message: e instanceof Error ? e.message : thaiError(undefined) })
      }
    })()
    return () => { live = false }
  }, [nonce])

  const pick = async (file: File | undefined) => {
    if (!file) return
    setReading(true)
    setMessage(null)
    const res = await readPatternFile(file)
    setReading(false)
    if (fileInput.current) fileInput.current.value = ''
    if (res.ok) setEditing({ kind: 'import', file: res.file, fileName: file.name })
    else setMessage({ ok: false, text: res.reason })
  }

  const products = load.status === 'ready' ? load.products : []
  const productName = (code: string | null) => products.find(p => p.code === code)?.name ?? null

  if (editing && load.status === 'ready') {
    return (
      <div className="mx-auto grid max-w-[1240px] grid-cols-[minmax(0,1fr)] gap-3 p-3 sm:p-5">
        <PatternEditor
          key={editing.kind === 'edit' ? editing.pattern.id : editing.fileName}
          source={editing.kind === 'import' ? { file: editing.file, fileName: editing.fileName } : null}
          pattern={editing.kind === 'edit' ? editing.pattern : null}
          products={products} takenNames={load.patterns.filter(p => editing.kind !== 'edit' || p.id !== editing.pattern.id).map(p => p.name)}
          onCancel={() => setEditing(null)}
          onSaved={name => { setEditing(null); setMessage({ ok: true, text: `บันทึกแพทเทิร์น "${name}" แล้ว` }); reload() }} />
      </div>
    )
  }

  return (
    <div className="mx-auto grid max-w-[1240px] grid-cols-[minmax(0,1fr)] gap-3 p-3 sm:p-5">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="mr-auto text-xl font-bold">คลังแพทเทิร์น</h1>
        {canEdit && (
          <>
            <input ref={fileInput} type="file" accept=".ai,.pdf,application/pdf,application/postscript" className="hidden" onChange={e => void pick(e.target.files?.[0])} />
            <button type="button" className={primaryBtn} disabled={reading || load.status !== 'ready'} onClick={() => fileInput.current?.click()}>
              <IconScissors className="size-5" />{reading ? 'กำลังอ่านไฟล์…' : 'นำเข้าไฟล์ .ai'}
            </button>
          </>
        )}
      </div>
      <p className="text-muted">
        แพทเทิร์นที่ใช้ออกใบสั่งตัด · 1 ไฟล์ .ai = 1 แบบ (1 Artboard = 1 ไซซ์) · ไฟล์ต้นฉบับเก็บที่เครื่องฝ่ายผลิตเหมือนเดิม ระบบเก็บเฉพาะเส้นชิ้น
        {!canEdit && ' · ฝ่ายผลิตและแอดมินเป็นคนนำเข้า'}
      </p>
      {message && <p role={message.ok ? 'status' : 'alert'} className={`rounded-xl p-3 font-semibold ${message.ok ? 'bg-ok-soft text-ok' : 'bg-danger-soft text-danger'}`}>{message.text}</p>}
      {load.status === 'loading' && <Card className="p-5"><p role="status" className="text-muted">กำลังโหลด…</p></Card>}
      {load.status === 'error' && (
        <Card className="grid gap-2 p-5">
          <p role="alert" className="text-danger">โหลดไม่สำเร็จ · {load.message}</p>
          <button type="button" className={`${secondaryBtn} justify-self-start`} onClick={() => { setLoad({ status: 'loading' }); reload() }}>ลองอีกครั้ง</button>
        </Card>
      )}
      {load.status === 'ready' && !load.patterns.length && (
        <Card className="grid gap-1 p-5">
          <p className="font-semibold">ยังไม่มีแพทเทิร์น</p>
          <p className="text-muted">{canEdit ? 'กด "นำเข้าไฟล์ .ai" แล้วเลือกไฟล์แพทเทิร์นที่ใช้ตัดจริง' : 'รอฝ่ายผลิตหรือแอดมินนำเข้าไฟล์แพทเทิร์น'}</p>
        </Card>
      )}
      {load.status === 'ready' && load.patterns.length > 0 && (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {load.patterns.map(p => (
            <PatternCard key={p.id} pattern={p} product={productName(p.product)} canEdit={canEdit}
              onEdit={() => setEditing({ kind: 'edit', pattern: p })}
              onArchived={() => { setMessage({ ok: true, text: `ลบ "${p.name}" ออกจากคลังแล้ว · ใบสั่งตัดที่ออกไปแล้วยังเปิดได้` }); reload() }}
              onError={text => setMessage({ ok: false, text })} />
          ))}
        </div>
      )}
    </div>
  )
}

function PatternCard({ pattern: p, product, canEdit, onEdit, onArchived, onError }: {
  pattern: PatternRow; product: string | null; canEdit: boolean; onEdit: () => void; onArchived: () => void; onError: (text: string) => void
}) {
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const qtyAll = Object.fromEntries(p.data.sizes.map(s => [s.id, 1]))
  const mid = middleSize(p.data, qtyAll)
  const archive = async () => {
    setBusy(true)
    const res = await archivePattern(p.id)
    setBusy(false)
    setConfirming(false)
    if (res.ok) onArchived()
    else onError(res.reason)
  }
  return (
    <Card className="grid content-start gap-3 p-4">
      <div>
        <h2 className="text-lg font-bold">{p.name}</h2>
        <p className="text-muted">{[product, `ไซซ์ ${sizeRange(p.data)}`, `${p.data.sizes.length} ไซซ์`].filter(Boolean).join(' · ')}</p>
      </div>
      {mid && <div className="rounded-xl bg-paper p-2 text-muted"><MarkerSvg size={mid} pieces={p.data.pieces} className="mx-auto max-h-48 w-full" /></div>}
      <ul className="flex flex-wrap gap-1.5">
        {p.data.pieces.map((pc, i) => (
          <li key={pc.key} className="inline-flex items-center gap-1.5 rounded-full border border-line px-2 py-0.5 text-sm">
            <span className="size-3 rounded-full" style={{ background: pieceColor(i) }} />{pc.th}{pc.per > 1 ? ` ×${pc.per}` : ''} · {FABRIC_LABEL[pc.fabric]}
          </li>
        ))}
      </ul>
      {p.source && <p className="truncate text-sm text-muted">ไฟล์: {p.source}</p>}
      {canEdit && (
        <div className="flex flex-wrap gap-2">
          <button type="button" className={secondaryBtn} onClick={onEdit} disabled={busy}>แก้ชื่อ / ชิ้น</button>
          {confirming
            ? <>
                <button type="button" className={dangerBtn} onClick={() => void archive()} disabled={busy}>{busy ? 'กำลังลบ…' : 'ยืนยันลบออกจากคลัง'}</button>
                <button type="button" className={secondaryBtn} onClick={() => setConfirming(false)} disabled={busy}>ไม่ลบ</button>
              </>
            : <button type="button" className={dangerBtn} onClick={() => setConfirming(true)}>ลบออกจากคลัง</button>}
        </div>
      )}
    </Card>
  )
}
