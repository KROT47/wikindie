import type { DbmlLayout, DbmlModel, DbmlRef } from '../../lib/api'
import { safeColor } from './colors'
import { rowCenter, tableSize, type Point } from './geometry'
import type { RelationEdgeType } from './RelationEdge'
import { route } from './routing'
import type { Shown } from './selection'

export function buildEdges(model: DbmlModel, layout: DbmlLayout, positions: Map<string, Point>, shown: Shown): RelationEdgeType[] {
  const tables = new Map(model.tables.map((table) => [table.name, table]))
  const endKey = (end: DbmlRef['from']) => `${end.table}::${end.fields.join(',')}|`

  const edges = model.refs.flatMap((ref): RelationEdgeType[] => {
    // The route runs in the order the ends are written, as saved bends do.
    const reversed = !ref.key.startsWith(endKey(ref.from))
    const ends = reversed ? [ref.to, ref.from] : [ref.from, ref.to]
    const routeEnds = ends.map((end) => {
      const table = tables.get(end.table)
      const position = positions.get(end.table)
      if (!table || !position) return undefined
      const row = Math.max(table.fields.findIndex((field) => field.name === end.fields[0]), 0)
      return { rect: { ...position, ...tableSize(table) }, rowY: position.y + rowCenter(row) }
    })
    const [source, target] = routeEnds
    if (!source || !target) return []

    const saved = layout.edges[ref.key]
    const active = shown.refs.has(ref.id)
    const own = safeColor(saved?.color) ?? safeColor(ref.color)
    return [{
      id: ref.id,
      type: 'relation',
      source: `table:${ends[0].table}`,
      target: `table:${ends[1].table}`,
      className: active ? 'dbml-flow' : shown.bright ? 'dbml-dim' : undefined,
      selectable: false,
      data: {
        route: route(source, target, saved, ref.from.table === ref.to.table),
        relations: [ends[0].relation, ends[1].relation],
        reversed,
        color: own ?? (active ? 'var(--color-accent)' : 'var(--color-text-muted)'),
        active,
      },
    }]
  })
  // Lit lines are drawn last, above the dimmed ones.
  return edges.sort((a, b) => Number(a.data?.active) - Number(b.data?.active))
}
