// Checks for DBML viewing: parsing, file access, layout handling and the HTTP API.
//
//   node scripts/check-dbml.mjs

import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs/promises'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { after, before, describe, test } from 'node:test'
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
const geometry = await import('../packages/frontend/src/components/dbml/geometry.ts')
const arrangement = await import('../packages/frontend/src/components/dbml/layout.ts')
const routing = await import('../packages/frontend/src/components/dbml/routing.ts')
const { highlight } = await import('../packages/frontend/src/components/dbml/selection.ts')
const { allPositions, positionChange } = await import('../packages/frontend/src/components/dbml/positions.ts')
const { viewModel } = await import('../packages/frontend/src/components/dbml/views.ts')
const { createDraft } = await import('../packages/frontend/src/components/dbml/draft.ts')

const fixture = await fs.readFile(path.join(root, 'scripts/fixtures/schema.dbml'), 'utf8')

after(() => fs.rm(space, { recursive: true, force: true }))

async function put(relativePath, content) {
  const full = path.join(space, relativePath)
  await fs.mkdir(path.dirname(full), { recursive: true })
  await fs.writeFile(full, content)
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
      { name: 'money', tables: ['billing.invoices', 'billing.lines'], notes: [] },
      { name: 'people', tables: ['public.users', 'public.Profile'], notes: ['todo'] },
    ])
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
    await put('Docs/schema.dbml.layout.json', '{}\n')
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
    assert.deepEqual((await fs.readdir(path.join(space, 'Docs'))).sort(), ['Ordered.md', '_Index.md', 'generated.dbml', 'schema.dbml', 'schema.dbml.layout.json'])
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

  test('are keyed as dddbml keys them, in the order the ends are written', () => {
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

  test('a selection lights the relations of a table, or of one foreign key', () => {
    assert.equal(highlight(model, null), null)
    const users = highlight(model, { table: 'public.users' })
    assert.equal(users.refs.size, 2)
    assert.deepEqual([...users.tables].sort(), ['billing.invoices', 'public.Profile', 'public.users'])

    const composite = highlight(model, { table: 'billing.lines', field: 'number' })
    assert.equal(composite.refs.size, 1)
    assert.deepEqual([...composite.fields.get('billing.lines')], ['tenant', 'number'])
    assert.deepEqual([...composite.fields.get('billing.invoices')], ['tenant', 'number'])

    // A field with no relation of its own stands for its table.
    assert.equal(highlight(model, { table: 'public.users', field: 'id' }).refs.size, 2)
    assert.deepEqual([...highlight(model, { table: 'billing.lines', field: 'label' }).tables].sort(), ['billing.invoices', 'billing.lines'])
  })
})

describe('saving positions', () => {
  const schema = 'Table a {\n  id int [pk]\n}\nTable b {\n  id int [pk]\n  a int [ref: > a.id]\n}\nTable c {\n  b int [ref: > b.id]\n}\nNote todo {\n  \'x\'\n}\n'
  const ab = 'public.a::id|public.b::a'
  const bc = 'public.b::id|public.c::b'
  const file = 'Save/s.dbml'
  const layoutFile = `${file}.layout.json`
  const written = () => fs.readFile(path.join(space, layoutFile), 'utf8')
  const save = async (change, layout, source = schema) => {
    await put(file, source)
    if (layout === null) await fs.rm(path.join(space, layoutFile), { force: true })
    else if (layout !== undefined) await put(layoutFile, typeof layout === 'string' ? layout : JSON.stringify(layout))
    return dbmlFiles.saveDbmlLayout(file, change)
  }

  test('writes the file exactly as dddbml writes it, adding notes', async () => {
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
    assert.deepEqual((await fs.readdir(path.join(space, 'Save'))).sort(), ['s.dbml', 's.dbml.layout.json'])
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

  test('a drag inside a view still records where the hidden tables are', () => {
    const placement = { tables: { 'public.a': { x: 1, y: 1 }, 'public.hidden': { x: 9, y: 9 } }, notes: { todo: { x: 2, y: 2 } } }
    const shown = [{ id: 'table:public.a', position: { x: 50, y: 60 } }]
    assert.deepEqual(positionChange(allPositions(placement, shown), new Set(['table:public.a'])), {
      moved: { tables: { 'public.a': { x: 50, y: 60 } }, notes: {} },
      placed: { tables: { 'public.hidden': { x: 9, y: 9 } }, notes: { todo: { x: 2, y: 2 } } },
    })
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
    await put('Move/a.dbml.layout.json', '{}')
    await put('Move/Page.md', '# Page\n')
    assert.equal(await dbmlFiles.moveDbml('Move/a.dbml', 'Move/Page/b.dbml'), 'Move/Page/b.dbml')
    assert.deepEqual([await exists('Move/a.dbml'), await exists('Move/a.dbml.layout.json')], [false, false])
    assert.equal(await disk('Move/Page/b.dbml.layout.json'), '{}')
    assert.equal(await exists('Move/Page/_Index.md'), true)
    await dbmlFiles.deleteDbml('Move/Page/b.dbml')
    assert.deepEqual([await exists('Move/Page/b.dbml'), await exists('Move/Page/b.dbml.layout.json')], [false, false])
  })

  test('does not move onto a taken name or into a missing page', async () => {
    await put('Taken/a.dbml', table)
    await put('Taken/b.dbml', 'Table b { id int }\n')
    await put('Taken/c.dbml.layout.json', '{}')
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
    if (text === null) await fs.rm(path.join(space, 'Layout/a.dbml.layout.json'), { force: true })
    else await put('Layout/a.dbml.layout.json', text)
    return dbmlFiles.readDbmlDocument('Layout/a.dbml')
  }

  test('keeps positions, colors and bends in the dddbml shape', async () => {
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

  test('table sizes match dddbml, so a shared layout does not overlap', () => {
    assert.deepEqual(geometry.tableSize(model.tables[0]), { width: 240, height: 120 })
    assert.equal(geometry.rowCenter(0), 45)
    assert.equal(geometry.rowCenter(2), 85)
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
    assert.ok(events.some((event) => event.type === 'file:changed' && event.path === 'Api/schema.dbml.layout.json'))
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
