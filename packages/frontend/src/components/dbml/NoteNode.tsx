import type { Node, NodeProps } from '@xyflow/react'
import { memo } from 'react'
import type { DbmlNote } from '../../lib/api'
import { NOTE_SIZE } from './geometry'

export type NoteNodeType = Node<{ note: DbmlNote }, 'sticky'>

function NoteNode({ data, selected }: NodeProps<NoteNodeType>) {
  return (
    <div className={`dbml-node cursor-pointer overflow-hidden rounded-md border border-accent-warm/40 bg-card text-xs text-text shadow-md ${selected ? 'dbml-selected' : ''}`} style={NOTE_SIZE}>
      <div className="h-full overflow-hidden p-2" title={data.note.content}>
        <div className="absolute inset-0 rounded-md bg-accent-warm/10" />
        <p className="relative font-semibold text-text-heading">{data.note.name}</p>
        <p className="relative mt-1 whitespace-pre-wrap">{data.note.content.trim()}</p>
      </div>
    </div>
  )
}

export default memo(NoteNode)
