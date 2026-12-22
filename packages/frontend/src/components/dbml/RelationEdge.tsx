import { BaseEdge, type Edge, type EdgeProps } from '@xyflow/react'
import { memo, type CSSProperties } from 'react'
import type { Rect } from './geometry'
import { marker, roundedPath, type Route } from './routing'

export type RelationEdgeType = Edge<
  {
    /** How the layout file names the relation. */
    key: string
    route: Route
    /** The tables at the start and at the end of the route. */
    tables: [Rect, Rect]
    selected: boolean
    /** The route is not the automatic one. */
    bent: boolean
    /** Cardinality at the start and end of the route: '1', '*', '0..1' or '0..*'. */
    relations: [string, string]
    /** The route starts at the foreign key, so the flow runs backwards along it. */
    reversed: boolean
    color: string
    active: boolean
  },
  'relation'
>

/** From the front of one comet to the front of the next. */
const COMET_STEP = 76
/** A comet is drawn as dashes that end at the same place: a fading tail, a glow and a head. */
const COMET_LAYERS = [
  { length: 34, width: 2, opacity: 0.3 },
  { length: 24, width: 2.4, opacity: 0.4 },
  { length: 14, width: 2.8, opacity: 0.55 },
  { length: 0.01, width: 9, opacity: 0.28, glow: true },
  { length: 0.01, width: 4, opacity: 1 },
]

/** Lights that run along a lit line, from the start of the path to its end. */
function Comets({ path, color }: { path: string; color: string }) {
  // Lighter than the line on a dark canvas, darker on a light one.
  const bright = `color-mix(in srgb, ${color} 35%, var(--color-text-heading))`
  return (
    <g className="dbml-comets" fill="none">
      {COMET_LAYERS.map(({ length, width, opacity, glow }) => (
        <path
          key={width}
          d={path}
          strokeWidth={width}
          strokeOpacity={opacity}
          // A round cap turns a dash of no length into a dot.
          strokeLinecap={length < 1 ? 'round' : 'butt'}
          strokeDasharray={`${length} ${COMET_STEP - length}`}
          style={{ stroke: glow ? color : bright, '--comet-from': length, '--comet-to': length - COMET_STEP } as CSSProperties}
        />
      ))}
    </g>
  )
}

function RelationEdge({ id, data, style }: EdgeProps<RelationEdgeType>) {
  if (!data) return null
  const { route, relations, reversed, color, active, selected } = data
  const stroke = { stroke: color, strokeWidth: active ? 2 : 1.25 }
  const start = route.points[0]
  const end = route.points[route.points.length - 1]
  // Drawn from the primary key to the foreign key, the direction comets move in.
  const path = roundedPath(reversed ? [...route.points].reverse() : route.points)

  return (
    <>
      <BaseEdge
        id={id}
        path={path}
        style={{ ...style, ...stroke }}
        // Over the tables a line takes less room from the rows under it.
        interactionWidth={selected ? 10 : 20}
      />
      {active && <Comets path={path} color={color} />}
      <path d={`${marker(start, route.sourceSide, relations[0])} ${marker(end, route.targetSide, relations[1])}`} fill="none" style={stroke} />
    </>
  )
}

export default memo(RelationEdge)
