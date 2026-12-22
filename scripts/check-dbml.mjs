// Checks for DBML viewing: parsing, file access, layout handling and the HTTP API.
//
//   node scripts/check-dbml.mjs

import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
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

  test('GET refuses paths outside the space and files that are not DBML', async () => {
    assert.equal((await call('GET', '/api/dbml/..%2F..%2Fetc%2Fx.dbml')).status, 400)
    assert.equal((await call('GET', '/api/dbml/_AGENT.md')).status, 400)
    assert.equal((await call('GET', '/api/dbml/Api/none.dbml')).status, 404)
  })
})
