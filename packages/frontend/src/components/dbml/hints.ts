// What the popover beside a table says, and when it comes and goes. Kept free of React.

import type { DbmlEnum, DbmlField, DbmlRef, DbmlTable } from '../../lib/api'
import { NOTE_KEYWORDS, parseNote, type NoteKeyword } from './noteKeywords'

export interface HintItem {
  code: string
  detail?: string
  note?: string
  /** What the code refers to. */
  target?: string
  /** What the code was written on, when that is not the subject of the hint. */
  of?: string
}

export interface HintSection {
  /** A keyword of a note, such as `TS type`, makes a section under its own title. */
  title: string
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

/** A keyword value met in a note, and what that note was on. */
interface Found {
  keyword: NoteKeyword
  value: string
  of?: string
}

/** The text of a note; its keyword values are added to `found`. */
function annotated(note: string | undefined, found: Found[], of?: string): { note?: string } {
  const parsed = parseNote(note)
  for (const keyword of Object.keys(NOTE_KEYWORDS) as NoteKeyword[]) {
    const value = parsed[keyword]
    if (value) found.push({ keyword, value, ...(of ? { of } : {}) })
  }
  return parsed.note ? { note: parsed.note } : {}
}

/** One section for each keyword that was met. */
const keywordSections = (found: Found[]) =>
  (Object.keys(NOTE_KEYWORDS) as NoteKeyword[]).map((keyword) => {
    const items = found.filter((item) => item.keyword === keyword).map(({ value, of }) => ({ code: value, ...(of ? { of } : {}) }))
    return items.length > 0 && { title: NOTE_KEYWORDS[keyword].title, items }
  })

/** A field's name and type are on its row, so without anything more there is no hint. */
export function fieldHint(field: DbmlField, enums: DbmlEnum[]): Hint | null {
  const values = field.enumName ? enums.find((item) => item.name === field.enumName) : undefined
  const fallback = field.default ?? (field.increment ? 'auto increment' : undefined)
  const found: Found[] = []
  const { note } = annotated(field.note, found)
  const listed = values?.values.map((value) => ({ code: value.name, ...annotated(value.note, found, value.name) }))
  const sections = present([
    note && { title: 'Note', text: note },
    fallback !== undefined && { title: 'Default', items: [{ code: fallback }] },
    values && { title: 'Enum', subject: values.name, ...(values.note ? { text: values.note } : {}), items: listed },
    ...keywordSections(found),
  ])
  return sections.length ? { title: field.name, type: field.type, sections } : null
}

/** `public.` is the default schema, so it is left out of names. */
const shortName = (name: string) => name.replace(/^public\./, '')

const columnList = (columns: string[]) => (columns.length > 1 ? `(${columns.join(', ')})` : columns[0])

/** A table's own columns first, then where they lead. Many-to-many has no key column on either side. */
function foreignKeys(table: DbmlTable, refs: DbmlRef[]): HintItem[] {
  const one = (relation: string) => relation === '1' || relation.endsWith('..1')
  return refs
    .filter((ref) => ref.to.table === table.name && one(ref.from.relation))
    .map((ref) => {
      const detail = [ref.onDelete && `on delete: ${ref.onDelete}`, ref.onUpdate && `on update: ${ref.onUpdate}`].filter(Boolean).join(', ')
      return { code: columnList(ref.to.fields), target: `${shortName(ref.from.table)}.${columnList(ref.from.fields)}`, ...(detail ? { detail } : {}) }
    })
}

/** `refs` are the relations of the schema, those of hidden tables included. */
export function tableHint(table: DbmlTable, refs: DbmlRef[] = []): Hint | null {
  const found: Found[] = []
  const { note } = annotated(table.note, found)
  const indexes = table.indexes.map((index) => {
    const detail = [index.pk && 'pk', index.unique && 'unique', index.type, index.name].filter(Boolean).join(' ')
    const columns = columnList(index.columns)
    return { code: columns, ...(detail ? { detail } : {}), ...annotated(index.note, found, columns) }
  })
  const keys = foreignKeys(table, refs)
  const sections = present([
    note && { title: 'Note', text: note },
    indexes.length > 0 && { title: 'Indexes', items: indexes },
    keys.length > 0 && { title: 'Foreign Keys', items: keys },
    table.checks.length > 0 && {
      title: 'Check Constraints',
      items: table.checks.map((check) => ({ code: check.expression, ...(check.name ? { detail: check.name } : {}) })),
    },
    ...keywordSections(found),
  ])
  if (!sections.length && !table.alias) return null
  return { title: shortName(table.name), ...(table.alias ? { alias: table.alias } : {}), sections }
}

/** A popover keeps its size next to the tables on a canvas zoomed out, and is not enlarged on one zoomed in. */
export const hintScale = (zoom: number) => Math.min(zoom, 1)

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
