// Where tables and sticky notes go. Saved positions are never changed: ELK lays
// out a schema without any, and later tables are fitted into free space.

import ELK, { type ElkNode } from 'elkjs/lib/elk.bundled.js'
import type { DbmlModel, DbmlTable } from '../../lib/api'
import { boundingBox, GROUP_PADDING, groupFrame, NOTE_SIZE, overlaps, rowCenter, TABLE_WIDTH, tableSize, type Point, type Rect, type Size } from './geometry'

export interface Placement {
  tables: Record<string, Point>
  notes: Record<string, Point>
}

const GAP = 40

/** Set on the root and on every group: ELK does not pass spacing down to children. */
const SPACING = {
  'elk.spacing.nodeNode': `${GAP}`,
  // Room between columns of tables for lines and their cardinality markers.
  'elk.layered.spacing.nodeNodeBetweenLayers': `${GAP * 2}`,
}

function tableNode(table: DbmlTable): ElkNode {
  // A port on each side of every row, so lines are ordered by the fields they join.
  const ports = table.fields.flatMap((field, index) =>
    (['WEST', 'EAST'] as const).map((side) => ({
      id: portId(table.name, field.name, side),
      x: side === 'EAST' ? TABLE_WIDTH : 0,
      y: rowCenter(index),
      width: 0,
      height: 0,
      layoutOptions: { 'elk.port.side': side },
    })),
  )
  return { id: table.name, ...tableSize(table), ports, layoutOptions: { 'elk.portConstraints': 'FIXED_POS' } }
}

const portId = (table: string, field: string, side: 'WEST' | 'EAST') => JSON.stringify([table, field, side])

async function autoArrange(model: DbmlModel) {
  const grouped = new Set<string>()
  const groups: ElkNode[] = model.groups.map((group) => {
    const members = model.tables.filter((table) => table.group === group.name)
    for (const table of members) grouped.add(table.name)
    const padding = `[top=${GROUP_PADDING.top},left=${GROUP_PADDING.side},bottom=${GROUP_PADDING.side},right=${GROUP_PADDING.side}]`
    return { id: JSON.stringify(['group', group.name]), children: members.map(tableNode), layoutOptions: { ...SPACING, 'elk.padding': padding } }
  })

  const graph = await new ELK().layout({
    id: 'root',
    layoutOptions: {
      'elk.algorithm': 'layered',
      // Referenced tables on the left, the tables that point at them to the right.
      'elk.direction': 'RIGHT',
      'elk.hierarchyHandling': 'INCLUDE_CHILDREN',
      'elk.aspectRatio': '1.6',
      'elk.spacing.componentComponent': `${GAP * 2}`,
      ...SPACING,
      'elk.layered.nodePlacement.strategy': 'NETWORK_SIMPLEX',
      'elk.layered.considerModelOrder.strategy': 'NODES_AND_EDGES',
    },
    children: [...groups.filter((group) => group.children?.length), ...model.tables.filter((table) => !grouped.has(table.name)).map(tableNode)],
    edges: model.refs
      .filter((ref) => ref.from.table !== ref.to.table)
      .map((ref, index) => ({ id: `e${index}`, sources: [portId(ref.from.table, ref.from.fields[0], 'EAST')], targets: [portId(ref.to.table, ref.to.fields[0], 'WEST')] })),
  })

  const positions: Record<string, Point> = {}
  const tableNames = new Set(model.tables.map((table) => table.name))
  const collect = (node: ElkNode, offset: Point) => {
    for (const child of node.children ?? []) {
      const at = { x: offset.x + (child.x ?? 0), y: offset.y + (child.y ?? 0) }
      if (tableNames.has(child.id)) positions[child.id] = { x: Math.round(at.x), y: Math.round(at.y) }
      else collect(child, at)
    }
  }
  collect(graph, { x: 0, y: 0 })
  return positions
}

/** The valid spot closest to `anchor`: beside it first, then in widening rings. */
function freeSpot(size: Size, anchor: Rect, isFree: (rect: Rect) => boolean): Point | undefined {
  const center = { x: anchor.x + anchor.width / 2, y: anchor.y + anchor.height / 2 }
  const distance = (point: Point) => Math.hypot(point.x + size.width / 2 - center.x, point.y + size.height / 2 - center.y)
  const beside: Point[] = [
    { x: anchor.x + anchor.width + GAP, y: anchor.y },
    { x: anchor.x, y: anchor.y + anchor.height + GAP },
    { x: anchor.x - size.width - GAP, y: anchor.y },
    { x: anchor.x, y: anchor.y - size.height - GAP },
  ]
  let best = beside.filter((point) => isFree({ ...point, ...size })).sort((a, b) => distance(a) - distance(b))[0]

  const step = GAP
  const origin = { x: Math.round(center.x - size.width / 2), y: Math.round(center.y - size.height / 2) }
  for (let ring = 1; ring <= 250; ring++) {
    if (best && ring * step > distance(best)) break
    for (let i = -ring; i <= ring; i++) {
      for (const point of [
        { x: origin.x + i * step, y: origin.y - ring * step },
        { x: origin.x + i * step, y: origin.y + ring * step },
        { x: origin.x - ring * step, y: origin.y + i * step },
        { x: origin.x + ring * step, y: origin.y + i * step },
      ]) {
        if ((!best || distance(point) < distance(best)) && isFree({ ...point, ...size })) best = point
      }
    }
  }
  return best && { x: Math.round(best.x), y: Math.round(best.y) }
}

const inflate = (rect: Rect, by: number): Rect => ({ x: rect.x - by, y: rect.y - by, width: rect.width + by * 2, height: rect.height + by * 2 })

/** Fits the tables without a position around the ones that have one. */
function placeMissing(model: DbmlModel, placed: Record<string, Point>, obstacles: Rect[]) {
  const rectOf = (table: DbmlTable): Rect => ({ ...placed[table.name], ...tableSize(table) })
  const missing = model.tables.filter((table) => !placed[table.name])

  while (missing.length) {
    const present = model.tables.filter((table) => placed[table.name])
    const mates = (table: DbmlTable) => present.filter((other) => table.group && other.group === table.group)
    const neighbors = (table: DbmlTable) =>
      present.filter((other) => model.refs.some((ref) => [ref.from.table, ref.to.table].includes(table.name) && [ref.from.table, ref.to.table].includes(other.name)))
    // Tables with something to sit next to go first, so chains grow from what exists.
    const index = Math.max(missing.findIndex((table) => mates(table).length || neighbors(table).length), 0)
    const [table] = missing.splice(index, 1)
    const near = mates(table).length ? mates(table) : neighbors(table).length ? neighbors(table) : present
    const size = tableSize(table)
    const anchor = near.length ? boundingBox(near.map(rectOf)) : { x: 0, y: 0, ...size }

    const frames = model.groups
      .filter((group) => group.name !== table.group)
      .map((group) => present.filter((other) => other.group === group.name).map(rectOf))
      .filter((members) => members.length)
      .map(groupFrame)
    const solid = [...present.map(rectOf), ...obstacles]
    const outsiders = [...present.filter((other) => !table.group || other.group !== table.group).map(rectOf), ...obstacles]
    // Right at the border of a frame, a table without a group would look like part of it.
    const clear = (rect: Rect) =>
      !solid.some((other) => overlaps(inflate(rect, GAP / 2), other)) && !frames.some((frame) => overlaps(table.group ? rect : inflate(rect, GAP / 2), frame))
    // Growing a group must not pull a foreign table inside its frame.
    const keepsGroupClean = (rect: Rect) => {
      if (!table.group) return true
      const frame = groupFrame([...mates(table).map(rectOf), rect])
      return !outsiders.some((other) => overlaps(frame, other)) && !frames.some((other) => overlaps(frame, other))
    }

    placed[table.name] =
      freeSpot(size, anchor, (rect) => clear(rect) && keepsGroupClean(rect)) ??
      freeSpot(size, anchor, clear) ?? { x: Math.round(anchor.x + anchor.width + GAP), y: Math.round(anchor.y) }
  }
}

export async function arrange(model: DbmlModel, savedTables: Record<string, Point>, savedNotes: Record<string, Point>): Promise<Placement> {
  const saved: Record<string, Point> = {}
  for (const table of model.tables) {
    const position = savedTables[table.name]
    if (position) saved[table.name] = { x: position.x, y: position.y }
  }
  const noteRects: Rect[] = model.notes.filter((note) => savedNotes[note.name]).map((note) => ({ x: savedNotes[note.name].x, y: savedNotes[note.name].y, ...NOTE_SIZE }))

  let tables = saved
  if (!Object.keys(saved).length && model.tables.length) tables = await autoArrange(model)
  else placeMissing(model, tables, noteRects)

  const notes: Record<string, Point> = {}
  const solid: Rect[] = [...model.tables.map((table) => ({ ...tables[table.name], ...tableSize(table) })), ...noteRects]
  const frames = model.groups
    .map((group) => model.tables.filter((table) => table.group === group.name).map((table) => ({ ...tables[table.name], ...tableSize(table) })))
    .filter((members) => members.length)
    .map(groupFrame)
  const everything = solid.length ? boundingBox([...solid, ...frames]) : { x: 0, y: 0, ...NOTE_SIZE }
  for (const note of model.notes) {
    const position = savedNotes[note.name]
    if (position) {
      notes[note.name] = { x: position.x, y: position.y }
      continue
    }
    // New notes line up above the diagram, where they are seen first.
    const above: Rect = { x: everything.x, y: everything.y - NOTE_SIZE.height - GAP, width: 0, height: 0 }
    const spot = freeSpot(NOTE_SIZE, above, (rect) => ![...solid, ...frames].some((other) => overlaps(inflate(rect, GAP / 2), other))) ?? { x: above.x, y: above.y }
    notes[note.name] = spot
    solid.push({ ...spot, ...NOTE_SIZE })
  }

  return { tables, notes }
}
