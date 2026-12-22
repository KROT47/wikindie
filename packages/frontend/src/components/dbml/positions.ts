import type { PositionChange } from '../../lib/api'
import type { Point } from './geometry'
import type { Placement } from './layout'

/** What to save after a drag: the dragged nodes, and where everything else is. */
export function positionChange(nodes: { id: string; position: Point }[], dragged: Set<string>): PositionChange {
  const moved = { tables: {} as Record<string, Point>, notes: {} as Record<string, Point> }
  const placed = { tables: {} as Record<string, Point>, notes: {} as Record<string, Point> }
  for (const { id, position } of nodes) {
    const separator = id.indexOf(':')
    const kind = id.slice(0, separator)
    if (kind !== 'table' && kind !== 'note') continue
    const target = dragged.has(id) ? moved : placed
    target[kind === 'table' ? 'tables' : 'notes'][id.slice(separator + 1)] = { x: Math.round(position.x), y: Math.round(position.y) }
  }
  return { moved, placed }
}

/**
 * Every table and note with its position, including those a view hides: the
 * file records them all, so switching views never moves anything.
 */
export function allPositions(placement: Placement, shown: { id: string; position: Point }[]) {
  const all = new Map<string, Point>([
    ...Object.entries(placement.tables).map(([name, position]) => [`table:${name}`, position] as const),
    ...Object.entries(placement.notes).map(([name, position]) => [`note:${name}`, position] as const),
    ...shown.map((node) => [node.id, node.position] as const),
  ])
  return [...all].map(([id, position]) => ({ id, position }))
}
