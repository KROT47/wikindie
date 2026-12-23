// What the panel of tables and groups lists, and where a table goes on the canvas
// when it changes its group. Kept free of React.

import type { DbmlLayout, DbmlModel, DbmlTable, PositionChange } from '../../lib/api'
import { groupFrame, overlaps, tableSize, type Rect } from './geometry'
import { arrange, type Placement } from './layout'

export interface PanelSection {
  /** Null holds the tables outside groups. */
  group: string | null
  tables: DbmlTable[]
}

/** `public.` is the default schema, so it is left out of names. */
export const tableLabel = (table: Pick<DbmlTable, 'schema' | 'table'>) => (table.schema === 'public' ? table.table : `${table.schema}.${table.table}`)

const byLabel = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })

/**
 * The groups with their tables, and the tables without one last. `shown` is what
 * the current view shows; emptied groups are listed only when that is everything.
 */
export function panelSections(shown: DbmlModel, layout: DbmlLayout, main: boolean, query = ''): PanelSection[] {
  const wanted = query.trim().toLowerCase()
  const has = (text: string) => text.toLowerCase().includes(wanted)
  const known = shown.groups.map((group) => group.name)
  const emptied = main ? Object.keys(layout.groups).filter((name) => layout.groups[name].tables) : []
  const names: (string | null)[] = [...new Set([...known, ...emptied])].sort(byLabel)

  return [...names, null].flatMap((group) => {
    const members = shown.tables.filter((table) => (table.group ?? null) === group).sort((a, b) => byLabel(tableLabel(a), tableLabel(b)))
    // A group found by its name shows all of its tables.
    const named = group !== null && has(group)
    const tables = named ? members : members.filter((table) => has(tableLabel(table)))
    // With nothing searched for, "No group" is always there to drop a table on.
    return tables.length || named || (!wanted && (group !== null || main)) ? [{ group, tables }] : []
  })
}

/**
 * Puts a table in a group, or in none, and beside its new neighbors: a frame spans
 * all of its tables, and would stretch over the diagram. A table that is already
 * in a fitting place stays there. Null when it is in that group already.
 */
export async function moveTableChange(model: DbmlModel, current: Placement, name: string, group: string | null): Promise<PositionChange | null> {
  const table = model.tables.find((item) => item.name === name)
  if (!table || (table.group ?? null) === group) return null

  const { group: _group, ...ungrouped } = table
  const moved: DbmlTable = group === null ? ungrouped : { ...ungrouped, group }
  const tables = model.tables.map((item) => (item === table ? moved : item))
  const groups = model.groups.map((item) => ({ ...item, tables: item.tables.filter((other) => other !== name) }))
  const target = groups.find((item) => item.name === group)
  if (target) target.tables.push(name)
  else if (group !== null) groups.push({ name: group, tables: [name] })

  const { [name]: from, ...others } = current.tables
  const rect = (item: DbmlTable): Rect => ({ ...current.tables[item.name], ...tableSize(item) })
  const frames = groups.flatMap((item) => {
    const members = tables.filter((other) => other !== moved && other.group === item.name && current.tables[other.name])
    return members.length ? [{ name: item.name, frame: groupFrame(members.map(rect)) }] : []
  })
  const touched = from ? frames.filter(({ frame }) => overlaps(rect(moved), frame)).map((item) => item.name) : []
  // Alone in its group, or in none, it only has to be outside of the other frames.
  const joins = frames.some((item) => item.name === group)
  const fits = from && (joins ? touched.length === 1 && touched[0] === group : !touched.length)

  const change: PositionChange = { moved: {}, placed: { tables: current.tables, notes: current.notes }, grouping: { [name]: group } }
  if (fits) return change
  const placed = await arrange({ ...model, tables, groups }, others, current.notes)
  return { ...change, moved: { tables: { [name]: placed.tables[name] } } }
}
