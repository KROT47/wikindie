// Turns DBML source into the plain model the diagram draws.
// @dbml/core is large, so it is only loaded when the first schema is opened.

export interface DbmlField {
  name: string
  type: string
  pk: boolean
  fk: boolean
  unique: boolean
  notNull: boolean
  increment?: boolean
  note?: string
  default?: string
  enumName?: string
}

export interface DbmlIndex {
  columns: string[]
  pk?: boolean
  unique?: boolean
  name?: string
  type?: string
  note?: string
}

export interface DbmlCheck {
  expression: string
  name?: string
}

export interface DbmlTable {
  /** `schema.table`, the key used in layout files. */
  name: string
  schema: string
  table: string
  alias?: string
  note?: string
  headerColor?: string
  group?: string
  fields: DbmlField[]
  indexes: DbmlIndex[]
  checks: DbmlCheck[]
}

export interface DbmlEnum {
  name: string
  values: Array<{ name: string; note?: string }>
  note?: string
}

export interface DbmlGroup {
  name: string
  note?: string
  color?: string
  tables: string[]
}

export interface DbmlRefEnd {
  table: string
  fields: string[]
  relation: string
}

export interface DbmlRef {
  id: string
  /** How the layout file names this relation: both ends in the order written. */
  key: string
  /** The referenced (primary key) side. */
  from: DbmlRefEnd
  /** The referencing (foreign key) side. */
  to: DbmlRefEnd
  name?: string
  color?: string
  onDelete?: string
  onUpdate?: string
}

export interface DbmlNote {
  name: string
  content: string
}

export interface DbmlView {
  name: string
  tables: string[]
  notes: string[]
  /** For a view that lists groups: which ones, and the tables it shows besides theirs. */
  byGroup?: { groups: string[]; tables: string[] }
}

export interface DbmlModel {
  tables: DbmlTable[]
  enums: DbmlEnum[]
  groups: DbmlGroup[]
  refs: DbmlRef[]
  notes: DbmlNote[]
  views: DbmlView[]
}

export interface DbmlError {
  message: string
  line: number
  column: number
}

export interface DbmlParseResult {
  model: DbmlModel | null
  errors: DbmlError[]
}

/** Drops keys without a value, so the model stays small on the wire. */
function compact<T extends object>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined && item !== null && item !== '')) as T
}

const qualified = (schema: string | null | undefined, name: string) => `${schema || 'public'}.${name}`

/** A name that only mentions its schema when it is not the default one. */
const shortName = (schema: string | null | undefined, name: string) => (!schema || schema === 'public' ? name : `${schema}.${name}`)

const isOne = (relation: string) => relation === '1' || relation.endsWith('..1')

function defaultText(value: { type: string; value: unknown } | undefined) {
  if (!value) return undefined
  if (value.type === 'string') return `'${value.value}'`
  if (value.type === 'expression') return `\`${value.value}\``
  return String(value.value)
}

function toModel(database: any): DbmlModel {
  const schemas: any[] = database.schemas
  const byPosition = (a: any, b: any) => (a.token?.start?.offset ?? 0) - (b.token?.start?.offset ?? 0)
  const rawTables: any[] = schemas.flatMap((schema) => schema.tables).sort(byPosition)
  const tableName = (table: any) => qualified(table.schema?.name, table.name)

  const tables: DbmlTable[] = rawTables.map((table) => {
    const indexes: DbmlIndex[] = table.indexes.map((index: any) =>
      compact({
        columns: index.columns.map((column: any) => (column.type === 'expression' ? `\`${column.value}\`` : column.value)),
        pk: index.pk || undefined,
        unique: index.unique || undefined,
        name: index.name,
        type: index.type,
        note: index.note,
      }),
    )
    // A composite primary key is only declared as an index, not on the fields.
    const compositeKey = new Set(indexes.filter((index) => index.pk).flatMap((index) => index.columns))
    return compact({
      name: tableName(table),
      schema: table.schema?.name || 'public',
      table: table.name,
      alias: table.alias ?? undefined,
      note: table.note,
      headerColor: table.headerColor,
      group: table.group ? shortName(table.group.schema?.name, table.group.name) : undefined,
      fields: table.fields.map((field: any) =>
        compact({
          name: field.name,
          type: field._enum ? shortName(field.type.schemaName, field.type.type_name) : field.type.type_name,
          pk: Boolean(field.pk) || compositeKey.has(field.name),
          fk: false,
          unique: Boolean(field.unique),
          notNull: Boolean(field.not_null),
          increment: field.increment || undefined,
          note: field.note,
          default: defaultText(field.dbdefault),
          enumName: field._enum ? shortName(field._enum.schema?.name, field._enum.name) : undefined,
        }),
      ),
      indexes,
      // A check written on a column belongs to the table as much as one in `checks`.
      checks: [...table.checks, ...table.fields.flatMap((field: any) => field.checks ?? [])].map((check: any) =>
        compact({ name: check.name, expression: check.expression }),
      ),
    })
  })

  const tablesByName = new Map(tables.map((table) => [table.name, table]))
  const isPrimaryKey = (end: DbmlRefEnd) => {
    const fields = tablesByName.get(end.table)?.fields.filter((field) => field.pk) ?? []
    return fields.length === end.fields.length && end.fields.every((name) => fields.some((field) => field.name === name))
  }

  const refs: DbmlRef[] = schemas
    .flatMap((schema) => schema.refs)
    .sort(byPosition)
    .map((ref: any) => {
      const [first, second]: DbmlRefEnd[] = ref.endpoints.map((end: any) => ({
        table: qualified(end.schemaName, end.tableName),
        fields: [...end.fieldNames],
        relation: end.relation,
      }))
      // The referenced side is the one with at most one row. In a 1:1 both are, so
      // the primary key decides; if both or neither are keys, the second written
      // side is the referenced one, as in `a.user_id - users.id`.
      let from = first
      let to = second
      if (isOne(second.relation) && (!isOne(first.relation) || !isPrimaryKey(first) || isPrimaryKey(second))) {
        from = second
        to = first
      }
      // Many-to-many has no foreign key column on either side.
      if (isOne(from.relation)) {
        for (const field of tablesByName.get(to.table)?.fields ?? []) {
          if (to.fields.includes(field.name)) field.fk = true
        }
      }
      const endKey = (end: DbmlRefEnd) => `${end.table}::${end.fields.join(',')}`
      return compact({
        id: `${from.table}(${from.fields.join(',')})>${to.table}(${to.fields.join(',')})`,
        key: `${endKey(first)}|${endKey(second)}`,
        from,
        to,
        name: ref.name,
        color: ref.color,
        onDelete: ref.onDelete,
        onUpdate: ref.onUpdate,
      })
    })

  const enums: DbmlEnum[] = schemas
    .flatMap((schema) => schema.enums.map((item: any) => ({ schema: schema.name, item })))
    .map(({ schema, item }) =>
      compact({
        name: shortName(schema, item.name),
        note: item.note,
        values: item.values.map((value: any) => compact({ name: value.name, note: value.note })),
      }),
    )

  const groups: DbmlGroup[] = schemas.flatMap((schema) =>
    schema.tableGroups.map((group: any) =>
      compact({
        name: shortName(schema.name, group.name),
        note: group.note,
        color: group.color,
        tables: group.tables.map(tableName),
      }),
    ),
  )

  const notes: DbmlNote[] = database.notes.map((note: any) => ({ name: note.name, content: String(note.content ?? '').trim() }))

  // `diagramViews` is dropped by `Database.export()`, so it is read from the object.
  const views: DbmlView[] = (database.diagramViews ?? []).map((view: any) => {
    const { tables: listed, tableGroups, schemas: listedSchemas, stickyNotes } = view.visibleEntities
    // `null` means a category was left out; `[]` on all three means `*`.
    const everything = [listed, tableGroups, listedSchemas].every((item) => item && item.length === 0)
    const besidesGroups = new Set<string>([
      ...(listed ?? []).map((item: any) => qualified(item.schemaName, item.name)),
      ...tables.filter((table) => (listedSchemas ?? []).some((item: any) => item.name === table.schema)).map((table) => table.name),
    ])
    const listedGroups = groups.filter((group) => (tableGroups ?? []).some((item: any) => item.name === group.name))
    const wanted = new Set([...besidesGroups, ...listedGroups.flatMap((group) => group.tables)])
    return {
      name: view.name,
      tables: tables.filter((table) => everything || wanted.has(table.name)).map((table) => table.name),
      notes: stickyNotes
        ? notes.filter((note) => !stickyNotes.length || stickyNotes.some((item: any) => item.name === note.name)).map((note) => note.name)
        : [],
      ...(!everything && listedGroups.length
        ? { byGroup: { groups: listedGroups.map((group) => group.name), tables: tables.filter((table) => besidesGroups.has(table.name)).map((table) => table.name) } }
        : {}),
    }
  })

  return { tables, enums, groups, refs, notes, views }
}

function toErrors(error: unknown): DbmlError[] {
  const diags = (error as { diags?: Array<{ message: string; location?: { start?: { line: number; column: number } } }> }).diags
  if (!Array.isArray(diags)) return [{ message: error instanceof Error ? error.message : String(error), line: 1, column: 1 }]
  return diags.map((diag) => ({ message: diag.message, line: diag.location?.start?.line ?? 1, column: diag.location?.start?.column ?? 1 }))
}

export async function parseDbml(source: string): Promise<DbmlParseResult> {
  const { Parser } = await import('@dbml/core')
  try {
    return { model: toModel(new Parser().parse(source, 'dbmlv2')), errors: [] }
  } catch (error) {
    return { model: null, errors: toErrors(error) }
  }
}
