// Checks for DBML viewing: parsing, file access, layout handling and the HTTP API.
//
//   node scripts/check-dbml.mjs

import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs/promises'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { after, before, beforeEach, describe, mock, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { register } from 'tsx/esm/api'

const root = fileURLToPath(new URL('..', import.meta.url))
const space = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'wikindie-dbml-')))
process.env.SPACE_DIR = space
register()

const dbml = await import('../packages/backend/src/lib/dbml.ts')
const dbmlFiles = await import('../packages/backend/src/lib/dbmlFiles.ts')
const pages = await import('../packages/backend/src/lib/files.ts')
const tree = await import('../packages/backend/src/lib/tree.ts')
const dbmlLayout = await import('../packages/backend/src/lib/dbmlLayout.ts')
const { applyGroups } = await import('../packages/backend/src/lib/dbmlGroups.ts')
const geometry = await import('../packages/frontend/src/components/dbml/geometry.ts')
const arrangement = await import('../packages/frontend/src/components/dbml/layout.ts')
const routing = await import('../packages/frontend/src/components/dbml/routing.ts')
const bends = await import('../packages/frontend/src/components/dbml/bends.ts')
const { highlight, pickNode, pointedHighlight, pointedTables, selectionsOf, shownHighlight, withRelations } = await import('../packages/frontend/src/components/dbml/selection.ts')
const { buildEdges } = await import('../packages/frontend/src/components/dbml/edges.ts')
const history = await import('../packages/frontend/src/components/dbml/history.ts')
const canvas = await import('../packages/frontend/src/components/dbml/canvas.ts')
const hints = await import('../packages/frontend/src/components/dbml/hints.ts')
const { parseNote } = await import('../packages/frontend/src/components/dbml/noteKeywords.ts')
const { positionChange } = await import('../packages/frontend/src/components/dbml/positions.ts')
const { viewModel } = await import('../packages/frontend/src/components/dbml/views.ts')
const { moveTableChange, panelSections } = await import('../packages/frontend/src/components/dbml/grouping.ts')
const { groupColor, PALETTE, parseHex, safeColor, tableColor } = await import('../packages/frontend/src/components/dbml/colors.ts')
const { createDraft } = await import('../packages/frontend/src/components/dbml/draft.ts')

const fixture = await fs.readFile(path.join(root, 'scripts/fixtures/schema.dbml'), 'utf8')

after(() => fs.rm(space, { recursive: true, force: true }))

async function put(relativePath, content) {
  const full = path.join(space, relativePath)
  await fs.mkdir(path.dirname(full), { recursive: true })
  await fs.writeFile(full, content)
  // A schema can be changed only in a folder with an index.
  if (full.endsWith('.dbml')) await fs.writeFile(path.join(path.dirname(full), '_Index.md'), 'x', { flag: 'wx' }).catch(() => {})
}

const status = (code) => (error) => error.status === code

describe('parsing', () => {
  let model
  const table = (name) => model.tables.find((item) => item.name === name)
  const field = (tableName, name) => table(tableName).fields.find((item) => item.name === name)

  before(async () => {
    const result = await dbml.parseDbml(fixture)
    assert.deepEqual(result.errors, [])
    model = result.model
  })

  test('tables are named schema.table and keep their source order', () => {
    assert.deepEqual(model.tables.map((item) => item.name), ['public.users', 'public.Profile', 'billing.invoices', 'billing.lines'])
    assert.equal(table('public.users').alias, 'U')
    assert.equal(table('public.users').headerColor, '#3498DB')
    assert.equal(table('public.users').note, 'People who sign in')
    assert.equal(table('billing.lines').group, 'billing')
  })

  test('fields carry types, constraints, defaults, notes and enum names', () => {
    assert.deepEqual(field('public.users', 'email'), { name: 'email', type: 'varchar(255)', pk: false, fk: false, unique: true, notNull: true })
    assert.equal(field('public.users', 'id').increment, true)
    assert.equal(field('public.users', 'state').type, 'billing.status')
    assert.equal(field('public.users', 'state').enumName, 'billing.status')
    assert.equal(field('public.users', 'state').default, "'active'")
    assert.equal(field('billing.lines', 'label').note, 'Printed text, not a // comment')
  })

  test('TablePartial fields are injected into the table', () => {
    const createdAt = field('public.users', 'created_at')
    assert.equal(createdAt.notNull, true)
    assert.equal(createdAt.default, '`now()`')
    assert.equal(createdAt.note, 'Set by the database')
  })

  test('a composite primary key marks every one of its fields', () => {
    assert.equal(field('billing.invoices', 'tenant').pk, true)
    assert.equal(field('billing.invoices', 'number').pk, true)
    assert.equal(field('billing.invoices', 'owner').pk, false)
    assert.deepEqual(table('billing.invoices').indexes[0], { columns: ['tenant', 'number'], pk: true })
    assert.deepEqual(table('billing.invoices').indexes[1], { columns: ['owner'], unique: true, name: 'by_owner', type: 'btree', note: 'One open invoice' })
    assert.deepEqual(table('billing.invoices').checks, [{ name: 'positive_number', expression: 'number > 0' }])
  })

  test('refs run from the primary key side to the foreign key side', () => {
    const ref = (fk) => model.refs.find((item) => item.to.table === fk)
    assert.deepEqual(ref('billing.invoices').from, { table: 'public.users', fields: ['id'], relation: '1' })
    assert.deepEqual(ref('billing.invoices').to, { table: 'billing.invoices', fields: ['owner'], relation: '*' })
    assert.deepEqual(ref('billing.lines').from.fields, ['tenant', 'number'])
    assert.deepEqual(ref('billing.lines').to.fields, ['tenant', 'number'])
    assert.equal(ref('billing.lines').name, 'fk_lines')
    assert.equal(ref('billing.lines').onDelete, 'cascade')
    assert.equal(field('billing.lines', 'tenant').fk, true)
    assert.equal(field('billing.invoices', 'owner').fk, true)
    assert.equal(field('public.users', 'id').fk, false)
  })

  test('in a 1:1 ref the side that is its table primary key wins, even when written second', async () => {
    const source = 'Table User { id int [pk] }\nTable Profile {\n  id int [pk]\n  userId int [unique]\n}\nRef: Profile.userId - User.id\n'
    const { model: one } = await dbml.parseDbml(source)
    assert.equal(one.refs[0].from.table, 'public.User')
    assert.equal(one.refs[0].to.table, 'public.Profile')
    // Both sides are primary keys in the fixture: the one written second is referenced.
    const profile = model.refs.find((item) => [item.from.table, item.to.table].includes('public.Profile'))
    assert.equal(profile.from.table, 'public.users')
    assert.equal(profile.to.table, 'public.Profile')
  })

  test('enums, groups, sticky notes and views are listed', () => {
    assert.deepEqual(model.enums, [{ name: 'billing.status', values: [{ name: 'active', note: 'Paid and running' }, { name: 'closed' }] }])
    assert.deepEqual(model.groups, [{ name: 'billing', note: 'Money', color: '#D0E8FF', tables: ['billing.invoices', 'billing.lines'] }])
    assert.deepEqual(model.notes, [{ name: 'todo', content: 'Add refunds' }])
    assert.deepEqual(model.views, [
      { name: 'everything', tables: ['public.users', 'public.Profile', 'billing.invoices', 'billing.lines'], notes: ['todo'] },
      { name: 'money', tables: ['billing.invoices', 'billing.lines'], notes: [], byGroup: { groups: ['billing'], tables: [] } },
      { name: 'people', tables: ['public.users', 'public.Profile'], notes: ['todo'] },
    ])
  })

  test('checks written on a column are listed with the table ones', async () => {
    const source = 'Table a {\n  q int [check: `q > 0`, check: `q < 9`]\n\n  checks {\n    `q <> 5` [name: \'not_five\']\n  }\n}\n'
    const { model: checked } = await dbml.parseDbml(source)
    assert.deepEqual(checked.tables[0].checks, [{ name: 'not_five', expression: 'q <> 5' }, { expression: 'q > 0' }, { expression: 'q < 9' }])
  })

  test('errors come back with a line and a column instead of a model', async () => {
    const result = await dbml.parseDbml('Table a {\n  id int [ref: > nope.id]\n}\n')
    assert.equal(result.model, null)
    assert.equal(result.errors.length, 1)
    assert.match(result.errors[0].message, /nope/)
    assert.equal(result.errors[0].line, 2)
    assert.ok(result.errors[0].column > 1)
  })
})

describe('@generated', () => {
  const marked = (source) => dbmlFiles.hasGeneratedMarker(source)

  test('is recognised in line and block comments', () => {
    assert.equal(marked('// @generated by a tool\nTable a { id int }'), true)
    assert.equal(marked('Table a {\n  id int // @generated\n}'), true)
    assert.equal(marked('/*\n * @generated\n */'), true)
  })

  test('is ignored inside strings, expressions and other headers', () => {
    assert.equal(marked("Table a { id int [note: '// @generated'] }"), false)
    assert.equal(marked("Note n {\n  '''\n  // @generated\n  '''\n}"), false)
    assert.equal(marked('Table a { id int [default: `/* @generated */`] }'), false)
    assert.equal(marked('Table "// @generated" { id int }'), false)
    assert.equal(marked("Table a { id int [note: 'it\\'s // @generated'] }"), false)
    assert.equal(marked('//// THIS FILE WAS AUTOMATICALLY GENERATED (DO NOT MODIFY)\n'), false)
    assert.equal(marked('Table a { id int } @generated'), false)
  })
})

describe('reading files', () => {
  before(async () => {
    await put('Docs/_Index.md', '---\ntitle: Docs\n---\n# Docs\n')
    await put('Docs/schema.dbml', fixture)
    await put('Docs/generated.dbml', '// @generated\nTable a { id int }\n')
    await put('Docs/schema.dbml.wikindie.json', '{}\n')
    await put('Docs/Ordered.md', '---\ntitle: Zzz\norder: 0\n---\n')
  })

  test('returns the source, its version, the flag and the model', async () => {
    const doc = await dbmlFiles.readDbmlDocument('Docs/schema.dbml')
    assert.equal(doc.source, fixture)
    assert.match(doc.version, /^[a-f0-9]{40}$/)
    assert.equal(doc.generated, false)
    assert.equal(doc.model.tables.length, 4)
    assert.deepEqual(doc.errors, [])
    assert.equal((await dbmlFiles.readDbmlDocument('Docs/generated.dbml')).generated, true)
  })

  test('reparses a file once it changes on disk', async () => {
    await put('cache.dbml', 'Table a { id int }\n')
    assert.equal((await dbmlFiles.readDbmlDocument('cache.dbml')).model.tables[0].name, 'public.a')
    await put('cache.dbml', 'Table bb { id int }\n')
    assert.equal((await dbmlFiles.readDbmlDocument('cache.dbml')).model.tables[0].name, 'public.bb')
    await fs.rm(path.join(space, 'cache.dbml'))
  })

  test('reparses a file rewritten with the same size and modification time', async () => {
    const time = new Date(2020, 0, 1)
    const rewrite = async (content) => {
      await put('same.dbml', content)
      await fs.utimes(path.join(space, 'same.dbml'), time, time)
      return (await dbmlFiles.readDbmlDocument('same.dbml')).model.tables[0].name
    }
    assert.equal(await rewrite('Table a { id int }\n'), 'public.a')
    assert.equal(await rewrite('Table b { id int }\n'), 'public.b')
    await fs.rm(path.join(space, 'same.dbml'))
  })

  test('refuses anything but a visible .dbml file inside the space', async () => {
    await assert.rejects(dbmlFiles.readDbmlDocument('Docs/_Index.md'), status(400))
    await assert.rejects(dbmlFiles.readDbmlDocument('.wikindie/x.dbml'), status(400))
    await assert.rejects(dbmlFiles.readDbmlDocument('../outside.dbml'), status(400))
    await assert.rejects(dbmlFiles.readDbmlDocument('Docs/missing.dbml'), status(404))
  })

  test('the tree lists .dbml files with their extension, after ordered pages', async () => {
    const docs = (await tree.buildTree()).find((node) => node.path === 'Docs')
    assert.deepEqual(docs.children.map((node) => [node.path, node.type, node.generated]), [
      ['Docs/Ordered', 'page', undefined],
      ['Docs/generated.dbml', 'dbml', true],
      ['Docs/schema.dbml', 'dbml', false],
    ])
    assert.deepEqual(tree.withoutDbml(await tree.buildTree()).find((node) => node.path === 'Docs').children.map((node) => node.path), ['Docs/Ordered'])
  })

  test('page APIs refuse .dbml paths and report no tasks for them', async () => {
    await assert.rejects(pages.writePage('Docs/schema.dbml', 'x'), status(400))
    await assert.rejects(pages.writePageContent('Docs/schema.dbml', 'x'), status(400))
    await assert.rejects(pages.readPage('Docs/schema.dbml'), status(400))
    await assert.rejects(pages.createPage('Docs/new.dbml'), status(400))
    await assert.rejects(pages.createChildPage('Docs/schema.dbml', 'child'), status(400))
    await assert.rejects(pages.movePage('Docs/Ordered', 'Docs/x.dbml'), status(400))
    await assert.rejects(pages.movePage('Docs/Ordered', 'Docs/schema.dbml/Ordered'), status(400))
    assert.deepEqual(await pages.readTaskOverview('Docs/schema.dbml'), { scope: 'page', boards: [], tasks: [] })
    assert.deepEqual((await fs.readdir(path.join(space, 'Docs'))).sort(), ['Ordered.md', '_Index.md', 'generated.dbml', 'schema.dbml', 'schema.dbml.wikindie.json'])
  })
})

describe('starter workspace', () => {
  test('ships an editable example schema that shows groups, views and relations', async () => {
    const { defaultSpaceFiles } = await import('../packages/backend/src/lib/defaultSpace.ts')
    const example = defaultSpaceFiles.find((file) => file.relativePath.endsWith('.dbml'))
    assert.ok(example, 'no .dbml file in the starter workspace')
    assert.equal(example.frontmatter, undefined)
    assert.equal(dbmlFiles.hasGeneratedMarker(example.content), false)
    const { model, errors } = await dbml.parseDbml(example.content)
    assert.deepEqual(errors, [])
    assert.ok(model.groups.length && model.views.length && model.notes.length && model.enums.length)
    assert.ok(model.tables.length >= 5 && model.refs.length >= model.tables.length - 1)
  })

  test('ships a @generated schema next to it, to try the read-only mode', async () => {
    const { defaultSpaceFiles } = await import('../packages/backend/src/lib/defaultSpace.ts')
    const generated = defaultSpaceFiles.find((file) => file.relativePath === 'Workspace/Generated Schema.dbml')
    assert.ok(generated, 'no generated schema in the starter workspace')
    assert.equal(generated.frontmatter, undefined)
    assert.equal(dbmlFiles.hasGeneratedMarker(generated.content), true)
    const { model, errors } = await dbml.parseDbml(generated.content)
    assert.deepEqual(errors, [])
    assert.ok(model.tables.length && model.refs.length && model.groups.length)
  })

  test('the example schema shows every variant the diagram draws', async () => {
    const { defaultSpaceFiles } = await import('../packages/backend/src/lib/defaultSpace.ts')
    const { content } = defaultSpaceFiles.find((file) => file.relativePath.endsWith('.dbml'))
    const { model } = await dbml.parseDbml(content)
    const some = (items, what, check) => assert.ok(items.some(check), `the example has no ${what}`)
    const { tables, refs, enums, groups, notes, views } = model
    const fields = tables.flatMap((table) => table.fields)
    const indexes = tables.flatMap((table) => table.indexes)

    const relations = new Set(refs.flatMap((ref) => [ref.from.relation, ref.to.relation]))
    assert.deepEqual([...relations].sort(), ['*', '0..*', '0..1', '1'])
    some(refs, 'many-to-many relation', (ref) => ref.from.relation.endsWith('*') && ref.to.relation.endsWith('*'))
    some(refs, 'self reference', (ref) => ref.from.table === ref.to.table)
    some(refs, 'composite foreign key', (ref) => ref.to.fields.length > 1)
    some(refs, 'colored relation', (ref) => ref.color)
    some(refs, 'named relation', (ref) => ref.name)
    for (const action of ['cascade', 'restrict', 'set null', 'set default', 'no action']) some(refs, `"${action}" action`, (ref) => ref.onDelete === action || ref.onUpdate === action)

    some(tables, 'alias', (table) => table.alias)
    some(tables, 'header color', (table) => table.headerColor)
    some(tables, 'quoted name', (table) => table.table.includes(' '))
    some(tables, 'other schema', (table) => table.schema !== 'public')
    some(tables, 'multi-line note', (table) => table.note?.includes('\n'))
    some(tables, 'check constraint', (table) => table.checks.length > 1)
    some(tables, 'table without relations', (table) => !refs.some((ref) => [ref.from.table, ref.to.table].includes(table.name)))

    some(fields, 'array type', (field) => field.type.endsWith('[]'))
    some(fields, 'quoted type', (field) => field.type.includes(' '))
    some(fields, 'auto increment', (field) => field.increment)
    some(fields, 'multi-line note', (field) => field.note?.includes('\n'))
    for (const value of [/^'/, /^-?\d/, /^`/, /^(true|false)$/]) some(fields, `default like ${value}`, (field) => value.test(field.default ?? ''))
    some(fields, 'enum field', (field) => field.enumName)

    some(indexes, 'expression index', (index) => index.columns.some((column) => column.startsWith('`')))
    some(indexes, 'composite key', (index) => index.columns.length > 1 && index.pk)
    some(indexes, 'hash index', (index) => index.type === 'hash')
    some(indexes, 'index note', (index) => index.note)

    some(enums, 'enum in a schema', (item) => item.name.includes('.'))
    some(enums, 'value with a note', (item) => item.values.some((value) => value.note))
    // TypeScript types belong to columns and tables; an enum is a type of the database already.
    const types = (items) => items.flatMap((item) => parseNote(item.note).tsType ?? [])
    assert.deepEqual(types(enums.flatMap((item) => item.values)), [])
    assert.ok(types(fields).length >= 10, `only ${types(fields).length} columns name a type`)
    assert.ok(types(tables).length >= 3, `only ${types(tables).length} tables name a type`)
    for (const [what, pattern] of [['generic', /</], ['array', /\[\]$/], ['union', /\|/], ['literal', /^"/], ['dotted', /\w\.\w/]]) {
      some(types(fields), `${what} type`, (type) => pattern.test(type))
    }
    some(enums, 'value with a space', (item) => item.values.some((value) => value.name.includes(' ')))
    some(groups, 'group without a color', (group) => !group.color)
    some(groups, 'colored group with a note', (group) => group.color && group.note)
    assert.ok(notes.length > 1 && views.length > 3)
    some(views, 'view with notes', (view) => view.notes.length)
    assert.ok(views.every((view) => view.tables.length), 'a view shows no tables')
  })
})

describe('the example schema under npm run dev', () => {
  const example = 'Workspace/Example Schema.dbml'

  // Starts the workspace as the dev server does: from source, in a directory of its own.
  async function start(files = {}, env = {}) {
    const cwd = await fs.mkdtemp(path.join(space, '.dev-'))
    for (const [name, content] of Object.entries(files)) await put(path.relative(space, path.join(cwd, 'space', name)), content)
    const childEnv = { ...process.env, NODE_ENV: 'development', ...env }
    if (!('SPACE_DIR' in env)) delete childEnv.SPACE_DIR
    const module = new URL('../packages/backend/src/lib/files.ts', import.meta.url).href
    const code = `const { ensureSpace } = await import(${JSON.stringify(module)}); await ensureSpace()`
    const run = spawnSync(process.execPath, ['--import', import.meta.resolve('tsx'), '--input-type=module', '-e', code], { cwd, env: childEnv, encoding: 'utf8' })
    assert.equal(run.status, 0, run.stderr)
    const read = (name) => fs.readFile(path.join(cwd, env.SPACE_DIR ?? 'space', name), 'utf8').catch(() => undefined)
    return { read }
  }

  test('is added to a workspace that already has pages, without seeding the rest', async () => {
    const { read } = await start({ 'Mine.md': '# Mine\n' })
    assert.match(await read(example), /TableGroup/)
    assert.equal(await read('Workspace/_Index.md'), undefined)
  })

  test('is not overwritten once edited', async () => {
    const { read } = await start({ [example]: 'Table mine { id int }\n' })
    assert.equal(await read(example), 'Table mine { id int }\n')
  })

  test('comes with the whole starter workspace when there is nothing yet', async () => {
    const { read } = await start()
    assert.match(await read(example), /TableGroup/)
    assert.match(await read('Workspace/_Index.md'), /Workspace/)
    assert.match(await read('Workspace/Generated Schema.dbml'), /@generated/)
  })

  test('is left out of a chosen SPACE_DIR and of production', async () => {
    const chosen = await start({ 'Mine.md': '# Mine\n' }, { SPACE_DIR: 'space' })
    assert.equal(await chosen.read(example), undefined)
    const production = await start({ 'Mine.md': '# Mine\n' }, { NODE_ENV: 'production' })
    assert.equal(await production.read(example), undefined)
  })
})

describe('relation lines', () => {
  let model
  before(async () => {
    model = (await dbml.parseDbml(fixture)).model
  })
  const refBetween = (from, to) => model.refs.find((ref) => ref.from.table === from && ref.to.table === to)

  test('are keyed by both ends, in the order they are written', () => {
    assert.equal(refBetween('billing.invoices', 'billing.lines').key, 'billing.lines::tenant,number|billing.invoices::tenant,number')
    assert.equal(refBetween('public.users', 'public.Profile').key, 'public.Profile::userId|public.users::id')
    assert.equal(refBetween('public.users', 'billing.invoices').key, 'public.users::id|billing.invoices::owner')
  })

  const end = (x, y, rowY) => ({ rect: { x, y, width: 240, height: 100 }, rowY })
  const orthogonal = (points) => points.slice(1).every((point, index) => point.x === points[index].x || point.y === points[index].y)

  test('run at right angles between the sides that face each other', () => {
    const right = routing.route(end(0, 0, 40), end(400, 200, 260))
    assert.deepEqual([right.sourceSide, right.targetSide], ['right', 'left'])
    assert.deepEqual(right.points[0], { x: 240, y: 40 })
    assert.deepEqual(right.points.at(-1), { x: 400, y: 260 })
    assert.ok(orthogonal(right.points))
    const left = routing.route(end(400, 0, 40), end(0, 0, 40))
    assert.deepEqual([left.sourceSide, left.targetSide], ['left', 'right'])
  })

  test('go around on one side when the tables are stacked, and loop for a self reference', () => {
    const stacked = routing.route(end(0, 0, 40), end(60, 300, 340))
    assert.deepEqual([stacked.sourceSide, stacked.targetSide], ['right', 'right'])
    assert.equal(Math.max(...stacked.points.map((point) => point.x)), 324)
    assert.ok(orthogonal(stacked.points))
    const own = routing.route(end(0, 0, 40), end(0, 0, 60), undefined, true)
    assert.deepEqual([own.sourceSide, own.targetSide], ['right', 'right'])
    assert.equal(Math.max(...own.points.map((point) => point.x)), 264)
  })

  test('follow the bends and sides saved in the layout file', () => {
    const saved = { waypoints: [{ x: 300, y: 500 }, { x: 350, y: 500 }] }
    const bent = routing.route(end(0, 0, 40), end(400, 200, 260), saved)
    assert.ok(orthogonal(bent.points))
    const xy = bent.points.map((point) => `${point.x},${point.y}`)
    assert.ok(xy.indexOf('300,500') > 0 && xy.indexOf('300,500') < xy.indexOf('350,500'))
    const forced = routing.route(end(0, 0, 40), end(400, 0, 40), { sourceSide: 'left' })
    assert.equal(forced.sourceSide, 'left')
    assert.match(routing.roundedPath(bent.points), /^M240,40 .*L400,260$/)
  })

  const xy = (points) => points.map((point) => `${point.x},${point.y}`)
  const source = end(0, 0, 40)
  const target = end(400, 200, 260)
  /** Drags the straight part `index` of the line, as saved so far, to a place across it. */
  const drag = (index, to, saved, a = source, b = target) => {
    const line = routing.route(a, b, saved)
    return bends.startBend(line, index, [a.rect, b.rect])?.(to)
  }

  test('every straight part of a line has a handle in its middle, unless it is too short', () => {
    const line = routing.route(source, target)
    assert.deepEqual(bends.handles(line, 24), [
      { index: 0, x: 280, y: 40, axis: 'y' },
      { index: 1, x: 320, y: 150, axis: 'x' },
      { index: 2, x: 360, y: 260, axis: 'y' },
    ])
    assert.deepEqual(bends.handles(line, 100).map((handle) => handle.index), [1])
    // A line without corners is one part.
    assert.deepEqual(bends.handles(routing.route(source, end(400, 0, 40)), 24), [{ index: 0, x: 320, y: 40, axis: 'y' }])
  })

  test('a dragged part moves across itself, and the line stays at right angles', () => {
    const moved = drag(1, 270)
    assert.deepEqual(moved, { waypoints: [{ x: 270, y: 260 }] })
    assert.deepEqual(xy(routing.route(source, target, moved).points), ['240,40', '270,40', '270,260', '400,260'])
  })

  test('dragging a part held by a field adds a bend and leaves the end on its row', () => {
    const first = routing.route(source, target, drag(0, -60))
    assert.deepEqual(xy(first.points), ['240,40', '264,40', '264,-60', '320,-60', '320,260', '400,260'])
    const last = routing.route(source, target, drag(2, 400))
    assert.deepEqual(xy(last.points), ['240,40', '320,40', '320,400', '376,400', '376,260', '400,260'])
    const flat = end(400, 0, 40)
    const straight = routing.route(source, flat, drag(0, 200, undefined, source, flat))
    assert.deepEqual(xy(straight.points), ['240,40', '264,40', '264,200', '376,200', '376,40', '400,40'])
  })

  test('a part dragged back in line with its neighbour takes the bend away', () => {
    const bent = drag(0, -60)
    assert.deepEqual(drag(2, 43, bent), { waypoints: [{ x: 320, y: 260 }] })
    const flat = end(400, 0, 40)
    const straight = drag(0, 200, undefined, source, flat)
    // A line that is straight again is the automatic one.
    assert.equal(drag(2, 41, straight, source, flat), null)
  })

  test('a line taken past a table leaves it on that side, and never runs down inside it', () => {
    const beyond = routing.route(source, target, drag(1, 700))
    assert.deepEqual([beyond.sourceSide, beyond.targetSide], ['right', 'right'])
    const before = routing.route(source, target, drag(1, -50))
    assert.deepEqual([before.sourceSide, before.targetSide], ['left', 'left'])
    assert.deepEqual(drag(1, 390), { waypoints: [{ x: 388, y: 260 }] })
    assert.deepEqual(drag(1, 600), { waypoints: [{ x: 652, y: 260 }] })
  })

  test('bends stay where they were put when a table moves, and the ends follow it', () => {
    const saved = drag(1, 300)
    const lower = routing.route(end(0, 50, 90), end(500, 400, 460), saved)
    assert.deepEqual(xy(lower.points), ['240,90', '300,90', '300,460', '500,460'])
    // A table put down over a bend pushes it out.
    const over = routing.route(end(100, 0, 40), end(500, 200, 260), saved)
    assert.ok(over.points.slice(1, -1).every((point) => point.x > 340 || point.x < 100))
  })

  test('a relation of a table to itself can be bent too', () => {
    const own = end(0, 0, 60)
    const line = routing.route(source, own, undefined, true)
    const saved = bends.startBend(line, 1, [source.rect, own.rect])(-80)
    assert.deepEqual(xy(routing.route(source, own, saved, true).points), ['0,40', '-80,40', '-80,60', '0,60'])
  })

  test('the reset button keeps to the line, near the place that was clicked', () => {
    const { points } = routing.route(source, target)
    assert.deepEqual(bends.nearestPoint(points, { x: 330, y: 100 }), { x: 320, y: 100 })
    assert.deepEqual(bends.nearestPoint(points, { x: 0, y: 0 }), { x: 240, y: 40 })
  })

  test('of lines that run together the shortest is meant, otherwise the closest', () => {
    const long = { route: routing.route(source, target) }
    const short = { route: routing.route(source, end(300, 0, 40)) }
    assert.equal(bends.lineAt([long, short], { x: 270, y: 42 }), short)
    assert.equal(bends.lineAt([long, short], { x: 322, y: 150 }), long)
    assert.equal(bends.lineAt([], { x: 0, y: 0 }), undefined)
  })

  test('end markers tell one, many and whether there may be none', () => {
    const draw = (relation) => routing.marker({ x: 100, y: 10 }, 'right', relation)
    const foot = 'M100,5 L109,10 L100,15'
    const bar = 'M107,5 V15'
    assert.equal(draw('*'), foot)
    assert.equal(draw('1'), bar)
    assert.ok(draw('0..1').startsWith(bar) && draw('0..1').includes('a3,3'))
    assert.ok(draw('0..*').startsWith(foot) && draw('0..*').includes('a3,3'))
  })

  test('a selection lights the relations of a table, or of one foreign key', () => {
    assert.equal(highlight(model, null), null)
    const users = highlight(model, { table: 'public.users' })
    assert.equal(users.refs.size, 2)
    assert.deepEqual([...users.tables].sort(), ['billing.invoices', 'public.Profile', 'public.users'])

    const composite = highlight(model, { table: 'billing.lines', field: 'number' })
    assert.equal(composite.refs.size, 1)
    assert.deepEqual([...composite.fields.get('billing.lines')], ['tenant', 'number'])
    assert.deepEqual([...composite.fields.get('billing.invoices')], ['tenant', 'number'])

    // A referenced field lights what points at it, and a plain one lights nothing.
    assert.equal(highlight(model, { table: 'public.users', field: 'id' }).refs.size, 2)
    assert.equal(highlight(model, { table: 'billing.lines', field: 'label' }).refs.size, 0)
  })

  test('a field lights its own relations, not all of those of its table', () => {
    // `tenant` is referenced by the lines; `owner`, in the same table, is another relation.
    assert.equal(highlight(model, { table: 'billing.invoices' }).refs.size, 2)
    assert.deepEqual([...highlight(model, { table: 'billing.invoices', field: 'tenant' }).tables].sort(), ['billing.invoices', 'billing.lines'])
  })

  test('a selected field without relations dims nothing by itself', () => {
    const label = { table: 'billing.lines', field: 'label' }
    assert.equal(shownHighlight(model, [label], null).bright, null)
    const both = shownHighlight(model, [{ table: 'public.Profile' }, label], null)
    assert.ok(both.bright.has('billing.lines') && !both.bright.has('billing.invoices'))
  })

  const toProfile = () => model.refs.find((ref) => [ref.from.table, ref.to.table].includes('public.Profile'))
  const toInvoices = () => model.refs.find((ref) => ref.to.table === 'billing.invoices')
  const toLines = () => model.refs.find((ref) => ref.to.table === 'billing.lines')

  test('hovering lights relations without dimming anything', () => {
    const shown = shownHighlight(model, [], { table: 'billing.invoices', field: 'owner' })
    assert.deepEqual([...shown.refs], [toInvoices().id])
    assert.deepEqual([...shown.fields.get('public.users')], ['id'])
    assert.equal(shown.bright, null)
    assert.equal(shownHighlight(model, [], { table: 'billing.invoices' }).refs.size, 2)
    assert.equal(shownHighlight(model, [], null).refs.size, 0)
  })

  test('what is selected stays lit whatever is hovered, and both layers are shown', () => {
    const selected = [{ table: 'public.Profile' }]
    const alone = shownHighlight(model, selected, null)
    assert.deepEqual([...alone.refs], [toProfile().id])
    assert.deepEqual([...alone.bright].sort(), ['public.Profile', 'public.users'])

    const both = shownHighlight(model, selected, { table: 'billing.lines' })
    assert.deepEqual([...both.refs].sort(), [toProfile().id, toLines().id].sort())
    assert.deepEqual([...both.bright].sort(), ['billing.invoices', 'billing.lines', 'public.Profile', 'public.users'])
    assert.deepEqual([...both.fields.get('public.Profile')], ['userId'])
    assert.deepEqual([...both.fields.get('billing.lines')], ['tenant', 'number'])
  })

  test('a foreign key whose other table a view hides lights nothing else instead', () => {
    const money = viewModel(model, 'money')
    const shown = shownHighlight(money, [{ table: 'billing.invoices', field: 'owner' }], null, model)
    assert.deepEqual([...shown.refs], [])
    assert.equal(shown.bright, null)
    assert.equal(shownHighlight(money, [{ table: 'billing.invoices', field: 'tenant' }], null, model).refs.size, 1)
  })

  test('several selected tables light the relations of all of them', () => {
    const shown = shownHighlight(model, [{ table: 'public.Profile' }, { table: 'billing.lines' }], null)
    assert.deepEqual([...shown.refs].sort(), [toProfile().id, toLines().id].sort())
  })

  test('edges are animated when lit, and dimmed only by a selection', () => {
    const layout = { tables: {}, groups: {}, edges: {} }
    const positions = new Map(model.tables.map((table, index) => [table.name, { x: index * 400, y: 0 }]))
    const classes = (shown) => new Map(buildEdges(model, layout, positions, shown).map((edge) => [edge.id, edge.className]))
    const hovered = classes(shownHighlight(model, [], { table: 'billing.lines' }))
    assert.equal(hovered.get(toLines().id), 'dbml-flow')
    assert.equal(hovered.get(toProfile().id), undefined)
    const selected = classes(shownHighlight(model, [{ table: 'public.Profile' }], { table: 'billing.lines' }))
    assert.equal(selected.get(toProfile().id), 'dbml-flow')
    assert.equal(selected.get(toLines().id), 'dbml-flow')
    assert.equal(selected.get(toInvoices().id), 'dbml-dim')
  })

  test('a relation lights itself and the fields it joins, without dimming the rest', () => {
    const lit = withRelations(shownHighlight(model, [], null), model, [toLines().key])
    assert.deepEqual([...lit.refs], [toLines().id])
    assert.deepEqual([...lit.fields.get('billing.lines')], ['tenant', 'number'])
    assert.deepEqual([...lit.fields.get('billing.invoices')], ['tenant', 'number'])
    assert.equal(lit.bright, null)
    // A selected table has dimmed the rest; the relation and its tables stand out of that.
    const over = withRelations(shownHighlight(model, [{ table: 'public.Profile' }], null), model, [toLines().key])
    assert.deepEqual([...over.refs].sort(), [toProfile().id, toLines().id].sort())
    assert.deepEqual([...over.bright].sort(), ['billing.invoices', 'billing.lines', 'public.Profile', 'public.users'])
    assert.equal(withRelations(shownHighlight(model, [], null), model, ['gone']).refs.size, 0)
  })

  test('only the selected relation is raised over the tables, and it knows whether it was bent', () => {
    const positions = new Map(model.tables.map((table, index) => [table.name, { x: index * 400, y: 0 }]))
    const built = (saved, selected) => buildEdges(model, { tables: {}, groups: {}, edges: { [toLines().key]: saved } }, positions, shownHighlight(model, [], null), selected)
    const find = (edges, ref) => edges.find((edge) => edge.id === ref.id)
    const edges = built({ color: '#111111' }, toLines().key)
    assert.ok(find(edges, toLines()).zIndex > 0)
    assert.ok(!find(edges, toProfile()).zIndex)
    assert.equal(find(edges, toLines()).data.bent, false)
    assert.equal(find(built({ waypoints: [{ x: -100, y: 0 }] }), toLines()).data.bent, true)
  })

  test('a click on a field selects the field alone, a click on a header the table', () => {
    const none = { nodes: [] }
    const row = pickNode(none, { id: 'table:a', field: 'id' }, false)
    assert.deepEqual(row, { nodes: [], field: { table: 'a', name: 'id' } })
    // Clicking the selection again clears it.
    assert.deepEqual(pickNode(row, { id: 'table:a', field: 'id' }, false), none)
    const header = pickNode(row, { id: 'table:a' }, false)
    assert.deepEqual(header, { nodes: ['table:a'] })
    assert.deepEqual(pickNode(header, { id: 'table:a' }, false), none)
    // A field takes the selection over from its table.
    assert.deepEqual(pickNode(header, { id: 'table:a', field: 'id' }, false), row)
  })

  test('Cmd or Ctrl adds and removes without dropping the rest', () => {
    const two = pickNode({ nodes: ['table:a'] }, { id: 'note:todo' }, true)
    assert.deepEqual(two, { nodes: ['table:a', 'note:todo'] })
    const withField = pickNode(two, { id: 'table:b', field: 'x' }, true)
    assert.deepEqual(withField, { nodes: ['table:a', 'note:todo'], field: { table: 'b', name: 'x' } })
    assert.deepEqual(pickNode(withField, { id: 'table:a' }, true), { nodes: ['note:todo'], field: { table: 'b', name: 'x' } })
    assert.deepEqual(pickNode(withField, { id: 'table:b', field: 'x' }, true), two)
    // A plain click on one of several leaves only that one.
    assert.deepEqual(pickNode(two, { id: 'table:a' }, false), { nodes: ['table:a'] })
  })

  test('selected tables and the selected field each light their own', () => {
    assert.deepEqual(selectionsOf({ nodes: ['table:a', 'note:todo'], field: { table: 'b', name: 'id' } }), [{ table: 'a' }, { table: 'b', field: 'id' }])
    assert.deepEqual(selectionsOf({ nodes: ['note:todo'] }), [])
  })

  test('a selection the schema no longer holds dims nothing', () => {
    const shown = shownHighlight(model, [{ table: 'public.gone' }, { table: 'public.users', field: 'gone' }], null)
    assert.deepEqual([shown.refs.size, shown.bright], [0, null])
  })
})

describe('saving positions', () => {
  const schema = 'Table a {\n  id int [pk]\n}\nTable b {\n  id int [pk]\n  a int [ref: > a.id]\n}\nTable c {\n  b int [ref: > b.id]\n}\nNote todo {\n  \'x\'\n}\n'
  const ab = 'public.a::id|public.b::a'
  const bc = 'public.b::id|public.c::b'
  const file = 'Save/s.dbml'
  const layoutFile = `${file}.wikindie.json`
  const written = () => fs.readFile(path.join(space, layoutFile), 'utf8')
  const save = async (change, layout, source = schema) => {
    // Without an index the folder could only be viewed.
    await put('Save/_Index.md', 'x')
    await put(file, source)
    if (layout === null) await fs.rm(path.join(space, layoutFile), { force: true })
    else if (layout !== undefined) await put(layoutFile, typeof layout === 'string' ? layout : JSON.stringify(layout))
    return dbmlFiles.saveDbmlLayout(file, change)
  }

  test('writes a stable file that diffs line by line', async () => {
    await save(
      { moved: { tables: { 'public.b': { x: 300.4, y: 20 } } }, placed: { tables: { 'public.a': { x: 0, y: 0 } }, notes: { todo: { x: -40, y: -200 } } } },
      {
        version: 1,
        edgeRouting: 2,
        tables: {},
        groups: { z: { color: '#D0E8FF' }, empty: {} },
        edges: { [bc]: { color: '#111111', sourceSide: 'left', dx: 10 }, [ab]: { waypoints: [{ x: 1, y: 2 }, { x: 3, y: 2 }] } },
      },
    )
    assert.equal(
      await written(),
      [
        '{',
        '  "version": 1,',
        '  "edgeRouting": 2,',
        '  "tables": {',
        '    "public.a": { "x": 0, "y": 0 },',
        '    "public.b": { "x": 300, "y": 20 }',
        '  },',
        '  "groups": {',
        '    "z": { "color": "#D0E8FF" }',
        '  },',
        '  "edges": {',
        `    "${ab}": {`,
        '      "waypoints": [',
        '        { "x": 1, "y": 2 },',
        '        { "x": 3, "y": 2 }',
        '      ]',
        '    },',
        `    "${bc}": { "color": "#111111", "sourceSide": "left", "dx": 10 }`,
        '  },',
        '  "notes": {',
        '    "todo": { "x": -40, "y": -200 }',
        '  }',
        '}',
        '',
      ].join('\n'),
    )
    assert.deepEqual((await fs.readdir(path.join(space, 'Save'))).sort(), ['_Index.md', 's.dbml', 's.dbml.wikindie.json'])
  })

  test('starts a new file when there is none', async () => {
    await save({ moved: { tables: { 'public.a': { x: 5, y: 6 } } }, placed: {} }, null)
    assert.equal(await written(), '{\n  "version": 1,\n  "edgeRouting": 2,\n  "tables": {\n    "public.a": { "x": 5, "y": 6 }\n  },\n  "groups": {\n  },\n  "edges": {}\n}\n')
  })

  test('moved overwrites a position, placed only fills a missing one', async () => {
    const layout = await save(
      { moved: { tables: { 'public.a': { x: 100, y: 100 } } }, placed: { tables: { 'public.b': { x: 9, y: 9 }, 'public.c': { x: 7, y: 7 }, 'public.nope': { x: 1, y: 1 } } } },
      { version: 1, tables: { 'public.a': { x: 1, y: 1, color: '#8b5cf6' }, 'public.b': { x: 2, y: 2 } } },
    )
    assert.deepEqual(layout.tables, {
      'public.a': { x: 100, y: 100, color: '#8b5cf6' },
      'public.b': { x: 2, y: 2 },
      'public.c': { x: 7, y: 7 },
    })
  })

  test('drops what belongs to vanished tables, and resets automatic bends of moved ones', async () => {
    const bends = { waypoints: [{ x: 1, y: 1 }] }
    const layout = await save(
      { moved: { tables: { 'public.a': { x: 50, y: 50 } } }, placed: {} },
      {
        version: 1,
        tables: { 'public.a': { x: 0, y: 0 }, 'public.old': { x: 3, y: 3 } },
        edges: {
          [ab]: { auto: true, color: '#222222', ...bends },
          [bc]: { auto: true, ...bends },
          'public.a::id|public.b::id': bends,
          'public.old::id|public.a::id': bends,
        },
        notes: { todo: { x: 1, y: 1 }, gone: { x: 2, y: 2 } },
      },
    )
    assert.deepEqual(Object.keys(layout.tables), ['public.a'])
    assert.deepEqual(layout.edges, { [ab]: { color: '#222222' }, [bc]: { auto: true, ...bends }, 'public.a::id|public.b::id': bends })
    assert.deepEqual(Object.keys(layout.notes), ['todo'])
  })

  test('takes the bends sent with a change over what the move would reset', async () => {
    const bends = { waypoints: [{ x: 1, y: 1 }] }
    const layout = await save(
      {
        moved: { tables: { 'public.a': { x: 50, y: 50 } } },
        placed: {},
        edges: {
          [ab]: { auto: true, sourceSide: 'left', ...bends, color: '#999999' },
          [bc]: null,
          'public.old::id|public.a::id': bends,
          'dep:public.a|public.b': null,
        },
      },
      {
        version: 1,
        tables: { 'public.a': { x: 0, y: 0 } },
        edges: {
          [ab]: { auto: true, color: '#222222', waypoints: [{ x: 9, y: 9 }] },
          [bc]: { color: '#333333', dx: 4 },
          'dep:public.a|public.b': { color: '#444444' },
        },
      },
    )
    // Colors are not routing: what the file has stays.
    assert.deepEqual(layout.edges, {
      [ab]: { auto: true, color: '#222222', sourceSide: 'left', ...bends },
      [bc]: { color: '#333333' },
      'dep:public.a|public.b': { color: '#444444' },
    })
  })

  test('refuses bends that are not objects', async () => {
    await assert.rejects(save({ moved: {}, placed: {}, edges: { [ab]: 7 } }, null), status(400))
    await assert.rejects(save({ moved: {}, placed: {}, edges: [] }, null), status(400))
  })

  test('writes nothing when the schema or the layout file cannot be read', async () => {
    const change = { moved: { tables: { 'public.a': { x: 1, y: 1 } } }, placed: {} }
    const kept = '{"version":1,"tables":{"public.a":{"x":9,"y":9}}}'
    await assert.rejects(save(change, kept, 'Table a {'), status(422))
    assert.equal(await written(), kept)
    const conflict = '{\n<<<<<<< HEAD\n=======\n>>>>>>> other\n}\n'
    await assert.rejects(save(change, conflict), status(409))
    assert.equal(await written(), conflict)
  })

  test('refuses coordinates that are not numbers', async () => {
    await assert.rejects(save({ moved: { tables: { 'public.a': { x: 'left', y: 1 } } }, placed: {} }, null), status(400))
    await assert.rejects(save(undefined, null), status(400))
    await assert.rejects(written(), { code: 'ENOENT' })
  })

  test('saves that arrive together all survive', async () => {
    await save({ moved: {}, placed: {} }, null)
    await Promise.all(['a', 'b', 'c'].map((name, index) => dbmlFiles.saveDbmlLayout(file, { moved: { tables: { [`public.${name}`]: { x: index, y: index } } }, placed: {} })))
    assert.deepEqual(Object.keys(JSON.parse(await written()).tables), ['public.a', 'public.b', 'public.c'])
  })

  test('the diagram sends dragged nodes as moved and the rest as placed', () => {
    const nodes = [
      { id: 'group:g', type: 'group-frame', position: { x: 0, y: 0 } },
      { id: 'table:public.a', type: 'table', position: { x: 1.4, y: 2 } },
      { id: 'table:public.b', type: 'table', position: { x: 3, y: 4 } },
      { id: 'note:todo', type: 'sticky', position: { x: 5, y: 6 } },
    ]
    assert.deepEqual(positionChange(nodes, new Set(['table:public.a'])), {
      moved: { tables: { 'public.a': { x: 1, y: 2 } }, notes: {} },
      placed: { tables: { 'public.b': { x: 3, y: 4 } }, notes: { todo: { x: 5, y: 6 } } },
    })
  })
})

describe('table groups in the layout', () => {
  const source = `Table a { id int }
Table b { id int }
Table c { id int }
Table d { id int }
TableGroup one [color: #111111, note: 'First'] {
  a
  b
}
TableGroup two {
  c
}
DiagramView first {
  TableGroups {
    one
  }
  Tables {
    d
  }
}
`
  let model
  before(async () => {
    model = (await dbml.parseDbml(source)).model
  })
  const apply = (groups) => applyGroups(model, { ...dbmlLayout.emptyLayout(), groups })
  const members = (result) => result.model.groups.map((group) => [group.name, group.tables])
  const groupOf = (result) => result.model.tables.map((table) => table.group)

  test('moves the groups of the schema to a layout without them', () => {
    const result = apply({})
    assert.equal(result.conflict, undefined)
    assert.deepEqual(result.layout.groups, { one: { color: '#111111', tables: ['public.a', 'public.b'] }, two: { tables: ['public.c'] } })
    assert.deepEqual(members(result), [['one', ['public.a', 'public.b']], ['two', ['public.c']]])
    assert.deepEqual(result.model.groups[0], { name: 'one', note: 'First', color: '#111111', tables: ['public.a', 'public.b'] })
    assert.deepEqual(groupOf(result), ['one', 'one', 'two', undefined])
  })

  test('keeps the layout color of a group that lists no tables yet', () => {
    assert.deepEqual(apply({ one: { color: '#222222' } }).layout.groups.one, { color: '#222222', tables: ['public.a', 'public.b'] })
  })

  test('adds only tables the layout knows nothing about to a group it already has', () => {
    const result = apply({ one: { tables: ['public.a'] }, two: { tables: [] }, mine: { tables: ['public.c'] } })
    assert.equal(result.conflict, undefined)
    assert.deepEqual(members(result), [['one', ['public.a', 'public.b']], ['mine', ['public.c']]])
    assert.deepEqual(groupOf(result), ['one', 'one', 'mine', undefined])
  })

  test('takes nothing from the schema when a table of a new group is elsewhere in the layout', () => {
    const result = apply({ one: { tables: ['public.a'] }, mine: { tables: ['public.c'] } })
    assert.match(result.conflict, /public\.c.*"mine".*"two"/)
    assert.deepEqual(result.layout.groups, { one: { tables: ['public.a'] }, mine: { tables: ['public.c'] } })
    assert.deepEqual(groupOf(result), ['one', undefined, 'mine', undefined])
  })

  test('drops tables the schema lost, and keeps a table listed twice in the first group', () => {
    const result = apply({ one: { tables: ['public.gone', 'public.a', 'public.b'] }, two: { tables: ['public.a', 'public.c'] } })
    assert.equal(result.conflict, undefined)
    assert.deepEqual(result.layout.groups, { one: { tables: ['public.a', 'public.b'] }, two: { tables: ['public.c'] } })
  })

  test('views that list a group show what the layout puts in it', () => {
    const moved = apply({ one: { tables: ['public.a'] }, two: { tables: ['public.b', 'public.c'] } })
    assert.deepEqual(moved.model.views[0].tables, ['public.a', 'public.d'])
    // A group that stayed in the schema because of a conflict still fills its view.
    const stuck = apply({ mine: { tables: ['public.a'] } })
    assert.ok(stuck.conflict)
    assert.deepEqual(stuck.model.views[0].tables, ['public.a', 'public.b', 'public.d'])
  })

  test('leaves the parsed model and the layout it was given alone', () => {
    const layout = { ...dbmlLayout.emptyLayout(), groups: { one: { tables: ['public.gone'] } } }
    const before = structuredClone({ model, layout })
    applyGroups(model, layout)
    assert.deepEqual({ model, layout }, before)
  })

  const file = 'Groups/s.dbml'
  const layoutFile = path.join(space, `${file}.wikindie.json`)
  const read = () => dbmlFiles.readDbmlDocument(file)
  const move = () => dbmlFiles.saveDbmlLayout(file, { moved: { tables: { 'public.a': { x: 1, y: 2 } } }, placed: {} })

  test('reading does not write the layout; the next save writes the groups', async () => {
    await put(file, source)
    const doc = await read()
    assert.deepEqual(doc.layout.groups.two, { tables: ['public.c'] })
    assert.equal(doc.groupConflict, undefined)
    await assert.rejects(fs.stat(layoutFile), { code: 'ENOENT' })
    await move()
    assert.equal(
      await fs.readFile(layoutFile, 'utf8'),
      [
        '{',
        '  "version": 1,',
        '  "edgeRouting": 2,',
        '  "tables": {',
        '    "public.a": { "x": 1, "y": 2 }',
        '  },',
        '  "groups": {',
        '    "one": {',
        '      "color": "#111111",',
        '      "tables": [',
        '        "public.a",',
        '        "public.b"',
        '      ]',
        '    },',
        '    "two": {',
        '      "tables": [',
        '        "public.c"',
        '      ]',
        '    }',
        '  },',
        '  "edges": {}',
        '}',
        '',
      ].join('\n'),
    )
    assert.deepEqual((await read()).layout.groups, doc.layout.groups)
  })

  test('a conflict comes with the document, and a save does not write the group', async () => {
    await put(file, source)
    await put(`${file}.wikindie.json`, JSON.stringify({ version: 1, groups: { mine: { tables: ['public.c'] } } }))
    assert.match((await read()).groupConflict, /"mine"/)
    await move()
    assert.deepEqual(Object.keys(JSON.parse(await fs.readFile(layoutFile, 'utf8')).groups), ['mine'])
  })

  test('a layout file that cannot be read still leaves the groups of the schema', async () => {
    await put(file, source)
    await put(`${file}.wikindie.json`, 'nope')
    const doc = await read()
    assert.ok(doc.layoutError)
    assert.deepEqual(doc.model.groups.map((group) => group.name), ['one', 'two'])
    assert.equal(await fs.readFile(layoutFile, 'utf8'), 'nope')
  })
})

describe('tables and groups panel', () => {
  // Two groups side by side, and a table outside them that refers to one.
  const source = `
Table a { id int [pk] }
Table b { id int [pk] }
Table c { id int [pk] }
Table shop.d { id int [pk, ref: > a.id] }
TableGroup one [color: #111111, note: 'First'] {
  a
  b
}
TableGroup two {
  c
}
DiagramView part {
  Tables {
    a
    shop.d
  }
}
`
  const file = 'Panel/s.dbml'
  const layoutFile = path.join(space, `${file}.wikindie.json`)
  const positions = { 'public.a': { x: 0, y: 0 }, 'public.b': { x: 0, y: 200 }, 'public.c': { x: 1000, y: 0 }, 'shop.d': { x: 500, y: 600 } }
  const settled = { tables: positions, notes: {} }
  const read = () => dbmlFiles.readDbmlDocument(file)
  const save = (change) => dbmlFiles.saveDbmlLayout(file, { moved: {}, placed: {}, ...change })
  const members = (layout) => Object.fromEntries(Object.entries(layout.groups).map(([name, group]) => [name, group.tables]))

  beforeEach(async () => {
    await put(file, source)
    await fs.rm(layoutFile, { force: true })
    await save({ moved: { tables: positions } })
  })

  test('a table taken out of a group of the schema stays out, and can come back', async () => {
    await save({ grouping: { 'public.a': null } })
    assert.deepEqual(JSON.parse(await fs.readFile(layoutFile, 'utf8')).ungrouped, ['public.a'])
    const doc = await read()
    assert.equal(doc.groupConflict, undefined)
    assert.deepEqual(members(doc.layout), { one: ['public.b'], two: ['public.c'] })
    assert.equal(doc.model.tables.find((table) => table.name === 'public.a').group, undefined)
    await save({ grouping: { 'public.a': 'one' } })
    const back = await read()
    assert.equal(back.layout.ungrouped, undefined)
    assert.deepEqual(members(back.layout), { one: ['public.a', 'public.b'], two: ['public.c'] })
  })

  test('an emptied group stays in the file with its color, and is not drawn', async () => {
    await save({ grouping: { 'public.a': 'two', 'public.b': null }, colors: { groups: { one: '#abcdef' } } })
    const doc = await read()
    assert.deepEqual(doc.layout.groups.one, { color: '#abcdef', tables: [] })
    assert.deepEqual(doc.model.groups.map((group) => group.name), ['two'])
    assert.deepEqual(panelSections(doc.model, doc.layout, true).map((section) => [section.group, section.tables.length]), [['one', 0], ['two', 2], [null, 2]])
  })

  test('a table stays where it was when the group is gone, and unknown names are ignored', async () => {
    const layout = await save({ grouping: { 'public.a': 'gone', nobody: 'one' }, colors: { tables: { nobody: '#111111' }, groups: { gone: '#111111' } } })
    assert.deepEqual(members(layout), { one: ['public.a', 'public.b'], two: ['public.c'] })
    assert.deepEqual([layout.tables.nobody, layout.groups.gone, layout.ungrouped], [undefined, undefined, undefined])
  })

  test('colors are set and reset, and a drag keeps them', async () => {
    await save({ colors: { tables: { 'public.a': '#abcdef' }, groups: { one: '#123456', two: '#654321' } } })
    await save({ moved: { tables: { 'public.a': { x: 5, y: 5 } } } })
    let { model, layout } = await read()
    const colorOf = (name) => tableColor(model.tables.find((table) => table.name === name), model, layout)
    assert.deepEqual([colorOf('public.a'), colorOf('public.b'), colorOf('public.c'), colorOf('shop.d')], ['#abcdef', '#123456', '#654321', undefined])
    await save({ colors: { tables: { 'public.a': null }, groups: { one: null, two: null } } })
    ;({ model, layout } = await read())
    assert.deepEqual(layout.tables['public.a'], { x: 5, y: 5 })
    // Without a color in the file, the one of the schema is drawn.
    assert.deepEqual([colorOf('public.a'), groupColor('two', model, layout)], ['#111111', undefined])
  })

  test('refuses changes of another shape', () => {
    for (const change of [{ colors: { tables: { a: 'url(x)' } } }, { colors: { groups: { a: 5 } } }, { colors: [] }, { grouping: { a: 1 } }, { grouping: 'one' }]) {
      assert.throws(() => dbmlLayout.parseChange({ moved: {}, placed: {}, ...change }), status(400))
    }
  })

  test('typed colors become #rrggbb, and the palette is made of such', () => {
    assert.deepEqual(['#ABCDEF', 'abc', ' #a1b2c3 ', '#abcd', 'red', ''].map(parseHex), ['#abcdef', '#aabbcc', '#a1b2c3', undefined, undefined, undefined])
    for (const color of PALETTE) assert.equal(parseHex(safeColor(color)), color)
  })

  test('lists groups by name, tables without a group last, and finds both', async () => {
    const { model, layout } = await read()
    const list = (...args) => panelSections(...args).map((section) => [section.group, section.tables.map((table) => table.name)])
    assert.deepEqual(list(model, layout, true), [['one', ['public.a', 'public.b']], ['two', ['public.c']], [null, ['shop.d']]])
    assert.deepEqual(list(model, layout, true, ' SHOP'), [[null, ['shop.d']]])
    assert.deepEqual(list(model, layout, true, 'one'), [['one', ['public.a', 'public.b']]])
    // `public.` is not shown, so it is not searched either.
    assert.deepEqual(list(model, layout, true, 'public'), [])
    assert.deepEqual(list(viewModel(model, 'part'), layout, false), [['one', ['public.a']], [null, ['shop.d']]])
  })

  const frameOf = (names, tables, model) => geometry.groupFrame(names.map((name) => ({ ...tables[name], ...geometry.tableSize(model.tables.find((table) => table.name === name)) })))

  test('a table that changes its group moves beside it, clear of the other tables', async () => {
    const { model } = await read()
    const change = await moveTableChange(model, settled, 'public.a', 'two')
    assert.deepEqual(change.grouping, { 'public.a': 'two' })
    assert.deepEqual(Object.keys(change.moved.tables), ['public.a'])
    const after = { ...positions, ...change.moved.tables }
    const frame = frameOf(['public.a', 'public.c'], after, model)
    assert.ok(frame.width < 700 && frame.height < 500)
    assert.equal(geometry.overlaps(frame, frameOf(['public.b'], after, model)), false)
    assert.equal(geometry.overlaps(frame, frameOf(['shop.d'], after, model)), false)
  })

  test('a table taken out leaves the frame, and one already in place stays', async () => {
    const { model } = await read()
    const between = { ...settled, tables: { ...positions, 'public.a': { x: 0, y: 100 }, 'public.b': { x: 0, y: 0 }, 'public.c': { x: 0, y: 200 } } }
    const same = { ...model, tables: model.tables.map((table) => (table.name === 'public.c' ? { ...table, group: 'one' } : table)), groups: [{ name: 'one', tables: ['public.a', 'public.b', 'public.c'] }] }
    const out = await moveTableChange(same, between, 'public.a', null)
    const after = { ...between.tables, ...out.moved.tables }
    assert.equal(geometry.overlaps({ ...after['public.a'], ...geometry.tableSize(model.tables[0]) }, frameOf(['public.b', 'public.c'], after, model)), false)
    // Dragged into the frame first, and then put in the group.
    const inside = { ...settled, tables: { ...positions, 'shop.d': { x: 0, y: 100 } } }
    assert.deepEqual((await moveTableChange(model, inside, 'shop.d', 'one')).moved, {})
    assert.equal(await moveTableChange(model, settled, 'public.a', 'one'), null)
    assert.equal(await moveTableChange(model, settled, 'shop.d', null), null)
  })

  test('only the tables pointed at in the panel stay bright, and their relations are lit as for a selection', async () => {
    const { model } = await dbml.parseDbml(`${source}\nTable e { id int }`)
    assert.deepEqual(pointedTables(model, { table: 'public.b' }), [{ table: 'public.b' }])
    const group = pointedTables(model, { group: 'one' })
    assert.deepEqual(group, [{ table: 'public.a' }, { table: 'public.b' }])
    const [shown, asSelected] = [pointedHighlight(model, group), shownHighlight(model, group, null)]
    assert.deepEqual([...shown.bright], ['public.a', 'public.b'])
    assert.ok(asSelected.bright.has('shop.d'))
    assert.equal(shown.refs.size, 1)
    assert.deepEqual([shown.refs, shown.fields], [asSelected.refs, asSelected.fields])
    assert.deepEqual(pointedTables(model, { group: null }).map((item) => item.table), ['shop.d', 'public.e'])
    // Nothing is dimmed for an emptied group, or when nothing is pointed at.
    assert.deepEqual([pointedTables(model, { group: 'empty' }), pointedTables(model, { table: 'gone' }), pointedTables(model, undefined)], [null, null, null])
  })

  test('a group is shown whole beside the panel, and a small one is not blown up', () => {
    const size = { width: 1400, height: 900 }
    for (const frame of [{ x: 100, y: 50, width: 3000, height: 800 }, { x: -500, y: 0, width: 300, height: 4000 }, { x: 0, y: 0, width: 300, height: 200 }]) {
      const view = geometry.frameView(frame, size, 288, 0.1)
      const left = (frame.x - view.x) * view.zoom + size.width / 2
      const top = (frame.y - view.y) * view.zoom + size.height / 2
      assert.ok(left >= 63 && left + frame.width * view.zoom <= 1400 - 288 - 63, JSON.stringify(view))
      assert.ok(top >= 63 && top + frame.height * view.zoom <= 900 - 63, JSON.stringify(view))
      assert.ok(view.zoom <= 1)
    }
    assert.equal(geometry.frameView({ x: 0, y: 0, width: 1e6, height: 10 }, size, 0, 0.1).zoom, 0.1)
  })

  test('undo takes back the group, the position and the color together, and survives storage', async () => {
    const { model, layout } = await read()
    const move = { ...(await moveTableChange(model, settled, 'public.a', 'two')), colors: { tables: { 'public.a': '#abcdef' }, groups: { two: '#123456' } } }
    const done = history.applyChange(layout, move, model, settled)
    assert.deepEqual(done.step.before, { tables: { 'public.a': positions['public.a'] }, notes: {}, edges: {}, colors: { tables: { 'public.a': null }, groups: { two: null } }, grouping: { 'public.a': 'one' } })
    const stored = history.parseHistory(JSON.stringify(history.record(history.emptyHistory, done.step)))
    const moved = applyGroups(model, done.layout)
    const undone = history.undo(stored, moved.model)
    const back = history.applyChange(moved.layout, history.changeFor(undone.target, moved.layout), moved.model, moved.layout)
    assert.deepEqual(back.layout.tables, layout.tables)
    assert.deepEqual([back.layout.groups.one.tables.toSorted(), back.layout.groups.two], [['public.a', 'public.b'], layout.groups.two])
    assert.deepEqual(history.redo(undone.history, model).target, done.step.after)
  })

  test('a color alone is a step, and a broken stored step counts as no history', async () => {
    const { model, layout } = await read()
    const change = { moved: {}, placed: {}, colors: { groups: { two: '#123456' } } }
    const { step, layout: next } = history.applyChange(layout, change, model, settled)
    assert.deepEqual(step.after.colors, { tables: {}, groups: { two: '#123456' } })
    assert.equal(history.applyChange(next, change, model, settled).step, null)
    const broken = { past: [{ ...step, before: { ...step.before, colors: 5 } }], future: [] }
    assert.deepEqual(history.parseHistory(JSON.stringify(broken)), history.emptyHistory)
  })
})

describe('diagram views', () => {
  test('show only their tables, with the groups and relations among them', async () => {
    const { model } = await dbml.parseDbml(fixture)
    const names = (items) => items.map((item) => item.name)
    const money = viewModel(model, 'money')
    assert.deepEqual(names(money.tables), ['billing.invoices', 'billing.lines'])
    assert.deepEqual(money.groups.map((group) => [group.name, group.tables]), [['billing', ['billing.invoices', 'billing.lines']]])
    assert.deepEqual(money.refs.map((ref) => ref.to.table), ['billing.lines'])
    assert.deepEqual(money.notes, [])
    const people = viewModel(model, 'people')
    assert.deepEqual([names(people.tables), names(people.notes), people.groups.length, people.refs.length], [['public.users', 'public.Profile'], ['todo'], 0, 1])
    assert.equal(viewModel(model, null), model)
    assert.equal(viewModel(model, 'deleted since'), model)
  })

  test('tables move only in the view of all tables', async () => {
    const { model } = await dbml.parseDbml(fixture)
    assert.equal(canvas.isMainView(model, null), true)
    assert.equal(canvas.isMainView(model, 'money'), false)
    // A view that was deleted since shows everything.
    assert.equal(canvas.isMainView(model, 'deleted since'), true)
    assert.equal(canvas.tablesMove('select', true), true)
    assert.equal(canvas.tablesMove('select', false), false)
    assert.equal(canvas.tablesMove('pan', true), false)
  })
})

describe('canvas controls', () => {
  test('a held space bar pans until it is released', () => {
    assert.equal(canvas.effectiveMode('select', false), 'select')
    assert.equal(canvas.effectiveMode('select', true), 'pan')
    assert.equal(canvas.effectiveMode('pan', false), 'pan')
  })

  test('the space bar is left to whatever types or was reached by keyboard', () => {
    const element = (tagName, extra = {}) => ({ tagName, isContentEditable: false, matches: () => false, ...extra })
    assert.equal(canvas.keepsSpace(element('TEXTAREA')), true)
    assert.equal(canvas.keepsSpace(element('INPUT')), true)
    assert.equal(canvas.keepsSpace(element('SELECT')), true)
    assert.equal(canvas.keepsSpace(element('DIV', { isContentEditable: true })), true)
    assert.equal(canvas.keepsSpace(element('BUTTON', { matches: (selector) => selector === ':focus-visible' })), true)
    // A button keeps focus after a mouse click; space still means the canvas.
    assert.equal(canvas.keepsSpace(element('BUTTON')), false)
    assert.equal(canvas.keepsSpace(element('BODY')), false)
    assert.equal(canvas.keepsSpace(null), false)
  })

  const state = { mode: 'select', main: true, canUndo: true, canRedo: true, confirming: false, fullScreen: false }
  const buttons = (change) => Object.fromEntries(canvas.toolbarButtons({ ...state, ...change }).map((button) => [button.id, button]))

  test('the panel holds mode, auto layout, undo, redo and full screen in that order', () => {
    assert.deepEqual(canvas.toolbarButtons(state).map((button) => button.id), ['mode', 'auto', 'undo', 'redo', 'screen'])
    assert.match(buttons({}).mode.tooltip, /selection mode/i)
    assert.match(buttons({ mode: 'pan' }).mode.tooltip, /pan mode/i)
    assert.equal(buttons({}).screen.tooltip, 'Expand to full screen')
    assert.equal(buttons({ fullScreen: true }).screen.tooltip, 'Exit full screen')
  })

  test('auto layout asks for confirmation in its own tooltip', () => {
    assert.equal(buttons({ confirming: true }).auto.tooltip, 'Click again to confirm')
    assert.notEqual(buttons({}).auto.tooltip, 'Click again to confirm')
  })

  test('nothing to undo, or a view, switches the buttons off and says why', () => {
    const empty = buttons({ canUndo: false, canRedo: false })
    assert.deepEqual([empty.undo.disabled, empty.redo.disabled, empty.auto.disabled, empty.mode.disabled], [true, true, false, false])
    const view = buttons({ main: false, confirming: true })
    assert.deepEqual([view.auto.disabled, view.undo.disabled, view.redo.disabled, view.mode.disabled, view.screen.disabled], [true, true, true, false, false])
    for (const id of ['auto', 'undo', 'redo']) assert.match(view[id].tooltip, /All tables/)
  })

  test('no tooltip is left in another language', () => {
    for (const change of [{}, { mode: 'pan' }, { main: false }, { confirming: true }, { fullScreen: true }]) {
      for (const button of Object.values(buttons(change))) assert.doesNotMatch(button.tooltip, /[\u0400-\u04FF]/)
    }
  })
})

describe('layout history', () => {
  const model = {
    tables: [{ name: 'public.a' }, { name: 'public.b' }],
    notes: [{ name: 'todo' }],
  }
  const ab = 'public.a::id|public.b::a'
  const bends = { auto: true, waypoints: [{ x: 1, y: 2 }] }
  const layout = () => ({
    version: 1,
    tables: { 'public.a': { x: 0, y: 0, color: '#111111' }, 'public.b': { x: 400, y: 0 } },
    groups: {},
    edges: { [ab]: { ...bends, color: '#222222' } },
    notes: { todo: { x: 5, y: 5 } },
  })
  const current = { tables: { 'public.a': { x: 0, y: 0 }, 'public.b': { x: 400, y: 0 } }, notes: { todo: { x: 5, y: 5 } } }
  const drag = { moved: { tables: { 'public.a': { x: 100, y: 50 } }, notes: {} }, placed: { tables: { 'public.b': { x: 400, y: 0 } }, notes: { todo: { x: 5, y: 5 } } } }

  test('a drag is one step holding only what changed, bends included', () => {
    const result = history.applyChange(layout(), drag, model, current)
    assert.deepEqual(result.layout.tables['public.a'], { x: 100, y: 50, color: '#111111' })
    assert.deepEqual(result.layout.edges, { [ab]: { color: '#222222' } })
    assert.deepEqual(result.step, {
      before: { tables: { 'public.a': { x: 0, y: 0 } }, notes: {}, edges: { [ab]: bends } },
      after: { tables: { 'public.a': { x: 100, y: 50 } }, notes: {}, edges: { [ab]: null } },
    })
    const still = history.applyChange(layout(), { moved: { tables: { 'public.a': { x: 0, y: 0 } } }, placed: {} }, model, current)
    assert.equal(still.step, null)
  })

  test('undo brings back positions and bends, redo puts them forward again', () => {
    const changed = history.applyChange(layout(), drag, model, current)
    let steps = history.record(history.emptyHistory, changed.step)
    const undone = history.undo(steps, model)
    const back = history.applyChange(changed.layout, history.changeFor(undone.target, changed.layout), model, changed.layout)
    assert.deepEqual(back.layout.tables, layout().tables)
    assert.deepEqual(back.layout.edges, layout().edges)
    assert.equal(history.undo(undone.history, model), null)
    const redone = history.redo(undone.history, model)
    assert.deepEqual(redone.target, changed.step.after)
    assert.equal(redone.history.past.length, 1)
    assert.equal(history.redo(redone.history, model), null)
  })

  const step = (name, x) => ({ before: { tables: { [name]: { x: 0, y: 0 } }, notes: {}, edges: {} }, after: { tables: { [name]: { x, y: 0 } }, notes: {}, edges: {} } })

  test('a new change after undo forgets what could be redone, and the length is limited', () => {
    let steps = history.record(history.emptyHistory, step('public.a', 1))
    steps = history.undo(steps, model).history
    steps = history.record(steps, step('public.a', 2))
    assert.equal(history.redo(steps, model), null)
    assert.equal(history.record(steps, null), steps)
    for (let x = 0; x < history.HISTORY_LIMIT + 5; x++) steps = history.record(steps, step('public.a', x))
    assert.equal(steps.past.length, history.HISTORY_LIMIT)
    assert.equal(steps.past.at(-1).after.tables['public.a'].x, history.HISTORY_LIMIT + 4)
  })

  test('tables that are gone are skipped, and so is a step with nothing left', () => {
    let steps = history.record(history.emptyHistory, step('public.a', 1))
    const mixed = step('public.b', 2)
    mixed.before.tables['public.gone'] = { x: 9, y: 9 }
    mixed.before.notes.gone = { x: 9, y: 9 }
    mixed.before.edges['public.gone::id|public.a::id'] = null
    steps = history.record(steps, mixed)
    steps = history.record(steps, step('public.gone', 3))
    const undone = history.undo(steps, model)
    assert.deepEqual(undone.target, { tables: { 'public.b': { x: 0, y: 0 } }, notes: {}, edges: {} })
    assert.equal(undone.history.past.length, 1)
    assert.equal(history.undo(history.record(history.emptyHistory, step('public.gone', 3)), model), null)
  })

  test('what is stored is read back, and anything else is an empty history', () => {
    const steps = history.record(history.emptyHistory, history.applyChange(layout(), drag, model, current).step)
    assert.deepEqual(history.parseHistory(JSON.stringify(steps)), steps)
    for (const text of [null, '', 'nope', '7', '{"past":1}', '{"past":[{"before":{}}],"future":[null]}']) {
      assert.deepEqual(history.parseHistory(text), history.emptyHistory, String(text))
    }
  })

  test('auto layout moves everything and drops every bend and side, but not colors', () => {
    const before = { ...layout(), edges: { [ab]: { ...bends, color: '#222222' }, 'public.b::id|public.a::id': { color: '#333333' }, 'dep:public.a|public.b': { dx: 3 } } }
    const positions = { tables: { 'public.a': { x: 7, y: 8 }, 'public.b': { x: 9, y: 10 } }, notes: { todo: { x: 1, y: 1 } } }
    const change = history.autoLayoutChange(before, positions)
    assert.deepEqual(change, { moved: positions, placed: {}, edges: { [ab]: null } })
    const after = history.applyChange(before, change, model, current)
    assert.deepEqual(after.layout.tables, { 'public.a': { x: 7, y: 8, color: '#111111' }, 'public.b': { x: 9, y: 10 } })
    assert.deepEqual(after.layout.edges, { [ab]: { color: '#222222' }, 'public.b::id|public.a::id': { color: '#333333' }, 'dep:public.a|public.b': { dx: 3 } })
    assert.deepEqual(after.step.before.edges, { [ab]: bends })
  })
})

describe('note keywords', () => {
  test('a note gives up its @tsType and keeps the rest of its text', () => {
    assert.deepEqual(parseNote('Items are delivered @tsType: Paid. Hello'), { note: 'Items are delivered. Hello', tsType: 'Paid' })
    assert.deepEqual(parseNote('@tsType: Paid. Hello'), { note: 'Hello', tsType: 'Paid' })
    assert.deepEqual(parseNote('Hello @tsType:Paid.'), { note: 'Hello.', tsType: 'Paid' })
    assert.deepEqual(parseNote('@tsType: Paid'), { tsType: 'Paid' })
    assert.deepEqual(parseNote('Raw body.\n@tsType: Prisma.JsonValue\nKept as sent.'), { note: 'Raw body.\nKept as sent.', tsType: 'Prisma.JsonValue' })
  })

  test('a whole type is taken, not only its first word', () => {
    for (const type of ['string[]', 'Item[][]', "'a' | 'b'", 'Foo & Bar', 'Record<string, number>', 'Map<string, Array<Item>>', 'Money | null']) {
      assert.deepEqual(parseNote(`x @tsType: ${type}. y`), { note: 'x. y', tsType: type }, type)
    }
  })

  test('what is not a known keyword with a value stays in the text', () => {
    for (const note of ['mail me@example.com', '@todo: later', '@tsType: { a: 1 }', '@tsType:', 'Deep @tsType: Box<Box<Box<Item>>>']) {
      assert.deepEqual(parseNote(note), { note }, note)
    }
    assert.deepEqual(parseNote(undefined), {})
  })
})

describe('hints', () => {
  test('shrinks with the canvas, and does not grow past its own size', () => {
    assert.equal(hints.hintScale(0.3), 0.3)
    assert.equal(hints.hintScale(1), 1)
    assert.equal(hints.hintScale(2), 1)
  })

  const field = { name: 'state', type: 'billing.status', pk: false, fk: false, unique: false, notNull: true }
  const enums = [{ name: 'billing.status', note: 'Life cycle', values: [{ name: 'active', note: 'Paid' }, { name: 'closed' }] }]

  test('a field with only a name and a type has none, primary keys included', () => {
    assert.equal(hints.fieldHint({ ...field, pk: true, unique: true, fk: true }, enums), null)
  })

  test('a field shows its note, enum values, default and increment in sections', () => {
    const hint = hints.fieldHint({ ...field, note: 'Where it is', enumName: 'billing.status', default: "'active'" }, enums)
    assert.equal(hint.title, 'state')
    assert.equal(hint.type, 'billing.status')
    assert.deepEqual(hint.sections, [
      { title: 'Note', text: 'Where it is' },
      { title: 'Default', items: [{ code: "'active'" }] },
      { title: 'Enum', subject: 'billing.status', text: 'Life cycle', items: [{ code: 'active', note: 'Paid' }, { code: 'closed' }] },
    ])
    assert.deepEqual(hints.fieldHint({ ...field, increment: true }, enums).sections, [{ title: 'Default', items: [{ code: 'auto increment' }] }])
  })

  test('a table without note, indexes, checks and alias has none', () => {
    assert.equal(hints.tableHint({ name: 'public.a', indexes: [], checks: [] }), null)
  })

  test('a table lists its note, indexes and check constraints', () => {
    const hint = hints.tableHint({
      name: 'billing.invoices',
      note: 'Invoices',
      indexes: [{ columns: ['tenant', 'number'], pk: true }, { columns: ['owner'], unique: true, type: 'btree', name: 'by_owner', note: 'One open invoice' }],
      checks: [{ expression: 'number > 0', name: 'positive_number' }],
    })
    assert.equal(hint.title, 'billing.invoices')
    assert.deepEqual(hint.sections, [
      { title: 'Note', text: 'Invoices' },
      { title: 'Indexes', items: [{ code: '(tenant, number)', detail: 'pk' }, { code: 'owner', detail: 'unique btree by_owner', note: 'One open invoice' }] },
      { title: 'Check Constraints', items: [{ code: 'number > 0', detail: 'positive_number' }] },
    ])
    const aliased = hints.tableHint({ name: 'public.users', alias: 'U', indexes: [], checks: [] })
    assert.deepEqual([aliased.title, aliased.alias, aliased.sections], ['users', 'U', []])
  })

  test('a table lists its foreign keys under the indexes, its own fields first', () => {
    const end = (table, fields, relation) => ({ table, fields, relation })
    const refs = [
      { from: end('public.inventory', ['character_id', 'item_id'], '1'), to: end('public.equipment', ['character_id', 'item_id'], '*'), onDelete: 'cascade' },
      { from: end('auth.sessions', ['id'], '0..1'), to: end('public.equipment', ['session_id'], '*'), onDelete: 'set null', onUpdate: 'cascade' },
      // One that points at the table, and a many-to-many: neither is a key of this table.
      { from: end('public.equipment', ['slot'], '1'), to: end('public.other', ['slot'], '*') },
      { from: end('public.tags', ['id'], '*'), to: end('public.equipment', ['id'], '*') },
    ]
    const table = { name: 'public.equipment', indexes: [{ columns: ['a', 'b'], pk: true }], checks: [{ expression: 'a > 0' }] }
    const hint = hints.tableHint(table, refs)
    assert.deepEqual(hint.sections.map((section) => section.title), ['Indexes', 'Foreign Keys', 'Check Constraints'])
    assert.deepEqual(hint.sections[1].items, [
      { code: '(character_id, item_id)', target: 'inventory.(character_id, item_id)', detail: 'on delete: cascade' },
      { code: 'session_id', target: 'auth.sessions.id', detail: 'on delete: set null, on update: cascade' },
    ])
    // A key is reason enough for a hint.
    assert.equal(hints.tableHint({ name: 'public.equipment', indexes: [], checks: [] }, refs).sections.length, 1)
  })

  test('a type named in a note gets a section of its own', () => {
    const typed = (...items) => ({ title: 'TS type', items })
    assert.deepEqual(hints.fieldHint({ ...field, note: '@tsType: Money' }, enums).sections, [typed({ code: 'Money' })])
    const values = [{ name: 'billing.status', values: [{ name: 'paid', note: 'Items are delivered @tsType: Paid. Hello' }] }]
    const listed = hints.fieldHint({ ...field, default: "'paid'", enumName: 'billing.status' }, values)
    assert.deepEqual(listed.sections.map((section) => section.title), ['Default', 'Enum', 'TS type'])
    assert.deepEqual(listed.sections[1].items, [{ code: 'paid', note: 'Items are delivered. Hello' }])
    // What a type was written on is named, when that is not the field itself.
    assert.deepEqual(listed.sections[2], typed({ code: 'Paid', of: 'paid' }))
    const table = hints.tableHint({ name: 'public.a', note: 'Rows @tsType: Row', indexes: [{ columns: ['a'], note: '@tsType: Key' }], checks: [] })
    assert.deepEqual(table.sections.map((section) => section.title), ['Note', 'Indexes', 'TS type'])
    assert.deepEqual(table.sections[2], typed({ code: 'Row' }, { code: 'Key', of: 'a' }))
  })

  const run = (steps) => {
    mock.timers.enable({ apis: ['setTimeout'] })
    const seen = []
    const timer = hints.createHintTimer((target) => seen.push(target?.key ?? null), { open: 100, close: 200 })
    try {
      steps(timer, (ms) => mock.timers.tick(ms))
    } finally {
      mock.timers.reset()
    }
    return seen
  }

  test('a hint opens after a pause and closes after the pointer has left', () => {
    assert.deepEqual(run((timer, wait) => {
      timer.over({ key: 'a' })
      wait(99)
      timer.over({ key: 'a' })
      wait(1)
      timer.over(null)
      wait(200)
    }), ['a', null])
  })

  test('a hint stays while the pointer moves onto it', () => {
    assert.deepEqual(run((timer, wait) => {
      timer.over({ key: 'a' })
      wait(100)
      timer.over(null)
      wait(150)
      timer.enter()
      wait(1000)
      timer.leave()
      wait(200)
    }), ['a', null])
  })

  test('crossing another row on the way does not switch the hint', () => {
    assert.deepEqual(run((timer, wait) => {
      timer.over({ key: 'a' })
      wait(100)
      timer.over({ key: 'b' })
      wait(50)
      timer.over(null)
      wait(50)
      timer.enter()
      wait(1000)
    }), ['a'])
  })

  test('closing is immediate and drops what was about to open', () => {
    assert.deepEqual(run((timer, wait) => {
      timer.over({ key: 'a' })
      wait(100)
      timer.over({ key: 'b' })
      timer.close()
      wait(1000)
    }), ['a', null])
  })
})

describe('changing schema files', () => {
  const table = 'Table a {\r\n  id int [pk]\r\n}\r\n'
  const generated = '// @generated by prisma-dbml-generator\nTable a {\n  id int [pk]\n}\n'
  const disk = (file) => fs.readFile(path.join(space, file), 'utf8')
  const exists = (file) => fs.stat(path.join(space, file)).then(() => true, () => false)
  const write = async (file, source) => dbmlFiles.writeDbmlDocument(file, { source, baseVersion: (await dbmlFiles.readDbmlDocument(file)).version })

  test('writes the text as sent, without the marker that would lock the file', async () => {
    await put('Edit/a.dbml', table)
    const sent = `// @generated @@generated\r\n${table}Note n {\r\n  '@generated'\r\n}\r\n`
    const result = await write('Edit/a.dbml', sent)
    assert.equal(await disk('Edit/a.dbml'), sent.replaceAll(/@+generated/g, 'generated'))
    assert.equal(result.source, await disk('Edit/a.dbml'))
    assert.equal(result.generated, false)
    assert.equal(result.model.notes[0].content.trim(), 'generated')
  })

  test('saves text that does not parse, and reports why', async () => {
    await put('Edit/b.dbml', table)
    const result = await write('Edit/b.dbml', 'Table a {')
    assert.equal(await disk('Edit/b.dbml'), 'Table a {')
    assert.equal(result.model, null)
    assert.ok(result.errors.length)
  })

  test('refuses to overwrite a change made on disk, and unknown or bad requests', async () => {
    await put('Edit/c.dbml', table)
    const { version } = await dbmlFiles.readDbmlDocument('Edit/c.dbml')
    await put('Edit/c.dbml', `${table}// changed outside\n`)
    await assert.rejects(dbmlFiles.writeDbmlDocument('Edit/c.dbml', { source: 'x', baseVersion: version }), status(409))
    await assert.rejects(dbmlFiles.writeDbmlDocument('Edit/c.dbml', { source: 5, baseVersion: version }), status(400))
    await assert.rejects(dbmlFiles.writeDbmlDocument('Edit/none.dbml', { source: 'x', baseVersion: version }), status(404))
    assert.match(await disk('Edit/c.dbml'), /changed outside/)
  })

  test('leaves a generated file alone: no write, move or delete', async () => {
    await put('Edit/g.dbml', generated)
    await assert.rejects(write('Edit/g.dbml', table), status(403))
    await assert.rejects(dbmlFiles.moveDbml('Edit/g.dbml', 'Edit/h.dbml'), status(403))
    await assert.rejects(dbmlFiles.deleteDbml('Edit/g.dbml'), status(403))
    assert.equal(await disk('Edit/g.dbml'), generated)
  })

  test('deleting a page section cannot reach a schema file', async () => {
    await put('Sec/_Index.md', '---\ntitle: Sec\n---\n# Sec\n')
    await put('Sec/g.dbml', generated)
    await pages.upsertSection('Sec', 'notes.md', 'Notes', 'text')
    await pages.deleteSection('Sec', 'g.dbml')
    await pages.deleteSection('Sec', 'notes.md')
    assert.equal(await disk('Sec/g.dbml'), generated)
    assert.deepEqual((await fs.readdir(path.join(space, 'Sec'))).sort(), ['_Index.md', 'g.dbml'])
  })

  test('moves and deletes the layout file with its schema', async () => {
    await put('Move/a.dbml', table)
    await put('Move/a.dbml.wikindie.json', '{}')
    await put('Move/Page.md', '# Page\n')
    assert.equal(await dbmlFiles.moveDbml('Move/a.dbml', 'Move/Page/b.dbml'), 'Move/Page/b.dbml')
    assert.deepEqual([await exists('Move/a.dbml'), await exists('Move/a.dbml.wikindie.json')], [false, false])
    assert.equal(await disk('Move/Page/b.dbml.wikindie.json'), '{}')
    assert.equal(await exists('Move/Page/_Index.md'), true)
    await dbmlFiles.deleteDbml('Move/Page/b.dbml')
    assert.deepEqual([await exists('Move/Page/b.dbml'), await exists('Move/Page/b.dbml.wikindie.json')], [false, false])
  })

  test('does not move onto a taken name or into a missing page', async () => {
    await put('Taken/a.dbml', table)
    await put('Taken/b.dbml', 'Table b { id int }\n')
    await put('Taken/c.dbml.wikindie.json', '{}')
    await assert.rejects(dbmlFiles.moveDbml('Taken/a.dbml', 'Taken/b.dbml'), status(409))
    await assert.rejects(dbmlFiles.moveDbml('Taken/a.dbml', 'Taken/c.dbml'), status(409))
    await assert.rejects(dbmlFiles.moveDbml('Taken/a.dbml', 'Nowhere/a.dbml'), status(404))
    await assert.rejects(dbmlFiles.moveDbml('Taken/a.dbml', 'Taken/a.md'), status(400))
    await assert.rejects(dbmlFiles.moveDbml('Taken/a.dbml', '../a.dbml'), status(400))
    assert.equal(await disk('Taken/a.dbml'), table)
    // Only the case of the name changes: still the same file on macOS.
    await dbmlFiles.moveDbml('Taken/a.dbml', 'Taken/A.dbml')
    assert.ok((await fs.readdir(path.join(space, 'Taken'))).includes('A.dbml'))
  })
})

describe('the source editor', () => {
  const pause = (ms = 30) => new Promise((resolve) => setTimeout(resolve, ms))

  // A server holding one file, with the version checks of the real one.
  function fileServer(source) {
    const file = { source, version: 1, generated: false, saves: [], gate: undefined }
    const doc = () => ({ source: file.source, version: String(file.version), generated: file.generated })
    return {
      file,
      doc,
      load: async () => doc(),
      change(next, generated = false) {
        Object.assign(file, { source: next, version: file.version + 1, generated })
        return doc()
      },
      async save(next, baseVersion) {
        file.saves.push(next)
        await file.gate
        if (file.generated) throw Object.assign(new Error('Generated files cannot be changed'), { status: 403 })
        if (baseVersion !== String(file.version)) throw Object.assign(new Error('The file changed on disk'), { status: 409 })
        Object.assign(file, { source: next.replace(/@+(?=generated)/g, ''), version: file.version + 1 })
        return doc()
      },
    }
  }

  function open(source) {
    const server = fileServer(source)
    const saved = []
    const draft = createDraft({ doc: server.doc(), save: server.save, load: server.load, onSaved: (doc) => saved.push(doc), delay: 5 })
    return { server, draft, saved, state: () => draft.getState() }
  }

  test('saves after a pause, keeping CRLF line endings', async () => {
    const { server, draft, saved, state } = open('a\r\nb\r\n')
    assert.equal(state().text, 'a\nb\n')
    draft.change('a\nbc\n', 4)
    draft.change('a\nbcd\n', 5)
    assert.equal(state().dirty, true)
    await pause()
    assert.deepEqual(server.file.saves, ['a\r\nbcd\r\n'])
    assert.equal(state().dirty, false)
    assert.equal(saved.length, 1)
  })

  test('takes the @ out of the marker as soon as it is typed or pasted, keeping the cursor', () => {
    const { draft, state } = open('// \nTable a {}\n')
    assert.equal(draft.change('// @generated\nTable a {}\n', 13), 12)
    assert.equal(state().text, '// generated\nTable a {}\n')
    assert.equal(draft.change('@@generated x @generated\n', 11), 9)
    assert.equal(state().text, 'generated x generated\n')
    // Text typed before the marker does not move.
    assert.equal(draft.change('ab @generated', 2), 2)
  })

  test('adopts changes from disk while there is nothing unsaved', () => {
    const { server, draft, state } = open('one')
    draft.receive(server.doc())
    draft.receive(server.change('two'))
    assert.deepEqual([state().text, state().dirty, state().conflict], ['two', false, false])
  })

  test('asks before overwriting a change made on disk', async () => {
    const { server, draft, state } = open('one')
    draft.change('mine', 4)
    draft.receive(server.change('theirs'))
    await pause()
    assert.deepEqual(server.file.saves, [])
    assert.equal(state().conflict, true)
    await draft.overwrite()
    assert.equal(server.file.source, 'mine')
    assert.deepEqual([state().conflict, state().dirty], [false, false])
  })

  test('a refused save leads to the same choice, and loading drops the draft', async () => {
    const { server, draft, state } = open('one')
    server.change('theirs')
    draft.change('mine', 4)
    await pause()
    assert.equal(state().conflict, true)
    await draft.reload()
    assert.deepEqual([state().text, state().conflict, state().dirty], ['theirs', false, false])
    assert.equal(server.file.source, 'theirs')
  })

  test('locks when the file becomes generated, without offering to overwrite', async () => {
    const { server, draft, state } = open('one')
    draft.change('mine', 4)
    draft.receive(server.change('// @generated\n', true))
    await draft.overwrite()
    await pause()
    assert.deepEqual(server.file.saves, [])
    assert.deepEqual([state().generated, state().conflict, state().text], [true, false, 'mine'])
    draft.change('more', 4)
    assert.equal(state().text, 'mine')
    await draft.reload()
    assert.deepEqual([state().text, state().dirty], ['// @generated\n', false])
  })

  test('keeps typing done while a save is under way, and saves it next', async () => {
    const { server, draft, state } = open('one')
    let release
    server.file.gate = new Promise((resolve) => (release = resolve))
    draft.change('two', 3)
    await pause()
    draft.change('three', 5)
    // The watcher reports our own write before the request returns.
    draft.receive({ source: 'two', version: '2', generated: false })
    server.file.gate = undefined
    release()
    await pause()
    assert.deepEqual(server.file.saves, ['two', 'three'])
    assert.deepEqual([state().text, state().dirty, state().conflict], ['three', false, false])
  })

  test('a refusal that is not about @generated is reported, not retried for ever', async () => {
    const server = fileServer('one')
    let attempts = 0
    const save = async () => {
      // The last branch only keeps a looping editor from hanging the run.
      if (++attempts > 3) return new Promise(() => {})
      throw Object.assign(new Error('Insufficient permissions'), { status: 403 })
    }
    const draft = createDraft({ doc: server.doc(), save, load: server.load, onSaved() {}, delay: 5 })
    draft.change('two', 3)
    await pause()
    assert.equal(attempts, 1)
    assert.deepEqual([draft.getState().error, draft.getState().saving, draft.getState().dirty], ['Insufficient permissions', false, true])
  })

  test('a save refused because the file became generated locks the editor', async () => {
    const { server, draft, state } = open('one')
    draft.change('mine', 4)
    server.change('// @generated\n', true)
    await draft.flush()
    assert.deepEqual([state().generated, state().error, state().text], [true, '', 'mine'])
  })

  test('a failed reload after a refusal does not stop later saves', async () => {
    const server = fileServer('one')
    let attempts = 0
    const save = async (text, version) => {
      if (++attempts === 1) throw Object.assign(new Error('Refused'), { status: 403 })
      return server.save(text, version)
    }
    const draft = createDraft({ doc: server.doc(), save, load: async () => Promise.reject(new Error('offline')), onSaved() {}, delay: 5 })
    draft.change('two', 3)
    await draft.flush().catch(() => {})
    draft.change('three', 5)
    await draft.flush().catch(() => {})
    assert.equal(server.file.source, 'three')
  })

  test('flush saves at once, and a failed save is reported and retried on the next edit', async () => {
    const { server, draft, state } = open('one')
    draft.change('two', 3)
    await draft.flush()
    assert.deepEqual(server.file.saves, ['two'])
    const failing = createDraft({ doc: server.doc(), save: async () => Promise.reject(new Error('offline')), load: server.load, onSaved() {}, delay: 5 })
    failing.change('x', 1)
    await pause()
    assert.deepEqual([failing.getState().error, failing.getState().dirty], ['offline', true])
    assert.equal(state().error, '')
  })
})

describe('large schemas', () => {
  test('are parsed without blocking the server', async () => {
    const fields = Array.from({ length: 12 }, (_, i) => `  field_${i} varchar [not null, note: 'n']\n`).join('')
    const source = Array.from({ length: 400 }, (_, i) => `Table t${i} {\n  id int [pk]\n${fields}${i ? `  parent int [ref: > t${i - 1}.id]\n` : ''}}\n`).join('')
    await put('Big/big.dbml', source)

    let last = performance.now()
    let longest = 0
    const beat = setInterval(() => {
      longest = Math.max(longest, performance.now() - last)
      last = performance.now()
    }, 5)
    let document
    try {
      document = await dbmlFiles.readDbmlDocument('Big/big.dbml')
      await new Promise((resolve) => setTimeout(resolve, 20))
    } finally {
      clearInterval(beat)
    }

    assert.equal(document.model.tables.length, 400)
    assert.ok(longest < 150, `the event loop was blocked for ${Math.round(longest)} ms`)
  })
})

describe('reading a layout file', () => {
  const read = async (text) => {
    await put('Layout/a.dbml', 'Table a { id int }\n')
    if (text === null) await fs.rm(path.join(space, 'Layout/a.dbml.wikindie.json'), { force: true })
    else await put('Layout/a.dbml.wikindie.json', text)
    return dbmlFiles.readDbmlDocument('Layout/a.dbml')
  }

  test('keeps positions, colors and bends', async () => {
    const edge = 'public.a::id|public.b::id'
    const { layout, layoutError } = await read(JSON.stringify({
      version: 1,
      edgeRouting: 2,
      tables: { 'public.a': { x: 10.6, y: -4, color: '#8b5cf6' }, broken: { x: 'left' } },
      groups: { billing: { color: '#D0E8FF', collapsed: true } },
      edges: { [edge]: { auto: true, waypoints: [{ x: 1, y: 2 }] } },
      notes: { todo: { x: 40, y: 41 } },
    }))
    assert.equal(layoutError, undefined)
    assert.deepEqual(layout.tables, { 'public.a': { x: 11, y: -4, color: '#8b5cf6' } })
    assert.deepEqual(layout.groups, { billing: { color: '#D0E8FF', collapsed: true } })
    assert.deepEqual(layout.edges[edge], { auto: true, waypoints: [{ x: 1, y: 2 }] })
    assert.deepEqual(layout.notes, { todo: { x: 40, y: 41 } })
  })

  test('is empty without a file, and reports one it cannot use', async () => {
    const missing = await read(null)
    assert.deepEqual(missing.layout.tables, {})
    assert.equal(missing.layoutError, undefined)
    assert.match((await read('{ "tables": ')).layoutError, /not valid JSON/)
    assert.match((await read('{\n<<<<<<< HEAD\n}\n=======\n{}\n>>>>>>> other\n')).layoutError, /merge conflict/)
    assert.deepEqual((await read('[]')).layout.tables, {})
    assert.match((await read('[]')).layoutError, /no layout object/)
  })
})

describe('diagram layout', () => {
  let model
  before(async () => {
    model = (await dbml.parseDbml(fixture)).model
  })

  const rects = (positions) => [
    ...model.tables.map((table) => ({ name: table.name, group: table.group, ...positions.tables[table.name], ...geometry.tableSize(table) })),
    ...model.notes.map((note) => ({ name: note.name, ...positions.notes[note.name], ...geometry.NOTE_SIZE })),
  ]
  const overlaps = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
  function assertClear(positions) {
    const all = rects(positions)
    for (const [index, a] of all.entries()) {
      assert.ok(Number.isInteger(a.x) && Number.isInteger(a.y), `${a.name} has no position`)
      for (const b of all.slice(index + 1)) assert.ok(!overlaps(a, b), `${a.name} overlaps ${b.name}`)
    }
    for (const group of model.groups) {
      const frame = geometry.groupFrame(all.filter((rect) => rect.group === group.name))
      for (const rect of all.filter((item) => item.group !== group.name)) assert.ok(!overlaps(rect, frame), `${rect.name} is inside ${group.name}`)
    }
  }

  test('table sizes stay the ones saved layouts assume', () => {
    assert.deepEqual(geometry.tableSize(model.tables[0]), { width: 240, height: 120 })
    assert.equal(geometry.rowCenter(0), 45)
    assert.equal(geometry.rowCenter(2), 85)
  })

  test('composite keys are listed under the fields and add to the height', () => {
    const table = { fields: [{}, {}], indexes: [{ columns: ['a', 'b'], pk: true }, { columns: ['a'] }, { columns: ['b', '`lower(c)`'], unique: true }] }
    assert.deepEqual(geometry.compositeKeys(table), ['(a, b)', '(b, `lower(c)`)'])
    assert.equal(geometry.tableSize(table).height, geometry.tableSize({ fields: table.fields, indexes: [] }).height + 2 * geometry.ROW_HEIGHT)
    // Rows stay where they were, so lines still meet their fields.
    assert.equal(geometry.rowCenter(0), 45)
  })

  test('an empty layout places everything without overlaps, referenced tables first', async () => {
    const positions = await arrangement.arrange(model, {}, {})
    assertClear(positions)
    assert.ok(positions.tables['public.users'].x < positions.tables['billing.invoices'].x)
    assert.ok(positions.tables['billing.invoices'].x < positions.tables['billing.lines'].x)
    // Room for a line and its markers, inside a group too.
    assert.ok(positions.tables['billing.lines'].x - positions.tables['billing.invoices'].x - geometry.TABLE_WIDTH >= 80)
    assert.deepEqual(await arrangement.arrange(model, {}, {}), positions)
  })

  test('saved tables never move, and new ones go to free space by their group', async () => {
    const saved = { 'public.users': { x: 0, y: 0 }, 'billing.invoices': { x: 600, y: 0 }, 'public.gone': { x: 5, y: 5 } }
    const positions = await arrangement.arrange(model, saved, { todo: { x: -400, y: -300 } })
    assertClear(positions)
    assert.deepEqual(positions.tables['public.users'], saved['public.users'])
    assert.deepEqual(positions.tables['billing.invoices'], saved['billing.invoices'])
    assert.deepEqual(positions.notes.todo, { x: -400, y: -300 })
    assert.equal(positions.tables['public.gone'], undefined)
    const near = (a, b) => Math.hypot(a.x - b.x, a.y - b.y)
    assert.ok(near(positions.tables['billing.lines'], saved['billing.invoices']) <= 400)
    assert.ok(near(positions.tables['public.Profile'], saved['public.users']) <= 400)
  })

  test('a table color comes from the layout, then headercolor, then the group', async () => {
    const colors = await import('../packages/frontend/src/components/dbml/colors.ts')
    const [users, , invoices] = model.tables
    const layout = { tables: {}, groups: {} }
    assert.equal(colors.tableColor(users, model, layout), '#3498DB')
    assert.equal(colors.tableColor(users, model, { ...layout, tables: { 'public.users': { color: '#000000' } } }), '#000000')
    assert.equal(colors.tableColor(invoices, model, layout), '#D0E8FF')
    assert.equal(colors.tableColor(invoices, model, { ...layout, groups: { billing: { color: '#111111' } } }), '#111111')
    assert.equal(colors.tableColor(model.tables[1], model, layout), undefined)
    assert.equal(colors.safeColor('url(https://example.com/x.svg#a)'), undefined)
    assert.equal(colors.textOn('#ffffff'), '#1a1c22')
    assert.equal(colors.textOn('#1d4ed8'), '#ffffff')
  })
})

// The routes are thin, so one server serves every HTTP check.
let server
let origin
let token

async function freePort() {
  const probe = net.createServer()
  await new Promise((resolve) => probe.listen(0, resolve))
  const { port } = probe.address()
  await new Promise((resolve) => probe.close(resolve))
  return port
}

async function call(method, url, body, auth = token) {
  const response = await fetch(`${origin}${url}`, {
    method,
    headers: {
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      ...(auth ? { authorization: `Bearer ${auth}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  return { status: response.status, body: await response.json().catch(() => null) }
}

describe('HTTP API', () => {
  before(async () => {
    const port = await freePort()
    origin = `http://127.0.0.1:${port}`
    const env = { ...process.env, PORT: String(port), SPACE_DIR: space, NODE_ENV: 'development' }
    delete env.WIKINDIE_USER
    server = spawn(process.execPath, ['--import', 'tsx', 'packages/backend/src/index.ts'], { cwd: root, env, stdio: ['ignore', 'pipe', 'inherit'] })
    await new Promise((resolve, reject) => {
      server.once('exit', (code) => reject(new Error(`server exited with ${code}`)))
      server.stdout.on('data', (chunk) => {
        if (String(chunk).includes('listening')) resolve()
      })
    })
    const login = await call('POST', '/api/auth/login', { username: 'dev', password: 'dev' }, null)
    token = login.body.token
    await put('Api/schema.dbml', fixture)
  })

  after(() => server?.kill())

  test('GET returns the document to a signed in user only', async () => {
    const result = await call('GET', '/api/dbml/Api/schema.dbml')
    assert.equal(result.status, 200)
    assert.equal(result.body.source, fixture)
    assert.equal(result.body.model.tables.length, 4)
    assert.equal((await call('GET', '/api/dbml/Api/schema.dbml', undefined, null)).status, 401)
  })

  test('PUT saves positions for editors, without telling clients the tree changed', async () => {
    const events = []
    const socket = new WebSocket(`${origin.replace('http', 'ws')}/ws?token=${token}`)
    socket.addEventListener('message', (message) => events.push(JSON.parse(message.data)))
    await new Promise((resolve) => socket.addEventListener('open', resolve))
    // Let the watcher settle after the schema was added.
    await new Promise((resolve) => setTimeout(resolve, 1500))
    events.length = 0

    const change = { moved: { tables: { 'public.users': { x: 10, y: 20 } } }, placed: {} }
    const result = await call('PUT', '/api/dbml-layout/Api/schema.dbml', change)
    assert.equal(result.status, 200)
    assert.deepEqual(result.body.layout.tables['public.users'], { x: 10, y: 20 })
    await new Promise((resolve) => setTimeout(resolve, 1500))
    socket.close()
    assert.ok(events.some((event) => event.type === 'file:changed' && event.path === 'Api/schema.dbml.wikindie.json'))
    assert.ok(!events.some((event) => event.type === 'tree:changed'), JSON.stringify(events))
  })

  test('PUT refuses readonly users and guests', async () => {
    const change = { moved: { tables: { 'public.users': { x: 1, y: 1 } } }, placed: {} }
    assert.equal((await call('PUT', '/api/dbml-layout/Api/schema.dbml', change, null)).status, 401)
    await call('POST', '/api/admin/users', { username: 'viewer', password: 'viewer-pass-1', role: 'readonly' })
    const viewer = (await call('POST', '/api/auth/login', { username: 'viewer', password: 'viewer-pass-1' }, null)).body.token
    assert.ok(viewer)
    assert.equal((await call('PUT', '/api/dbml-layout/Api/schema.dbml', change, viewer)).status, 403)
    assert.equal((await call('PUT', '/api/dbml-layout/..%2Fx.dbml', change)).status, 400)
  })

  test('text, move and delete follow the roles of pages', async () => {
    await put('Api/edit.dbml', 'Table a { id int }\n')
    const { body } = await call('GET', '/api/dbml/Api/edit.dbml')
    await call('POST', '/api/admin/users', { username: 'writer', password: 'writer-pass-1', role: 'editor' })
    const writer = (await call('POST', '/api/auth/login', { username: 'writer', password: 'writer-pass-1' }, null)).body.token
    const viewer = (await call('POST', '/api/auth/login', { username: 'viewer', password: 'viewer-pass-1' }, null)).body.token
    const edit = { source: 'Table b { id int }\n', baseVersion: body.version }

    assert.equal((await call('PUT', '/api/dbml/Api/edit.dbml', edit, viewer)).status, 403)
    const saved = await call('PUT', '/api/dbml/Api/edit.dbml', edit, writer)
    assert.equal(saved.status, 200)
    assert.equal(saved.body.source, edit.source)
    assert.equal((await call('PUT', '/api/dbml/Api/edit.dbml', edit, writer)).status, 409)

    assert.equal((await call('PATCH', '/api/dbml/Api/edit.dbml/move', { newPath: 'Api/moved.dbml' }, viewer)).status, 403)
    assert.equal((await call('PATCH', '/api/dbml/Api/edit.dbml/move', {}, writer)).status, 400)
    assert.equal((await call('PATCH', '/api/dbml/Api/edit.dbml/move', { newPath: 'Api/moved.dbml' }, writer)).status, 200)
    assert.equal((await call('DELETE', '/api/dbml/Api/moved.dbml', undefined, writer)).status, 403)
    assert.equal((await call('DELETE', '/api/dbml/Api/moved.dbml')).status, 200)
    assert.equal((await call('GET', '/api/dbml/Api/moved.dbml')).status, 404)
  })

  test('GET refuses paths outside the space and files that are not DBML', async () => {
    assert.equal((await call('GET', '/api/dbml/..%2F..%2Fetc%2Fx.dbml')).status, 400)
    assert.equal((await call('GET', '/api/dbml/_AGENT.md')).status, 400)
    assert.equal((await call('GET', '/api/dbml/Api/none.dbml')).status, 404)
  })
})
