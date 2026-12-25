import { useHotkey } from '@tanstack/react-hotkeys'
import {
  Background,
  Controls,
  MiniMap,
  ReactFlow,
  SelectionMode,
  useNodesState,
  type EdgeMouseHandler,
  type EdgeTypes,
  type NodeMouseHandler,
  type NodeTypes,
  type OnNodeDrag,
  type ReactFlowInstance,
} from '@xyflow/react'
import '@xyflow/react/style.css'
import { Palette, X } from 'lucide-react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent } from 'react'
import type { ColorChange, DbmlLayout, DbmlModel, DbmlTable, EdgeRoute, PositionChange } from '../../lib/api'
import { redoHotkey, undoHotkey } from '../../lib/hotkeys'
import { Spinner } from '../ui/Spinner'
import { lineAt } from './bends'
import { effectiveMode, isMainView, tablesMove, type Mode } from './canvas'
import { CanvasToolbar } from './CanvasToolbar'
import { groupColor, tableColor } from './colors'
import { EdgeControls } from './EdgeControls'
import { buildEdges } from './edges'
import { frameView, groupFrame, NOTE_SIZE, overlaps, tableSize, type Point } from './geometry'
import { moveTableChange } from './grouping'
import GroupNode, { type GroupNodeType } from './GroupNode'
import { GroupsPanel } from './GroupsPanel'
import { applyChange, autoLayoutChange, changeFor, record, redo, undo, type History } from './history'
import { arrange, type Placement } from './layout'
import NoteNode, { type NoteNodeType } from './NoteNode'
import { positionChange } from './positions'
import RelationEdge, { type RelationEdgeType } from './RelationEdge'
import { pickNode, pointedHighlight, pointedTables, selectionsOf, shownHighlight, withRelations, type Picked, type Pointed } from './selection'
import TableNode, { type TableNodeType } from './TableNode'
import { useDarkTheme } from './useDarkTheme'
import { useHints } from './useHints'
import { useSpaceHeld } from './useSpaceHeld'
import { viewModel } from './views'

type DiagramNode = TableNodeType | GroupNodeType | NoteNodeType

const nodeTypes: NodeTypes = { table: TableNode, 'group-frame': GroupNode, sticky: NoteNode }
const edgeTypes: EdgeTypes = { relation: RelationEdge }

/** The panel of tables and groups, `w-72`. */
const PANEL_WIDTH = 288

const MIN_ZOOM = 0.1

/** How long the canvas takes to move somewhere, in milliseconds. */
const motion = () => (window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 300)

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

const cornerButton =
  'pointer-events-auto grid size-9 shrink-0 place-items-center rounded-md border border-border bg-panel text-text-muted shadow-lg transition hover:bg-surface-hover hover:text-text aria-expanded:text-accent'

interface Props {
  model: DbmlModel
  layout: DbmlLayout
  /** The `DiagramView` to show; null shows the whole schema. */
  view: string | null
  history: History
  onHistory: (history: History) => void
  /** Applies what was changed on the diagram, and saves that if it may. */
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
  /** The selected line, by the key of its relation, and where it was clicked. */
  const [line, setLine] = useState<{ key: string; at: Point }>()
  /** Lines are selected one at a time, and not together with tables. */
  const select = (next: Picked, nextLine?: typeof line) => {
    setNodes((current) => current.map((node) => ({ ...node, selected: next.nodes.includes(node.id) })))
    setField(next.field)
    setLine(nextLine)
  }

  const flow = useRef<ReactFlowInstance<DiagramNode, RelationEdgeType> | null>(null)

  // The pointer's own layer of highlighting, and the popover that follows it.
  const hints = useHints(model, view, () => flow.current?.getZoom() ?? 1)

  const [hoveredLine, setHoveredLine] = useState<string>()
  // Lit lines are drawn last, so hovering one can move it in the DOM, and then the
  // browser may never report that the pointer left it. Where it went is still
  // reported, on the document: it can be outside the canvas.
  useLayoutEffect(() => {
    if (hoveredLine === undefined) return
    const drop = (event: PointerEvent) => {
      if (!(event.target as Element).closest('.react-flow__edge')) setHoveredLine(undefined)
    }
    document.addEventListener('pointerover', drop)
    return () => document.removeEventListener('pointerover', drop)
  }, [hoveredLine])

  useEffect(() => {
    select({ nodes: [] })
    setHoveredLine(undefined)
  }, [view])

  // Full screen covers the app, and is left by the cross, the panel or Escape.
  const [fullScreen, setFullScreen] = useState(false)
  const canvas = useRef<HTMLDivElement>(null)
  const sizeBefore = useRef<DOMRect | null>(null)
  const toggleFullScreen = () => {
    sizeBefore.current = canvas.current?.getBoundingClientRect() ?? null
    setFullScreen((current) => !current)
  }

  // Escape clears the selection first, and leaves full screen when there is none.
  // Outside any scope, so everything opened over the canvas gets the key before it.
  useHotkey('Escape', () => {
    hints.close()
    if (selectedIds.length || field || line) select({ nodes: [] })
    else if (fullScreen) toggleFullScreen()
  })

  const [panel, setPanel] = useState(false)
  const [pointed, setPointed] = useState<Pointed>()
  // Shown in place of the selection for as long as the pointer is there.
  const preview = useMemo(() => pointedTables(visible ?? model, pointed), [visible, model, pointed])

  const shown = useMemo(() => {
    if (preview) return pointedHighlight(visible ?? model, preview)
    const lines = [line?.key, hoveredLine].filter((key) => key !== undefined)
    return withRelations(shownHighlight(visible ?? model, selected, hints.hover, model), visible ?? model, lines)
  }, [visible, model, selected, hints.hover, line?.key, hoveredLine, preview])

  // Current positions, so lines and group frames follow their tables.
  const positions = useMemo(() => new Map(nodes.flatMap((node) => (node.type === 'table' ? [[node.data.table.name, node.position] as const] : []))), [nodes])
  // How the selected line runs while it is being dragged; null is its automatic route.
  const [bending, setBending] = useState<EdgeRoute | null>()
  const edges = useMemo(() => {
    if (!placement || !visible) return []
    const key = line?.key
    // The layout as it is now: the placement follows it a moment later, and the line would jump back.
    const drawnLayout = key && bending !== undefined ? { ...layout, edges: { ...layout.edges, [key]: { ...bending, color: layout.edges[key]?.color } } } : layout
    return buildEdges(visible, drawnLayout, positions, shown, key)
  }, [placement, visible, layout, positions, shown, line?.key, bending])
  const selectedLine = line && edges.find((edge) => edge.data?.key === line.key)?.data
  const groups = useMemo(() => (placement && visible ? buildGroups(visible, placement.layout, positions) : []), [placement, visible, positions])

  const drawn = useMemo(() => {
    const previewed = preview && new Set(preview.map((item) => item.table))
    return [
      ...groups,
      ...nodes.map((node): DiagramNode => {
        if (node.type !== 'table') return node
        const name = node.data.table.name
        const dimmed = Boolean(shown.bright && !shown.bright.has(name))
        const lit = shown.fields.get(name)
        const clicked = field?.table === name ? field.name : undefined
        const outlined = previewed && previewed.has(name) !== Boolean(node.selected) ? previewed.has(name) : undefined
        // Untouched tables keep their data, so that they are not drawn again.
        return dimmed || outlined !== undefined || lit || clicked ? { ...node, data: { ...node.data, dimmed, outlined, lit, field: clicked } } : node
      }),
    ]
  }, [groups, nodes, shown, field, preview])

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

  const recolor = (colors: ColorChange) => commit({ moved: {}, placed: settledPositions(), colors })
  const regroup = async (table: string, group: string | null) => {
    try {
      const change = await moveTableChange(model, settledPositions(), table, group)
      if (change) latest.current.commit(change)
    } catch (error) {
      setFailure(error instanceof Error ? error.message : 'Failed to lay out the diagram')
    }
  }
  /** How much of the canvas the open panel takes; on a narrow one it lies over the diagram. */
  const coveredWidth = () => ((canvas.current?.clientWidth ?? 0) > 640 ? PANEL_WIDTH : 0)
  /** Selects a table and brings it to the middle of what the panel leaves free. */
  const showTable = (table: DbmlTable) => {
    hints.close()
    select({ nodes: [`table:${table.name}`] })
    const at = positions.get(table.name)
    if (!at || !flow.current) return
    const { width, height } = tableSize(table)
    const zoom = Math.max(flow.current.getZoom(), 0.75)
    void flow.current.setCenter(at.x + width / 2 + coveredWidth() / 2 / zoom, at.y + height / 2, { zoom, duration: motion() })
  }
  /** Selects the tables of a group, or those without one, and fits them in what the panel leaves free. */
  const showGroup = (group: string | null) => {
    const members = (visible ?? model).tables.filter((table) => (table.group ?? null) === group)
    // An emptied group is nowhere on the diagram.
    if (!members.length) return
    hints.close()
    select({ nodes: members.map((table) => `table:${table.name}`) })
    const rects = members.flatMap((table) => {
      const at = positions.get(table.name)
      return at ? [{ ...at, ...tableSize(table) }] : []
    })
    if (!rects.length || !flow.current || !canvas.current) return
    const { clientWidth: width, clientHeight: height } = canvas.current
    const { x, y, zoom } = frameView(groupFrame(rects), { width, height }, coveredWidth(), MIN_ZOOM)
    void flow.current.setCenter(x, y, { zoom, duration: motion() })
  }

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
    requestAnimationFrame(() => void flow.current?.fitView({ duration: motion() }))
  }, [built])

  const travel = (direction: typeof undo) => {
    const found = direction(history, model)
    if (!found) return
    onHistory(found.history)
    onChange(changeFor(found.target, settledPositions()))
  }
  // As the buttons of the panel, and not in the middle of a drag. Always on, or with
  // nothing to undo the browser would take the key: Safari reopens a closed tab.
  const press = (direction: typeof undo) => {
    if (main && bending === undefined && !nodes.some((node) => node.dragging)) travel(direction)
  }
  // In a text field these undo what was typed.
  useHotkey(undoHotkey, () => press(undo), { ignoreInputs: true })
  useHotkey(redoHotkey, () => press(redo), { ignoreInputs: true })

  const saveDrag: OnNodeDrag<DiagramNode> = (_event, _node, dragged) => {
    const moved = new Map(dragged.map((node) => [node.id, node.position]))
    const current = nodes.map((node) => ({ id: node.id, position: moved.get(node.id) ?? node.position }))
    commit(positionChange(current, new Set(moved.keys())))
  }

  const bend = (key: string, route: EdgeRoute | null) => commit({ ...positionChange(nodes, new Set()), edges: { [key]: route } })

  /** The line under the pointer. Many lines share a stretch, and the top one is not always the one meant. */
  const lineUnder = (event: ReactMouseEvent, edge: RelationEdgeType) => {
    const at = flow.current?.screenToFlowPosition({ x: event.clientX, y: event.clientY })
    if (!at || !edge.data) return undefined
    // Over a table only the selected line can be seen.
    const covered = nodes.some((node) => node.type === 'table' && overlaps({ ...at, width: 0, height: 0 }, { ...node.position, ...tableSize(node.data.table) }))
    const found = covered ? edge.data : lineAt(edges.flatMap((item) => item.data ?? []), at)
    return found && { key: found.key, at }
  }

  const pointLine: EdgeMouseHandler<RelationEdgeType> = (event, edge) => {
    if (!event.buttons) setHoveredLine(lineUnder(event, edge)?.key)
  }

  const clickLine: EdgeMouseHandler<RelationEdgeType> = (event, edge) => {
    const under = lineUnder(event, edge)
    if (!under) return
    hints.close()
    // Clicking the selection again clears it.
    select({ nodes: [] }, line?.key === under.key ? undefined : under)
  }

  const click: NodeMouseHandler<DiagramNode> = (event, node) => {
    if (node.type === 'group-frame') return select({ nodes: [] })
    const target = event.target as Element
    const row = target.closest('[data-field]')?.getAttribute('data-field') ?? undefined
    // React Flow has already marked the node; this decides what stays selected.
    const picked = { nodes: selectedIds, field }
    // A table is selected by its header only.
    if (node.type === 'table' && !row && !target.closest('[data-hint="table"]')) return select(picked, line)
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
        onEdgeClick={clickLine}
        onEdgeMouseEnter={pointLine}
        onEdgeMouseMove={pointLine}
        onEdgeMouseLeave={() => setHoveredLine(undefined)}
        onPaneClick={() => {
          setField(undefined)
          setLine(undefined)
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
          setLine(undefined)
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
        minZoom={MIN_ZOOM}
        fitView
      >
        <Background gap={24} />
        <MiniMap pannable zoomable nodeColor={(node) => (node.type === 'group-frame' ? 'transparent' : 'var(--color-text-muted)')} />
        <Controls showInteractive={false} />
        {/* Lines are bent where tables are moved: every view shares the layout. */}
        {line && selectedLine && tablesMove(active, main) && (
          <EdgeControls key={line.key} line={selectedLine} at={line.at} onPreview={setBending} onChange={(route) => bend(line.key, route)} />
        )}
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
      <div className="dbml-corner pointer-events-none absolute right-3 top-3 z-10 flex max-w-[calc(100%-1.5rem)] flex-col items-end gap-2">
        {fullScreen && (
          <button type="button" className={cornerButton} aria-label="Exit full screen" title="Exit full screen" onMouseDown={(event) => event.preventDefault()} onClick={toggleFullScreen}>
            <X size={18} />
          </button>
        )}
        <button
          type="button"
          className={cornerButton}
          aria-label="Tables and groups"
          aria-expanded={panel}
          aria-controls="dbml-groups-panel"
          title="Tables and groups"
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => {
            setPointed(undefined)
            setPanel(!panel)
          }}
        >
          <Palette size={18} />
        </button>
        {panel && visible && (
          <GroupsPanel
            model={visible}
            layout={layout}
            main={main}
            selected={selected.map((item) => item.table)}
            onClose={() => {
              setPointed(undefined)
              setPanel(false)
            }}
            onHover={setPointed}
            onShow={showTable}
            onShowGroup={showGroup}
            onColor={recolor}
            onMove={(table, group) => void regroup(table, group)}
          />
        )}
      </div>
      {hints.popover}
    </div>
  )
}
