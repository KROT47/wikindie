// Right-angled relation lines. Sides and saved bends follow dddbml, so a layout
// file shared with it draws the same way.

import type { EdgeLayout } from '../../lib/api'
import type { Point, Rect } from './geometry'

export type Side = 'left' | 'right'

export interface RouteEnd {
  rect: Rect
  /** Height of the field row the line attaches to, in diagram coordinates. */
  rowY: number
}

export interface Route {
  points: Point[]
  sourceSide: Side
  targetSide: Side
}

const STUB = 24

const edgeOf = (rect: Rect, side: Side) => (side === 'right' ? rect.x + rect.width : rect.x)
const outward = (side: Side) => (side === 'right' ? 1 : -1)

/** Whether a C-shaped line on this side stays clear of both tables. */
function clearsTables(source: RouteEnd, target: RouteEnd, side: Side) {
  const reach = side === 'right' ? Math.max : Math.min
  const trunk = reach(edgeOf(source.rect, side), edgeOf(target.rect, side)) + outward(side) * STUB
  const crosses = (from: RouteEnd, rect: Rect) =>
    from.rowY > rect.y && from.rowY < rect.y + rect.height && Math.min(edgeOf(from.rect, side), trunk) < rect.x + rect.width && Math.max(edgeOf(from.rect, side), trunk) > rect.x
  return !crosses(source, target.rect) && !crosses(target, source.rect)
}

function chooseSides(source: RouteEnd, target: RouteEnd): [Side, Side] {
  const a = source.rect
  const b = target.rect
  if (b.x - (a.x + a.width) > 0) return ['right', 'left']
  if (a.x - (b.x + b.width) > 0) return ['left', 'right']
  const apart = b.y - (a.y + a.height) > 0 || a.y - (b.y + b.height) > 0
  if (apart || clearsTables(source, target, 'right')) return ['right', 'right']
  if (clearsTables(source, target, 'left')) return ['left', 'left']
  return a.x + a.width / 2 <= b.x + b.width / 2 ? ['right', 'left'] : ['left', 'right']
}

const savedSide = (side: string | undefined): Side | undefined => (side === 'left' || side === 'right' ? side : undefined)

export function route(source: RouteEnd, target: RouteEnd, layout?: EdgeLayout, selfReference = false): Route {
  let sourceSide: Side
  let targetSide: Side
  if (selfReference) {
    sourceSide = targetSide = (layout?.sourceSide ?? layout?.targetSide) === 'left' ? 'left' : 'right'
  } else {
    const [autoSource, autoTarget] = chooseSides(source, target)
    sourceSide = savedSide(layout?.sourceSide) ?? autoSource
    targetSide = savedSide(layout?.targetSide) ?? autoTarget
  }

  const start = { x: edgeOf(source.rect, sourceSide), y: source.rowY }
  const end = { x: edgeOf(target.rect, targetSide), y: target.rowY }
  const gap = Math.abs(end.x - start.x)
  const stub = sourceSide !== targetSide && gap / 4 < STUB ? Math.max(Math.floor(gap / 4), 1) : STUB
  const out = { x: start.x + outward(sourceSide) * stub, y: start.y }
  const back = { x: end.x + outward(targetSide) * stub, y: end.y }

  const middle: Point[] = [out]
  const waypoints = selfReference ? undefined : layout?.waypoints
  if (waypoints?.length) {
    // Each saved bend is reached along x first, then along y.
    for (const point of [...waypoints, back]) {
      const last = middle[middle.length - 1]
      if (point.x !== last.x && point.y !== last.y) middle.push({ x: point.x, y: last.y })
      middle.push({ x: point.x, y: point.y })
    }
  } else {
    let trunk = sourceSide === targetSide ? (sourceSide === 'right' ? Math.max(out.x, back.x) : Math.min(out.x, back.x)) : Math.round((out.x + back.x) / 2)
    trunk += Math.round(layout?.dx ?? 0)
    middle.push({ x: trunk, y: out.y }, { x: trunk, y: back.y }, back)
  }

  const points = [start, ...middle, end].filter((point, index, all) => index === 0 || point.x !== all[index - 1].x || point.y !== all[index - 1].y)
  return { points, sourceSide, targetSide }
}

/** Crow's foot notation at the end of a line, drawn outwards from the table side. */
export function marker(at: Point, side: Side, relation: string) {
  const step = (distance: number) => at.x + outward(side) * distance
  const many = relation.endsWith('*')
  const end = many ? `M${step(0)},${at.y - 5} L${step(9)},${at.y} L${step(0)},${at.y + 5}` : `M${step(7)},${at.y - 5} V${at.y + 5}`
  if (!relation.startsWith('0..')) return end
  // A circle beyond the foot or the bar: there may be none.
  const sweep = outward(side) * 6
  return `${end} M${step(11)},${at.y} a3,3 0 1,0 ${sweep},0 a3,3 0 1,0 ${-sweep},0`
}

/** An SVG path through the points, with rounded corners. */
export function roundedPath(points: Point[], radius = 8) {
  if (!points.length) return ''
  // Points on a straight run are dropped, so that corners can be rounded in full.
  const corners = points.filter((point, index) => {
    const previous = points[index - 1]
    const next = points[index + 1]
    if (!previous || !next) return true
    const straight = (previous.x === point.x && point.x === next.x) || (previous.y === point.y && point.y === next.y)
    const onwards = (point.x - previous.x) * (next.x - point.x) + (point.y - previous.y) * (next.y - point.y) > 0
    return !(straight && onwards)
  })

  let path = `M${corners[0].x},${corners[0].y}`
  for (let index = 1; index < corners.length - 1; index++) {
    const corner = corners[index]
    const toward = (other: Point, length: number) => {
      const distance = Math.hypot(other.x - corner.x, other.y - corner.y)
      return distance ? { x: corner.x + ((other.x - corner.x) / distance) * length, y: corner.y + ((other.y - corner.y) / distance) * length } : corner
    }
    const reach = (other: Point) => Math.hypot(other.x - corner.x, other.y - corner.y) / 2
    const size = Math.min(radius, reach(corners[index - 1]), reach(corners[index + 1]))
    const enter = toward(corners[index - 1], size)
    const leave = toward(corners[index + 1], size)
    path += ` L${enter.x},${enter.y} Q${corner.x},${corner.y} ${leave.x},${leave.y}`
  }
  const last = corners[corners.length - 1]
  return corners.length > 1 ? `${path} L${last.x},${last.y}` : path
}
