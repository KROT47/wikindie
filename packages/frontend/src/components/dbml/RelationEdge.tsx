import { BaseEdge, type Edge, type EdgeProps } from '@xyflow/react'
import { memo } from 'react'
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

function RelationEdge({ id, data, style }: EdgeProps<RelationEdgeType>) {
  if (!data) return null
  const { route, relations, reversed, color, active, selected } = data
  const stroke = { stroke: color, strokeWidth: active ? 2 : 1.25 }
  const start = route.points[0]
  const end = route.points[route.points.length - 1]

  return (
    <>
      {/* Drawn from the primary key to the foreign key, the direction dashes move in. */}
      <BaseEdge
        id={id}
        path={roundedPath(reversed ? [...route.points].reverse() : route.points)}
        style={{ ...style, ...stroke }}
        // Over the tables a line takes less room from the rows under it.
        interactionWidth={selected ? 10 : 20}
      />
      <path d={`${marker(start, route.sourceSide, relations[0])} ${marker(end, route.targetSide, relations[1])}`} fill="none" style={stroke} />
    </>
  )
}

export default memo(RelationEdge)
