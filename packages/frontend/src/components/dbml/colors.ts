import type { DbmlLayout, DbmlModel, DbmlTable } from '../../lib/api'

/** Only plain colors: anything else from a file is ignored. */
export const safeColor = (value: string | undefined) => (value && /^(#[0-9a-f]{3,8}|[a-z]+)$/i.test(value) ? value : undefined)

/** Offered by the panel. Clear on both themes, as the tint of a frame and behind a table's name. */
export const PALETTE = ['#e57373', '#f0a35e', '#e8c547', '#8bc34a', '#4db6ac', '#4dd0e1', '#64b5f6', '#7986cb', '#ba68c8', '#f06292', '#a1887f', '#90a4ae']

/** A typed color as `#rrggbb`; the `#` may be left out, and three digits stand for six. */
export function parseHex(text: string) {
  const digits = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(text.trim())?.[1].toLowerCase()
  if (!digits) return undefined
  return `#${digits.length === 3 ? [...digits].map((digit) => digit + digit).join('') : digits}`
}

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
