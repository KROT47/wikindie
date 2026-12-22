// What the popover beside a table says, and when it comes and goes. Kept free of React.

import type { DbmlEnum, DbmlField, DbmlTable } from '../../lib/api'

export interface HintItem {
  code: string
  detail?: string
  note?: string
}

export interface HintSection {
  title: 'Note' | 'Indexes' | 'Check Constraints' | 'Default' | 'Enum'
  /** The enum's name. */
  subject?: string
  text?: string
  items?: HintItem[]
}

export interface Hint {
  title: string
  alias?: string
  type?: string
  sections: HintSection[]
}

/** Only the sections that have something to say. */
const present = (sections: (HintSection | false | undefined | '')[]) => sections.filter((section): section is HintSection => Boolean(section))

/** A field's name and type are on its row, so without anything more there is no hint. */
export function fieldHint(field: DbmlField, enums: DbmlEnum[]): Hint | null {
  const values = field.enumName ? enums.find((item) => item.name === field.enumName) : undefined
  const fallback = field.default ?? (field.increment ? 'auto increment' : undefined)
  const sections = present([
    field.note && { title: 'Note', text: field.note },
    fallback !== undefined && { title: 'Default', items: [{ code: fallback }] },
    values && {
      title: 'Enum',
      subject: values.name,
      ...(values.note ? { text: values.note } : {}),
      items: values.values.map((value) => ({ code: value.name, ...(value.note ? { note: value.note } : {}) })),
    },
  ])
  return sections.length ? { title: field.name, type: field.type, sections } : null
}

export function tableHint(table: DbmlTable): Hint | null {
  const sections = present([
    table.note && { title: 'Note', text: table.note },
    table.indexes.length > 0 && {
      title: 'Indexes',
      items: table.indexes.map((index) => {
        const detail = [index.pk && 'pk', index.unique && 'unique', index.type, index.name].filter(Boolean).join(' ')
        const columns = index.columns.length > 1 ? `(${index.columns.join(', ')})` : index.columns[0]
        return { code: columns, ...(detail ? { detail } : {}), ...(index.note ? { note: index.note } : {}) }
      }),
    },
    table.checks.length > 0 && {
      title: 'Check Constraints',
      items: table.checks.map((check) => ({ code: check.expression, ...(check.name ? { detail: check.name } : {}) })),
    },
  ])
  if (!sections.length && !table.alias) return null
  return { title: table.name.replace(/^public\./, ''), ...(table.alias ? { alias: table.alias } : {}), sections }
}

/**
 * Delays around a popover: it opens once the pointer rests on something, and
 * waits long enough after that for the pointer to travel onto it.
 */
export function createHintTimer<T extends { key: string }>(onChange: (target: T | null) => void, { open = 150, close = 250 } = {}) {
  let shown: T | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  // What the pending timer is going to show.
  let pending: string | null | undefined

  const cancel = () => {
    clearTimeout(timer)
    pending = undefined
  }
  const show = (target: T | null) => {
    shown = target
    onChange(target)
  }
  const later = (target: T | null, delay: number) => {
    const key = target?.key ?? null
    // Moving about over one thing does not start the wait again.
    if (pending === key) return
    cancel()
    if (key === (shown?.key ?? null)) return
    pending = key
    timer = setTimeout(() => {
      pending = undefined
      show(target)
    }, delay)
  }

  return {
    /** The pointer is over this, or over nothing that has a hint. */
    over: (target: T | null) => later(target, target ? open : close),
    /** The pointer reached the popover. */
    enter: cancel,
    leave: () => later(null, close),
    close() {
      cancel()
      if (shown) show(null)
    },
    cancel,
  }
}
