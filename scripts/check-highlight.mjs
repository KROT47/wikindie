// Checks for code highlighting: languages, colors and the DBML grammar.
//
//   node scripts/check-highlight.mjs

import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { register } from 'tsx/esm/api'

register()

const root = fileURLToPath(new URL('..', import.meta.url))
const { LANGUAGES, resolveLanguage } = await import('../packages/frontend/src/lib/highlight/languages.ts')
const { MAX_LENGTH, loadHighlighter, tokenize } = await import('../packages/frontend/src/lib/highlight/highlighter.ts')
const { codeBlockSpec, createHighlighter } = await import('../packages/frontend/src/components/editor/codeBlockSpec.ts')

/** The color name (`keyword`) of every piece of text, neighbours of one color joined. */
async function colors(code, tag) {
  const lines = await tokenize(code, tag)
  assert.ok(lines, `${tag} was not highlighted`)
  const out = []
  for (const line of lines) {
    for (const { content, color } of line) {
      const name = /^var\(--code-(\w+)\)$/.exec(color)?.[1]
      assert.ok(name, `unexpected color ${color} for ${content}`)
      if (content.trim()) out.push([content.trim(), name])
    }
  }
  return out
}

const colorOf = (tokens, text) => {
  const found = tokens.find(([content]) => content === text) ?? tokens.find(([content]) => content.includes(text))
  assert.ok(found, `no token for ${text} in ${JSON.stringify(tokens)}`)
  return found[1]
}

test('tags and their aliases resolve, whatever the case', () => {
  for (const [tag, id] of [['js', 'javascript'], ['TS', 'typescript'], ['sh', 'bash'], ['yml', 'yaml'], ['c#', 'csharp'], ['py', 'python'], ['dbml', 'dbml']]) {
    assert.equal(resolveLanguage(tag)?.id, id)
  }
  for (const tag of ['', 'text', 'no-such-language', 'constructor']) assert.equal(resolveLanguage(tag), undefined)
})

test('no tag belongs to two languages', () => {
  const tags = LANGUAGES.flatMap(({ id, aliases }) => [id, ...aliases])
  assert.equal(new Set(tags).size, tags.length)
})

test('every listed language loads under its own id', async () => {
  const highlighter = await loadHighlighter()
  await Promise.all(LANGUAGES.map(async ({ id }) => {
    assert.ok(await tokenize('a = 1', id), id)
    assert.ok(highlighter.getLoadedLanguages().includes(id), id)
  }))
})

test('tokens keep the text exactly', async () => {
  const code = 'const a = 1\n\n\tif (a) {\n  return `x${a}`  \n}\n'
  const lines = await tokenize(code, 'ts')
  assert.equal(lines.map((line) => line.map((token) => token.content).join('')).join('\n'), code)
})

test('TypeScript is colored by syntax', async () => {
  const tokens = await colors("// note\nconst ttl = 3600\nasync function load(id: string) { return cache.get('page') }", 'ts')
  for (const [text, color] of [['// note', 'comment'], ['const', 'keyword'], ['3600', 'number'], ['load', 'function'], ['string', 'type'], ['page', 'string'], ['cache', 'text']]) {
    assert.equal(colorOf(tokens, text), color, text)
  }
})

test('keys and values differ in JSON and YAML', async () => {
  const json = await colors('{ "name": "wiki", "size": 3, "on": true }', 'json')
  assert.notEqual(colorOf(json, 'name'), colorOf(json, 'wiki'))
  assert.equal(colorOf(json, 'true'), 'number')
  const yaml = await colors('name: wiki\nsize: 3', 'yaml')
  assert.notEqual(colorOf(yaml, 'name'), colorOf(yaml, 'wiki'))
})

test('the editor colors a block by any tag, and leaves the rest plain', async () => {
  const editor = await createHighlighter()
  const theme = editor.getLoadedThemes()[0]
  for (const { id, aliases } of LANGUAGES) {
    await editor.loadLanguage(id)
    for (const lang of [id, ...aliases]) assert.ok(editor.codeToTokens('a = 1', { lang, theme }).tokens.length, lang)
  }
  assert.deepEqual(editor.codeToTokens('a', { lang: 'no-such-language', theme }).tokens, [])
  assert.deepEqual(editor.codeToTokens('x'.repeat(MAX_LENGTH + 1), { lang: 'js', theme }).tokens, [])
})

test('unknown, untagged and very long text is left plain', async () => {
  assert.equal(await tokenize('x', 'no-such-language'), null)
  assert.equal(await tokenize('x', ''), null)
  assert.equal(await tokenize('x'.repeat(MAX_LENGTH + 1), 'js'), null)
})

test('code colors are readable in both themes', async () => {
  const css = await fs.readFile(path.join(root, 'packages/frontend/src/index.css'), 'utf8')
  const block = (selector) => {
    const start = css.indexOf(`\n${selector} {`)
    assert.notEqual(start, -1, selector)
    return css.slice(start, css.indexOf('\n}', start))
  }
  const names = [...new Set([...(await fs.readFile(path.join(root, 'packages/frontend/src/lib/highlight/theme.ts'), 'utf8')).matchAll(/--code-(\w+)/g)].map((match) => match[1]))]
  assert.ok(names.length >= 7)
  const luminance = (hex) => {
    const [r, g, b] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
    return 0.2126 * r + 0.7152 * g + 0.0722 * b
  }
  for (const selector of [':root', ':root:not(.dark)']) {
    const color = (name) => {
      const value = new RegExp(`--code-${name}: (#[0-9a-f]{6});`).exec(block(selector))?.[1]
      assert.ok(value, `${selector} --code-${name}`)
      return value
    }
    const check = (text, background) => {
      const [light, dark] = [luminance(color(text)), luminance(color(background))].sort((a, b) => b - a)
      const contrast = (light + 0.05) / (dark + 0.05)
      assert.ok(contrast >= 4.5, `${selector} ${text} on ${background}: ${contrast.toFixed(2)}`)
    }
    for (const name of names) check(name, 'background')
    check('text', 'inline')
  }
})

const fixture = await fs.readFile(path.join(root, 'scripts/fixtures/schema.dbml'), 'utf8')
/** The colors of the one fixture line that contains `text`. */
async function fixtureLine(text) {
  const index = fixture.split('\n').findIndex((line) => line.includes(text))
  assert.notEqual(index, -1, text)
  const line = (await tokenize(fixture, 'dbml'))[index]
  return line.filter(({ content }) => content.trim()).map(({ content, color }) => [content.trim(), /--code-(\w+)/.exec(color)[1]])
}

test('DBML: tables, columns and settings', async () => {
  const head = await fixtureLine('Table users as U')
  for (const [text, color] of [['Table', 'keyword'], ['users', 'type'], ['as', 'keyword'], ['headercolor', 'function'], ['#3498DB', 'number'], ['People who sign in', 'string']]) {
    assert.equal(colorOf(head, text), color, text)
  }
  const email = await fixtureLine('email varchar(255)')
  for (const [text, color] of [['email', 'text'], ['varchar', 'type'], ['255', 'number'], ['unique', 'function'], ['not null', 'function']]) {
    assert.equal(colorOf(email, text), color, text)
  }
  assert.equal(colorOf(await fixtureLine('state billing.status'), 'billing.status'), 'type')
  assert.equal(colorOf(await fixtureLine('default: `now()`'), 'now()'), 'string')
  assert.equal(colorOf(await fixtureLine('~timestamps'), '~'), 'keyword')
})

test('DBML: the slashes in a string are not a comment', async () => {
  const line = await fixtureLine('not a // comment')
  assert.equal(colorOf(line, '// comment'), 'string')
  assert.ok(line.every(([, color]) => color !== 'comment'))
  assert.deepEqual(await fixtureLine('// FK written first'), [['// FK written first on purpose: the generator emits `Profile.userId - User.id`.', 'comment']])
})

test('DBML: relations, groups, notes, enums and views', async () => {
  assert.equal(colorOf(await fixtureLine('ref: > U.id'), '>'), 'keyword')
  const ref = await fixtureLine('Ref fk_lines')
  assert.deepEqual([colorOf(ref, 'Ref'), colorOf(ref, '>'), colorOf(ref, 'delete'), colorOf(ref, 'cascade')], ['keyword', 'keyword', 'function', 'number'])
  assert.equal(colorOf(await fixtureLine('Ref: Profile.userId'), '-'), 'keyword')
  for (const [text, word] of [['Enum billing.status', 'Enum'], ['TablePartial timestamps', 'TablePartial'], ['TableGroup billing [', 'TableGroup'], ['Note todo', 'Note'], ['DiagramView money', 'DiagramView'], ['indexes {', 'indexes'], ['checks {', 'checks'], ["Note: 'Invoices'", 'Note'], ['Tables { * }', 'Tables']]) {
    assert.equal(colorOf(await fixtureLine(text), word), 'keyword', text)
  }
  assert.equal(colorOf(await fixtureLine('active [note'), 'active'), 'number')
})

test('DBML: a table after a nested block, odd names and multiline text', async () => {
  const tokens = await colors([
    'table "my table" {', '  note varchar(20)', '  "full name" "timestamp with time zone"', '  tags text[]', '  indexes { (a, b) [pk] }', '  after int', "  Note: '''", '  // still text', "  it's fine", "  '''", '}',
    '/* Table no {', '} */', 'TABLE next {', '  id int [default: null]', '}',
  ].join('\n'), 'dbml')
  for (const [text, color] of [['"my table"', 'type'], ['note', 'text'], ['varchar', 'type'], ['"full name"', 'text'], ['"timestamp with time zone"', 'type'], ['after', 'text'], ['// still text', 'string'], ["it's fine", 'string'], ['Table no', 'comment'], ['TABLE', 'keyword'], ['next', 'type'], ['null', 'number']]) {
    assert.equal(colorOf(tokens, text), color, text)
  }
})

test('a typed fence turns the paragraph into code without replacing its text', () => {
  const rules = codeBlockSpec.extensions.flatMap((extension) => (typeof extension === 'function' ? extension({}) : extension).inputRules ?? [])
  assert.equal(rules.length, 1)
  const block = rules[0].replace({ match: rules[0].find.exec('```ts ') })
  // An empty `content` would erase the text and leave the cursor outside the block.
  assert.deepEqual(block, { type: 'codeBlock', props: { language: 'typescript' } })
})

test('the example page shows main languages, each of them colored', async () => {
  const { defaultSpaceFiles } = await import('../packages/backend/src/lib/defaultSpace.ts')
  const page = defaultSpaceFiles.find((file) => file.relativePath === 'Workspace/Code Examples.md')
  assert.ok(page, 'no code examples in the starter workspace')
  const blocks = [...page.content.matchAll(/^(`{3,})(\S*)\n([\s\S]*?)\n\1$/gm)].map(([, , tag, code]) => ({ tag, code }))
  const shown = new Set(blocks.map(({ tag }) => resolveLanguage(tag)?.id))
  for (const id of ['typescript', 'javascript', 'tsx', 'html', 'css', 'python', 'go', 'rust', 'java', 'php', 'csharp', 'cpp', 'gdscript', 'sql', 'json', 'yaml', 'toml', 'dbml', 'bash', 'powershell', 'dockerfile', 'diff', 'markdown', 'mermaid']) assert.ok(shown.has(id), id)
  for (const { tag, code } of blocks.filter(({ tag }) => resolveLanguage(tag))) {
    const used = new Set((await colors(code, tag)).map(([, color]) => color))
    assert.ok(used.size >= 3, `${tag} uses only ${[...used]}`)
  }
  assert.ok(blocks.some(({ tag }) => !tag) && blocks.some(({ tag }) => tag && !resolveLanguage(tag)), 'no plain or unknown block')
})
