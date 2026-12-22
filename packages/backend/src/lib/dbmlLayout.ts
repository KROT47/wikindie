// The `schema.dbml.layout.json` file next to a schema, in the format of the dddbml
// editor extension so both tools can share it. `notes` is our addition.

import fs from 'node:fs/promises'
import { AppError } from './errors.js'
import { safePath } from './files.js'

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
  groups: Record<string, { color?: string; collapsed?: boolean; hidden?: boolean }>
  edges: Record<string, EdgeLayout>
  notes: Record<string, Point>
}

export const emptyLayout = (): DbmlLayout => ({ version: 1, tables: {}, groups: {}, edges: {}, notes: {} })

export const layoutPath = (dbmlPath: string) => `${dbmlPath}.layout.json`

const conflictMarkers = /^(<{7}|={7}|>{7}|\|{7})/m
const sides = new Set(['left', 'right', 'top', 'bottom'])

const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value)

const entries = (value: unknown) => (isRecord(value) ? Object.entries(value).filter((entry): entry is [string, Record<string, unknown>] => isRecord(entry[1])) : [])

const coordinate = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : undefined)

function point(value: Record<string, unknown>): Point | undefined {
  const x = coordinate(value.x)
  const y = coordinate(value.y)
  return x === undefined || y === undefined ? undefined : { x, y }
}

const color = (value: unknown) => (typeof value === 'string' && value ? value : undefined)

function edgeLayout(value: Record<string, unknown>): EdgeLayout {
  const waypoints = Array.isArray(value.waypoints) ? value.waypoints.filter(isRecord).map(point).filter((item): item is Point => Boolean(item)) : []
  const edge: EdgeLayout = {}
  if (value.auto === true) edge.auto = true
  if (color(value.color)) edge.color = color(value.color)
  if (sides.has(value.sourceSide as string)) edge.sourceSide = value.sourceSide as string
  if (sides.has(value.targetSide as string)) edge.targetSide = value.targetSide as string
  if (coordinate(value.dx) !== undefined) edge.dx = coordinate(value.dx)
  if (coordinate(value.dy) !== undefined) edge.dy = coordinate(value.dy)
  if (waypoints.length) edge.waypoints = waypoints
  return edge
}

/** The layout, or why the text cannot be used. A broken file is never overwritten. */
export function parseLayout(text: string): { layout: DbmlLayout; error?: string } {
  const layout = emptyLayout()
  if (conflictMarkers.test(text)) return { layout, error: 'The layout file has unresolved git merge conflict markers.' }
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return { layout, error: 'The layout file is not valid JSON.' }
  }
  if (!isRecord(raw)) return { layout, error: 'The layout file is not valid JSON: it holds no layout object.' }

  if (typeof raw.edgeRouting === 'number') layout.edgeRouting = raw.edgeRouting
  for (const [name, value] of entries(raw.tables)) {
    const position = point(value)
    if (position) layout.tables[name] = color(value.color) ? { ...position, color: color(value.color) } : position
  }
  for (const [name, value] of entries(raw.groups)) {
    layout.groups[name] = {
      ...(color(value.color) ? { color: color(value.color) } : {}),
      ...(value.collapsed === true ? { collapsed: true } : {}),
      ...(value.hidden === true ? { hidden: true } : {}),
    }
  }
  for (const [key, value] of entries(raw.edges)) {
    const edge = edgeLayout(value)
    if (Object.keys(edge).length) layout.edges[key] = edge
  }
  for (const [name, value] of entries(raw.notes)) {
    const position = point(value)
    if (position) layout.notes[name] = position
  }
  return { layout }
}

export async function readLayout(dbmlPath: string): Promise<{ layout: DbmlLayout; error?: string }> {
  try {
    return parseLayout(await fs.readFile(safePath(layoutPath(dbmlPath)), 'utf8'))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { layout: emptyLayout() }
    throw error
  }
}

export interface Positions {
  tables?: Record<string, Point>
  notes?: Record<string, Point>
}

/** `moved` was dragged by the user; `placed` is where the other nodes happen to be. */
export interface PositionChange {
  moved: Positions
  placed: Positions
}

export function parseChange(body: unknown): PositionChange {
  const invalid = () => new AppError(400, 'Invalid positions')
  const positions = (value: unknown): Positions => {
    if (!isRecord(value)) throw invalid()
    const kind = (items: unknown) =>
      Object.fromEntries(
        Object.entries(isRecord(items) ? items : {}).map(([name, item]) => {
          const at = isRecord(item) ? point(item) : undefined
          if (!at) throw invalid()
          return [name, at]
        }),
      )
    return { tables: kind(value.tables), notes: kind(value.notes) }
  }
  if (!isRecord(body)) throw invalid()
  return { moved: positions(body.moved), placed: positions(body.placed) }
}

const own = <T>(record: Record<string, T> | undefined, name: string) => (record && Object.hasOwn(record, name) ? record[name] : undefined)

/**
 * Applies dragged positions to the file's layout. Positions already on disk win
 * over merely placed ones, so edits made by dddbml or git are not overwritten.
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
  const edges = Object.fromEntries(
    Object.entries(layout.edges).flatMap(([key, edge]) => {
      // `dep:` lines belong to dddbml features that are not drawn here.
      if (key.startsWith('dep:')) return [[key, edge]]
      const ends = key.split('|').map((end) => end.split('::')[0])
      if (ends.some((name) => !known.has(name))) return []
      // Bends computed by dddbml no longer fit a table that has moved.
      if (!edge.auto || !ends.some((name) => shifted.has(name))) return [[key, edge]]
      return edge.color ? [[key, { color: edge.color }]] : []
    }),
  )

  return { ...layout, tables, notes, edges }
}

const byName = ([a]: [string, unknown], [b]: [string, unknown]) => (a < b ? -1 : a > b ? 1 : 0)

const position = (at: Point) => [`"x": ${Math.round(at.x)}`, `"y": ${Math.round(at.y)}`]

/** `{ a, b }`, or `{}` when there is nothing to list. */
const inline = (fields: string[]) => (fields.length ? `{ ${fields.join(', ')} }` : '{}')

function edgeText(key: string, edge: EdgeLayout) {
  const bends = edge.waypoints ?? []
  const auto = !key.startsWith('dep:') && edge.auto && (bends.length || edge.sourceSide || edge.targetSide)
  const fields = [
    auto ? '"auto": true' : '',
    edge.color ? `"color": ${JSON.stringify(edge.color)}` : '',
    edge.sourceSide ? `"sourceSide": ${JSON.stringify(edge.sourceSide)}` : '',
    edge.targetSide ? `"targetSide": ${JSON.stringify(edge.targetSide)}` : '',
    !bends.length && edge.dx !== undefined ? `"dx": ${Math.round(edge.dx)}` : '',
    !bends.length && edge.dy !== undefined ? `"dy": ${Math.round(edge.dy)}` : '',
  ].filter(Boolean)
  if (!bends.length) return inline(fields)
  const waypoints = bends.map((bend) => `        ${inline(position(bend))}`).join(',\n')
  return ['{', ...fields.map((field) => `      ${field},`), '      "waypoints": [', waypoints, '      ]', '    }'].join('\n')
}

/** The text dddbml writes for the same layout, so that neither tool reformats the other's file. */
export function serializeLayout(layout: DbmlLayout) {
  const section = <T>(name: string, items: Record<string, T>, text: (key: string, item: T) => string) => {
    const lines = Object.entries(items)
      .sort(byName)
      .map(([key, item], index, all) => `    ${JSON.stringify(key)}: ${text(key, item as T)}${index < all.length - 1 ? ',' : ''}`)
    return [`  "${name}": {`, ...lines, '  }'].join('\n')
  }
  const groups = Object.fromEntries(Object.entries(layout.groups).filter(([, group]) => group.color))
  const edges = Object.fromEntries(
    Object.entries(layout.edges).filter(([, edge]) => edge.waypoints?.length || edge.color || edge.sourceSide || edge.targetSide || edge.dx !== undefined || edge.dy !== undefined),
  )
  const sections = [
    section('tables', layout.tables, (_name, table) => inline([...position(table), ...(table.color ? [`"color": ${JSON.stringify(table.color)}`] : [])])),
    section('groups', groups, (_name, group) => inline([`"color": ${JSON.stringify(group.color)}`])),
    Object.keys(edges).length ? section('edges', edges, edgeText) : '  "edges": {}',
    // Our addition. dddbml ignores it, and drops it when it saves.
    ...(Object.keys(layout.notes).length ? [section('notes', layout.notes, (_name, note) => inline(position(note)))] : []),
  ]
  return `{\n  "version": ${layout.version},\n  "edgeRouting": ${layout.edgeRouting ?? 2},\n${sections.join(',\n')}\n}\n`
}

/** Replaces the file in one step, so a reader never sees half of it. */
export async function writeLayout(dbmlPath: string, text: string) {
  const target = safePath(layoutPath(dbmlPath))
  const temporary = `${target}.tmp`
  await fs.writeFile(temporary, text, 'utf8')
  await fs.rename(temporary, target)
}
