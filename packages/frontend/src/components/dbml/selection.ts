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
  // A field lights only its own relations: the one it is the foreign key of, or
  // else those that point at it. The table as a whole lights them all.
  const at = (end: { table: string; fields: string[] }) => end.table === table && end.fields.includes(field!)
  let own: Set<string> | undefined
  if (field) {
    const foreign = whole.refs.filter((ref) => at(ref.to))
    own = new Set((foreign.length ? foreign : whole.refs.filter((ref) => at(ref.from))).map((ref) => ref.id))
  }
  const refs = model.refs.filter((ref) => (own ? own.has(ref.id) : ref.from.table === table || ref.to.table === table))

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
  // A table or field that was renamed or removed since it was selected counts no more.
  const there = selected.filter(({ table, field }) =>
    model.tables.some((item) => item.name === table && (!field || item.fields.some((candidate) => candidate.name === field))),
  )
  const layers = [...there, ...(hover ? [hover] : [])].map((selection) => highlight(model, selection, whole)!)
  const fields = new Map<string, Set<string>>()
  for (const layer of layers) {
    for (const [table, names] of layer.fields) fields.set(table, new Set([...(fields.get(table) ?? []), ...names]))
  }
  // A selected field with nothing to follow is no reason to dim the diagram.
  const dims = there.some(({ field }, index) => !field || layers[index].refs.size > 0)
  return {
    refs: new Set(layers.flatMap((layer) => [...layer.refs])),
    fields,
    bright: dims ? new Set(layers.flatMap((layer) => [...layer.tables])) : null,
  }
}

/** The selected tables and notes by node id, and the selected field. */
export interface Picked {
  nodes: string[]
  field?: { table: string; name: string }
}

/**
 * The selection after a click: on a field of a table when `field` is given,
 * otherwise on a table header or a note. `additive` is Cmd or Ctrl.
 */
export function pickNode(picked: Picked, click: { id: string; field?: string }, additive: boolean): Picked {
  if (click.field) {
    const table = click.id.slice(click.id.indexOf(':') + 1)
    const same = picked.field?.table === table && picked.field.name === click.field
    // The field alone is selected, not its table; Cmd or Ctrl keeps what was selected.
    const nodes = additive ? picked.nodes : []
    // Clicking the selection again clears it.
    if (same && (additive || !picked.nodes.length)) return { nodes }
    return { nodes, field: { table, name: click.field } }
  }
  if (additive) {
    const without = picked.nodes.filter((id) => id !== click.id)
    return { ...picked, nodes: without.length < picked.nodes.length ? without : [...picked.nodes, click.id] }
  }
  if (picked.nodes.length === 1 && picked.nodes[0] === click.id && !picked.field) return { nodes: [] }
  return { nodes: [click.id] }
}

/** What the selection lights: each selected table, and the selected field. */
export function selectionsOf({ nodes, field }: Picked): Selection[] {
  const tables = nodes.filter((id) => id.startsWith('table:')).map((id) => ({ table: id.slice('table:'.length) }))
  return field ? [...tables, { table: field.table, field: field.name }] : tables
}
