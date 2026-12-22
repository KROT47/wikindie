// How a change made on the diagram is applied to a layout. The server writes the
// result and the browser shows it at once, so this module stays free of Node APIs:
// the frontend imports it too.

export interface Point {
  x: number
  y: number
}

export interface EdgeLayout {
  auto?: boolean
  color?: string
  sourceSide?: string
  targetSide?: string
  dx?: number
  dy?: number
  waypoints?: Point[]
}

export interface DbmlLayout {
  version: number
  edgeRouting?: number
  tables: Record<string, Point & { color?: string }>
  /** `tables` is missing until the group has been taken from the schema. */
  groups: Record<string, { color?: string; collapsed?: boolean; hidden?: boolean; tables?: string[] }>
  edges: Record<string, EdgeLayout>
  notes: Record<string, Point>
}

/** An edge's bends and sides: everything saved about it except its color. */
export type EdgeRoute = Omit<EdgeLayout, 'color'>

export interface Positions {
  tables?: Record<string, Point>
  notes?: Record<string, Point>
}

/** `moved` was dragged by the user; `placed` is where the other nodes happen to be. */
export interface PositionChange {
  moved: Positions
  placed: Positions
  /** Bends to set by relation key, after moved tables reset theirs; null removes them. */
  edges?: Record<string, EdgeRoute | null>
}

const own = <T>(record: Record<string, T> | undefined, name: string) => (record && Object.hasOwn(record, name) ? record[name] : undefined)

/**
 * Applies dragged positions to the file's layout. Positions already on disk win
 * over merely placed ones, so edits made by hand or by git are not overwritten.
 */
export function mergeLayout(layout: DbmlLayout, change: PositionChange, model: { tables: { name: string }[]; notes: { name: string }[] }): DbmlLayout {
  const merge = <T extends Point>(names: string[], saved: Record<string, T>, moved?: Record<string, Point>, placed?: Record<string, Point>) =>
    Object.fromEntries(
      names.flatMap((name) => {
        const before = own(saved, name)
        const at = own(moved, name) ?? before ?? own(placed, name)
        return at ? [[name, { ...before, x: at.x, y: at.y }]] : []
      }),
    ) as Record<string, T>

  const tableNames = model.tables.map((table) => table.name)
  const tables = merge(tableNames, layout.tables, change.moved.tables, change.placed.tables)
  const notes = merge(model.notes.map((note) => note.name), layout.notes, change.moved.notes, change.placed.notes)

  const shifted = new Set(
    tableNames.filter((name) => {
      const at = own(change.moved.tables, name)
      const before = own(layout.tables, name)
      return at && (!before || before.x !== at.x || before.y !== at.y)
    }),
  )
  const known = new Set(tableNames)
  const endsOf = (key: string) => key.split('|').map((end) => end.split('::')[0])
  const edges: Record<string, EdgeLayout> = Object.fromEntries(
    Object.entries(layout.edges).flatMap(([key, edge]) => {
      // `dep:` lines are not drawn, so what is saved about them is left alone.
      if (key.startsWith('dep:')) return [[key, edge]]
      const ends = endsOf(key)
      if (ends.some((name) => !known.has(name))) return []
      // Automatic bends no longer fit a table that has moved.
      if (!edge.auto || !ends.some((name) => shifted.has(name))) return [[key, edge]]
      return edge.color ? [[key, { color: edge.color }]] : []
    }),
  )

  for (const [key, route] of Object.entries(change.edges ?? {})) {
    // `dep:` lines are not edited here, and nothing is kept for tables that are gone.
    if (key.startsWith('dep:') || endsOf(key).some((name) => !known.has(name))) continue
    const color = own(edges, key)?.color
    const next: EdgeLayout = { ...route, ...(color ? { color } : {}) }
    if (Object.keys(next).length) edges[key] = next
    else delete edges[key]
  }

  return { ...layout, tables, notes, edges }
}
