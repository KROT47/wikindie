import type { DbmlModel } from '../../lib/api'

/** The part of the schema a `DiagramView` shows. An unknown name shows everything. */
export function viewModel(model: DbmlModel, name: string | null): DbmlModel {
  const view = model.views.find((item) => item.name === name)
  if (!view) return model
  const tables = new Set(view.tables)
  const notes = new Set(view.notes)
  return {
    ...model,
    tables: model.tables.filter((table) => tables.has(table.name)),
    refs: model.refs.filter((ref) => tables.has(ref.from.table) && tables.has(ref.to.table)),
    groups: model.groups.map((group) => ({ ...group, tables: group.tables.filter((table) => tables.has(table)) })).filter((group) => group.tables.length),
    notes: model.notes.filter((note) => notes.has(note.name)),
  }
}
