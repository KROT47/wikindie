import { useReactFlow, useViewport, ViewportPortal } from '@xyflow/react'
import { RotateCcw } from 'lucide-react'
import { useEffect, useRef, type PointerEvent as ReactPointerEvent } from 'react'
import type { EdgeRoute } from '../../lib/api'
import { handles, nearestPoint, startBend, type Handle } from './bends'
import type { Point } from './geometry'
import type { RelationEdgeType } from './RelationEdge'

const RESET = 'Reset line to automatic route'
/** Straight parts shorter than this on the screen get no handle. */
const MIN_LENGTH = 24

interface Props {
  line: NonNullable<RelationEdgeType['data']>
  /** Where the line was clicked. */
  at: Point
  /** Shows the line as it is being dragged; undefined shows it as saved. */
  onPreview: (route: EdgeRoute | null | undefined) => void
  /** Null goes back to the automatic route. */
  onChange: (route: EdgeRoute | null) => void
}

/** What is on the selected line: handles to bend it, and a button that undoes the bends. */
export function EdgeControls({ line, at, onPreview, onChange }: Props) {
  const { zoom } = useViewport()
  const { screenToFlowPosition } = useReactFlow()
  const latest = useRef({ onPreview, onChange })
  latest.current = { onPreview, onChange }
  const stop = useRef<(() => void) | null>(null)
  useEffect(() => () => stop.current?.(), [])

  const drag = (event: ReactPointerEvent, handle: Handle) => {
    if (event.button !== 0 || stop.current) return
    event.preventDefault()
    const bend = startBend(line.route, handle.index, line.tables)
    if (!bend) return
    const { pointerId } = event
    const from = screenToFlowPosition({ x: event.clientX, y: event.clientY })[handle.axis]
    let route: EdgeRoute | null | undefined

    // On the window: the handle itself is drawn anew when the drag adds a bend.
    const move = (next: PointerEvent) => {
      if (next.pointerId !== pointerId) return
      const by = screenToFlowPosition({ x: next.clientX, y: next.clientY })[handle.axis] - from
      // A small wobble while pressing is not a move.
      if (route === undefined && Math.abs(by) * zoom < 3) return
      route = bend(handle[handle.axis] + by)
      latest.current.onPreview(route)
    }
    const end = () => {
      stop.current = null
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', cancel)
      window.removeEventListener('keydown', escape, true)
      latest.current.onPreview(undefined)
    }
    const up = (next: PointerEvent) => {
      if (next.pointerId !== pointerId) return
      end()
      // The click that ends a drag may land on the line or the canvas, and would clear the selection.
      const swallow = (click: MouseEvent) => click.stopPropagation()
      window.addEventListener('click', swallow, { capture: true, once: true })
      setTimeout(() => window.removeEventListener('click', swallow, true))
      if (route !== undefined) latest.current.onChange(route)
    }
    const cancel = (next: PointerEvent) => {
      if (next.pointerId === pointerId) end()
    }
    const escape = (key: KeyboardEvent) => {
      if (key.key !== 'Escape') return
      // Escape gives up the drag only; the line stays selected.
      key.stopPropagation()
      end()
    }
    stop.current = end
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', cancel)
    window.addEventListener('keydown', escape, true)
  }

  const button = nearestPoint(line.route.points, at)
  // The same size at any zoom.
  const place = ({ x, y }: Point) => ({ transform: `translate(${x}px, ${y}px) scale(${1 / zoom})` })

  return (
    <ViewportPortal>
      {handles(line.route, MIN_LENGTH / zoom).map((handle) => (
        <div key={handle.index} className="absolute left-0 top-0 z-[2] size-0" style={place(handle)}>
          <div
            data-bend={handle.index}
            className={`nodrag nopan group pointer-events-auto absolute -left-2.5 -top-2.5 grid size-5 touch-none place-items-center ${handle.axis === 'x' ? 'cursor-ew-resize' : 'cursor-ns-resize'}`}
            onPointerDown={(event) => drag(event, handle)}
          >
            <span className="size-2.5 rounded-full border-2 border-accent bg-card transition-transform group-hover:scale-125" />
          </div>
        </div>
      ))}
      {line.bent && (
        <div className="absolute left-0 top-0 z-[3] size-0" style={place(button)}>
          <div className="group nodrag nopan pointer-events-auto absolute bottom-3 left-3">
            <button
              type="button"
              className="grid size-7 place-items-center rounded-md border border-border bg-panel text-text-muted shadow-lg transition hover:bg-surface-hover hover:text-text"
              aria-label={RESET}
              // A click must not leave focus behind, or the space bar would press the button.
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => onChange(null)}
            >
              <RotateCcw size={14} />
            </button>
            <span
              role="tooltip"
              className="pointer-events-none absolute bottom-full left-1/2 mb-2 hidden w-max -translate-x-1/2 rounded-md border border-border bg-popover px-2 py-1 text-xs text-text shadow-lg group-hover:block group-has-focus-visible:block"
            >
              {RESET}
            </span>
          </div>
        </div>
      )}
    </ViewportPortal>
  )
}
