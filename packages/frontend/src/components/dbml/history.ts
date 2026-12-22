// Undo and redo of where things are on the diagram. A step holds only what one
// action changed: positions, and the bends a move resets. Kept free of React.

import { mergeLayout } from '../../../../backend/src/lib/dbmlMerge'
import type { DbmlLayout, DbmlModel, EdgeLayout, EdgeRoute, PositionChange } from '../../lib/api'
import type { Point } from './geometry'
import type { Placement } from './layout'

export const HISTORY_LIMIT = 50

export interface Snapshot {
  tables: Record<string, Point>
  notes: Record<string, Point>
  /** Bends and sides by relation key; null where there were none. */
  edges: Record<string, EdgeRoute | null>
}

export interface Step {
  before: Snapshot
  after: Snapshot
}

export interface History {
  past: Step[]
  future: Step[]
}

export const emptyHistory: History = { past: [], future: [] }

/** Everything that makes a line differ from its automatic route; null when nothing does. */
export function routeOf(edge: EdgeLayout | undefined): EdgeRoute | null {
  if (!edge) return null
  const { color: _color, ...route } = edge
  return Object.keys(route).length ? route : null
}

const at = ({ x, y }: Point): Point => ({ x, y })

function between(current: Placement, layout: DbmlLayout, next: DbmlLayout): Step | null {
  const before: Snapshot = { tables: {}, notes: {}, edges: {} }
  const after: Snapshot = { tables: {}, notes: {}, edges: {} }
  for (const kind of ['tables', 'notes'] as const) {
    for (const [name, position] of Object.entries(next[kind])) {
      const was = current[kind][name]
      if (!was || (was.x === position.x && was.y === position.y)) continue
      before[kind][name] = at(was)
      after[kind][name] = at(position)
    }
  }
  for (const key of new Set([...Object.keys(layout.edges), ...Object.keys(next.edges)])) {
    const was = routeOf(layout.edges[key])
    const now = routeOf(next.edges[key])
    if (JSON.stringify(was) === JSON.stringify(now)) continue
    before.edges[key] = was
    after.edges[key] = now
  }
  const changed = [before.tables, before.notes, before.edges].some((part) => Object.keys(part).length)
  return changed ? { before, after } : null
}

/**
 * The layout after a change, by the rules the server saves it with, and the step
 * that undoes it. `current` is where everything was on screen.
 */
export function applyChange(layout: DbmlLayout, change: PositionChange, model: DbmlModel, current: Placement) {
  const next = mergeLayout(layout, change, model)
  return { layout: next, step: between(current, layout, next) }
}

export const record = (history: History, step: Step | null): History =>
  step ? { past: [...history.past, step].slice(-HISTORY_LIMIT), future: [] } : history

/** The part of a snapshot whose tables and notes are still in the schema. */
function present(snapshot: Snapshot, model: DbmlModel): Snapshot | null {
  const tables = new Set(model.tables.map((table) => table.name))
  const notes = new Set(model.notes.map((note) => note.name))
  const keep = <T>(record: Record<string, T>, known: (key: string) => boolean) => Object.fromEntries(Object.entries(record).filter(([key]) => known(key)))
  const result: Snapshot = {
    tables: keep(snapshot.tables, (name) => tables.has(name)),
    notes: keep(snapshot.notes, (name) => notes.has(name)),
    edges: keep(snapshot.edges, (key) => key.split('|').every((end) => tables.has(end.split('::')[0]))),
  }
  return [result.tables, result.notes, result.edges].some((part) => Object.keys(part).length) ? result : null
}

/** Takes the newest step that still applies, dropping those that no longer do. */
function take(steps: Step[], side: keyof Step, model: DbmlModel) {
  for (let index = steps.length - 1; index >= 0; index--) {
    const target = present(steps[index][side], model)
    if (target) return { step: steps[index], rest: steps.slice(0, index), target }
  }
  return null
}

export function undo(history: History, model: DbmlModel) {
  const found = take(history.past, 'before', model)
  return found && { history: { past: found.rest, future: [...history.future, found.step] }, target: found.target }
}

export function redo(history: History, model: DbmlModel) {
  const found = take(history.future, 'after', model)
  return found && { history: { past: [...history.past, found.step], future: found.rest }, target: found.target }
}

/** Saves a snapshot the way a drag is saved; everything else stays where it is. */
export const changeFor = (target: Snapshot, current: Placement): PositionChange => ({
  moved: { tables: target.tables, notes: target.notes },
  placed: { tables: current.tables, notes: current.notes },
  edges: target.edges,
})

/** Everything goes to its automatic place, and lines go back to automatic routes. */
export function autoLayoutChange(layout: DbmlLayout, positions: Placement): PositionChange {
  const bent = Object.entries(layout.edges).filter(([key, edge]) => !key.startsWith('dep:') && routeOf(edge))
  return { moved: positions, placed: {}, edges: Object.fromEntries(bent.map(([key]) => [key, null])) }
}

const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value)

const isSnapshot = (value: unknown) => isRecord(value) && isRecord(value.tables) && isRecord(value.notes) && isRecord(value.edges)

const isStep = (value: unknown) => isRecord(value) && isSnapshot(value.before) && isSnapshot(value.after)

/** Reads a stored history. Anything unexpected counts as none. */
export function parseHistory(text: string | null): History {
  try {
    const value: unknown = JSON.parse(text ?? '')
    if (!isRecord(value) || !Array.isArray(value.past) || !Array.isArray(value.future)) return emptyHistory
    if (![...value.past, ...value.future].every(isStep)) return emptyHistory
    return { past: value.past as Step[], future: value.future as Step[] }
  } catch {
    return emptyHistory
  }
}
