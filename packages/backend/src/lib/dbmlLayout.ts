// The `schema.dbml.wikindie.json` file next to a schema: where the diagram keeps
// positions, groups, colors and line bends.

import fs from 'node:fs/promises'
import { AppError } from './errors.js'
import { mergeLayout, type ColorChange, type DbmlLayout, type EdgeLayout, type EdgeRoute, type Point, type PositionChange, type Positions } from './dbmlMerge.js'
import { safePath } from './files.js'

export { mergeLayout }
export type { ColorChange, DbmlLayout, EdgeLayout, EdgeRoute, Point, PositionChange, Positions }

export const emptyLayout = (): DbmlLayout => ({ version: 1, tables: {}, groups: {}, edges: {}, notes: {} })

export const layoutPath = (dbmlPath: string) => `${dbmlPath}.wikindie.json`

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
      ...(Array.isArray(value.tables) ? { tables: value.tables.filter((table): table is string => typeof table === 'string') } : {}),
    }
  }
  const ungrouped = Array.isArray(raw.ungrouped) ? raw.ungrouped.filter((table): table is string => typeof table === 'string') : []
  if (ungrouped.length) layout.ungrouped = ungrouped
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
  const routes = (value: unknown) => {
    if (!isRecord(value)) throw invalid()
    return Object.fromEntries(
      Object.entries(value).map(([key, item]): [string, EdgeRoute | null] => {
        if (item === null) return [key, null]
        if (!isRecord(item)) throw invalid()
        const { color: _color, ...route } = edgeLayout(item)
        return [key, route]
      }),
    )
  }
  /** Names to a string, or null. */
  const choices = (value: unknown, valid: (item: string) => boolean) => {
    if (!isRecord(value)) throw invalid()
    return Object.fromEntries(
      Object.entries(value).map(([name, item]): [string, string | null] => {
        if (item !== null && !(typeof item === 'string' && valid(item))) throw invalid()
        return [name, item]
      }),
    )
  }
  const colors = (value: unknown): ColorChange => {
    if (!isRecord(value)) throw invalid()
    // What the diagram draws, names included: undo may bring back one written by hand.
    const plain = (item: string) => /^(#[0-9a-f]{3,8}|[a-z]+)$/i.test(item)
    return {
      ...(value.tables === undefined ? {} : { tables: choices(value.tables, plain) }),
      ...(value.groups === undefined ? {} : { groups: choices(value.groups, plain) }),
    }
  }
  if (!isRecord(body)) throw invalid()
  return {
    moved: positions(body.moved),
    placed: positions(body.placed),
    ...(body.edges === undefined ? {} : { edges: routes(body.edges) }),
    ...(body.colors === undefined ? {} : { colors: colors(body.colors) }),
    ...(body.grouping === undefined ? {} : { grouping: choices(body.grouping, () => true) }),
  }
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

function groupText(group: DbmlLayout['groups'][string]) {
  const color = group.color ? `"color": ${JSON.stringify(group.color)}` : ''
  if (!group.tables) return inline([color].filter(Boolean))
  const tables = [...group.tables].sort().map((table) => `        ${JSON.stringify(table)}`)
  const list = tables.length ? `[\n${tables.join(',\n')}\n      ]` : '[]'
  const fields = [color, `"tables": ${list}`].filter(Boolean).map((field) => `      ${field}`)
  return `{\n${fields.join(',\n')}\n    }`
}

/** Sorted keys and one entry per line, so that changes read well in git. */
export function serializeLayout(layout: DbmlLayout) {
  const section = <T>(name: string, items: Record<string, T>, text: (key: string, item: T) => string) => {
    const lines = Object.entries(items)
      .sort(byName)
      .map(([key, item], index, all) => `    ${JSON.stringify(key)}: ${text(key, item as T)}${index < all.length - 1 ? ',' : ''}`)
    return [`  "${name}": {`, ...lines, '  }'].join('\n')
  }
  const groups = Object.fromEntries(Object.entries(layout.groups).filter(([, group]) => group.color || group.tables))
  const edges = Object.fromEntries(
    Object.entries(layout.edges).filter(([, edge]) => edge.waypoints?.length || edge.color || edge.sourceSide || edge.targetSide || edge.dx !== undefined || edge.dy !== undefined),
  )
  const sections = [
    section('tables', layout.tables, (_name, table) => inline([...position(table), ...(table.color ? [`"color": ${JSON.stringify(table.color)}`] : [])])),
    section('groups', groups, (_name, group) => groupText(group)),
    ...(layout.ungrouped?.length ? [`  "ungrouped": [\n${[...layout.ungrouped].sort().map((table) => `    ${JSON.stringify(table)}`).join(',\n')}\n  ]`] : []),
    Object.keys(edges).length ? section('edges', edges, edgeText) : '  "edges": {}',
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
