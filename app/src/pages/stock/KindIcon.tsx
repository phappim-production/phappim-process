import { createElement } from 'react'
import type { StockKind } from '../../data/stock'
import { kindIcon } from './stockVisuals'

export function KindIcon({ kind, className }: { kind: StockKind; className?: string }) {
  return createElement(kindIcon(kind), { className })
}
