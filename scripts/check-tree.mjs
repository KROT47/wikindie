// Checks folders without `_Index.md`: they stay in the tree as virtual pages.
//
//   node scripts/check-tree.mjs

import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { after, beforeEach, test } from 'node:test'
import { register } from 'tsx/esm/api'

const space = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'wikindie-tree-')))
process.env.SPACE_DIR = space
register()

const { buildTree } = await import('../packages/backend/src/lib/tree.ts')
const { createChildPage, createPage, deletePage, movePage, readPage, readTaskOverview, updatePageMeta, upsertSection, writePage } = await import('../packages/backend/src/lib/files.ts')

const { deleteDbml, saveDbmlLayout } = await import('../packages/backend/src/lib/dbmlFiles.ts')
const { adoptAllImages } = await import('../packages/backend/src/lib/images.ts')
const { resaveAll } = await import('../packages/backend/src/lib/resave.ts')

after(() => fs.rm(space, { recursive: true, force: true }))

const id = (digit) => `pg_${String(digit).repeat(32)}`
const put = async (file, text) => {
  await fs.mkdir(path.dirname(path.join(space, file)), { recursive: true })
  await fs.writeFile(path.join(space, file), text)
}
const exists = (file) => fs.stat(path.join(space, file)).then(() => true, () => false)
const shape = (nodes) => nodes.map((node) => [node.path, node.title, shape(node.children ?? [])])

beforeEach(async () => {
  await fs.rm(space, { recursive: true, force: true })
  await put('docs/_Index.md', `---\nid: ${id(1)}\ntitle: Docs\n---\n# Docs\n`)
  await put('docs/my-api/deep_dir/readme.md', `---\nid: ${id(2)}\n---\n# Readme\n`)
  await put('docs/images/shot.png', 'png')
})

test('folders without an index keep their place in the tree', async () => {
  const tree = await buildTree()
  const readme = ['docs/my-api/deep_dir/readme', 'readme', []]
  const deep = ['docs/my-api/deep_dir', 'Deep Dir', [readme]]
  assert.deepEqual(shape(tree), [['docs', 'Docs', [['docs/my-api', 'My Api', [deep]]]]])
  const folder = tree[0].children[0]
  assert.equal(folder.virtual, true)
  assert.equal(folder.index, true)
})

test('a virtual page is only a heading and writes nothing', async () => {
  const page = await readPage('docs/my-api')
  assert.equal(page.content, '# My Api\n')
  assert.equal(page.virtual, true)
  assert.equal(await exists('docs/my-api/_Index.md'), false)
  await assert.rejects(readPage('docs/images'), /not found/i)
})

const forbidden = { status: 403 }

test('a virtual folder and its files can only be viewed', async () => {
  await put('docs/my-api/deep_dir/plain.md', '# Plain\n')
  await put('docs/my-api/schema.dbml', 'Table a {\n  id int\n}\n')
  const before = await fs.readFile(path.join(space, 'docs/my-api/deep_dir/plain.md'), 'utf8')

  const [docs] = await buildTree()
  assert.equal(docs.readOnly, undefined)
  assert.equal(docs.children[0].readOnly, true)
  assert.ok(docs.children[0].children.every((node) => node.readOnly))
  const page = await readPage('docs/my-api/deep_dir/plain')
  assert.equal(page.readOnly, true)
  assert.equal(page.id, '')

  for (const target of ['docs/my-api', 'docs/my-api/deep_dir/plain']) {
    await assert.rejects(writePage(target, 'x'), forbidden)
    await assert.rejects(updatePageMeta(target, { order: 1 }), forbidden)
    await assert.rejects(upsertSection(target, '_sections/a.md', 'A', 'x'), forbidden)
    await assert.rejects(createChildPage(target, 'new'), forbidden)
    await assert.rejects(movePage(target, 'docs/elsewhere'), forbidden)
    await assert.rejects(deletePage(target), forbidden)
  }
  await assert.rejects(createPage('docs/my-api/new'), forbidden)
  await assert.rejects(movePage('docs', 'docs/my-api/docs'), /own child/)
  await put('loose.md', `---\nid: ${id(5)}\n---\n# Loose\n`)
  await assert.rejects(movePage('loose', 'docs/my-api/loose'), forbidden)
  await assert.rejects(deletePage('docs'), forbidden)
  await assert.rejects(saveDbmlLayout('docs/my-api/schema.dbml', {}), (error) => error.status === 403 || error.status === 400)
  await assert.rejects(deleteDbml('docs/my-api/schema.dbml'), forbidden)

  await adoptAllImages()
  await resaveAll()
  assert.equal(await fs.readFile(path.join(space, 'docs/my-api/deep_dir/plain.md'), 'utf8'), before)
  assert.equal(await exists('docs/my-api/_Index.md'), false)
})

test('a folder with its own index inside a virtual one can be changed', async () => {
  await put('docs/my-api/own/_Index.md', `---\nid: ${id(6)}\n---\n# Own\n`)
  await writePage('docs/my-api/own', '# Changed\n')
  await createChildPage('docs/my-api/own', 'new')
  assert.equal((await readPage('docs/my-api/own/new')).readOnly, undefined)
})

test('a page and a folder of the same name are one node', async () => {
  await put('docs/api.md', `---\nid: ${id(3)}\n---\n# Api\n`)
  await put('docs/api/child.md', `---\nid: ${id(7)}\n---\n# Child\n`)
  const [docs] = await buildTree()
  assert.deepEqual(docs.children.map((node) => [node.path, node.children.length, node.readOnly]), [['docs/api', 1, undefined], ['docs/my-api', 1, true]])
  await movePage('docs/api', 'docs/api2')
  assert.equal(await exists('docs/api2.md'), true)
  assert.equal(await exists('docs/api2/child.md'), true)
})

test('tasks see boards inside virtual folders', async () => {
  await put('docs/my-api/board.md', `---\nid: ${id(4)}\nkanban: true\n---\n## Todo\n\n- One\n`)
  const overview = await readTaskOverview('docs')
  assert.deepEqual(overview.boards.map((board) => board.path), ['docs/my-api/board'])
})
