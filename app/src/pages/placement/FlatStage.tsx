import { useRef, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import { flatAnnotations, logoHeight, sectionsOf, seamLines, type FlatLogo, type Piece } from '../../proto/flatPiece'
import type { Logo } from '../../proto/placement'
import { Dimensions } from './ShirtStage'
import { cm, isLightColor } from './format'

const n2 = (v: number) => Math.round(v * 100) / 100
const r1 = (v: number) => Math.round(v * 10) / 10
const gridStep = (span: number) => [1, 2, 5, 10, 20].find(s => span / s <= 90) ?? 50

type Drag = { id: string; mode: 'move' | 'resize'; x0: number; y0: number; top0: number; left0: number; w0: number }

export function FlatStage({ piece, list, logos, urls, color, selected, print, dimsFor, numberOf, onSelect, onChange }: {
  piece: Piece; list: FlatLogo[]; logos: Record<string, Logo>; urls: ReadonlyMap<string, string>; color: string
  selected: string | null; print?: boolean; dimsFor: 'selected' | 'all'; numberOf: (l: FlatLogo) => number
  onSelect?: (id: string) => void; onChange?: (l: FlatLogo) => void
}) {
  const svgRef = useRef<SVGSVGElement>(null)
  const drag = useRef<Drag | null>(null)
  const span = Math.max(piece.w, piece.h)
  const pad = Math.max(8, span * 0.09)
  const B = { x: -pad, y: -pad, w: piece.w + pad * 2, h: piece.h + pad * 2 }
  const fs = Math.max(1.2, B.w / (print ? 34 : 60), B.h / 40)
  const step = gridStep(span)
  const light = isLightColor(color)
  const seams = seamLines(piece)
  const secs = sectionsOf(piece)

  const point = (e: ReactPointerEvent) => {
    const svg = svgRef.current, m = svg?.getScreenCTM()
    if (!svg || !m) return null
    const pt = svg.createSVGPoint()
    pt.x = e.clientX
    pt.y = e.clientY
    return pt.matrixTransform(m.inverse())
  }
  const down = (e: ReactPointerEvent<SVGElement>, l: FlatLogo, mode: Drag['mode']) => {
    onSelect?.(l.id)
    if (!onChange) return
    const pt = point(e)
    if (!pt) return
    drag.current = { id: l.id, mode, x0: pt.x, y0: pt.y, top0: l.top, left0: l.left, w0: l.w }
    svgRef.current?.setPointerCapture(e.pointerId)
    e.preventDefault()
    e.stopPropagation()
  }
  const move = (e: ReactPointerEvent<SVGSVGElement>) => {
    const d = drag.current, pt = d && point(e), l = d && list.find(x => x.id === d.id)
    if (!d || !pt || !l || !onChange) return
    const dx = pt.x - d.x0, dy = pt.y - d.y0
    if (d.mode === 'resize') { onChange({ ...l, w: Math.max(1, r1(d.w0 + dx)) }); return }
    let left = r1(d.left0 + dx)
    const centered = r1((piece.w - l.w) / 2)
    if (Math.abs(left - centered) < span / 150) left = centered
    onChange({ ...l, left, top: r1(d.top0 + dy) })
  }
  const up = () => { drag.current = null }

  const grid: ReactNode[] = []
  if (!print) {
    for (let x = Math.ceil(B.x / step) * step; x <= B.x + B.w; x += step) {
      grid.push(<line key={`x${x}`} className={x % (step * 10) === 0 ? 'pl-g10' : x % (step * 5) === 0 ? 'pl-g5' : 'pl-g1'} x1={x} y1={B.y} x2={x} y2={B.y + B.h} vectorEffect="non-scaling-stroke" />)
    }
    for (let y = Math.ceil(B.y / step) * step; y <= B.y + B.h; y += step) {
      grid.push(<line key={`y${y}`} className={y % (step * 10) === 0 ? 'pl-g10' : y % (step * 5) === 0 ? 'pl-g5' : 'pl-g1'} x1={B.x} y1={y} x2={B.x + B.w} y2={y} vectorEffect="non-scaling-stroke" />)
    }
  }
  const outerDims: ReactNode[] = []
  const tick = fs * 0.4
  const dimTop = -fs * 1.6, dimLeft = -fs * 1.6
  const sectionMarks = piece.dir === 'v'
    ? secs.map((s, i) => { const x0 = secs.slice(0, i).reduce((a, b) => a + b, 0); return { a: x0, b: x0 + s, cm: s } })
    : secs.map((s, i) => { const y0 = secs.slice(0, i).reduce((a, b) => a + b, 0); return { a: y0, b: y0 + s, cm: s } })
  outerDims.push(
    <g key="w">
      <path className="pl-dim" d={`M 0 ${n2(dimTop)} H ${n2(piece.w)} M 0 ${n2(dimTop - tick)} V ${n2(dimTop + tick)} M ${n2(piece.w)} ${n2(dimTop - tick)} V ${n2(dimTop + tick)}`} vectorEffect="non-scaling-stroke" />
      <text className="pl-outer-label" x={n2(piece.w / 2)} y={n2(dimTop - fs * 0.5)} fontSize={n2(fs)} textAnchor="middle">กว้าง {cm(piece.w)}</text>
    </g>,
    <g key="h">
      <path className="pl-dim" d={`M ${n2(dimLeft)} 0 V ${n2(piece.h)} M ${n2(dimLeft - tick)} 0 H ${n2(dimLeft + tick)} M ${n2(dimLeft - tick)} ${n2(piece.h)} H ${n2(dimLeft + tick)}`} vectorEffect="non-scaling-stroke" />
      <text className="pl-outer-label" x={n2(dimLeft - fs * 0.5)} y={n2(piece.h / 2)} fontSize={n2(fs)} textAnchor="middle" transform={`rotate(-90 ${n2(dimLeft - fs * 0.5)} ${n2(piece.h / 2)})`}>สูง {cm(piece.h)}</text>
    </g>,
  )
  if (piece.joins > 1) {
    const along = piece.dir === 'v' ? piece.h + fs * 1.6 : piece.w + fs * 1.6
    sectionMarks.forEach((m, i) => {
      const mid = (m.a + m.b) / 2
      outerDims.push(piece.dir === 'v'
        ? <text key={`s${i}`} className="pl-outer-label" x={n2(mid)} y={n2(along + fs * 0.4)} fontSize={n2(fs * 0.85)} textAnchor="middle">ตอน {i + 1}: {cm(m.cm)}</text>
        : <text key={`s${i}`} className="pl-outer-label" x={n2(along)} y={n2(mid)} fontSize={n2(fs * 0.85)} textAnchor="start">ตอน {i + 1}: {cm(m.cm)}</text>)
    })
  }

  const inner = { x: piece.hem, y: piece.hem, w: Math.max(0, piece.w - 2 * piece.hem), h: Math.max(0, piece.h - 2 * piece.hem) }
  return (
    <svg ref={svgRef} viewBox={`${n2(B.x)} ${n2(B.y)} ${n2(B.w)} ${n2(B.h)}`} className={`pl-stage ${print ? 'pl-print-stage' : ''} ${light ? 'pl-light' : 'pl-darkshirt'}`}
      role="img" aria-label={`ผืนผ้า ${cm(piece.w)} × ${cm(piece.h)} พร้อมตำแหน่งโลโก้`} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
      <rect className="pl-bg" x={n2(B.x)} y={n2(B.y)} width={n2(B.w)} height={n2(B.h)} />
      {grid}
      <rect x={0} y={0} width={n2(piece.w)} height={n2(piece.h)} fill={color} className="pl-edge" vectorEffect="non-scaling-stroke" />
      {piece.hem > 0 && <rect x={n2(inner.x)} y={n2(inner.y)} width={n2(inner.w)} height={n2(inner.h)} fill="none" className="pl-seam pl-dash" vectorEffect="non-scaling-stroke" />}
      {seams.map((s, i) => (
        <g key={i}>
          {piece.dir === 'v'
            ? <><rect className="pl-seam-zone" x={n2(s - piece.seamGap)} y={0} width={n2(piece.seamGap * 2)} height={n2(piece.h)} />
                <line className="pl-join" x1={n2(s)} y1={0} x2={n2(s)} y2={n2(piece.h)} vectorEffect="non-scaling-stroke" /></>
            : <><rect className="pl-seam-zone" x={0} y={n2(s - piece.seamGap)} width={n2(piece.w)} height={n2(piece.seamGap * 2)} />
                <line className="pl-join" x1={0} y1={n2(s)} x2={n2(piece.w)} y2={n2(s)} vectorEffect="non-scaling-stroke" /></>}
        </g>
      ))}
      {outerDims}
      {list.map(l => {
        const h = logoHeight(l, logos), n = numberOf(l), isSel = l.id === selected, br = fs * 0.62
        const url = logos[l.logoId] ? urls.get(logos[l.logoId].path) : undefined
        return (
          <g key={l.id} className={`pl-logo${isSel ? ' is-selected' : ''}${onChange ? ' is-editable' : ''}`} onPointerDown={e => down(e, l, 'move')}>
            {url
              ? <image href={url} x={n2(l.left)} y={n2(l.top)} width={n2(l.w)} height={n2(h)} preserveAspectRatio="none" />
              : <>
                  <rect className="pl-placeholder" x={n2(l.left)} y={n2(l.top)} width={n2(l.w)} height={n2(h)} />
                  <text className="pl-placeholder-text" x={n2(l.left + l.w / 2)} y={n2(l.top + h / 2 + fs * 0.3)} fontSize={n2(Math.min(fs, h * 0.45))} textAnchor="middle">โลโก้ {n}</text>
                </>}
            <rect className="pl-film" x={n2(l.left)} y={n2(l.top)} width={n2(l.w)} height={n2(h)} fill="transparent" vectorEffect="non-scaling-stroke" />
            <circle className="pl-badge" cx={n2(l.left - br * 0.3)} cy={n2(l.top - br * 0.3)} r={n2(br)} />
            <text className="pl-badge-text" x={n2(l.left - br * 0.3)} y={n2(l.top - br * 0.3 + br * 0.42)} fontSize={n2(br * 1.15)} textAnchor="middle">{n}</text>
            {isSel && onChange && (
              <rect className="pl-handle" x={n2(l.left + l.w - fs * 0.35)} y={n2(l.top + h - fs * 0.35)} width={n2(fs * 0.7)} height={n2(fs * 0.7)}
                vectorEffect="non-scaling-stroke" onPointerDown={e => down(e, l, 'resize')} />
            )}
          </g>
        )
      })}
      {(dimsFor === 'all' ? list : list.filter(l => l.id === selected)).map(l => <Dimensions key={l.id} list={flatAnnotations(l, logos)} fs={fs * 0.8} />)}
      {print && (
        <g>
          <rect className="pl-scale" x={n2(B.x + 1)} y={n2(B.y + B.h - pad * 0.35)} width={10} height={n2(Math.max(0.4, span / 250))} />
          <text className="pl-axis" x={n2(B.x + 1)} y={n2(B.y + B.h - pad * 0.45)} fontSize={n2(fs * 0.75)}>10 ซม.</text>
        </g>
      )}
    </svg>
  )
}
