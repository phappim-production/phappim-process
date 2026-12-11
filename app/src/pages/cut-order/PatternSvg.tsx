import { pieceColor, type PatternShape, type PatternSizeData, type PieceDef } from '../../proto/patternImport'

const r2 = (n: number) => Math.round(n * 100) / 100

// แขนที่วางกลับหัวในไฟล์หมุนกลับ · แขนซ้ายกลับด้านเป็นเงากระจกให้คนตัดเห็นว่าพลิกผ้า
function pieceTransform(shape: PatternShape, mirror: boolean): string | undefined {
  const [x, y, w, h] = shape.box
  const cx = x + w / 2, cy = y + h / 2
  const parts: string[] = []
  if (mirror) parts.push(`matrix(-1 0 0 1 ${r2(2 * cx)} 0)`)
  if (shape.turn) parts.push(`rotate(180 ${r2(cx)} ${r2(cy)})`)
  return parts.length ? parts.join(' ') : undefined
}

export function PieceSvg({ shape, piece, index, className = '' }: { shape: PatternShape | null; piece: PieceDef; index: number; className?: string }) {
  if (!shape) return <span className={`inline-block ${className}`} />
  const [x, y, w, h] = shape.box
  const pad = Math.max(w, h) * 0.06
  const color = pieceColor(index)
  return (
    <svg viewBox={`${r2(x - pad)} ${r2(y - pad)} ${r2(w + pad * 2)} ${r2(h + pad * 2)}`} className={className} role="img" aria-label={piece.th}>
      <path d={shape.d} transform={pieceTransform(shape, !!piece.mirror)} fill={color} fillOpacity={0.22} stroke={color} strokeWidth={Math.max(w, h) / 70} strokeLinejoin="round" />
    </svg>
  )
}

export function MarkerSvg({ size, pieces, className = '', numbers = true }: {
  size: PatternSizeData; pieces: PieceDef[]; className?: string; numbers?: boolean
}) {
  const index = new Map(pieces.map((p, i) => [p.key, i]))
  const badge = Math.min(4.2, Math.max(2.4, size.w / 34))
  return (
    <svg viewBox={`-1 -1 ${r2(size.w + 2)} ${r2(size.h + 2)}`} className={className} role="img" aria-label={`ไซซ์ ${size.id}`}>
      <rect x={0} y={0} width={size.w} height={size.h} fill="white" stroke="currentColor" strokeOpacity={0.35} strokeWidth={0.3} strokeDasharray="1.5 1" />
      {size.shapes.map((s, k) => {
        const i = index.get(s.piece) ?? -1
        const color = i >= 0 ? pieceColor(i) : 'currentColor'
        return <path key={k} d={s.d} fill={color} fillOpacity={0.2} stroke={color} strokeWidth={0.35} strokeLinejoin="round" />
      })}
      {numbers && size.shapes.map((s, k) => {
        const i = index.get(s.piece) ?? -1
        if (i < 0) return null
        const [x, y, w, h] = s.box
        return (
          <g key={`b${k}`}>
            <circle cx={x + w / 2} cy={y + h / 2} r={badge} fill={pieceColor(i)} stroke="white" strokeWidth={0.5} />
            <text x={x + w / 2} y={y + h / 2} dy="0.36em" textAnchor="middle" fontSize={badge * 1.25} fontWeight={700} fill="white">{i + 1}</text>
          </g>
        )
      })}
    </svg>
  )
}
