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
const { pageTitle } = await import('../packages/backend/src/lib/pageTitle.ts')
const { resaveAll: resaveWithImages } = await import('../packages/backend/src/lib/resave.ts')
const { defaultSpaceFiles } = await import('../packages/backend/src/lib/defaultSpace.ts')
const { htmlToMarkdown } = await import('../packages/frontend/src/components/editor/blocksToMarkdown.ts')

/** These files have no images to move. `check-images.mjs` checks that part. */
async function resaveAll() {
  const { images, ...result } = await resaveWithImages()
  assert.deepEqual(images.moved, [])
  return result
}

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

  test('puts images that touch on lines of their own, like the editor', () => {
    const source = lines('![a](./a.png)![b \\_](./b.png#w=3 "T")', '', '- item', '', '  ![c](./c.png)![d](./d.png)', '', 'text ![e](./e.png)![f](./f.png)')
    assert.equal(format(source), lines('![a](./a.png)', '', '![b \\_](./b.png#w=3 "T")', '', '- item', '', '  ![c](./c.png)', '', '  ![d](./d.png)', '', 'text ![e](./e.png)![f](./f.png)', ''))
    assert.equal(format(lines('![a](./a.png) ![b](./b.png)')), lines('![a](./a.png) ![b](./b.png)', ''))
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

describe('pageTitle', () => {
  test('is made from the name, without a date at its start', () => {
    const names = {
      '26_05_02_PLAN': 'PLAN',
      '2026-02-01 Release notes': 'Release notes',
      '2026.02.01_X': 'X',
      '2026_12_17_FEAT_API_SERVER': 'FEAT API SERVER',
      '20260201-Plan': 'Plan',
      '01.02.2026 Итоги': 'Итоги',
      '26_12_22 - UI_SCREENS': 'UI SCREENS',
      'DATA_MODEL': 'DATA MODEL',
      'flow-editor-plan': 'flow-editor-plan',
      'PLAN_26_05_02': 'PLAN 26 05 02',
    }
    for (const [name, title] of Object.entries(names)) for (const own of [undefined, null, '', ' ']) assert.equal(pageTitle(own, name), title, name)
  })

  test('keeps what is not a date, and a name that is only a date', () => {
    for (const name of ['2026-02-01', '26_05_02', '2026', '26-13-32 x', '1.2.3 release', '20261399 x', '2026-02 report', '12345678 x']) assert.equal(pageTitle('', name), name)
  })

  test('keeps the title a page has, unless it repeats a name with a date', () => {
    assert.equal(pageTitle('26 05 02 PLAN', '26_05_02_PLAN'), 'PLAN')
    assert.equal(pageTitle('26_05_02_Big_Plan', '26_05_02_BIG_PLAN'), 'Big Plan')
    assert.equal(pageTitle('26 05 02: how it went', '26_05_02_PLAN'), '26 05 02: how it went')
    assert.equal(pageTitle('26 05 02 PLAN', 'OTHER'), '26 05 02 PLAN')
    assert.equal(pageTitle('DATA_MODEL', 'DATA_MODEL'), 'DATA_MODEL')
    assert.equal(pageTitle('2026-02-01', '2026-02-01'), '2026-02-01')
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

  const titled = (title) => `---\ntitle: ${title}\n---\n`

  test('formats pages, index pages and sections, and leaves other files alone', async () => {
    const files = ['Page.md', 'Dir/_Index.md', 'Dir/_sections/notes.md', 'plain/Loose.md']
    for (const name of files) await put(name, uglyTable)
    await put('.wikindie/hidden.md', uglyTable)
    await put('schema.dbml', uglyTable)

    // `plain` has no `_Index.md`, so what is in it can only be viewed.
    assert.deepEqual(await resaveAll(), { resaved: 3, unchanged: 0, skipped: [{ path: 'plain/Loose.md', reason: 'It is in a folder without _Index.md' }] })
    for (const [name, title] of [['Page.md', 'Page'], ['Dir/_Index.md', 'Dir']]) assert.equal(await get(name), titled(title) + neatTable)
    assert.equal(await get('plain/Loose.md'), uglyTable)
    assert.equal(await get('Dir/_sections/notes.md'), neatTable)
    assert.equal(await get('.wikindie/hidden.md'), uglyTable)
    assert.equal(await get('schema.dbml'), uglyTable)
  })

  test('keeps frontmatter byte for byte', async () => {
    const header = '---\n# a comment\ndate: 2026-01-08\ntitle:   "Quoted"\n---\n'
    await put('Page.md', `${header}\n${uglyTable}`)
    await resaveAll()
    assert.equal(await get('Page.md'), header + neatTable)
  })

  test('adds a missing title and changes nothing else in the frontmatter', async () => {
    const cases = {
      '26_05_02_PLAN.md': ['---\n# a comment\nid: x\ndate: 2026-01-08 # kept\n---\n', '---\n# a comment\nid: x\ntitle: PLAN\ndate: 2026-01-08 # kept\n---\n'],
      '26_05_02_DIR/_Index.md': ['---\nicon: x\n---\n', '---\ntitle: DIR\nicon: x\n---\n'],
      'Empty.md': ['---\ntitle:\nid: x\n---\n', '---\ntitle: Empty\nid: x\n---\n'],
      '2026-02-01 Repeats.md': ['---\nid: x\ntitle: "2026 02 01 Repeats"\n---\n', '---\nid: x\ntitle: Repeats\n---\n'],
      '26_05_02_OWN.md': ['---\ntitle: "2026-05-02, how it went"\n---\n', '---\ntitle: "2026-05-02, how it went"\n---\n'],
      '- odd: #1.md': ['', "---\ntitle: '- odd: #1'\n---\n"],
      '26_05_02_123.md': ['', "---\ntitle: '123'\n---\n"],
      'Day.md': ['---\ntitle: 2026-02-01\n---\n', '---\ntitle: 2026-02-01\n---\n'],
      'Dir/_sections/notes.md': ['', ''],
      '_AGENT.md': ['---\nhidden: true\n---\n', '---\nhidden: true\n---\n'],
    }
    for (const [name, [before]] of Object.entries(cases)) await put(name, `${before}Text\n`)
    assert.equal((await resaveAll()).resaved, 6)
    for (const [name, [, after]] of Object.entries(cases)) assert.equal(await get(name), `${after}Text\n`, name)
    assert.equal((await resaveAll()).resaved, 0)
  })

  test('does not write a page that already has the style', async () => {
    await put('Page.md', titled('Page') + neatTable)
    const old = new Date('2020-01-01')
    await fs.utimes(path.join(space, 'Page.md'), old, old)
    assert.deepEqual(await resaveAll(), { resaved: 0, unchanged: 1, skipped: [] })
    assert.equal((await fs.stat(path.join(space, 'Page.md'))).mtimeMs, old.getTime())
  })

  test('formats boards as boards, and skips one that would lose text', async () => {
    const header = '---\ntitle: B\nkanban: true\n---\n'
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
    // A rule at the top would be read as the start of frontmatter, but the title comes before it.
    const rules = '***\n\ntitle: x\n\n***\n'
    await put('Broken.md', broken)
    await put('Risky.md', risky)
    await put('Rules.md', rules)
    await put('Z.md', uglyTable)

    for (let pass = 0; pass < 2; pass += 1) {
      const result = await resaveAll()
      assert.equal(result.resaved, pass ? 0 : 2)
      assert.deepEqual(result.skipped.map((item) => item.path), ['Broken.md', 'Risky.md'])
      assert.ok(result.skipped.every((item) => item.reason))
    }
    assert.equal(await get('Broken.md'), broken)
    assert.equal(await get('Risky.md'), risky)
    assert.equal(await get('Rules.md'), `${titled('Rules')}---\n\ntitle: x\n\n---\n`)
    assert.equal(await get('Z.md'), titled('Z') + neatTable)
  })
})
