import { Handle, Position, type Node, type NodeProps } from '@xyflow/react'
import { KeyRound, StickyNote } from 'lucide-react'
import { memo } from 'react'
import type { DbmlTable } from '../../lib/api'
import { textOn } from './colors'
import { BORDER_BOTTOM, BORDER_TOP, compositeKeys, HEADER_HEIGHT, ROW_HEIGHT, ROWS_PADDING, TABLE_WIDTH } from './geometry'

export type TableNodeType = Node<
  {
    table: DbmlTable
    color?: string
    /** Outside the current selection. */
    dimmed?: boolean
    /** Whether to outline it, whatever is selected; set while the panel is pointed at. */
    outlined?: boolean
    /** Fields on a lit relation. */
    lit?: Set<string>
    /** The selected field. */
    field?: string
  },
  'table'
>

function Badge({ children, title }: { children: string; title: string }) {
  return (
    <span className="rounded-sm bg-surface-hover px-0.5 text-[9px] font-semibold leading-3 text-text-muted" title={title}>
      {children}
    </span>
  )
}

function TableNode({ data, selected }: NodeProps<TableNodeType>) {
  const { table, color, dimmed, outlined, lit, field } = data

  return (
    <div
      className={`dbml-node relative cursor-pointer rounded-md border-x border-border bg-card text-text shadow-md transition-opacity ${dimmed ? 'opacity-30' : ''} ${outlined ?? selected ? 'dbml-selected' : ''}`}
      style={{ width: TABLE_WIDTH, borderTop: `${BORDER_TOP}px solid ${color ?? 'var(--color-accent)'}`, borderBottom: `${BORDER_BOTTOM}px solid var(--color-border)` }}
    >
      <div
        data-hint="table"
        className="flex items-center gap-1.5 overflow-hidden px-2 text-xs font-semibold"
        style={{ height: HEADER_HEIGHT, ...(color ? { background: color, color: textOn(color) } : { background: 'var(--color-surface)' }) }}
      >
        <span className="min-w-0 flex-1 truncate">
          {/* `public.` is the default schema, so it is left out of names. */}
          {table.schema !== 'public' && <span className="font-normal opacity-60">{table.schema}.</span>}
          {table.table}
        </span>
        {table.note && <StickyNote size={11} className="shrink-0" />}
      </div>

      <div style={{ paddingBlock: ROWS_PADDING / 2 }}>
        {table.fields.map((item) => (
          <div
            key={item.name}
            data-field={item.name}
            className={`flex items-center gap-1 px-2 text-[11px] ${lit?.has(item.name) ? 'bg-accent/20 hover:bg-accent/30' : 'hover:bg-surface-hover'} ${field === item.name ? 'font-semibold text-text-heading outline-2 -outline-offset-2 outline-accent outline-solid' : ''}`}
            style={{ height: ROW_HEIGHT }}
          >
            <span className="flex min-w-0 flex-1 items-center gap-1">
              <span className={`truncate ${item.pk ? 'font-semibold' : ''}`}>{item.name}</span>
              {item.pk && (
                <span className="shrink-0 text-text-muted" title="Primary key">
                  <KeyRound size={10} aria-label="Primary key" />
                </span>
              )}
            </span>
            <span className="max-w-24 shrink-0 truncate font-mono text-[10px] text-text-muted">{item.type}</span>
            {item.fk && <Badge title="Foreign key">FK</Badge>}
            {item.unique && !item.pk && <Badge title="Unique">U</Badge>}
            {item.notNull && !item.pk && <Badge title="Not null">NN</Badge>}
            {item.note && <StickyNote size={10} className="shrink-0 text-text-muted" />}
          </div>
        ))}
        {compositeKeys(table).map((key, index) => (
          <div key={index} className="truncate px-2 text-[11px] font-semibold text-text-muted" style={{ height: ROW_HEIGHT, lineHeight: `${ROW_HEIGHT}px` }}>
            {key}
          </div>
        ))}
      </div>

      {/* React Flow needs handles to draw edges; the lines are routed from table positions. */}
      <Handle type="source" position={Position.Right} isConnectable={false} className="invisible" />
      <Handle type="target" position={Position.Left} isConnectable={false} className="invisible" />
    </div>
  )
}

export default memo(TableNode)
