import type { DbmlModel } from '../../lib/api'

export interface Selection {
  table: string
  field?: string
}

/** What stays lit while something is selected. Everything else is dimmed. */
export interface Highlight {
  refs: Set<string>
  tables: Set<string>
  /** Lit fields by table. */
  fields: Map<string, Set<string>>
}

/** `whole` is the schema a view shows part of: it says which fields are foreign keys. */
export function highlight(model: DbmlModel, selection: Selection | null, whole: DbmlModel = model): Highlight | null {
  if (!selection) return null
  const { table, field } = selection
  // A foreign key stands for its own relation; any other field for the whole table.
  const own = field ? whole.refs.filter((ref) => ref.to.table === table && ref.to.fields.includes(field)).map((ref) => ref.id) : []
  const refs = model.refs.filter((ref) => (own.length ? own.includes(ref.id) : ref.from.table === table || ref.to.table === table))

  const fields = new Map<string, Set<string>>()
  for (const ref of refs) {
    for (const end of [ref.from, ref.to]) {
      const lit = fields.get(end.table) ?? new Set<string>()
      for (const name of end.fields) lit.add(name)
      fields.set(end.table, lit)
    }
  }
  return { refs: new Set(refs.map((ref) => ref.id)), tables: new Set([table, ...fields.keys()]), fields }
}

export interface Shown {
  /** Relations to animate. */
  refs: Set<string>
  /** Lit fields by table. */
  fields: Map<string, Set<string>>
  /** Tables that stay bright; null when nothing is dimmed. */
  bright: Set<string> | null
}

/** What is selected and what is under the pointer, together. Only a selection dims the rest. */
export function shownHighlight(model: DbmlModel, selected: Selection[], hover: Selection | null, whole: DbmlModel = model): Shown {
  const layers = [...selected, ...(hover ? [hover] : [])].map((selection) => highlight(model, selection, whole)!)
  const fields = new Map<string, Set<string>>()
  for (const layer of layers) {
    for (const [table, names] of layer.fields) fields.set(table, new Set([...(fields.get(table) ?? []), ...names]))
  }
  return {
    refs: new Set(layers.flatMap((layer) => [...layer.refs])),
    fields,
    bright: selected.length ? new Set(layers.flatMap((layer) => [...layer.tables])) : null,
  }
}

/** The selected tables and notes by node id, and the row last clicked. */
export interface Picked {
  nodes: string[]
  field?: { table: string; name: string }
}

/** The selection after a click on a node; `additive` is Cmd or Ctrl. */
export function pickNode(picked: Picked, click: { id: string; field?: string }, additive: boolean): Picked {
  if (additive) {
    const without = picked.nodes.filter((id) => id !== click.id)
    return { nodes: without.length < picked.nodes.length ? without : [...picked.nodes, click.id] }
  }
  // Clicking the selection again clears it.
  if (picked.nodes.length === 1 && picked.nodes[0] === click.id && picked.field?.name === click.field) return { nodes: [] }
  return { nodes: [click.id], ...(click.field ? { field: { table: click.id.slice(click.id.indexOf(':') + 1), name: click.field } } : {}) }
}

/** The selected tables. The clicked row counts while its table is the only one. */
export function selectionsOf({ nodes, field }: Picked): Selection[] {
  const tables = nodes.filter((id) => id.startsWith('table:')).map((id) => id.slice('table:'.length))
  return tables.map((table) => (tables.length === 1 && field?.table === table ? { table, field: field.name } : { table }))
}
