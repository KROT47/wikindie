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
const { createChildPage, deletePage, movePage, readPage, readTaskOverview, writePage } = await import('../packages/backend/src/lib/files.ts')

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

test('saving a virtual page writes its index file', async () => {
  const page = await writePage('docs/my-api', '# API\n', { title: 'API' })
  assert.equal(page.virtual, undefined)
  assert.equal(await exists('docs/my-api/_Index.md'), true)
  assert.equal(await exists('docs/my-api.md'), false)
})

test('a child page goes into a virtual folder without an index file', async () => {
  await createChildPage('docs/my-api', 'new')
  assert.equal(await exists('docs/my-api/new.md'), true)
  assert.equal(await exists('docs/my-api/_Index.md'), false)
})

test('a virtual folder can be moved and deleted', async () => {
  await movePage('docs/my-api/deep_dir', 'docs/deep_dir')
  assert.equal(await exists('docs/deep_dir/readme.md'), true)
  await deletePage('docs/deep_dir')
  assert.equal(await exists('docs/deep_dir'), false)
})

test('a page and a folder of the same name are one node', async () => {
  await put('docs/my-api.md', `---\nid: ${id(3)}\n---\n# Api\n`)
  const [docs] = await buildTree()
  assert.deepEqual(docs.children.map((node) => [node.path, node.children.length]), [['docs/my-api', 1]])
  await movePage('docs/my-api', 'docs/api')
  assert.equal(await exists('docs/api.md'), true)
  assert.equal(await exists('docs/api/deep_dir/readme.md'), true)
})

test('tasks see boards inside virtual folders', async () => {
  await put('docs/my-api/board.md', `---\nid: ${id(4)}\nkanban: true\n---\n## Todo\n\n- One\n`)
  const overview = await readTaskOverview('docs')
  assert.deepEqual(overview.boards.map((board) => board.path), ['docs/my-api/board'])
})
