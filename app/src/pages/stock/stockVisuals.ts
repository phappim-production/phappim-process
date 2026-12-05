import type { ComponentType } from 'react'
import type { Tone } from '../../components/tone'
import { IconBag, IconCircleX, IconClipboardCheck, IconFabric, IconIssue, IconPackage, IconPaperRoll, IconReturn, IconSack, IconTruck } from '../../components/icons'
import type { StockKind, StockLevel, StockMoveType } from '../../data/stock'

type Icon = ComponentType<{ className?: string }>

const KIND_ICON: Record<string, Icon> = { fabric: IconFabric, paper: IconPaperRoll, bag: IconBag, sack: IconSack }
export const kindIcon = (kind: StockKind): Icon => KIND_ICON[kind] ?? IconPackage

export const MOVE_ICON: Record<StockMoveType, Icon> = {
  count: IconClipboardCheck, receive: IconTruck, issue: IconIssue, return: IconReturn, void: IconCircleX,
}

// Tailwind ต้องเห็นชื่อคลาสเต็มในโค้ด จึงเขียนแยกต่อสี
export const LEVEL_EDGE: Record<StockLevel, string> = {
  out: 'border-l-danger', low: 'border-l-warn', ok: 'border-l-ok', uncounted: 'border-l-line',
}
export const LEVEL_BAR: Record<StockLevel, string> = {
  out: 'bg-danger', low: 'bg-warn', ok: 'bg-ok', uncounted: 'bg-muted/40',
}
export const LEVEL_NUMBER: Record<StockLevel, string> = {
  out: 'text-danger', low: 'text-warn', ok: 'text-ink', uncounted: 'text-muted',
}
export const MOVE_QTY_TONE: Record<StockMoveType, Tone> = {
  count: 'info', receive: 'ok', issue: 'brand', return: 'ok', void: 'warn',
}
