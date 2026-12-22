import {
  Background,
  Controls,
  MiniMap,
  ReactFlow,
  SelectionMode,
  useNodesState,
  type EdgeTypes,
  type NodeMouseHandler,
  type NodeTypes,
  type OnNodeDrag,
  type ReactFlowInstance,
} from '@xyflow/react'
import '@xyflow/react/style.css'
import { X } from 'lucide-react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { DbmlLayout, DbmlModel, PositionChange } from '../../lib/api'
import { Spinner } from '../ui/Spinner'
import { effectiveMode, isMainView, tablesMove, type Mode } from './canvas'
import { CanvasToolbar } from './CanvasToolbar'
import { groupColor, tableColor } from './colors'
import { buildEdges } from './edges'
import { groupFrame, NOTE_SIZE, tableSize, type Point } from './geometry'
import GroupNode, { type GroupNodeType } from './GroupNode'
import { applyChange, autoLayoutChange, changeFor, record, redo, undo, type History } from './history'
import { arrange, type Placement } from './layout'
import NoteNode, { type NoteNodeType } from './NoteNode'
import { positionChange } from './positions'
import RelationEdge, { type RelationEdgeType } from './RelationEdge'
import { pickNode, selectionsOf, shownHighlight, type Picked } from './selection'
import TableNode, { type TableNodeType } from './TableNode'
import { useDarkTheme } from './useDarkTheme'
import { useHints } from './useHints'
import { useSpaceHeld } from './useSpaceHeld'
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
      // Dragging across a frame selects, as across any empty canvas.
      style: { pointerEvents: 'none' },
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
    data: { table, color: tableColor(table, model, layout) },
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
  history: History
  onHistory: (history: History) => void
  /** Puts tables and notes where the change says, and saves that if it may. */
  onChange: (change: PositionChange) => void
}

export default function DbmlDiagram({ model, layout, view, history, onHistory, onChange }: Props) {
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

  // Selection by default; a held space bar pans for as long as it is down.
  const [mode, setMode] = useState<Mode>('select')
  const active = effectiveMode(mode, useSpaceHeld())
  const main = isMainView(model, view)

  // The whole schema is laid out, and a view hides part of it: positions are shared.
  const visible = useMemo(() => (placement ? viewModel(placement.model, view) : null), [placement, view])
  const built = useMemo(() => (placement && visible ? buildNodes(visible, placement.layout, placement.positions) : []), [placement, visible])
  const [nodes, setNodes, onNodesChange] = useNodesState<DiagramNode>([])
  useEffect(
    () =>
      setNodes((current) => {
        const before = new Map(current.map((node) => [node.id, node]))
        return built.map((node) => {
          const old = before.get(node.id)
          // A reload that arrives during a drag must not snatch the table back.
          return old?.dragging ? old : { ...node, selected: old?.selected }
        })
      }),
    [built, setNodes],
  )

  const [field, setField] = useState<Picked['field']>()
  const selectedIds = nodes.filter((node) => node.selected).map((node) => node.id)
  // A drag changes the nodes all the time, but not what is selected.
  const pickedKey = JSON.stringify([selectedIds, field])
  const selected = useMemo(() => selectionsOf({ nodes: selectedIds, field }), [pickedKey])
  const select = (next: Picked) => {
    setNodes((current) => current.map((node) => ({ ...node, selected: next.nodes.includes(node.id) })))
    setField(next.field)
  }

  // The pointer's own layer of highlighting, and the popover that follows it.
  const hints = useHints(model, view)

  useEffect(() => select({ nodes: [] }), [view])

  // Full screen covers the app, and is left by the cross, the panel or Escape.
  const [fullScreen, setFullScreen] = useState(false)
  const canvas = useRef<HTMLDivElement>(null)
  const sizeBefore = useRef<DOMRect | null>(null)
  const toggleFullScreen = () => {
    sizeBefore.current = canvas.current?.getBoundingClientRect() ?? null
    setFullScreen((current) => !current)
  }

  // Escape clears the selection first, and leaves full screen when there is none.
  const escape = useRef(() => {})
  escape.current = () => {
    hints.close()
    if (selectedIds.length || field) select({ nodes: [] })
    else if (fullScreen) toggleFullScreen()
  }
  useEffect(() => {
    const clear = (event: KeyboardEvent) => {
      if (event.key === 'Escape') escape.current()
    }
    window.addEventListener('keydown', clear)
    return () => window.removeEventListener('keydown', clear)
  }, [])

  const shown = useMemo(() => shownHighlight(visible ?? model, selected, hints.hover, model), [visible, model, selected, hints.hover])

  // Current positions, so lines and group frames follow their tables.
  const positions = useMemo(() => new Map(nodes.flatMap((node) => (node.type === 'table' ? [[node.data.table.name, node.position] as const] : []))), [nodes])
  const edges = useMemo(() => (placement && visible ? buildEdges(visible, placement.layout, positions, shown) : []), [placement, visible, positions, shown])
  const groups = useMemo(() => (placement && visible ? buildGroups(visible, placement.layout, positions) : []), [placement, visible, positions])

  const drawn = useMemo(
    () => [
      ...groups,
      ...nodes.map((node): DiagramNode => {
        if (node.type !== 'table') return node
        const name = node.data.table.name
        const dimmed = Boolean(shown.bright && !shown.bright.has(name))
        const lit = shown.fields.get(name)
        const clicked = field?.table === name ? field.name : undefined
        // Untouched tables keep their data, so that they are not drawn again.
        return dimmed || lit || clicked ? { ...node, data: { ...node.data, dimmed, lit, field: clicked } } : node
      }),
    ],
    [groups, nodes, shown, field],
  )

  /** Where everything is, as saved or laid out; a drag in progress does not count. */
  const settledPositions = (): Placement => ({
    tables: { ...placement?.positions.tables, ...layout.tables },
    notes: { ...placement?.positions.notes, ...layout.notes },
  })

  const commit = (change: PositionChange) => {
    onHistory(record(history, applyChange(layout, change, model, settledPositions()).step))
    onChange(change)
  }
  // The automatic layout takes a moment, and applies to what is there by then.
  const latest = useRef({ commit, layout })
  latest.current = { commit, layout }

  const flow = useRef<ReactFlowInstance<DiagramNode, RelationEdgeType> | null>(null)
  // What was in the middle of the canvas stays in the middle when it changes size.
  useLayoutEffect(() => {
    const before = sizeBefore.current
    const after = canvas.current?.getBoundingClientRect()
    if (!before || !after || !flow.current) return
    const { x, y, zoom } = flow.current.getViewport()
    void flow.current.setViewport({ x: x + (after.width - before.width) / 2, y: y + (after.height - before.height) / 2, zoom })
  }, [fullScreen])
  const fit = useRef(false)
  const arranging = useRef(false)
  const autoLayout = async () => {
    if (arranging.current) return
    arranging.current = true
    try {
      const positions = await arrange(model, {}, {})
      fit.current = true
      latest.current.commit(autoLayoutChange(latest.current.layout, positions))
    } catch (error) {
      setFailure(error instanceof Error ? error.message : 'Failed to lay out the diagram')
    } finally {
      arranging.current = false
    }
  }
  // Frame the new arrangement once its nodes are there.
  useEffect(() => {
    if (!fit.current) return
    fit.current = false
    const duration = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 300
    requestAnimationFrame(() => void flow.current?.fitView({ duration }))
  }, [built])

  const travel = (direction: typeof undo) => {
    const found = direction(history, model)
    if (!found) return
    onHistory(found.history)
    onChange(changeFor(found.target, settledPositions()))
  }

  const saveDrag: OnNodeDrag<DiagramNode> = (_event, _node, dragged) => {
    const moved = new Map(dragged.map((node) => [node.id, node.position]))
    const current = nodes.map((node) => ({ id: node.id, position: moved.get(node.id) ?? node.position }))
    commit(positionChange(current, new Set(moved.keys())))
  }

  const click: NodeMouseHandler<DiagramNode> = (event, node) => {
    if (node.type === 'group-frame') return select({ nodes: [] })
    const target = event.target as Element
    const row = target.closest('[data-field]')?.getAttribute('data-field') ?? undefined
    // React Flow has already marked the node; this decides what stays selected.
    const picked = { nodes: selectedIds, field }
    // A table is selected by its header only.
    if (node.type === 'table' && !row && !target.closest('[data-hint="table"]')) return select(picked)
    select(pickNode(picked, { id: node.id, field: row }, event.metaKey || event.ctrlKey))
  }

  if (failure) return <div className="p-8 text-danger">{failure}</div>
  // Right after a view switch the old nodes are still in state for one render.
  const settled = built.length === nodes.length && built.every((node, index) => node.id === nodes[index].id)
  if (!placement || !settled) return <div className="p-8"><Spinner /></div>

  return (
    <div
      ref={canvas}
      className={`dbml-canvas ${fullScreen ? 'fixed inset-0 z-40 bg-content' : 'relative h-full'} ${active === 'pan' ? 'dbml-pan' : 'dbml-select'}`}
    >
      <ReactFlow
        // A new view is framed as a whole.
        key={view ?? ''}
        onInit={(instance) => {
          flow.current = instance
        }}
        nodes={drawn}
        edges={edges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        onNodesChange={onNodesChange}
        onNodeClick={click}
        onPaneClick={() => {
          setField(undefined)
          hints.close()
        }}
        onNodeMouseEnter={hints.point}
        onNodeMouseMove={hints.point}
        onNodeMouseLeave={hints.leave}
        onNodeDragStart={hints.close}
        onNodeDragStop={saveDrag}
        onMoveStart={hints.close}
        onSelectionStart={() => {
          setField(undefined)
          hints.close()
        }}
        // A small wobble while clicking is a click, not a move.
        nodeDragThreshold={3}
        nodesDraggable={tablesMove(active, main)}
        // Raising a selected table would raise its lines over the other tables too.
        elevateNodesOnSelect={false}
        // Dragging a table by a row moves it without selecting it.
        selectNodesOnDrag={false}
        nodesFocusable={false}
        edgesFocusable={false}
        // Dragging empty canvas draws a selection box, or pans; the middle button always pans.
        selectionOnDrag={active === 'select'}
        selectionMode={SelectionMode.Partial}
        panOnDrag={active === 'pan' ? true : [1]}
        selectionKeyCode={active === 'pan' ? null : 'Shift'}
        multiSelectionKeyCode={['Meta', 'Control']}
        // The space bar is handled here: React Flow would still drag tables with it.
        panActivationKeyCode={null}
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
      <CanvasToolbar
        mode={active}
        main={main}
        canUndo={undo(history, model) !== null}
        canRedo={redo(history, model) !== null}
        onToggleMode={() => setMode(mode === 'select' ? 'pan' : 'select')}
        onAutoLayout={() => void autoLayout()}
        fullScreen={fullScreen}
        onUndo={() => travel(undo)}
        onRedo={() => travel(redo)}
        onToggleFullScreen={toggleFullScreen}
      />
      {fullScreen && (
        <button
          type="button"
          className="absolute right-3 top-3 z-10 grid size-9 place-items-center rounded-md border border-border bg-panel text-text-muted shadow-lg transition hover:bg-surface-hover hover:text-text"
          aria-label="Exit full screen"
          title="Exit full screen"
          onMouseDown={(event) => event.preventDefault()}
          onClick={toggleFullScreen}
        >
          <X size={18} />
        </button>
      )}
      {hints.popover}
    </div>
  )
}
