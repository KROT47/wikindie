import type { NodeMouseHandler } from '@xyflow/react'
import { useEffect, useMemo, useState } from 'react'
import type { DbmlModel } from '../../lib/api'
import type { GroupNodeType } from './GroupNode'
import { HintPopover, type HintTarget } from './HintPopover'
import { createHintTimer, fieldHint, hintScale, tableHint } from './hints'
import type { NoteNodeType } from './NoteNode'
import type { Selection } from './selection'
import type { TableNodeType } from './TableNode'

/** What the pointer is over, for highlighting it, and the popover about it. `getZoom` is the canvas's zoom now. */
export function useHints(model: DbmlModel, view: string | null, getZoom: () => number) {
  const [hover, setHover] = useState<Selection | null>(null)
  const [hint, setHint] = useState<HintTarget | null>(null)
  const timer = useMemo(() => createHintTimer<HintTarget>(setHint), [])
  const close = () => timer.close()

  useEffect(() => timer.cancel, [timer])
  // The row a popover sat beside may be gone.
  useEffect(() => {
    timer.close()
    setHover(null)
  }, [model, view, timer])

  const point: NodeMouseHandler<TableNodeType | GroupNodeType | NoteNodeType> = (event, node) => {
    if (node.type !== 'table') {
      setHover(null)
      return timer.over(null)
    }
    // A popover would be in the way of a drag.
    if (event.buttons) return close()
    const { table } = node.data
    const anchor = (event.target as Element).closest('[data-field], [data-hint]')
    const field = anchor?.getAttribute('data-field') ?? undefined
    // The table as a whole is hovered by its header; the rest of its body is not.
    setHover((current) => {
      if (!anchor) return null
      return current?.table === table.name && current.field === field ? current : { table: table.name, field }
    })
    const row = field === undefined ? undefined : table.fields.find((item) => item.name === field)
    const content = row ? fieldHint(row, model.enums) : anchor ? tableHint(table, model.refs) : null
    timer.over(anchor && content ? { key: JSON.stringify([table.name, field]), anchor, hint: content, hover: { table: table.name, field } } : null)
  }

  const leave = () => {
    setHover(null)
    timer.over(null)
  }

  const popover = hint && (
    <HintPopover
      target={hint}
      // Zooming closes the popover, so this need not follow the zoom.
      scale={hintScale(getZoom())}
      onEnter={() => {
        timer.enter()
        setHover(hint.hover)
      }}
      onLeave={() => {
        timer.leave()
        setHover(null)
      }}
    />
  )

  return { hover, popover, point, leave, close }
}
