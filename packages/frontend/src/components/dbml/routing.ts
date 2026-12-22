// Right-angled relation lines, with the sides and bends a layout file saves.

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

/** How far a line runs from a table before it turns. */
export const STUB = 24
/** The least room between a table and a bend put beside it by hand. */
const CLEARANCE = 12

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

/** The nearest place where a line can run down beside the tables, not inside them. */
function clearX(x: number, tables: Rect[]) {
  const taken = tables.map((rect) => [rect.x - CLEARANCE, rect.x + rect.width + CLEARANCE])
  const free = (at: number) => taken.every(([left, right]) => at <= left || at >= right)
  return [x, ...taken.flat()].filter(free).reduce((best, at) => (Math.abs(at - x) < Math.abs(best - x) ? at : best), Infinity)
}

/** Bends with the first and the last one moved out of the tables they lead to. */
export function clearOf(bends: Point[], source: Rect, target: Rect): Point[] {
  const last = bends.length - 1
  return bends.map((bend, index) => {
    const beside = [...(index === 0 ? [source] : []), ...(index === last ? [target] : [])]
    return beside.length ? { ...bend, x: Math.round(clearX(bend.x, beside)) } : bend
  })
}

/** A line through bends: it leaves each table on the side where its nearest bend is. */
function bentRoute(source: RouteEnd, target: RouteEnd, waypoints: Point[]): Route {
  const bends = clearOf(waypoints, source.rect, target.rect)
  const sideOf = (rect: Rect, bend: Point): Side => (bend.x > rect.x + rect.width / 2 ? 'right' : 'left')
  const sourceSide = sideOf(source.rect, bends[0])
  const targetSide = sideOf(target.rect, bends[bends.length - 1])
  const points = [{ x: edgeOf(source.rect, sourceSide), y: source.rowY }]
  bends.forEach((bend, index) => {
    // Each bend is reached along x first, then along y. The last one leads
    // to the row of the field, wherever its table is by now.
    points.push({ x: bend.x, y: points[points.length - 1].y }, { x: bend.x, y: index < bends.length - 1 ? bend.y : target.rowY })
  })
  points.push({ x: edgeOf(target.rect, targetSide), y: target.rowY })
  return { points: withoutRepeats(points), sourceSide, targetSide }
}

const withoutRepeats = (points: Point[]) => points.filter((point, index) => index === 0 || point.x !== points[index - 1].x || point.y !== points[index - 1].y)

const savedSide = (side: string | undefined): Side | undefined => (side === 'left' || side === 'right' ? side : undefined)

export function route(source: RouteEnd, target: RouteEnd, layout?: EdgeLayout, selfReference = false): Route {
  if (layout?.waypoints?.length) return bentRoute(source, target, layout.waypoints)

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

  let trunk = sourceSide === targetSide ? (sourceSide === 'right' ? Math.max(out.x, back.x) : Math.min(out.x, back.x)) : Math.round((out.x + back.x) / 2)
  trunk += Math.round(layout?.dx ?? 0)
  const points = withoutRepeats([start, out, { x: trunk, y: out.y }, { x: trunk, y: back.y }, back, end])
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
