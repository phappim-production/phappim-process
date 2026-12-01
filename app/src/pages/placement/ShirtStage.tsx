import { useRef, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import {
  annotations, effective, geom, PRESETS, rectOf, setOverride, setWidth, shirtLayers, sizeRow, sleeveLayers, sleeveOffset, viewBox,
  type Annotation, type Layer, type Layout, type Placement, type SizeId, type View,
} from '../../proto/placement'
import { cm, isLightColor } from './format'

const n2 = (v: number) => Math.round(v * 100) / 100

function LayerPaths({ layers, color }: { layers: Layer[]; color: string }) {
  return layers.map((l, i) => (
    <path key={i} d={l.d} className={`pl-${l.stroke}${l.fill === 'shade' ? ' pl-shade' : ''}${l.dash ? ' pl-dash' : ''}`}
      fill={l.fill === 'shirt' ? color : l.fill === 'none' ? 'none' : undefined} vectorEffect="non-scaling-stroke" />
  ))
}

function Pill({ x, y, label, fs, anchor }: { x: number; y: number; label: string; fs: number; anchor: 'start' | 'middle' | 'end' }) {
  const w = label.length * fs * 0.58 + fs * 0.9, h = fs * 1.5
  const x0 = anchor === 'start' ? x : anchor === 'end' ? x - w : x - w / 2
  return (
    <g>
      <rect className="pl-pill" x={n2(x0)} y={n2(y - h / 2)} width={n2(w)} height={n2(h)} rx={n2(h / 2)} />
      <text className="pl-pill-text" x={n2(x0 + w / 2)} y={n2(y + fs * 0.36)} fontSize={n2(fs)} textAnchor="middle">{label}</text>
    </g>
  )
}

export function Dimensions({ list, fs }: { list: Annotation[]; fs: number }) {
  const tick = 0.7
  return (
    <g pointerEvents="none">
      {list.map((a, i) => {
        if (a.t === 'ref') return <circle key={i} className="pl-ref" cx={n2(a.x)} cy={n2(a.y)} r={0.55} vectorEffect="non-scaling-stroke" />
        if (a.t === 'guide') return <line key={i} className="pl-guide" x1={n2(a.x1)} y1={n2(a.y1)} x2={n2(a.x2)} y2={n2(a.y2)} vectorEffect="non-scaling-stroke" />
        if (a.t === 'dimV') return (
          <g key={i}>
            <path className="pl-dim" d={`M ${n2(a.x)} ${n2(a.y1)} V ${n2(a.y2)} M ${n2(a.x - tick)} ${n2(a.y1)} H ${n2(a.x + tick)} M ${n2(a.x - tick)} ${n2(a.y2)} H ${n2(a.x + tick)}`} vectorEffect="non-scaling-stroke" />
            <Pill x={a.x + a.side * 0.9} y={(a.y1 + a.y2) / 2} label={cm(a.cm)} fs={fs} anchor={a.side > 0 ? 'start' : 'end'} />
          </g>
        )
        return (
          <g key={i}>
            <path className="pl-dim" d={`M ${n2(a.x1)} ${n2(a.y)} H ${n2(a.x2)} M ${n2(a.x1)} ${n2(a.y - tick)} V ${n2(a.y + tick)} M ${n2(a.x2)} ${n2(a.y - tick)} V ${n2(a.y + tick)}`} vectorEffect="non-scaling-stroke" />
            <Pill x={(a.x1 + a.x2) / 2} y={a.y + fs * 0.95} label={cm(a.cm)} fs={fs} anchor="middle" />
          </g>
        )
      })}
    </g>
  )
}

type Drag = { id: string; mode: 'move' | 'resize'; x0: number; y0: number; pos0: number; cx0: number; w0: number }

export function ShirtStage({ layout, color, view, size, selected, overlay, urls, print, dimsFor, onSelect, onChange }: {
  layout: Layout; color: string; view: View; size: SizeId; selected: string | null; overlay?: boolean
  urls: ReadonlyMap<string, string>; print?: boolean; dimsFor: 'selected' | 'all'
  onSelect?: (id: string) => void; onChange?: (p: Placement) => void
}) {
  const svgRef = useRef<SVGSVGElement>(null)
  const drag = useRef<Drag | null>(null)
  const std = layout.std
  const B = viewBox(std, view, layout.sleeves)
  const g = geom(sizeRow(std, size), layout.sleeves)
  const fs = Math.max(1.3, B.w / (print ? 34 : 62))
  const light = isLightColor(color)
  const inView = layout.placements.filter(p => PRESETS[p.preset].view === view)
  const sel = layout.placements.find(p => p.id === selected) ?? null
  const off = sleeveOffset(std)

  const point = (e: ReactPointerEvent) => {
    const svg = svgRef.current
    const m = svg?.getScreenCTM()
    if (!svg || !m) return null
    const pt = svg.createSVGPoint()
    pt.x = e.clientX
    pt.y = e.clientY
    return pt.matrixTransform(m.inverse())
  }
  const down = (e: ReactPointerEvent<SVGGElement>, p: Placement, mode: Drag['mode']) => {
    onSelect?.(p.id)
    if (!onChange) return
    const pt = point(e)
    if (!pt) return
    const eff = effective(layout, p, size)
    drag.current = { id: p.id, mode, x0: pt.x, y0: pt.y, pos0: eff.pos, cx0: eff.cx, w0: eff.w }
    svgRef.current?.setPointerCapture(e.pointerId)
    e.preventDefault()
    e.stopPropagation()
  }
  const move = (e: ReactPointerEvent<SVGSVGElement>) => {
    const d = drag.current, pt = d && point(e)
    const p = d && layout.placements.find(q => q.id === d.id)
    if (!d || !pt || !p || !onChange) return
    const dx = pt.x - d.x0, dy = pt.y - d.y0
    if (d.mode === 'resize') { onChange(setWidth(layout, p, size, d.w0 + 2 * dx)); return }
    const r1 = (v: number) => Math.round(v * 10) / 10
    const sleeve = PRESETS[p.preset].view === 'sleeve' && PRESETS[p.preset].from !== 'top'
    onChange(setOverride(p, size, { pos: r1(sleeve ? d.pos0 - dy : d.pos0 + dy), cx: Math.abs(d.cx0 + dx) < 0.5 ? 0 : r1(d.cx0 + dx) }))
  }
  const up = () => { drag.current = null }

  const grid: ReactNode[] = []
  if (!print) {
    for (let x = Math.ceil(B.x); x <= B.x + B.w; x++) grid.push(<line key={`x${x}`} className={x % 10 === 0 ? 'pl-g10' : x % 5 === 0 ? 'pl-g5' : 'pl-g1'} x1={x} y1={B.y} x2={x} y2={B.y + B.h} vectorEffect="non-scaling-stroke" />)
    for (let y = Math.ceil(B.y); y <= B.y + B.h; y++) grid.push(<line key={`y${y}`} className={y % 10 === 0 ? 'pl-g10' : y % 5 === 0 ? 'pl-g5' : 'pl-g1'} x1={B.x} y1={y} x2={B.x + B.w} y2={y} vectorEffect="non-scaling-stroke" />)
    for (let x = Math.ceil(B.x / 10) * 10; x <= B.x + B.w; x += 10) grid.push(<text key={`tx${x}`} className="pl-axis" x={x + 0.4} y={B.y + fs * 1.1} fontSize={fs * 0.75}>{Math.abs(x)}</text>)
    for (let y = 10; y <= B.y + B.h; y += 10) grid.push(<text key={`ty${y}`} className="pl-axis" x={B.x + 0.5} y={y - 0.4} fontSize={fs * 0.75}>{y}</text>)
  }

  return (
    <svg ref={svgRef} viewBox={`${B.x} ${B.y} ${B.w} ${B.h}`} className={`pl-stage ${print ? 'pl-print-stage' : ''} ${light ? 'pl-light' : 'pl-darkshirt'}`}
      role="img" aria-label={`ภาพเสื้อไซซ์ ${size} พร้อมตำแหน่งโลโก้`} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
      <rect className="pl-bg" x={B.x} y={B.y} width={B.w} height={B.h} />
      {grid}
      {view !== 'sleeve' ? (
        <>
          {overlay && std.sizes.filter(s => s.id !== size).map(s => <path key={s.id} className="pl-ghost" d={shirtLayers(geom(s, layout.sleeves), view, layout.type)[0].d} vectorEffect="non-scaling-stroke" />)}
          <LayerPaths layers={shirtLayers(g, view, layout.type)} color={color} />
          <line className="pl-center" x1={0} y1={B.y + (print ? 0 : fs * 1.6)} x2={0} y2={B.y + B.h} vectorEffect="non-scaling-stroke" />
        </>
      ) : ([-1, 1] as const).map(k => (
        <g key={k}>
          {overlay && std.sizes.filter(s => s.id !== size).map(s => <path key={s.id} className="pl-ghost" d={sleeveLayers(geom(s, layout.sleeves), k * off)[0].d} vectorEffect="non-scaling-stroke" />)}
          <LayerPaths layers={sleeveLayers(g, k * off)} color={color} />
          <line className="pl-center" x1={k * off} y1={-3} x2={k * off} y2={g.SL + 1} vectorEffect="non-scaling-stroke" />
          <text className="pl-sleeve-label" x={k * off} y={g.SL + fs * 2.2} fontSize={fs} textAnchor="middle">{k > 0 ? 'แขนซ้าย (ผู้สวม)' : 'แขนขวา (ผู้สวม)'}</text>
        </g>
      ))}
      {overlay && sel && PRESETS[sel.preset].view === view && std.sizes.filter(s => s.id !== size).map(s => {
        const R = rectOf(layout, sel, s.id)
        return <rect key={s.id} className="pl-ghost-logo" x={n2(R.x)} y={n2(R.y)} width={n2(R.w)} height={n2(R.h)} vectorEffect="non-scaling-stroke" />
      })}
      {inView.map(p => {
        const R = rectOf(layout, p, size), n = layout.placements.indexOf(p) + 1, isSel = p.id === selected
        const url = layout.logos[p.logoId] ? urls.get(layout.logos[p.logoId].path) : undefined
        const br = fs * 0.62
        return (
          <g key={p.id} className={`pl-logo${isSel ? ' is-selected' : ''}${onChange ? ' is-editable' : ''}`} onPointerDown={e => down(e, p, 'move')}>
            {url
              ? <image href={url} x={n2(R.x)} y={n2(R.y)} width={n2(R.w)} height={n2(R.h)} preserveAspectRatio="none" />
              : <>
                  <rect className="pl-placeholder" x={n2(R.x)} y={n2(R.y)} width={n2(R.w)} height={n2(R.h)} />
                  <text className="pl-placeholder-text" x={n2(R.x + R.w / 2)} y={n2(R.y + R.h / 2 + fs * 0.3)} fontSize={n2(Math.min(fs, R.h * 0.45))} textAnchor="middle">โลโก้ {n}</text>
                </>}
            <rect className="pl-film" x={n2(R.x)} y={n2(R.y)} width={n2(R.w)} height={n2(R.h)} fill="transparent" vectorEffect="non-scaling-stroke" />
            <circle className="pl-badge" cx={n2(R.x - br * 0.3)} cy={n2(R.y - br * 0.3)} r={n2(br)} />
            <text className="pl-badge-text" x={n2(R.x - br * 0.3)} y={n2(R.y - br * 0.3 + br * 0.42)} fontSize={n2(br * 1.15)} textAnchor="middle">{n}</text>
            {isSel && onChange && (
              <rect className="pl-handle" x={n2(R.x + R.w - fs * 0.35)} y={n2(R.y + R.h - fs * 0.35)} width={n2(fs * 0.7)} height={n2(fs * 0.7)}
                vectorEffect="non-scaling-stroke" onPointerDown={e => down(e, p, 'resize')} />
            )}
          </g>
        )
      })}
      {(dimsFor === 'all' ? inView : inView.filter(p => p.id === selected)).map(p => <Dimensions key={p.id} list={annotations(layout, p, size)} fs={fs * 0.8} />)}
      {print && (
        <g>
          <rect className="pl-scale" x={B.x + 1} y={B.y + B.h - 2} width={10} height={0.5} />
          <text className="pl-axis" x={B.x + 1} y={B.y + B.h - 2.6} fontSize={fs * 0.75}>10 ซม.</text>
        </g>
      )}
    </svg>
  )
}
