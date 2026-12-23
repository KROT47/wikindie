// Which tables each group holds. The layout file decides; a schema only fills in
// what the layout does not say yet. Nothing here reads or writes files. The frontend
// runs this too, to show a change of group at once: keep it free of Node APIs.

import type { DbmlGroup, DbmlModel, DbmlTable } from './dbml.js'
import type { DbmlLayout } from './dbmlMerge.js'

export interface GroupedSchema {
  model: DbmlModel
  layout: DbmlLayout
  /** Why the groups of the schema were not taken. */
  conflict?: string
}

/**
 * Moves groups and new tables from the schema into the layout, and draws the
 * model by the result. The arguments are left as they are: the model is cached.
 */
export function applyGroups(model: DbmlModel, layout: DbmlLayout): GroupedSchema {
  const known = new Set(model.tables.map((table) => table.name))
  // Table to the layout group that holds it.
  const owner = new Map<string, string>()
  const groups = new Map(
    Object.entries(layout.groups).map(([name, group]) => {
      if (!group.tables) return [name, group]
      // Tables gone from the schema are dropped, and one listed twice stays in the first group.
      const tables: string[] = []
      for (const table of group.tables) {
        if (!known.has(table) || owner.has(table)) continue
        owner.set(table, name)
        tables.push(table)
      }
      return [name, { ...group, tables }]
    }),
  )

  // Taken out of every group by the user, which the schema does not override.
  const ungrouped = (layout.ungrouped ?? []).filter((table) => known.has(table) && !owner.has(table))
  const settled = new Set(ungrouped)

  const conflict = findConflict(model.groups.filter((group) => !groups.get(group.name)?.tables), owner)

  if (!conflict) {
    for (const source of model.groups) {
      const saved = groups.get(source.name)
      const added = source.tables.filter((table) => !owner.has(table) && !settled.has(table))
      for (const table of added) owner.set(table, source.name)
      if (saved?.tables) groups.set(source.name, { ...saved, tables: [...saved.tables, ...added] })
      else groups.set(source.name, { ...(source.color ? { color: source.color } : {}), ...saved, tables: added })
    }
  }

  const { ungrouped: _ungrouped, ...rest } = layout
  return {
    model: regroup(model, [...groups.keys()], owner),
    layout: { ...rest, groups: Object.fromEntries(groups), ...(ungrouped.length ? { ungrouped } : {}) },
    ...(conflict ? { conflict } : {}),
  }
}

/** A group about to be moved may not hold a table the layout has placed elsewhere. */
function findConflict(moving: DbmlGroup[], owner: Map<string, string>) {
  for (const group of moving) {
    const table = group.tables.find((name) => owner.has(name))
    if (table) {
      return `"${table}" is in the group "${owner.get(table)}" in the layout file, but in "${group.name}" in the schema, so groups were not taken from the schema.`
    }
  }
  return undefined
}

function regroup(model: DbmlModel, layoutNames: string[], owner: Map<string, string>): DbmlModel {
  const tables = model.tables.map((table): DbmlTable => {
    const { group: _group, ...rest } = table
    const group = owner.get(table.name)
    return group === undefined ? rest : { ...rest, group }
  })

  // The order of the schema first, so that saving the layout does not reorder the diagram.
  const names = [...new Set([...model.groups.map((group) => group.name), ...layoutNames])]
  const groups = names.flatMap((name): DbmlGroup[] => {
    const members = tables.filter((table) => table.group === name).map((table) => table.name)
    if (!members.length) return []
    const source = model.groups.find((group) => group.name === name)
    return [{ ...source, name, tables: members }]
  })

  const views = model.views.map((view) => {
    if (!view.byGroup) return view
    const wanted = new Set(view.byGroup.tables)
    for (const name of view.byGroup.groups) {
      // A group the layout does not have, after a conflict, is as the schema wrote it.
      const group = groups.find((item) => item.name === name) ?? model.groups.find((item) => item.name === name)
      for (const table of group?.tables ?? []) wanted.add(table)
    }
    return { ...view, tables: tables.filter((table) => wanted.has(table.name)).map((table) => table.name) }
  })

  return { ...model, tables, groups, views }
}
