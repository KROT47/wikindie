// Bending a relation line by hand: its straight parts are dragged across
// themselves, so that it stays at right angles. Kept free of React.

import type { EdgeRoute } from '../../lib/api'
import type { Point, Rect } from './geometry'
import { clearOf, STUB, type Route } from './routing'

/** Parts closer than this to being in line are joined. */
const SNAP = 6

const between = (value: number, a: number, b: number) => value >= Math.min(a, b) && value <= Math.max(a, b)

/** The ends and corners of a line, without the points on its straight parts. */
function cornersOf(points: Point[]) {
  const corners: Point[] = []
  for (const point of points) {
    const last = corners[corners.length - 1]
    const before = corners[corners.length - 2]
    const straight = before && ((before.x === last.x && last.x === point.x) || (before.y === last.y && last.y === point.y))
    if (straight) corners[corners.length - 1] = point
    else corners.push(point)
  }
  return corners
}

export interface Handle extends Point {
  /** The straight part it moves, counted from the start of the line. */
  index: number
  /** The direction it moves in. */
  axis: 'x' | 'y'
}

/** A handle in the middle of every straight part that is long enough for one. */
export function handles({ points }: Route, minLength: number): Handle[] {
  const corners = cornersOf(points)
  return corners.slice(1).flatMap((to, index): Handle[] => {
    const from = corners[index]
    if (Math.abs(to.x - from.x) + Math.abs(to.y - from.y) < minLength) return []
    return [{ index, x: (from.x + to.x) / 2, y: (from.y + to.y) / 2, axis: index % 2 ? 'x' : 'y' }]
  })
}

/**
 * Takes hold of a straight part of a line. The result says how to save the line
 * with that part at a given x or y; null is the automatic line. `tables` are
 * those at the start and at the end.
 */
export function startBend({ points }: Route, index: number, tables: [Rect, Rect]) {
  const corners = cornersOf(points)
  const start = corners[0]
  const end = corners[corners.length - 1]
  const last = corners.length - 2
  if (index < 0 || index > last) return null

  // A line leaves and arrives horizontally, so its corners come down to where each
  // part between the first and the last one is: x, y, x and so on, ending with an x.
  const parts = corners.slice(1, -2).map((corner, at) => (at % 2 ? corner.y : corner.x))
  let held = index - 1
  // The first and the last part are held by a field: a short piece stays there.
  const stub = (from: Point, to: Point) => from.x + Math.sign(to.x - from.x) * Math.min(STUB, Math.abs(to.x - from.x) / (last ? 2 : 3))
  if (index === last) {
    parts.push(end.y, stub(end, corners[last]))
    held = parts.length - 2
  }
  if (index === 0) {
    // On a line without corners the piece at the end is there already.
    if (last) parts.unshift(stub(start, corners[1]), start.y)
    else parts.unshift(stub(start, end))
    held = 1
  }

  return (to: number): EdgeRoute | null => {
    const next = [...parts]
    next[held] = to
    join(next, start.y, end.y)
    if (!next.length) return null
    const waypoints: Point[] = []
    for (let at = 0; at < next.length; at += 2) waypoints.push({ x: Math.round(next[at]), y: Math.round(next[at + 1] ?? end.y) })
    return { waypoints: clearOf(waypoints, tables[0], tables[1]) }
  }
}

/** Drops the parts between two others that are in line with each other. */
function join(parts: number[], startY: number, endY: number) {
  for (let at = 0; at < parts.length; ) {
    const before = at ? parts[at - 1] : startY
    const after = parts[at + 1] ?? endY
    // Fields a few pixels apart still need the part between them.
    if (parts.length === 1 ? before === after : Math.abs(before - after) <= SNAP) {
      // The row of a field wins over a height chosen by hand.
      if (at) parts.splice(at - 1, 2)
      else parts.splice(at, 2)
      at = 0
    } else if (at + 2 < parts.length && Math.abs(parts[at] - parts[at + 2]) <= SNAP) {
      parts.splice(at + 1, 2)
      at = 0
    } else at += 2
  }
}

/** The place on a line closest to a point. */
export function nearestPoint(points: Point[], to: Point): Point {
  let best = points[0]
  const distance = (point: Point) => Math.hypot(point.x - to.x, point.y - to.y)
  points.slice(1).forEach((b, index) => {
    const a = points[index]
    const on = {
      x: between(to.x, a.x, b.x) ? to.x : Math.abs(to.x - a.x) < Math.abs(to.x - b.x) ? a.x : b.x,
      y: between(to.y, a.y, b.y) ? to.y : Math.abs(to.y - a.y) < Math.abs(to.y - b.y) ? a.y : b.y,
    }
    if (distance(on) < distance(best)) best = on
  })
  return best
}

/**
 * Which of several lines is meant at a point: the closest, and where some run
 * together the shortest, since the longer ones can be reached elsewhere.
 */
export function lineAt<T extends { route: Route }>(lines: T[], at: Point): T | undefined {
  const measured = lines.map((line) => {
    const { points } = line.route
    const near = nearestPoint(points, at)
    const length = points.slice(1).reduce((sum, point, index) => sum + Math.abs(point.x - points[index].x) + Math.abs(point.y - points[index].y), 0)
    return { line, length, distance: Math.hypot(near.x - at.x, near.y - at.y) }
  })
  const closest = Math.min(...measured.map((item) => item.distance))
  return measured.filter((item) => item.distance <= closest + 1).sort((a, b) => a.length - b.length)[0]?.line
}
