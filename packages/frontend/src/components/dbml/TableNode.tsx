import { Handle, Position, type Node, type NodeProps } from '@xyflow/react'
import { StickyNote } from 'lucide-react'
import { memo, useState } from 'react'
import type { DbmlEnum, DbmlField, DbmlTable } from '../../lib/api'
import { textOn } from './colors'
import { BORDER_BOTTOM, BORDER_TOP, HEADER_HEIGHT, ROW_HEIGHT, ROWS_PADDING, TABLE_WIDTH } from './geometry'

export type TableNodeType = Node<
  {
    table: DbmlTable
    color?: string
    enums: DbmlEnum[]
    /** Outside the current selection. */
    dimmed?: boolean
    /** Fields on a lit relation. */
    lit?: Set<string>
    /** The clicked table or row. */
    selected?: { field?: string }
  },
  'table'
>

/** `public.` is the default schema, so it is left out of names. */
export const shortName = (name: string) => name.replace(/^public\./, '')

function Badge({ children, title }: { children: string; title: string }) {
  return (
    <span className="rounded-sm bg-surface-hover px-0.5 text-[9px] font-semibold leading-3 text-text-muted" title={title}>
      {children}
    </span>
  )
}

function fieldDetails(field: DbmlField, enums: DbmlEnum[]) {
  const values = field.enumName ? enums.find((item) => item.name === field.enumName)?.values : undefined
  return [
    `${field.name}: ${field.type}`,
    field.note,
    field.default === undefined ? undefined : `Default: ${field.default}`,
    field.increment ? 'Auto increment' : undefined,
    values ? `Values: ${values.map((value) => (value.note ? `${value.name} (${value.note})` : value.name)).join(', ')}` : undefined,
  ].filter((line): line is string => Boolean(line))
}

function TableDetails({ table }: { table: DbmlTable }) {
  return (
    <>
      <p className="font-semibold text-text-heading">
        {table.name}
        {table.alias && <span className="font-normal text-text-muted"> as {table.alias}</span>}
      </p>
      {table.note && <p className="whitespace-pre-wrap">{table.note}</p>}
      {table.indexes.length > 0 && (
        <>
          <p className="pt-1 font-semibold text-text-muted">Indexes</p>
          {table.indexes.map((index, position) => (
            <p key={position} className="font-mono">
              ({index.columns.join(', ')})
              {[index.pk && ' pk', index.unique && ' unique', index.type && ` ${index.type}`, index.name && ` ${index.name}`].filter(Boolean).join('')}
              {index.note && <span className="font-sans text-text-muted"> — {index.note}</span>}
            </p>
          ))}
        </>
      )}
      {table.checks.length > 0 && (
        <>
          <p className="pt-1 font-semibold text-text-muted">Checks</p>
          {table.checks.map((check, position) => (
            <p key={position} className="font-mono">
              {check.expression}
              {check.name && <span className="text-text-muted"> {check.name}</span>}
            </p>
          ))}
        </>
      )}
    </>
  )
}

function TableNode({ data }: NodeProps<TableNodeType>) {
  const { table, color, enums, dimmed, lit, selected } = data
  // The hovered row, or -1 for the header.
  const [hovered, setHovered] = useState<number | null>(null)
  const field = hovered === null || hovered < 0 ? undefined : table.fields[hovered]

  return (
    <div
      className={`relative cursor-pointer rounded-md border-x border-border bg-card text-text shadow-md transition-opacity ${dimmed ? 'opacity-30' : ''} ${selected ? 'ring-2 ring-accent' : ''}`}
      style={{ width: TABLE_WIDTH, borderTop: `${BORDER_TOP}px solid ${color ?? 'var(--color-accent)'}`, borderBottom: `${BORDER_BOTTOM}px solid var(--color-border)` }}
      onMouseLeave={() => setHovered(null)}
    >
      <div
        className="flex items-center gap-1.5 overflow-hidden px-2 text-xs font-semibold"
        style={{ height: HEADER_HEIGHT, ...(color ? { background: color, color: textOn(color) } : { background: 'var(--color-surface)' }) }}
        onMouseEnter={() => setHovered(-1)}
      >
        <span className="min-w-0 flex-1 truncate">{shortName(table.name)}</span>
        {table.note && <StickyNote size={11} className="shrink-0" />}
      </div>

      <div style={{ paddingBlock: ROWS_PADDING / 2 }}>
        {table.fields.map((item, index) => (
          <div
            key={item.name}
            data-field={item.name}
            className={`flex items-center gap-1 px-2 text-[11px] ${lit?.has(item.name) ? 'bg-accent/20' : 'hover:bg-surface-hover'} ${selected?.field === item.name ? 'font-semibold text-text-heading' : ''}`}
            style={{ height: ROW_HEIGHT }}
            onMouseEnter={() => setHovered(index)}
          >
            <span className={`min-w-0 flex-1 truncate ${item.pk ? 'font-semibold' : ''}`}>{item.name}</span>
            <span className="max-w-24 shrink-0 truncate font-mono text-[10px] text-text-muted">{item.type}</span>
            {item.pk && <Badge title="Primary key">PK</Badge>}
            {item.fk && <Badge title="Foreign key">FK</Badge>}
            {item.unique && !item.pk && <Badge title="Unique">U</Badge>}
            {item.notNull && !item.pk && <Badge title="Not null">NN</Badge>}
            {item.note && <StickyNote size={10} className="shrink-0 text-text-muted" />}
          </div>
        ))}
      </div>

      {/* React Flow needs handles to draw edges; the lines are routed from table positions. */}
      <Handle type="source" position={Position.Right} isConnectable={false} className="invisible" />
      <Handle type="target" position={Position.Left} isConnectable={false} className="invisible" />

      {hovered !== null && (
        <div
          className="pointer-events-none absolute left-full z-10 ml-2 w-64 space-y-0.5 rounded-md border border-border bg-popover p-2 text-[11px] leading-4 text-text shadow-lg"
          style={{ top: hovered < 0 ? 0 : BORDER_TOP + HEADER_HEIGHT + hovered * ROW_HEIGHT }}
        >
          {field ? fieldDetails(field, enums).map((line, index) => <p key={index} className="whitespace-pre-wrap">{line}</p>) : <TableDetails table={table} />}
        </div>
      )}
    </div>
  )
}

export default memo(TableNode)
