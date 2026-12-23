import type { DbmlModel, DbmlRef } from '../../lib/api'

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

/** The fields that relations join, by table. */
function fieldsOf(refs: DbmlRef[]) {
  const fields = new Map<string, Set<string>>()
  for (const ref of refs) {
    for (const end of [ref.from, ref.to]) fields.set(end.table, new Set([...(fields.get(end.table) ?? []), ...end.fields]))
  }
  return fields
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

  const fields = fieldsOf(refs)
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

/** What the pointer is over in the panel: a table, or a group by its name (null: the tables without one). */
export type Pointed = { table: string } | { group: string | null }

/**
 * The tables pointed at in the panel. The diagram outlines them in place of the
 * selection, and lights them by `pointedHighlight`. Null when there are none, as in an emptied group.
 */
export function pointedTables(model: DbmlModel, pointed: Pointed | undefined): Selection[] | null {
  if (!pointed) return null
  const tables = model.tables.filter((table) => ('table' in pointed ? table.name === pointed.table : (table.group ?? null) === pointed.group))
  return tables.length ? tables.map((table) => ({ table: table.name })) : null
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

/**
 * What is lit while the panel is pointed at. Relations are, as for a selection, but
 * only the tables pointed at stay bright, not the ones they are related to.
 */
export const pointedHighlight = (model: DbmlModel, pointed: Selection[]): Shown => ({
  ...shownHighlight(model, pointed, null),
  bright: new Set(pointed.map((item) => item.table)),
})

/** Lights relations by their keys on top of what is shown. That alone dims nothing. */
export function withRelations(shown: Shown, model: DbmlModel, keys: string[]): Shown {
  const refs = model.refs.filter((ref) => keys.includes(ref.key))
  if (!refs.length) return shown
  const fields = new Map(shown.fields)
  for (const [table, names] of fieldsOf(refs)) fields.set(table, new Set([...(fields.get(table) ?? []), ...names]))
  return {
    refs: new Set([...shown.refs, ...refs.map((ref) => ref.id)]),
    fields,
    bright: shown.bright && new Set([...shown.bright, ...refs.flatMap((ref) => [ref.from.table, ref.to.table])]),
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
