import assert from 'node:assert/strict'
import { createServer } from 'vite'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import remarkParse from 'remark-parse'
import remarkRehype from 'remark-rehype'
import remarkStringify from 'remark-stringify'
import rehypeParse from 'rehype-parse'
import rehypeRemark from 'rehype-remark'
import rehypeStringify from 'rehype-stringify'
import { unified } from 'unified'
import { BlockNoteEditor, markdownToHTML } from '@blocknote/core'

const storage = new Map()
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => { storage.set(key, String(value)) },
  removeItem: (key) => { storage.delete(key) },
  clear: () => { storage.clear() },
  key: (index) => [...storage.keys()][index] ?? null,
  get length() { return storage.size },
}
globalThis.window = { location: { origin: 'http://localhost' }, localStorage: globalThis.localStorage }

const frontendRoot = fileURLToPath(new URL('../packages/frontend/', import.meta.url))
const server = await createServer({
  root: frontendRoot,
  configFile: new URL('../packages/frontend/vite.config.ts', import.meta.url).pathname,
  server: { middlewareMode: true },
  appType: 'custom',
})

const icons = await server.ssrLoadModule('/src/lib/icons.ts')
const paths = await server.ssrLoadModule('/src/lib/paths.ts')
const wiki = await server.ssrLoadModule('/src/components/editor/wikiReferences.ts')
const widths = await server.ssrLoadModule('/src/components/editor/imageWidths.ts')
const anchors = await server.ssrLoadModule('/src/lib/anchors.ts')
const { schema } = await server.ssrLoadModule('/src/components/editor/schema.ts')
const lists = await server.ssrLoadModule('/src/components/editor/blocksToMarkdown.ts')

after(() => server.close())

const idea = icons.resolveWikiIcon('idea').glyph
const outsideImage = 'https://example.com/outside.png'

function assertUntouched(source, result, marker) {
  const start = result.indexOf(marker)
  assert.notEqual(start, -1, `missing marker in:\n${result}`)
  assert.ok(result.includes(source.slice(source.indexOf(marker), source.indexOf(marker) + marker.length)))
}

test('shortcodes outside code become glyphs and fenced code is unchanged', () => {
  const source = [
    'Outside :idea: stays useful.',
    '',
    '```mermaid',
    'flowchart TD',
    '  A[":idea:"] --> B["[[Workspace]]"]',
    '  B --> C["![shot](' + outsideImage + ')"]',
    '```',
    '',
    '~~~mermaid',
    'flowchart LR',
    '  D[":idea:"] --> E["[[Workspace|Вики]]"]',
    '~~~',
    '',
    '````markdown',
    '```',
    ':idea: and [[Workspace]] and ![shot](' + outsideImage + ')',
    '```',
    'still inside',
    '````',
    '',
    'Inline `:idea:` stays literal.',
  ].join('\n')

  const result = icons.renderIconShortcodes(source)
  assert.match(result, new RegExp(`^Outside ${idea} stays useful.`, 'm'))
  assert.match(result, /A\[":idea:"\]/)
  assert.match(result, /D\[":idea:"\]/)
  assert.match(result, /```\n:idea: and \[\[Workspace\]\]/)
  assert.match(result, /Inline `:idea:` stays literal\./)
  assert.doesNotMatch(result.slice(result.indexOf('```mermaid')), new RegExp(idea))
})

test('wiki links inside backticks, tildes, quotes, and lists stay literal', () => {
  const source = [
    'See [[Workspace]] and [[Workspace|Вики]].',
    '',
    '> ```mermaid',
    '> flowchart TD',
    '>   Q["[[Workspace]]"] --> R[":idea:"]',
    '> ```',
    '',
    '- ```mermaid',
    '  flowchart TD',
    '    L["[[Workspace|Label]]"] --> M["![shot](' + outsideImage + ')"]',
    '  ```',
    '',
    '    [[Workspace]]',
    '    :idea:',
  ].join('\n')

  const protectedMarkdown = wiki.protectWikiReferences(source, 'Notes')
  assert.match(protectedMarkdown, /See \[Workspace\]\(\.\/Workspace\)/)
  assert.match(protectedMarkdown, /\[Вики\]\(\.\/Workspace\)/)
  assert.match(protectedMarkdown, /Q\["\[\[Workspace\]\]"\]/)
  assert.match(protectedMarkdown, /L\["\[\[Workspace\|Label\]\]"\]/)
  assert.doesNotMatch(protectedMarkdown, /#wikindie-ref/)
  assert.equal(wiki.restoreProtectedWikiReferences(protectedMarkdown, 'Notes'), protectedMarkdown)

  const indented = 'Intro [[Workspace]]\n\n    [[Workspace]]\n    :idea:\n'
  const protectedIndent = wiki.protectWikiReferences(indented, 'Notes')
  assert.match(protectedIndent, /^Intro \[Workspace\]\(\.\/Workspace\)/m)
  assert.match(protectedIndent, /^ {4}\[\[Workspace\]\]$/m)
  const iconsInIndent = icons.renderIconShortcodes(indented)
  assert.match(iconsInIndent, /^ {4}:idea:$/m)
  assert.ok(!iconsInIndent.includes(idea))
})

test('image widths and restored wiki links skip every code span', () => {
  const source = [
    '![outside](' + outsideImage + ')',
    '',
    'Look at [Workspace](/page/Workspace#wikindie-ref).',
    '',
    '```mermaid',
    'flowchart TD',
    '  A["![outside](' + outsideImage + ')"] --> B["[Workspace](/page/Workspace#wikindie-ref)"]',
    '```',
    '',
    '> ```',
    '> ![outside](' + outsideImage + ')',
    '> [Workspace](/page/Workspace#wikindie-ref)',
    '> ```',
  ].join('\n')

  const widened = widths.applyImageWidths(source, new Map([[outsideImage, 320]]))
  assert.match(widened, /!\[outside\]\(https:\/\/example\.com\/outside\.png#w=320\)/)
  assert.equal(widened.split('#w=320').length - 1, 1)

  const restored = wiki.restoreProtectedWikiReferences(source, 'Notes')
  assert.match(restored, /Look at \[Workspace\]\(\.\/Workspace\)\./)
  assert.doesNotMatch(restored, /\[\[Workspace\]\]/)
  assert.match(restored, /B\["\[Workspace\]\(\/page\/Workspace#wikindie-ref\)"\]/)
  assert.match(restored, /> \[Workspace\]\(\/page\/Workspace#wikindie-ref\)/)
  assert.equal(wiki.restoreProtectedWikiReferences(restored, 'Notes'), restored)
})

test('the address of an image survives the editor', () => {
  const images = ['./x.png', 'x.png', 'img/x.png', '../.wikindie/attachments/pg_1/x.jpg', './my%20shot.png', './снимок.png', './a%20%281%29.png', '/api/attachments/pg_1/att_1/a.png', './a.png#w=300']
  for (const url of images) {
    const source = `![alt](${url})`
    const saved = lists.htmlToMarkdown(markdownToHTML(wiki.protectWikiReferences(source, 'a/B')))
    assert.equal(wiki.restoreProtectedWikiReferences(saved, 'a/B').trim(), source)
  }
  // The serializer escapes brackets. The link still names the same file.
  const saved = lists.htmlToMarkdown(markdownToHTML('![alt](./a%20(1).png) [page](./X)'))
  assert.equal(wiki.restoreProtectedWikiReferences(saved, 'a/B').trim(), '![alt](./a%20\\(1\\).png) [page](./X)')
  assert.match(markdownToHTML(saved), /src="\.\/a%20\(1\)\.png"/)
})

test('images next to each other are saved on lines of their own', () => {
  const [a, b, c] = ['a', 'b', 'c'].map((name) => `<img src="./${name}.png" alt="${name}">`)
  const saved = '![a](./a.png)\n\n![b](./b.png)\n\n![c](./c.png)\n'
  assert.equal(lists.htmlToMarkdown(a + b + c), saved)
  assert.equal(lists.htmlToMarkdown(markdownToHTML(saved)), saved, 'saving again changes nothing')
  assert.equal(lists.htmlToMarkdown(`<p>before</p>${a}${b}<p>after</p>`), 'before\n\n![a](./a.png)\n\n![b](./b.png)\n\nafter\n')
  assert.equal(lists.htmlToMarkdown(`<ul><li><p>item</p>${a}${b}</li><li><p>next</p></li></ul>`), '- item\n\n  ![a](./a.png)\n\n  ![b](./b.png)\n- next\n')
  assert.equal(lists.htmlToMarkdown('<a href="/f.pdf">f</a><a href="/g.pdf">g</a><video src="/v.mp4" title="v"></video>'), '[f](/f.pdf)\n\n[g](/g.pdf)\n\n![v](/v.mp4)\n')
  assert.equal(lists.htmlToMarkdown('<p>see <a href="/f.pdf">f</a> and <a href="/g.pdf">g</a></p>'), 'see [f](/f.pdf) and [g](/g.pdf)\n')
})

test('the width of an image is kept whatever its name', () => {
  for (const [url, inMarkdown] of [['./a%20(1).png', './a%20\\(1\\).png'], ['./%D1%84.png', './ф.png'], ['./a%20%281%29.png', './a%20%281%29.png']]) {
    assert.equal(widths.applyImageWidths(`![a](${inMarkdown})`, new Map([[url, 300]])), `![a](${inMarkdown}#w=300)`)
  }
})

test('ordinary links and images outside code still convert', () => {
  const source = 'Visit [[Workspace/Projects]] and ![shot](' + outsideImage + ').'
  const protectedMarkdown = wiki.protectWikiReferences(source, 'Notes')
  assert.match(protectedMarkdown, /\[Workspace\/Projects\]\(Workspace\/Projects\)/)
  const widened = widths.applyImageWidths(source, new Map([[outsideImage, 80]]))
  assert.match(widened, /!\[shot\]\(https:\/\/example\.com\/outside\.png#w=80\)/)
  assert.equal(icons.renderIconShortcodes('A :idea: B'), `A ${idea} B`)
})

test('relative page links round-trip the way the browser resolves /page/<path>', () => {
  const cases = [
    ['domain/ACTIVITY_LIFECYCLE', 'domain/GAME_PROGRESSION', './GAME_PROGRESSION'],
    ['domain/ACTIVITY_LIFECYCLE', 'domain/ACTIVITY_LIFECYCLE/STEP', 'ACTIVITY_LIFECYCLE/STEP'],
    ['domain/ACTIVITY_LIFECYCLE/STEP', 'domain/ACTIVITY_LIFECYCLE', '../ACTIVITY_LIFECYCLE'],
    ['domain/ACTIVITY_LIFECYCLE', 'Planning/Decision Log', '../Planning/Decision%20Log'],
    ['Planning/Decision Log', 'domain/ACTIVITY_LIFECYCLE', '../domain/ACTIVITY_LIFECYCLE'],
    ['Planning/Notes', 'Planning/Decision Log', './Decision%20Log'],
    ['domain/ACTIVITY_LIFECYCLE', 'domain/Foo (bar)', './Foo%20%28bar%29'],
    ['Planning/Notes', 'Planning/Журнал', './Журнал'],
    ['Planning/Notes', 'Planning/Журнал решений', './Журнал%20решений'],
    ['Notes', 'Страница (черновик)', './Страница%20%28черновик%29'],
    ['Workspace', 'Workspace/Projects', 'Workspace/Projects'],
    ['Workspace', 'Other', './Other'],
    ['a/b/c', 'a', '../../a'],
    ['domain/ACTIVITY_LIFECYCLE', 'domain/ACTIVITY_LIFECYCLE', './ACTIVITY_LIFECYCLE'],
  ]
  for (const [from, to, href] of cases) {
    assert.equal(paths.relativePageHref(from, to), href, `${from} -> ${to}`)
    assert.equal(paths.pagePathFromHref(href, from), to, `${href} from ${from}`)
    assert.equal(paths.relativePageHref(from, paths.pagePathFromHref(href, from)), href)
  }

  assert.equal(paths.pageUrl('Planning/Decision Log'), '/page/Planning/Decision%20Log')
  assert.equal(paths.pagePathFromLocation('/page/domain/ACTIVITY_LIFECYCLE'), 'domain/ACTIVITY_LIFECYCLE')
  assert.equal(paths.canonicalPagePath('decisions/DECISIONS.md'), 'decisions/DECISIONS')
  assert.equal(paths.canonicalPagePath('decisions/DECISIONS'), paths.canonicalPagePath('decisions/DECISIONS.md'))
  assert.equal(paths.canonicalPagePath('ideas/_Index.md'), 'ideas')
  assert.equal(paths.canonicalPagePath('category/X.md'), 'category/X')
  assert.equal(paths.pagePathFromHref('https://example.com/docs', 'Notes'), null)
  assert.equal(paths.pagePathFromHref('mailto:dev@example.com', 'Notes'), null)
  assert.equal(paths.pagePathFromHref('/api/attachments/pg_1/file.png', 'Notes'), null)
  assert.equal(paths.pagePathFromHref('#section', 'Notes'), null)

  const fromSectionOwner = 'domain/ACTIVITY_LIFECYCLE'
  assert.equal(paths.relativePageHref(fromSectionOwner, 'domain/GAME_PROGRESSION'), './GAME_PROGRESSION')
  assert.equal(
    wiki.protectWikiReferences('[[Planning/Decision Log|Журнал решений]]', fromSectionOwner),
    '[Журнал решений](../Planning/Decision%20Log)',
  )
  const saved = wiki.restoreProtectedWikiReferences(
    [
      '[GAME_PROGRESSION](./GAME_PROGRESSION)',
      '[test](../domain/ACTIVITY_LIFECYCLE)',
      '[Журнал решений](../Planning/Decision%20Log)',
      '[site](https://example.com/docs)',
      '[mail](mailto:dev@example.com)',
      '[file](/api/attachments/pg_1/file.png)',
    ].join('\n'),
    'Planning/Notes',
  )
  assert.match(saved, /^\[GAME_PROGRESSION\]\(\.\/GAME_PROGRESSION\)$/m)
  assert.match(saved, /^\[test\]\(\.\.\/domain\/ACTIVITY_LIFECYCLE\)$/m)
  assert.match(saved, /^\[Журнал решений\]\(\.\/Decision%20Log\)$/m)
  assert.match(saved, /^\[site\]\(https:\/\/example\.com\/docs\)$/m)
  assert.match(saved, /^\[mail\]\(mailto:dev@example\.com\)$/m)
  assert.match(saved, /^\[file\]\(\/api\/attachments\/pg_1\/file\.png\)$/m)
  assert.equal(wiki.restoreProtectedWikiReferences(saved, 'Planning/Notes'), saved)
  const converted = wiki.restoreProtectedWikiReferences(
    wiki.protectWikiReferences('See [[Workspace|Вики]] and `[[Workspace|Вики]]`.', 'Planning/Notes'),
    'Planning/Notes',
  )
  assert.equal(converted, 'See [Вики](../Workspace) and `[[Workspace|Вики]]`.')
  assert.equal(wiki.restoreProtectedWikiReferences(converted, 'Planning/Notes'), converted)
  assert.equal(wiki.preserveRelativeHref('https://./GAME_PROGRESSION'), './GAME_PROGRESSION')
  assert.equal(wiki.preserveRelativeHref('https://../domain/ACTIVITY_LIFECYCLE'), '../domain/ACTIVITY_LIFECYCLE')
  assert.equal(wiki.preserveRelativeHref('https:///page/Workspace'), '/page/Workspace')
  assert.equal(wiki.preserveRelativeHref('https://ACTIVITY_LIFECYCLE/STEP'), 'ACTIVITY_LIFECYCLE/STEP')
  assert.equal(wiki.preserveRelativeHref('https://example.com/docs'), 'https://example.com/docs')
  assert.equal(wiki.preserveRelativeHref('mailto:dev@example.com'), 'mailto:dev@example.com')
  assert.equal(
    wiki.hrefForEditorLink('http://localhost:5173/page/Guide#installation', 'Notes'),
    './Guide#installation',
  )
  assert.equal(
    wiki.hrefForEditorLink('https://wiki.example/page/product#overview', 'product', true),
    '../product#overview',
  )
  assert.equal(wiki.hrefForEditorLink('https://example.com/docs', 'Notes'), 'https://example.com/docs')
  assert.equal(wiki.hrefForEditorLink('https://./GAME_PROGRESSION', 'domain/ACTIVITY_LIFECYCLE'), './GAME_PROGRESSION')
  assert.equal(wiki.hrefForEditorLink('./ideas/_Index.md', 'product/ABOUT'), './ideas/_Index.md')
  assert.equal(paths.previewNavigationHref('./Журнал', 'Notes'), '/page/%D0%96%D1%83%D1%80%D0%BD%D0%B0%D0%BB')
  assert.equal(paths.previewNavigationHref('./Журнал#установка', 'Notes'), '/page/%D0%96%D1%83%D1%80%D0%BD%D0%B0%D0%BB#установка')
  assert.equal(
    wiki.restoreProtectedWikiReferences('[Журнал](./%D0%96%D1%83%D1%80%D0%BD%D0%B0%D0%BB%20%D1%80%D0%B5%D1%88%D0%B5%D0%BD%D0%B8%D0%B9)', 'Notes'),
    '[Журнал](./Журнал%20решений)',
  )
  assert.equal(
    wiki.restoreProtectedWikiReferences('[сайт](https://example.com/%D0%BF%D1%83%D1%82%D1%8C)', 'Notes'),
    '[сайт](https://example.com/путь)',
  )
  assert.equal(
    wiki.restoreProtectedWikiReferences('[файл](./%D0%B8%D0%B4%D0%B5%D0%B8.md)', 'Notes'),
    '[файл](./идеи.md)',
  )
  assert.equal(
    wiki.protectWikiReferences('[[Planning/Журнал решений|Запись]]', 'Planning/Notes'),
    '[Запись](./Журнал%20решений)',
  )
})

test('file and folder pages resolve relative links from the containing directory', () => {
  const link = (href, from, index = false) => paths.previewNavigationHref(href, from, index)

  assert.equal(link('./PRODUCT', 'product/ABOUT'), '/page/product/PRODUCT')
  assert.equal(link('./PRODUCT.md', 'product/ABOUT'), '/page/product/PRODUCT.md')
  assert.equal(link('../OTHER', 'product/ABOUT'), '/page/OTHER')
  assert.equal(link('./ideas/_Index.md', 'product/ABOUT'), '/page/product/ideas')
  assert.equal(link('./PRODUCT', 'ABOUT'), '/page/PRODUCT')
  assert.equal(link('./ideas/_Index.md', 'ABOUT'), '/page/ideas')
  assert.equal(link('./notes.md', 'Planning/Decision Log'), '/page/Planning/notes.md')
  assert.equal(link('../X.md', 'a/b/c'), '/page/a/X.md')
  assert.equal(link('../../X.md', 'a/b/c'), '/page/X.md')
  assert.equal(link('../../../X.md', 'a/b/c'), null)
  assert.equal(link('./d/e/X.md', 'a/b/c'), '/page/a/b/d/e/X.md')

  assert.equal(link('./PRODUCT', 'product', true), '/page/product/PRODUCT')
  assert.equal(link('./ABOUT.md', 'product', true), '/page/product/ABOUT.md')
  assert.equal(link('../OTHER', 'product', true), '/page/OTHER')
  assert.equal(link('./ideas/_Index.md', 'product', true), '/page/product/ideas')
  assert.equal(link('./X.md', 'category', true), '/page/category/X.md')
  assert.equal(link('./X.md#part', 'category', true), '/page/category/X.md#part')
  assert.equal(link('./ideas/_Index.md#note', 'category', true), '/page/category/ideas#note')
  assert.equal(link('./nested/ideas/_Index.md', 'a/b', true), '/page/a/b/nested/ideas')
  assert.equal(link('../X.md', 'a/b/c', true), '/page/a/b/X.md')
  assert.equal(link('../../X.md', 'a/b/c', true), '/page/a/X.md')
  assert.equal(link('../../../X.md', 'a/b/c', true), '/page/X.md')
  assert.equal(link('../../../../X.md', 'a/b/c', true), null)
  assert.equal(link('./_Index.md', 'category', true), '/page/category')
  assert.equal(link('../_Index.md', 'Workspace/Projects/Atlas', true), '/page/Workspace/Projects')
  assert.equal(link('./PRODUCT', 'ABOUT', true), '/page/ABOUT/PRODUCT')

  assert.equal(link('./ideas/_Index.md', ''), '/page/ideas')
  assert.equal(link('./ideas/_Index.md#note', ''), '/page/ideas#note')
  assert.equal(link('/page/ideas/_Index.md', 'product/ABOUT'), '/page/ideas')
  assert.equal(link('./GAME_PROGRESSION', 'domain/ACTIVITY_LIFECYCLE'), '/page/domain/GAME_PROGRESSION')
  assert.equal(link('ACTIVITY_LIFECYCLE/STEP', 'domain/ACTIVITY_LIFECYCLE'), '/page/domain/ACTIVITY_LIFECYCLE/STEP')
  assert.equal(link('https://example.com/X.md', 'product/ABOUT'), null)
  assert.equal(link('mailto:dev@example.com', 'category'), null)

  assert.equal(paths.relativePageHref('product/ABOUT', 'product/PRODUCT'), './PRODUCT')
  assert.equal(paths.relativePageHref('product', 'product/PRODUCT', true), './PRODUCT')
  assert.equal(paths.pagePathFromHref('./PRODUCT', 'product/ABOUT'), 'product/PRODUCT')
  assert.equal(paths.pagePathFromHref('./PRODUCT', 'product', true), 'product/PRODUCT')
  assert.equal(paths.relativePageHref('product', paths.pagePathFromHref('./PRODUCT', 'product', true), true), './PRODUCT')
  assert.equal(paths.relativePageHref('ABOUT', 'PRODUCT'), './PRODUCT')
  assert.equal(wiki.protectWikiReferences('[[product/PRODUCT|Продукт]]', 'product/ABOUT'), '[Продукт](./PRODUCT)')
  assert.equal(wiki.protectWikiReferences('[[product/PRODUCT|Продукт]]', 'product', true), '[Продукт](./PRODUCT)')
  assert.equal(
    wiki.restoreProtectedWikiReferences('[X](./X.md)\n[Ideas](./ideas/_Index.md)', 'product/ABOUT'),
    '[X](./X.md)\n[Ideas](./ideas/_Index.md)',
  )
  assert.equal(anchors.relativeHeadingHref('product', 'overview', true), '../product#overview')
  assert.equal(anchors.relativeHeadingHref('product/ABOUT', 'overview'), './ABOUT#overview')
})

test('page hrefs keep fragments out of the document path', () => {
  const parsed = paths.parsePageHref('/page/Guide#installation', 'Notes')
  assert.equal(parsed.path, 'Guide')
  assert.equal(parsed.suffix, '#installation')
  assert.equal(paths.pagePathFromHref('/page/Guide#installation', 'Notes'), 'Guide')
  assert.equal(paths.pagePathFromHref('#installation', 'Notes'), null)
  assert.deepEqual(paths.parsePageHref('/page/Guide?tab=1#installation', 'Notes'), {
    path: 'Guide',
    suffix: '?tab=1#installation',
  })
  assert.equal(paths.parsePageHref('/page/Workspace#wikindie-ref', 'Notes').suffix, '')
  assert.equal(paths.parsePageHref('#installation', 'Notes'), null)

  assert.equal(
    wiki.restoreProtectedWikiReferences('[Установка](/page/Guide#installation)', 'Notes'),
    '[Установка](./Guide#installation)',
  )
  assert.equal(
    wiki.restoreProtectedWikiReferences('[Установка](http://localhost:5173/page/Guide#installation)', 'Notes'),
    '[Установка](./Guide#installation)',
  )
  assert.equal(
    wiki.restoreProtectedWikiReferences('[Установка](https://wiki.example/page/Planning/Decision%20Log#%D1%83%D1%81%D1%82%D0%B0%D0%BD%D0%BE%D0%B2%D0%BA%D0%B0)', 'Planning/Notes'),
    '[Установка](./Decision%20Log#установка)',
  )
  assert.equal(
    wiki.restoreProtectedWikiReferences('[site](https://example.com/docs)', 'Notes'),
    '[site](https://example.com/docs)',
  )
  assert.equal(paths.parsePageHref('http://localhost:5173/page/Guide#installation', 'Notes').path, 'Guide')
  assert.equal(paths.pagePathFromHref('https://example.com/docs', 'Notes'), null)
  assert.equal(
    wiki.restoreProtectedWikiReferences('[Установка](./Guide#installation)', 'Notes'),
    '[Установка](./Guide#installation)',
  )
  assert.equal(
    wiki.protectWikiReferences('[[Guide#installation|Установка]]', 'Notes'),
    '[Установка](./Guide%23installation)',
  )

  assert.equal(paths.previewNavigationHref('#installation', 'Guide'), '/page/Guide#installation')
  assert.equal(paths.previewNavigationHref('./Other#setup', 'Guide'), '/page/Other#setup')
  assert.equal(paths.previewNavigationHref('/page/Guide#installation', 'Notes'), '/page/Guide#installation')
  const cyrillicLink = paths.previewNavigationHref('../Planning/Decision%20Log#установка', 'Workspace/Projects')
  assert.equal(cyrillicLink.split('#')[0], '/page/Planning/Decision%20Log')
  assert.equal(anchors.decodeFragment(new URL(cyrillicLink, 'http://localhost').hash), 'установка')
  assert.equal(paths.previewNavigationHref('#installation', ''), null)
  assert.equal(paths.safeInternalReturnPath('/page/Guide#installation'), '/page/Guide#installation')
  assert.equal(paths.safeInternalReturnPath('https://evil.example/page/Guide'), '/')
  assert.equal(paths.safeInternalReturnPath('//evil.example'), '/')
  assert.equal(paths.safeInternalReturnPath('/\\evil'), '/')

  assert.equal(anchors.relativeHeadingHref('Guide', 'installation'), './Guide#installation')
  assert.equal(anchors.relativeHeadingHref('Planning/Decision Log', 'установка'), './Decision%20Log#установка')
  const href = anchors.anchorHref('Planning/Decision Log', 'установка', 'http://localhost:5173')
  assert.equal(href, 'http://localhost:5173/page/Planning/Decision Log#установка')
  const url = new URL(href)
  assert.equal(url.pathname, '/page/Planning/Decision%20Log')
  assert.equal(anchors.decodeFragment(url.hash), 'установка')
  assert.equal(
    anchors.anchorHref('Журнал/Решения', 'section-операции', 'http://localhost:5173'),
    'http://localhost:5173/page/Журнал/Решения#section-операции',
  )
  assert.equal(anchors.decodeFragment('#installation'), 'installation')
  assert.equal(anchors.decodeFragment(''), '')
  assert.equal(anchors.decodeFragment('#%'), '%')
})

test('heading slugs stay unique across the page and sections', () => {
  const source = [
    '# Installation',
    '',
    '## Hello, world!',
    '',
    '# Use `npm` **now**',
    '',
    '# See [the guide](/page/Guide#installation)',
    '',
    '# См. [[Guide|Установка]]',
    '',
    '# Hello :idea:',
    '',
    '```mermaid',
    'flowchart TD',
    '  A["# Not a heading"] --> B',
    '```',
    '',
    'Inline `# not a heading`.',
    '',
    '# Установка',
    '',
    '# Установка',
    '',
    '#',
    '',
    '# !!!',
    '',
    '# Wikindie ref',
  ].join('\n')

  const plan = anchors.assignPageAnchors(source, [
    { path: '_sections/start-here.md', content: '# Section start here\n\n# Intro\n' },
    { path: '_sections/start-here.md', content: '# Notes\n' },
    { path: '_sections/операции.md', content: '# Операции\n' },
  ])

  assert.deepEqual(plan.bodyHeadingIds, [
    'installation',
    'hello-world',
    'use-npm-now',
    'see-the-guide',
    'см-установка',
    'hello-',
    'установка',
    'установка-1',
    'heading',
    'heading-1',
    'wikindie-ref-1',
  ])
  assert.deepEqual(anchors.stampedHeadingIds(source, plan.bodyHeadingIds), plan.bodyHeadingIds)
  assert.deepEqual(plan.sections.map((section) => section.headingIds), [
    ['section-start-here', 'intro'],
    ['notes'],
    ['операции'],
  ])
  assert.deepEqual(plan.sections.map((section) => section.anchorId), [
    'section-start-here-1',
    'section-start-here-2',
    'section-операции',
  ])
  assert.equal(anchors.sectionAnchorBase('_sections/start-here.md'), 'section-start-here')
  assert.equal(anchors.sectionAnchorBase('_sections/My Notes.md'), 'section-My-Notes')
  assert.equal(new Set(plan.bodyHeadingIds).has('wikindie-ref'), false)
})

test('<br> stays editable and renders as a line break', async () => {
  const breaks = await server.ssrLoadModule('/src/lib/lineBreaks.ts')

  const source = [
    'Hello<br>world',
    '',
    'Hello<br/>there and Hello<br />again and Hello<BR>up',
    '',
    'Spaced <br class="x"> tag',
    '',
    'not <brr> tag',
    '',
    '| Name | Note |',
    '| --- | --- |',
    '| Ada<br>Lovelace | kept |',
    '',
    '- item<br>next',
    '',
    '> quote<br>more',
    '',
    '<br>',
    '',
    '- <br>',
    '',
    '```html',
    '<br>',
    '```',
    '',
    'Inline `<br>` stays.',
    '',
    'Already \\<br> literal.',
  ].join('\n')

  const escaped = breaks.escapeBreakTags(source)
  assert.match(escaped, /Hello\\<br>world/)
  assert.match(escaped, /Hello\\<br\/>there/)
  assert.match(escaped, /Hello\\<br \/>again/)
  assert.match(escaped, /Hello\\<BR>up/)
  assert.match(escaped, /Spaced \\<br class="x"> tag/)
  assert.match(escaped, /not <brr> tag/)
  assert.match(escaped, /Ada\\<br>Lovelace/)
  assert.match(escaped, /```html\n<br>\n```/)
  assert.match(escaped, /Inline `<br>` stays/)
  assert.match(escaped, /Already \\<br> literal/)
  assert.equal(breaks.escapeBreakTags(escaped), escaped)

  const htmlForEditor = markdownToHTML(escaped)
  assert.match(htmlForEditor, /Hello(?:&#x3C;|&lt;)br>world/)
  assert.doesNotMatch(htmlForEditor, /Helloworld/)
  assert.match(htmlForEditor, /<code>&#x3C;br>/)
  assert.equal(markdownToHTML('Hello<br>world'), '<p>Helloworld</p>')

  const preview = renderToStaticMarkup(React.createElement(ReactMarkdown, {
    remarkPlugins: [remarkGfm, breaks.remarkBreakTags],
    children: source,
  }))
  assert.match(preview, /Hello<br\s*\/?>\s*world/)
  assert.match(preview, /Hello<br\s*\/?>\s*there/)
  assert.match(preview, /Hello<br\s*\/?>\s*again/)
  assert.match(preview, /Hello<br\s*\/?>\s*up/)
  assert.match(preview, /Spaced <br\s*\/?>\s*tag/)
  assert.doesNotMatch(preview, /class="x"/)
  assert.match(preview, /not &lt;brr&gt; tag/)
  assert.doesNotMatch(preview, /<brr/)
  assert.match(preview, /<td>Ada<br\s*\/?>\s*Lovelace<\/td>/)
  assert.match(preview, /item<br\s*\/?>\s*next/)
  assert.match(preview, /quote<br\s*\/?>\s*more/)
  assert.match(preview, /<pre><code class="language-html">&lt;br&gt;/)
  assert.match(preview, /<code>&lt;br&gt;<\/code> stays/)
  assert.match(preview, /Already &lt;br&gt; literal\./)

  const linked = breaks.escapeBreakTags(wiki.protectWikiReferences('See [[Workspace|Hello<br>there]].', 'Notes'))
  assert.match(linked, /Hello\\<br>there/)
  assert.equal(anchors.headingIdsForMarkdown('# Hello<br>World\n\n# Next\n').join(','), 'helloworld,next')
})

// The list cases use the HTML shape of BlockNote's `blocksToHTMLLossy`: item text
// sits in a <p>, which is why the stock converter writes loose lists.
const stockMarkdown = (html) =>
  String(unified().use(rehypeParse, { fragment: true }).use(rehypeRemark).use(remarkGfm).use(remarkStringify).processSync(html))

function outline(markdown) {
  const strip = (node) => {
    const { position: _position, spread: _spread, children, ...rest } = node
    return children ? { ...rest, children: children.map(strip) } : rest
  }
  return strip(unified().use(remarkParse).use(remarkGfm).parse(markdown))
}

function looseHtml(markdown) {
  const processor = unified().use(remarkParse).use(remarkGfm)
  const tree = processor.parse(markdown)
  const loosen = (node) => {
    if (node.type === 'list' || node.type === 'listItem') node.spread = true
    node.children?.forEach(loosen)
  }
  loosen(tree)
  const html = unified().use(remarkRehype)
  return unified().use(rehypeStringify).stringify(html.runSync(tree))
}

const li = (text, nested = '') => `<li><p class="bn-inline-content">${text}</p>${nested}</li>`
const box = (text, checked) =>
  `<li${checked ? ' data-checked="true"' : ''}><input type="checkbox"${checked ? ' checked=""' : ''}><p class="bn-inline-content"> ${text}</p></li>`
const ul = (...items) => `<ul>${items.join('')}</ul>`
const ol = (start, ...items) => `<ol${start === 1 ? '' : ` start="${start}"`}>${items.join('')}</ol>`

const listCases = {
  'nested bullets stay tight and use dashes': [
    ul(li('a', ul(li('b'), li('c', ul(li('d'))))), li('e')),
    '- a\n  - b\n  - c\n    - d\n- e\n',
  ],
  'numbered lists keep their start and nesting': [
    ol(3, li('e', ol(1, li('f'))), li('g')),
    '3. e\n   1. f\n4. g\n',
  ],
  'checkboxes keep their state beside plain items': [
    ul(box('g', false), box('h', true), li('i', ul(box('j', false)))),
    '- [ ] g\n- [x] h\n- i\n  - [ ] j\n',
  ],
  'code and a second paragraph stay inside their item': [
    '<ul><li><p>a</p><pre><code class="language-js">x</code></pre><p>second</p></li><li><p>b</p></li></ul>',
    '- a\n\n  ```js\n  x\n  ```\n\n  second\n- b\n',
  ],
  'neighbouring lists stay separate': [
    ul(li('a'), li('b')) + ol(1, li('c'), li('d')) + ul(li('e')),
    '- a\n- b\n\n1. c\n2. d\n\n- e\n',
  ],
  'an empty nested item does not turn its parent into a heading': [
    ul(li('a', ul(li(''))), li('b')),
    '- a\n\n  -\n- b\n',
  ],
  'a nested numbered list that does not start at 1 is not merged into the text': [
    ul(li('b', ol(3, li('n'), li('o'))), li('c')),
    '- b\n\n  3. n\n  4. o\n- c\n',
  ],
  'an empty nested numbered item is not merged into the text': [
    ul(li('a', ol(1, li(''))), li('b')),
    '- a\n\n  1.\n- b\n',
  ],
}

for (const [name, [html, expected]] of Object.entries(listCases)) {
  test(`lists: ${name}`, () => {
    const saved = lists.htmlToMarkdown(html)
    assert.equal(saved, expected)
    assert.deepEqual(outline(saved), outline(stockMarkdown(html)))
    assert.equal(lists.htmlToMarkdown(looseHtml(saved)), saved, 'saving again changes nothing')
  })
}

test('lists: a thematic break stays --- and text is not escaped', () => {
  const saved = lists.htmlToMarkdown('<p>a [[Workspace]] * b_c</p><hr><p>d</p>')
  assert.equal(saved, 'a [[Workspace]] * b_c\n\n---\n\nd\n')
  assert.equal(lists.htmlToMarkdown(looseHtml('a\n\n---\n\nd\n')), 'a\n\n---\n\nd\n')
})

test('lists: underline tags are dropped and video becomes an image link', () => {
  assert.equal(lists.htmlToMarkdown('<p>a <u>under <strong>bold</strong></u> b</p>'), 'a under **bold** b\n')
  assert.equal(lists.htmlToMarkdown('<p><video src="/v.mp4" title="clip"></video></p>'), '![clip](/v.mp4)\n')
})

// An empty line typed between two items exports as two lists with an empty
// paragraph between them. Markdown drops the paragraph, leaving one list.
test('lists: items split by an empty line keep the - bullet', () => {
  assert.equal(lists.htmlToMarkdown(ul(li('a', ul(li('b')))) + '<p></p>' + ul(li('c'))), '- a\n  - b\n- c\n')
  assert.equal(lists.htmlToMarkdown(ul(box('a', false)) + '<p></p><p></p>' + ul(li('c'))), '- [ ] a\n- c\n')
  assert.equal(lists.htmlToMarkdown('<ul><li><p>a</p>' + ul(li('b')) + ul(li('c')) + '</li></ul>'), '- a\n  - b\n  - c\n')
  assert.equal(lists.htmlToMarkdown(ul(li('a')) + '<p>between</p>' + ul(li('c'))), '- a\n\nbetween\n\n- c\n')
})

test('code fences keep their language, and stay without one when they had none', () => {
  assert.equal(lists.htmlToMarkdown('<pre><code class="language-" data-language="">x</code></pre>'), '```\nx\n```\n')
  assert.equal(lists.htmlToMarkdown('<pre><code class="language-text">x</code></pre>'), '```text\nx\n```\n')
  assert.equal(lists.htmlToMarkdown('<pre><code class="language-c++">x</code></pre>'), '```c++\nx\n```\n')
})

test('inline code can also be a link, bold, italic or struck', () => {
  const { marks } = BlockNoteEditor.create({ schema }).pmSchema
  const code = marks.code.create()
  assert.equal(code.addToSet([code]).length, 1)
  for (const name of ['link', 'bold', 'italic', 'strike']) {
    const other = marks[name].create(name === 'link' ? { href: 'https://example.com' } : null)
    assert.equal(code.addToSet([other]).length, 2, name)
    assert.equal(other.addToSet([code]).length, 2, name)
  }
})

test('formatting around inline code is saved, whatever the order of the tags', () => {
  const link = (text) => `<a href="https://example.com">${text}</a>`
  for (const [html, markdown] of [
    [`<code>${link('x')}</code>`, '[`x`](https://example.com)'],
    [link('<code>x</code>'), '[`x`](https://example.com)'],
    ['<code><strong>x</strong></code>', '**`x`**'],
    [`<strong><code>${link('x')}</code></strong>`, '**[`x`](https://example.com)**'],
    [`<code>a${link('b')}</code>`, '`a`[`b`](https://example.com)'],
    [`${link('see ')}<code>${link('x')}</code>${link(' now')}`, '[see `x` now](https://example.com)'],
    ['<strong>see </strong><code><strong>x</strong></code><strong> now</strong>', '**see `x` now**'],
    [`<strong>a </strong><code><strong>${link('x')}</strong></code><strong>${link(' b')}</strong>`, '**a [`x` b](https://example.com)**'],
    [`<code>${link('x')}</code> <a href="/other">y</a>`, '[`x`](https://example.com) [y](/other)'],
    ['a <code>b</code> c', 'a `b` c'],
  ]) {
    assert.equal(lists.htmlToMarkdown(`<p>${html}</p>`), `${markdown}\n`)
  }
  assert.equal(lists.htmlToMarkdown('<pre><code class="language-js">a <b>x</b></code></pre>'), '```js\na x\n```\n')
})
