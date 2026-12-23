import { ChevronRight, Search, X } from 'lucide-react'
import { useState, type DragEvent, type PointerEvent as ReactPointerEvent } from 'react'
import { useEscapeLayer } from '../../hooks/useEscapeLayer'
import type { ColorChange, DbmlLayout, DbmlModel, DbmlTable } from '../../lib/api'
import { setDragPreview } from '../../lib/dragPreview'
import { ActionMenu, ActionMenuItem } from '../ui/ActionMenu'
import { ColorButton } from './ColorButton'
import { groupColor, safeColor, tableColor } from './colors'
import { panelSections, tableLabel } from './grouping'
import type { Pointed } from './selection'

const NO_GROUP = 'No group'
const DRAG_TYPE = 'application/x-wikindie-dbml-table'

interface Props {
  /** What the current view shows. */
  model: DbmlModel
  layout: DbmlLayout
  /** The view of all tables: colors and groups are changed only there. */
  main: boolean
  selected: string[]
  onClose: () => void
  onHover: (pointed: Pointed | undefined) => void
  onShow: (table: DbmlTable) => void
  /** Null shows the tables without a group. */
  onShowGroup: (group: string | null) => void
  onColor: (colors: ColorChange) => void
  /** Null takes the table out of its group. */
  onMove: (table: string, group: string | null) => void
}

/** Every group with its tables: their colors, and which table belongs where. */
export function GroupsPanel({ model, layout, main, selected, onClose, onHover, onShow, onShowGroup, onColor, onMove }: Props) {
  const [query, setQuery] = useState('')
  const [searching, setSearching] = useState(false)
  const [folded, setFolded] = useState<ReadonlySet<string | null>>(new Set())
  const [dragged, setDragged] = useState<DbmlTable>()
  /** The section under the dragged table. */
  const [target, setTarget] = useState<string | null>()

  // Escape in the search clears it, and then leaves it; the diagram keeps its selection.
  useEscapeLayer(searching, () => {
    if (query) setQuery('')
    else (document.activeElement as HTMLElement | null)?.blur()
  })

  const sections = panelSections(model, layout, main, query)
  const groups = panelSections(model, layout, main).map((section) => section.group)

  const fold = (group: string | null) =>
    setFolded((current) => {
      const next = new Set(current)
      if (!next.delete(group)) next.add(group)
      return next
    })

  const endDrag = () => {
    setDragged(undefined)
    setTarget(undefined)
  }

  // In one place, as rows come and go under the pointer. A tap is no hover: it would never end.
  const point = (event: ReactPointerEvent) => {
    if (event.pointerType !== 'mouse') return
    const target = event.target as Element
    // Menus and palettes are inside for React, but not on the page.
    const inside = event.currentTarget.contains(target)
    const table = inside ? target.closest('[data-table]')?.getAttribute('data-table') : null
    const section = inside ? target.closest('[data-group]')?.getAttribute('data-group') : null
    onHover(table ? { table } : section != null ? { group: section || null } : undefined)
  }

  const dropZone = (group: string | null) => {
    if (!dragged || (dragged.group ?? null) === group) return {}
    return {
      onDragOver: (event: DragEvent) => {
        event.preventDefault()
        event.dataTransfer.dropEffect = 'move'
        setTarget(group)
      },
      onDragLeave: (event: DragEvent) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setTarget(undefined)
      },
      onDrop: (event: DragEvent) => {
        event.preventDefault()
        onMove(dragged.name, group)
        endDrag()
      },
    }
  }

  const row = (table: DbmlTable) => {
    const label = tableLabel(table)
    const show = () => onShow(table)
    return (
      <li
        key={table.name}
        data-table={table.name}
        className={`flex items-center rounded-md pl-5 pr-1 transition hover:bg-surface-hover ${selected.includes(table.name) ? 'bg-accent/15' : ''} ${dragged?.name === table.name ? 'opacity-50' : ''}`}
        draggable={main}
        onDragStart={(event) => {
          event.dataTransfer.effectAllowed = 'move'
          event.dataTransfer.setData(DRAG_TYPE, table.name)
          setDragPreview(event.dataTransfer, 'Move table', label)
          setDragged(table)
          onHover(undefined)
        }}
        onDragEnd={endDrag}
      >
        <ColorButton
          label={label}
          own={safeColor(layout.tables[table.name]?.color)}
          shown={tableColor(table, model, layout)}
          resetLabel={table.headerColor ? 'Use the color of the schema' : table.group ? 'Use the color of the group' : 'Use the default color'}
          onPick={main ? (color) => onColor({ tables: { [table.name]: color } }) : undefined}
        />
        {/* Not a button: Firefox does not start a drag from one. */}
        <div
          role="button"
          tabIndex={0}
          className={`min-w-0 flex-1 truncate py-1.5 pl-1 text-text ${main ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer'}`}
          title={label}
          onClick={show}
          onKeyDown={(event) => {
            if (event.key === 'Enter') show()
          }}
        >
          {label}
        </div>
        {main && groups.length > 1 && (
          <ActionMenu
            label={`Move ${label} to another group`}
            iconSize={14}
            buttonClassName="grid size-7 shrink-0 place-items-center rounded-md text-text-muted hover:bg-accent/10 hover:text-text"
          >
            {({ close }) => (
              <>
                <p className="px-2 py-1 text-xs text-text-muted">Move to</p>
                {groups
                  .filter((group) => group !== (table.group ?? null))
                  .map((group) => (
                    <ActionMenuItem
                      key={JSON.stringify(group)}
                      onSelect={() => {
                        close()
                        onMove(table.name, group)
                      }}
                    >
                      <span className="truncate">{group ?? NO_GROUP}</span>
                    </ActionMenuItem>
                  ))}
              </>
            )}
          </ActionMenu>
        )}
      </li>
    )
  }

  return (
    <aside
      id="dbml-groups-panel"
      aria-label="Tables and groups"
      onPointerOver={point}
      onPointerLeave={() => onHover(undefined)}
      className="pointer-events-auto flex min-h-0 w-72 max-w-full flex-col overflow-hidden rounded-lg border border-border bg-panel text-sm shadow-lg"
    >
      <header className="flex items-center justify-between gap-2 border-b border-border py-1.5 pl-3 pr-1.5">
        <h2 className="font-semibold text-text-heading">Tables and groups</h2>
        <button
          type="button"
          className="grid size-7 place-items-center rounded-md text-text-muted transition hover:bg-surface-hover hover:text-text"
          aria-label="Close the panel"
          title="Close the panel"
          onMouseDown={(event) => event.preventDefault()}
          onClick={onClose}
        >
          <X size={16} />
        </button>
      </header>
      <label className="m-2 flex items-center gap-2 rounded-md border border-border bg-input px-2 text-text-muted focus-within:border-accent">
        <Search size={14} className="shrink-0" />
        <input
          className="h-8 min-w-0 flex-1 bg-transparent text-text outline-none placeholder:text-text-muted"
          aria-label="Search table or group"
          placeholder="Search table or group"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onFocus={() => setSearching(true)}
          onBlur={() => setSearching(false)}
        />
      </label>
      <div className="workspace-scroll min-h-0 flex-1 overflow-y-auto px-2 pb-2">
        {sections.map(({ group, tables }) => {
          // What was searched for is shown even in a folded section.
          const open = Boolean(query.trim()) || !folded.has(group)
          return (
            <section
              key={JSON.stringify(group)}
              data-group={group ?? ''}
              className={`rounded-md ${dragged && target === group ? 'bg-accent/10 ring-1 ring-accent/40' : ''}`}
              {...dropZone(group)}
            >
              <div className="flex items-center">
                <button
                  type="button"
                  className="grid h-7 w-5 shrink-0 place-items-center rounded-md text-text-muted transition hover:bg-surface-hover hover:text-text"
                  aria-label={`${open ? 'Fold' : 'Unfold'} ${group ?? NO_GROUP}`}
                  aria-expanded={open}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => fold(group)}
                >
                  <ChevronRight size={14} className={`transition-transform ${open ? 'rotate-90' : ''}`} />
                </button>
                {group !== null && (
                  <ColorButton
                    label={`group ${group}`}
                    own={safeColor(layout.groups[group]?.color)}
                    shown={groupColor(group, model, layout)}
                    resetLabel="Use the color of the schema"
                    onPick={main ? (color) => onColor({ groups: { [group]: color } }) : undefined}
                  />
                )}
                <button
                  type="button"
                  className="flex min-w-0 flex-1 items-center justify-between gap-2 rounded-md py-1.5 pl-1 pr-2 text-left transition not-disabled:hover:bg-surface-hover"
                  title={tables.length ? 'Show on the diagram' : undefined}
                  disabled={!tables.length}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => onShowGroup(group)}
                >
                  <span className={`truncate font-semibold ${group === null ? 'text-text-muted' : 'text-text-heading'}`}>{group ?? NO_GROUP}</span>
                  <span className="text-xs text-text-muted">{tables.length}</span>
                </button>
              </div>
              {open && tables.length > 0 && <ul>{tables.map(row)}</ul>}
            </section>
          )
        })}
        {!sections.length && <p className="px-2 py-3 text-text-muted">Nothing found</p>}
      </div>
      {!main && <p className="border-t border-border px-3 py-2 text-xs text-text-muted">Colors and groups are changed in “All tables”.</p>}
    </aside>
  )
}
