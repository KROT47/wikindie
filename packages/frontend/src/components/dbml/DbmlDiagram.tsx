import { Background, Controls, MiniMap, ReactFlow, useNodesState, type NodeTypes } from '@xyflow/react'
import '@xyflow/react/style.css'
import { useEffect, useMemo, useState } from 'react'
import type { DbmlLayout, DbmlModel } from '../../lib/api'
import { Spinner } from '../ui/Spinner'
import { groupColor, tableColor } from './colors'
import { groupFrame, NOTE_SIZE, tableSize } from './geometry'
import GroupNode, { type GroupNodeType } from './GroupNode'
import { arrange, type Placement } from './layout'
import NoteNode, { type NoteNodeType } from './NoteNode'
import TableNode, { type TableNodeType } from './TableNode'
import { useDarkTheme } from './useDarkTheme'

type DiagramNode = TableNodeType | GroupNodeType | NoteNodeType

const nodeTypes: NodeTypes = { table: TableNode, 'group-frame': GroupNode, sticky: NoteNode }

function buildNodes(model: DbmlModel, layout: DbmlLayout, placement: Placement): DiagramNode[] {
  const groups = model.groups.flatMap((group): GroupNodeType[] => {
    const members = model.tables.filter((table) => table.group === group.name).map((table) => ({ ...placement.tables[table.name], ...tableSize(table) }))
    if (!members.length) return []
    const { x, y, width, height } = groupFrame(members)
    return [{
      id: `group:${group.name}`,
      type: 'group-frame',
      position: { x, y },
      width,
      height,
      data: { name: group.name, note: group.note, color: groupColor(group.name, model, layout) },
      draggable: false,
      selectable: false,
      zIndex: -1,
    }]
  })
  const tables: TableNodeType[] = model.tables.map((table) => ({
    id: `table:${table.name}`,
    type: 'table',
    position: placement.tables[table.name],
    ...tableSize(table),
    data: { table, color: tableColor(table, model, layout), enums: model.enums },
  }))
  const notes: NoteNodeType[] = model.notes.map((note) => ({
    id: `note:${note.name}`,
    type: 'sticky',
    position: placement.notes[note.name],
    ...NOTE_SIZE,
    data: { note },
  }))
  return [...groups, ...tables, ...notes]
}

export default function DbmlDiagram({ model, layout }: { model: DbmlModel; layout: DbmlLayout }) {
  const dark = useDarkTheme()
  const [placement, setPlacement] = useState<{ model: DbmlModel; layout: DbmlLayout; positions: Placement } | null>(null)
  const [failure, setFailure] = useState('')

  useEffect(() => {
    let current = true
    arrange(model, layout.tables, layout.notes)
      .then((positions) => {
        if (!current) return
        setPlacement({ model, layout, positions })
        setFailure('')
      })
      .catch((error: unknown) => {
        if (current) setFailure(error instanceof Error ? error.message : 'Failed to lay out the diagram')
      })
    return () => {
      current = false
    }
  }, [model, layout])

  const built = useMemo(() => (placement ? buildNodes(placement.model, placement.layout, placement.positions) : []), [placement])
  const [nodes, setNodes, onNodesChange] = useNodesState<DiagramNode>([])
  useEffect(() => setNodes(built), [built, setNodes])

  if (failure) return <div className="p-8 text-danger">{failure}</div>
  if (!placement || (built.length && !nodes.length)) return <div className="p-8"><Spinner /></div>

  return (
    <ReactFlow
      nodes={nodes}
      edges={[]}
      nodeTypes={nodeTypes}
      onNodesChange={onNodesChange}
      forceColorMode={dark ? 'dark' : 'light'}
      // Two fingers pan and a pinch zooms, as on a map.
      panOnScroll
      zoomOnPinch
      zoomOnDoubleClick={false}
      // The schema is text: the diagram cannot connect or delete anything.
      nodesConnectable={false}
      nodesDraggable={false}
      deleteKeyCode={null}
      minZoom={0.1}
      fitView
    >
      <Background gap={24} />
      <MiniMap pannable zoomable nodeColor={(node) => (node.type === 'group-frame' ? 'transparent' : 'var(--color-text-muted)')} />
      <Controls showInteractive={false} />
    </ReactFlow>
  )
}
