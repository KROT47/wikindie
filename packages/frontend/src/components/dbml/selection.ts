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

export function highlight(model: DbmlModel, selection: Selection | null): Highlight | null {
  if (!selection) return null
  const { table, field } = selection
  // A foreign key stands for its own relation; any other field for the whole table.
  const own = field ? model.refs.filter((ref) => ref.to.table === table && ref.to.fields.includes(field)) : []
  const refs = own.length ? own : model.refs.filter((ref) => ref.from.table === table || ref.to.table === table)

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
