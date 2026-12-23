// Checks "Resave all documents": the standard Markdown style and the pass over the files.
//
//   node scripts/check-resave.mjs

import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { after, beforeEach, describe, test } from 'node:test'
import { register } from 'tsx/esm/api'

const space = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'wikindie-resave-')))
process.env.SPACE_DIR = space
register()

const { formatMarkdown } = await import('../packages/backend/src/lib/markdownFormat.ts')
const { resaveAll } = await import('../packages/backend/src/lib/resave.ts')
const { defaultSpaceFiles } = await import('../packages/backend/src/lib/defaultSpace.ts')
const { htmlToMarkdown } = await import('../packages/frontend/src/components/editor/blocksToMarkdown.ts')

after(() => fs.rm(space, { recursive: true, force: true }))

const lines = (...items) => items.join('\n')

/** Formats, and checks that formatting again changes nothing. */
function format(source) {
  const result = formatMarkdown(source)
  assert.notEqual(result, null, `not formatted:\n${source}`)
  assert.equal(formatMarkdown(result), result, 'formatting twice differs')
  return result
}

// The second line continues the quote's text. Inside the quote it would become a list.
const risky = lines('> text', '    - not a list', '')

const uglyTable = lines(
  '| graphVersionId | frameNodeKey | nodeKey |',
  '|---|---|---|',
  '| gv-model-3 | null | operations |',
  '| gv-model-3 | operations | billing |',
)
const neatTable = lines(
  '| graphVersionId | frameNodeKey | nodeKey    |',
  '| -------------- | ------------ | ---------- |',
  '| gv-model-3     | null         | operations |',
  '| gv-model-3     | operations   | billing    |',
  '',
)

describe('formatMarkdown', () => {
  test('lines up table columns', () => assert.equal(format(uglyTable), neatTable))

  test('keeps column alignment, escaped pipes, code and empty cells', () => {
    assert.equal(
      format(lines('a|b|c', ':-|:-:|-:', '`x\\|y`|1 \\| 2|', '[[A\\|B]]||<br>')),
      lines(
        '| a        |    b   |    c |',
        '| :------- | :----: | ---: |',
        '| `x\\|y`   | 1 \\| 2 |      |',
        '| [[A\\|B]] |        | <br> |',
        '',
      ),
    )
  })

  test('leaves a table with cells past its last column as it is', () => {
    const source = lines('| a | b |', '|---|---|', '| 1 | 2 | 3 |')
    assert.equal(format(lines('* x', '', source)), lines('- x', '', source, ''))
  })

  test('uses the list, rule, heading and code style of the editor', () => {
    assert.equal(
      format(lines('Title', '===', '* one', '', '* two', '    * inner', '', '1) first', '2) second', '', '***', '~~~js', 'a  |  b', '~~~')),
      lines('# Title', '', '- one', '- two', '  - inner', '', '1. first', '2. second', '', '---', '', '```js', 'a  |  b', '```', ''),
    )
  })

  test('keeps text inside blocks exactly as written', () => {
    const source = lines(
      '### C#',
      '',
      'See [[Workspace]] and [[A|B]], :idea:, a_b_c, 2 * 3, _soft_ and __loud__, \\*stars\\*, &nbsp; &copy;.',
      'https://example.com/a_b and me@example.com, <https://example.com>, <br> and <u>raw</u>.',
      'Hard break  ',
      'and another\\',
      'end[^1] [ref][r].',
      '',
      'me@example.com first',
      '',
      '![shot](/api/attachments/x.png#w=320)',
      '',
      '<!-- a comment -->',
      '',
      '<details>',
      '<summary>More</summary>',
      '</details>',
      '',
      '[r]: https://example.com "Title"',
      '[s]: <https://example.com/a b>',
      '',
      '[t]: ./Other',
      '',
      '[^1]: Note',
      '',
    )
    assert.equal(format(source), source)
  })

  test('keeps tasks, quotes and what is nested in them', () => {
    assert.equal(
      format(lines('* [ ] open [[A]]', '* [x] done', '* [X] **bold** C#', '* [ ] me@example.com', '', '> quote C#', '> [[more]]', '>', '> * a', '>   b', '> * c')),
      lines('- [ ] open [[A]]', '- [x] done', '- [x] **bold** C#', '- [ ] me@example.com', '', '> quote C#', '> [[more]]', '>', '> - a', '>   b', '> - c', ''),
    )
  })

  test('keeps a rule after text in a list item from becoming a heading', () => {
    assert.equal(format(lines('* a', '  ***')), lines('- a', '', '  ---', ''))
  })

  test('refuses a result that would read differently', () => {
    assert.equal(formatMarkdown(risky), null)
  })

  test('keeps indented lines of text', () => {
    const source = lines('text', '      - not a list', '', '<img a="1"', '  b="2"> text', '')
    assert.equal(format(source), source)
    assert.equal(format(lines('*   one', '    two', '      three')), lines('- one', '  two', '    three', ''))
  })

  test('takes Windows line endings and empty documents', () => {
    assert.equal(format('\uFEFF* a\r\n* b\r\n'), '- a\n- b\n')
    assert.equal(format(''), '')
  })

  test('agrees with what the editor saves', () => {
    const samples = [
      ['<table><tr><th>graphVersionId</th><th>b</th></tr><tr><td>x</td><td>long value</td></tr></table>', '|graphVersionId|b|\n|-|-|\n|x|long value|'],
      ['<ul><li><p>one</p><ul><li><p>in</p></li></ul></li><li><p>two</p></li></ul>', '* one\n\n  * in\n\n* two'],
      ['<ul><li><p>one</p><ol start="3"><li><p>in</p></li></ol></li></ul>', '* one\n\n  3. in'],
      ['<h2>T</h2><hr><p>a</p><pre><code class="language-js">x</code></pre>', 'T\n---\n***\na\n~~~js\nx\n~~~'],
      ['<blockquote><p>q</p></blockquote><ol><li><p>a</p></li><li><p>b</p></li></ol>', '>q\n\n1) a\n\n1) b'],
    ]
    for (const [html, markdown] of samples) assert.equal(format(markdown), htmlToMarkdown(html))
  })

  test('formats every starter page', () => {
    for (const file of defaultSpaceFiles) {
      if (file.relativePath.endsWith('.md') && !file.frontmatter?.kanban) format(file.content)
    }
  })
})

describe('resaveAll', () => {
  beforeEach(async () => {
    for (const name of await fs.readdir(space)) await fs.rm(path.join(space, name), { recursive: true })
  })

  const put = async (name, content) => {
    await fs.mkdir(path.dirname(path.join(space, name)), { recursive: true })
    await fs.writeFile(path.join(space, name), content)
  }
  const get = (name) => fs.readFile(path.join(space, name), 'utf8')

  test('formats pages, index pages and sections, and leaves other files alone', async () => {
    const files = ['Page.md', 'Dir/_Index.md', 'Dir/_sections/notes.md', 'plain/Loose.md']
    for (const name of files) await put(name, uglyTable)
    await put('.wikindie/hidden.md', uglyTable)
    await put('schema.dbml', uglyTable)

    assert.deepEqual(await resaveAll(), { resaved: 4, unchanged: 0, skipped: [] })
    for (const name of files) assert.equal(await get(name), neatTable)
    assert.equal(await get('.wikindie/hidden.md'), uglyTable)
    assert.equal(await get('schema.dbml'), uglyTable)
  })

  test('keeps frontmatter byte for byte', async () => {
    const header = '---\n# a comment\ndate: 2026-01-08\ntitle:   "Quoted"\n---\n'
    await put('Page.md', `${header}\n${uglyTable}`)
    await resaveAll()
    assert.equal(await get('Page.md'), header + neatTable)
  })

  test('does not write a page that already has the style', async () => {
    await put('Page.md', neatTable)
    const old = new Date('2020-01-01')
    await fs.utimes(path.join(space, 'Page.md'), old, old)
    assert.deepEqual(await resaveAll(), { resaved: 0, unchanged: 1, skipped: [] })
    assert.equal((await fs.stat(path.join(space, 'Page.md'))).mtimeMs, old.getTime())
  })

  test('formats boards as boards, and skips one that would lose text', async () => {
    const header = '---\nkanban: true\n---\n'
    await put('Board.md', `${header}\n## Todo\n\n- Low one  #low\n\n- [WK-1] High one #bug-x #high @ann\n  Details\n\n## Done\n`)
    const withIntro = `${header}Intro text\n\n## Todo\n- A\n`
    await put('Intro.md', withIntro)

    const result = await resaveAll()
    assert.equal(result.resaved, 1)
    assert.deepEqual(result.skipped.map((item) => item.path), ['Intro.md'])
    assert.equal(await get('Board.md'), `${header}## Todo\n- Low one  #low\n- [WK-1] High one  @ann #bug-x #high\n  Details\n## Done\n`)
    assert.equal(await get('Intro.md'), withIntro)
  })

  test('skips what it cannot format safely and carries on', async () => {
    const broken = `---\ntitle: [\n---\n${uglyTable}`
    // Without frontmatter, a rule at the top would be read as the start of it.
    const rules = '***\n\ntitle: x\n\n***\n'
    await put('Broken.md', broken)
    await put('Risky.md', risky)
    await put('Rules.md', rules)
    await put('Z.md', uglyTable)

    for (let pass = 0; pass < 2; pass += 1) {
      const result = await resaveAll()
      assert.equal(result.resaved, pass ? 0 : 1)
      assert.deepEqual(result.skipped.map((item) => item.path), ['Broken.md', 'Risky.md', 'Rules.md'])
      assert.ok(result.skipped.every((item) => item.reason))
    }
    assert.equal(await get('Broken.md'), broken)
    assert.equal(await get('Risky.md'), risky)
    assert.equal(await get('Rules.md'), rules)
    assert.equal(await get('Z.md'), neatTable)
  })
})
