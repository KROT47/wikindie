import type { Node, NodeProps } from '@xyflow/react'
import { memo } from 'react'

export type GroupNodeType = Node<{ name: string; note?: string; color?: string }, 'group-frame'>

function GroupNode({ data, width, height }: NodeProps<GroupNodeType>) {
  const color = data.color ?? 'var(--color-text-muted)'
  // Pastel group colors would vanish on the light theme, so the border is darkened.
  return (
    <div className="relative rounded-lg border border-dashed" style={{ width, height, borderColor: `color-mix(in srgb, ${color} 60%, var(--color-text-muted))` }}>
      <div className="absolute inset-0 rounded-lg opacity-10" style={{ background: color }} />
      {/* Only the title takes the pointer: the rest of a frame is empty canvas. */}
      <div className="pointer-events-auto relative flex w-fit max-w-full items-baseline gap-2 overflow-hidden whitespace-nowrap px-3 pt-2">
        <span className="text-sm font-semibold text-text-heading">{data.name}</span>
        {data.note && <span className="min-w-0 truncate text-xs text-text-muted" title={data.note}>{data.note}</span>}
      </div>
    </div>
  )
}

export default memo(GroupNode)
