import { BaseEdge, type Edge, type EdgeProps } from '@xyflow/react'
import { memo } from 'react'
import { marker, roundedPath, type Route } from './routing'

export type RelationEdgeType = Edge<
  {
    route: Route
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
  const { route, relations, reversed, color, active } = data
  const stroke = { stroke: color, strokeWidth: active ? 2 : 1.25 }
  const start = route.points[0]
  const end = route.points[route.points.length - 1]

  return (
    <>
      {/* Drawn from the primary key to the foreign key, the direction dashes move in. */}
      <BaseEdge id={id} path={roundedPath(reversed ? [...route.points].reverse() : route.points)} style={{ ...style, ...stroke }} />
      <path d={`${marker(start, route.sourceSide, relations[0])} ${marker(end, route.targetSide, relations[1])}`} fill="none" style={stroke} />
    </>
  )
}

export default memo(RelationEdge)
