import type { DbmlLayout, DbmlModel, DbmlTable } from '../../lib/api'

/** Only plain colors: anything else from a file is ignored. */
export const safeColor = (value: string | undefined) => (value && /^(#[0-9a-f]{3,8}|[a-z]+)$/i.test(value) ? value : undefined)

export function groupColor(name: string, model: DbmlModel, layout: DbmlLayout) {
  return safeColor(layout.groups[name]?.color) ?? safeColor(model.groups.find((group) => group.name === name)?.color)
}

/** Layout file, then `headercolor`, then the group. Undefined means the theme color. */
export function tableColor(table: DbmlTable, model: DbmlModel, layout: DbmlLayout) {
  return safeColor(layout.tables[table.name]?.color) ?? safeColor(table.headerColor) ?? (table.group ? groupColor(table.group, model, layout) : undefined)
}

/** Readable text for a background color. */
export function textOn(background: string) {
  const hex = background.replace('#', '')
  const full = hex.length === 3 || hex.length === 4 ? [...hex].map((digit) => digit + digit).join('') : hex
  if (!/^[0-9a-f]{6}/i.test(full)) return '#ffffff'
  const [red, green, blue] = [0, 2, 4].map((start) => parseInt(full.slice(start, start + 2), 16))
  return (red * 299 + green * 587 + blue * 114) / 1000 > 150 ? '#1a1c22' : '#ffffff'
}
