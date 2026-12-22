// The `schema.dbml.layout.json` file next to a schema, in the format of the dddbml
// editor extension so both tools can share it. `notes` is our addition.

import fs from 'node:fs/promises'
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
