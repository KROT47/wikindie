import { Background, Controls, MiniMap, ReactFlow, useNodesState, type EdgeTypes, type NodeMouseHandler, type NodeTypes, type OnNodeDrag } from '@xyflow/react'
import '@xyflow/react/style.css'
import { useEffect, useMemo, useState } from 'react'
import type { DbmlLayout, DbmlModel, PositionChange } from '../../lib/api'
import { Spinner } from '../ui/Spinner'
import { groupColor, tableColor } from './colors'
import { buildEdges } from './edges'
import { groupFrame, NOTE_SIZE, tableSize, type Point } from './geometry'
import GroupNode, { type GroupNodeType } from './GroupNode'
import { arrange, type Placement } from './layout'
import NoteNode, { type NoteNodeType } from './NoteNode'
import { allPositions, positionChange } from './positions'
import RelationEdge from './RelationEdge'
import { highlight, type Selection } from './selection'
import TableNode, { type TableNodeType } from './TableNode'
import { useDarkTheme } from './useDarkTheme'
import { viewModel } from './views'

type DiagramNode = TableNodeType | GroupNodeType | NoteNodeType

const nodeTypes: NodeTypes = { table: TableNode, 'group-frame': GroupNode, sticky: NoteNode }
const edgeTypes: EdgeTypes = { relation: RelationEdge }

/** Frames are drawn from where the tables are now, so they follow a drag. */
function buildGroups(model: DbmlModel, layout: DbmlLayout, positions: Map<string, Point>): GroupNodeType[] {
  return model.groups.flatMap((group): GroupNodeType[] => {
    const members = model.tables.flatMap((table) => {
      const position = positions.get(table.name)
      return table.group === group.name && position ? [{ ...position, ...tableSize(table) }] : []
    })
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
}

function buildNodes(model: DbmlModel, layout: DbmlLayout, placement: Placement): DiagramNode[] {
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
  return [...tables, ...notes]
}

interface Props {
  model: DbmlModel
  layout: DbmlLayout
  /** The `DiagramView` to show; null shows the whole schema. */
  view: string | null
  /** Saves positions after a drag. Without it tables move on screen only. */
  onMove?: (change: PositionChange) => void
}

export default function DbmlDiagram({ model, layout, view, onMove }: Props) {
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

  // The whole schema is laid out, and a view hides part of it: positions are shared.
  const visible = useMemo(() => (placement ? viewModel(placement.model, view) : null), [placement, view])
  const built = useMemo(() => (placement && visible ? buildNodes(visible, placement.layout, placement.positions) : []), [placement, visible])
  const [nodes, setNodes, onNodesChange] = useNodesState<DiagramNode>([])
  // A reload that arrives during a drag must not snatch the table back.
  useEffect(
    () =>
      setNodes((current) => {
        const dragged = new Map(current.filter((node) => node.dragging).map((node) => [node.id, node]))
        return built.map((node) => dragged.get(node.id) ?? node)
      }),
    [built, setNodes],
  )

  const [selection, setSelection] = useState<Selection | null>(null)
  const lit = useMemo(() => highlight(visible ?? model, selection), [visible, model, selection])
  useEffect(() => setSelection(null), [view])
  useEffect(() => {
    const clear = (event: KeyboardEvent) => event.key === 'Escape' && setSelection(null)
    window.addEventListener('keydown', clear)
    return () => window.removeEventListener('keydown', clear)
  }, [])

  // Current positions, so lines and group frames follow their tables.
  const positions = useMemo(() => new Map(nodes.flatMap((node) => (node.type === 'table' ? [[node.data.table.name, node.position] as const] : []))), [nodes])
  const edges = useMemo(() => (placement && visible ? buildEdges(visible, placement.layout, positions, lit) : []), [placement, visible, positions, lit])
  const groups = useMemo(() => (placement && visible ? buildGroups(visible, placement.layout, positions) : []), [placement, visible, positions])

  const shown = useMemo(
    () => [
      ...groups,
      ...nodes.map((node): DiagramNode => {
        if (node.type !== 'table') return node
        const name = node.data.table.name
        const selected = selection?.table === name ? { field: selection.field } : undefined
        return { ...node, data: { ...node.data, selected, dimmed: Boolean(lit && !lit.tables.has(name)), lit: lit?.fields.get(name) } }
      }),
    ],
    [groups, nodes, lit, selection],
  )

  const saveDrag: OnNodeDrag<DiagramNode> = (_event, _node, dragged) => {
    const moved = new Map(dragged.map((node) => [node.id, node.position]))
    const current = nodes.map((node) => ({ id: node.id, position: moved.get(node.id) ?? node.position }))
    if (placement) onMove?.(positionChange(allPositions(placement.positions, current), new Set(moved.keys())))
  }

  const select: NodeMouseHandler<DiagramNode> = (event, node) => {
    if (node.type !== 'table') return setSelection(null)
    const field = (event.target as Element).closest('[data-field]')?.getAttribute('data-field') ?? undefined
    const table = node.data.table.name
    // Clicking the selection again clears it.
    setSelection((current) => (current?.table === table && current.field === field ? null : { table, field }))
  }

  if (failure) return <div className="p-8 text-danger">{failure}</div>
  // Right after a view switch the old nodes are still in state for one render.
  const settled = built.length === nodes.length && built.every((node, index) => node.id === nodes[index].id)
  if (!placement || !settled) return <div className="p-8"><Spinner /></div>

  return (
    <ReactFlow
      // A new view is framed as a whole.
      key={view ?? ''}
      nodes={shown}
      edges={edges}
      nodeTypes={nodeTypes}
      edgeTypes={edgeTypes}
      onNodesChange={onNodesChange}
      onNodeClick={select}
      onPaneClick={() => setSelection(null)}
      onNodeDragStop={saveDrag}
      // A small wobble while clicking is a click, not a move.
      nodeDragThreshold={3}
      elementsSelectable={false}
      nodesFocusable={false}
      edgesFocusable={false}
      forceColorMode={dark ? 'dark' : 'light'}
      // Two fingers pan and a pinch zooms, as on a map.
      panOnScroll
      zoomOnPinch
      zoomOnDoubleClick={false}
      // The schema is text: the diagram cannot connect or delete anything.
      nodesConnectable={false}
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
