// Checks images linked by a relative path: links, the route, and moving them to attachments.
//
//   node scripts/check-images.mjs

import assert from 'node:assert/strict'
import { once } from 'node:events'
import fs from 'node:fs/promises'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { after, before, beforeEach, describe, test } from 'node:test'
import express from 'express'
import { register } from 'tsx/esm/api'

const space = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'wikindie-images-')))
process.env.SPACE_DIR = space
register()

const { isImagePath, literalPath, relativeImageUrl, resolveImagePath } = await import('../packages/backend/src/lib/imagePaths.ts')
const { imageUrls, linkedUrls, rewriteImageUrls } = await import('../packages/backend/src/lib/imageLinks.ts')
const { resaveAll } = await import('../packages/backend/src/lib/resave.ts')
const { createImageQueue } = await import('../packages/backend/src/lib/imageQueue.ts')
const { adoptAllImages, adoptPageImages } = await import('../packages/backend/src/lib/images.ts')
const { createChildPage, movePage, readPage, writePage } = await import('../packages/backend/src/lib/files.ts')
const { imagesRouter } = await import('../packages/backend/src/routes/images.ts')
const { errorHandler } = await import('../packages/backend/src/lib/errors.ts')

after(() => fs.rm(space, { recursive: true, force: true }))

const lines = (...items) => items.join('\n')
const id = (digit) => `pg_${String(digit).repeat(32)}`

describe('paths', () => {
  const attachment = `.wikindie/attachments/${id(1)}/x.png`

  test('a link is read from the folder of its file', () => {
    assert.equal(resolveImagePath('./x.png', 'plans/UI/_Index.md'), 'plans/UI/x.png')
    assert.equal(resolveImagePath('x.png', 'plans/UI.md'), 'plans/x.png')
    assert.equal(resolveImagePath('../img/x.PNG', 'plans/UI.md'), 'img/x.PNG')
    assert.equal(resolveImagePath('./my%20shot%20(1).png#w=300', 'a/B.md'), 'a/my shot (1).png')
    assert.equal(resolveImagePath('./%D1%84.png', 'B.md'), 'ф.png')
    assert.equal(resolveImagePath('./100%.png', 'B.md'), '100%.png')
  })

  test('what is not an image of the workspace is left alone', () => {
    for (const url of ['', '#x', '/a.png', '//host/a.png', 'https://host/a.png', 'data:image/png;base64,AA', '../../a.png', './a.txt', '/api/attachments/pg/att/a.png']) {
      assert.equal(resolveImagePath(url, 'a/B.md'), null, url)
    }
  })

  test('an attachment is found by the page id with any number of steps up', () => {
    for (const url of [`../${attachment}`, `../../../../${attachment}`, `./${attachment}`]) assert.equal(resolveImagePath(url, 'a/B.md'), attachment)
    assert.equal(literalPath(`./${attachment}`, 'a/B.md'), `a/${attachment}`)
    assert.equal(resolveImagePath(`./.wikindie/attachments/${id(1)}/../../../x.png`, 'a/B.md'), 'a/x.png')
  })

  test('a written link leads back to the same file', () => {
    assert.equal(relativeImageUrl('a/b/C.md', attachment), `../../${attachment}`)
    assert.equal(relativeImageUrl('C.md', attachment), `./${attachment}`)
    assert.equal(relativeImageUrl('a/B.md', 'a/my shot (1).png'), './my%20shot%20%281%29.png')
    for (const target of ['a/снимок #1?.png', 'a/100%.png', 'a/b/c.png', 'z/&amp;.png', 'x.png']) {
      assert.equal(resolveImagePath(relativeImageUrl('a/b/C.md', target), 'a/b/C.md'), target)
    }
  })

  test('image types', () => {
    for (const name of ['a.png', 'a.JPG', 'a.jpeg', 'a.gif', 'a.webp', 'a.avif', 'a.svg']) assert.ok(isImagePath(name), name)
    for (const name of ['users.json', 'png', 'a.png.md', 'a.html']) assert.ok(!isImagePath(name), name)
  })
})

describe('links in Markdown', () => {
  const swap = (source) => rewriteImageUrls(source, (url) => (url.includes('old') ? 'NEW' : undefined))

  test('only the address changes', () => {
    const cases = [
      ['![a](./old.png)', '![a](NEW)'],
      ['![a]( ./old.png  "A title" )', '![a]( NEW  "A title" )'],
      ['![a](<./old one.png>)', '![a](NEW)'],
      ['![a](./old(1).png)', '![a](NEW)'],
      ['![a](./old\\(1\\).png)', '![a](NEW)'],
      ['![a [b](c)](./old.png)', '![a [b](c)](NEW)'],
      ['![a\\]](./old.png) ![b](./keep.png)', '![a\\]](NEW) ![b](./keep.png)'],
      ['[![a](./old.png)](./old.png)', '[![a](NEW)](./old.png)'],
      ['| a |\n|---|\n| ![a](./old.png) |', '| a |\n|---|\n| ![a](NEW) |'],
      ['- card\n  text ![a](./old.png)\r\n', '- card\n  text ![a](NEW)\r\n'],
      ['![a][ref]\n\n[ref]: ./old.png "T"\n', '![a][ref]\n\n[ref]: NEW "T"\n'],
    ]
    for (const [source, expected] of cases) assert.equal(swap(source), expected, source)
  })

  test('code, links and HTML are not touched', () => {
    for (const source of ['`![a](./old.png)`', '```\n![a](./old.png)\n```', '    ![a](./old.png)', '[a](./old.png)', '<img src="./old.png">', '\\![a](./old.png)']) assert.equal(swap(source), source)
  })

  test('every use of a file is seen', () => {
    const source = lines('![a](1.png) [b](2.png)', '', '[r]: 3.png', '', '<img src="4.png"><a href=\'5.png\'>x</a>', '', '`![x](6.png)`')
    assert.deepEqual(linkedUrls(source).sort(), ['1.png', '2.png', '3.png', '4.png', '5.png'])
    assert.deepEqual(imageUrls(source), ['1.png'])
  })
})

const clearSpace = async () => {
  for (const name of await fs.readdir(space)) await fs.rm(path.join(space, name), { recursive: true, force: true })
}
const put = async (file, content) => {
  await fs.mkdir(path.dirname(path.join(space, file)), { recursive: true })
  await fs.writeFile(path.join(space, file), content)
}
const get = (file) => fs.readFile(path.join(space, file), 'utf8')
const has = (file) => fs.access(path.join(space, file)).then(() => true, () => false)
const page = (digit, ...body) => lines('---', `id: ${id(digit)}`, 'date: 2026-12-23 # kept', '---', ...body, '')
const attachments = (digit) => `.wikindie/attachments/${id(digit)}`

describe('the image route', () => {
  let server
  let origin
  let role = 'readonly'

  before(async () => {
    const app = express()
    app.use((req, _res, next) => { req.user = { id: 'u', username: 'u', role }; next() })
    app.use('/api', imagesRouter)
    app.use(errorHandler)
    server = app.listen(0, '127.0.0.1')
    await once(server, 'listening')
    origin = `http://127.0.0.1:${server.address().port}/api`
  })
  after(() => server.close())
  beforeEach(async () => { role = 'readonly'; await clearSpace() })

  test('an image is served from next to its page, and checked again each time', async () => {
    await put('a/my shot (1).png', 'png')
    const response = await fetch(`${origin}/images/a/my%20shot%20(1).png`)
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('content-type'), 'image/png')
    assert.equal(response.headers.get('cache-control'), 'private, no-cache')
    assert.equal(await response.text(), 'png')
    // `fetch` of Node asks for a full answer here; a browser does not.
    const [again] = await once(http.get(`${origin}/images/a/my%20shot%20(1).png`, { headers: { 'If-None-Match': response.headers.get('etag') } }), 'response')
    again.resume()
    assert.equal(again.statusCode, 304)
  })

  test('attachments are served, and an SVG only as a download', async () => {
    await put(`${attachments(1)}/x.jpg`, 'jpg')
    await put('x.svg', '<svg/>')
    assert.equal((await fetch(`${origin}/images/${attachments(1)}/x.jpg`)).headers.get('content-type'), 'image/jpeg')
    const svg = await fetch(`${origin}/images/x.svg`)
    assert.equal(svg.headers.get('content-type'), 'image/svg+xml')
    assert.equal(svg.headers.get('content-disposition'), 'attachment')
    assert.match(svg.headers.get('content-security-policy'), /sandbox/)
  })

  test('private and other files are not', async () => {
    const outside = path.join(os.tmpdir(), `wikindie-outside-${process.pid}.png`)
    await fs.writeFile(outside, 'secret')
    await put('.wikindie/users.json', '{}')
    await put('.wikindie/secret.png', 'x')
    await put('.git/x.png', 'x')
    await put('a.txt', 'x')
    await put('folder.png/x.md', 'x')
    await fs.symlink(outside, path.join(space, 'out.png'))
    await fs.symlink(path.join(space, '.wikindie/users.json'), path.join(space, 'users.png'))
    const hidden = ['.wikindie/users.json', '.wikindie/secret.png', '.git/x.png', 'a.txt', 'folder.png', 'none.png', 'out.png', 'users.png', '..%2Fx.png', '.wikindie/attachments/..%2Fsecret.png', '.wikindie/attachments/%2e%2e%2Fsecret.png']
    for (const file of hidden) assert.equal((await fetch(`${origin}/images/${file}`)).status, 404, file)
    await fs.rm(outside)
  })

  test('moving images needs the right to write', async () => {
    await put('A.md', page(1, '![x](./x.png)'))
    await put('x.png', 'x')
    assert.equal((await fetch(`${origin}/page/A/images`, { method: 'POST' })).status, 403)
    assert.equal((await fetch(`${origin}/pages/images`, { method: 'POST' })).status, 403)
    role = 'editor'
    const { written, page: result } = await (await fetch(`${origin}/page/A/images`, { method: 'POST' })).json()
    assert.equal(written, 1)
    assert.equal(result.content.trim(), `![x](./${attachments(1)}/x.png)`)
  })
})

describe('moving images to attachments', () => {
  beforeEach(clearSpace)

  test('the image moves and only its address changes', async () => {
    await put('a/B/_Index.md', page(1, '*  odd   list', '', '![Экран](./my%20shot.png#w=300 "T")', '`![x](./my%20shot.png)`'))
    await put('a/B/my shot.png', 'one')
    const result = await adoptPageImages('a/B')
    assert.deepEqual(result, { moved: [{ page: 'a/B', from: 'a/B/my shot.png', to: `${attachments(1)}/my shot.png` }], skipped: [], written: 1, retry: false })
    assert.equal(await get('a/B/_Index.md'), page(1, '*  odd   list', '', `![Экран](../../${attachments(1)}/my%20shot.png#w=300 "T")`, '`![x](./my%20shot.png)`'))
    assert.equal(await get(`${attachments(1)}/my shot.png`), 'one')
    assert.equal(await has('a/B/my shot.png'), false)
    assert.equal((await adoptPageImages('a/B')).written, 0)
  })

  test('a file someone else links to stays', async () => {
    const uses = ['![x](./x.png)', '[open](x.png)', '<img src="X.png">', '[r]: ./x.png']
    for (const use of uses) {
      await clearSpace()
      await put('A.md', page(1, '![x](./x.png)'))
      await put('B.md', page(2, use))
      await put('x.png', 'x')
      await adoptPageImages('A')
      assert.ok(await has('x.png'), use)
      assert.ok(await has(`${attachments(1)}/x.png`), use)
    }
    await put('B.md', `---\nid: ${id(2)}\ncover: ./x.png\n---\n`)
    await put('A.md', page(1, '![x](./x.png)'))
    await adoptPageImages('A')
    assert.ok(await has('x.png'), 'frontmatter')
  })

  test('the last page that shows a shared image takes the original with it', async () => {
    await put('A.md', page(1, '![x](./x.png)'))
    await put('B.md', page(2, '![x](./x.png)'))
    await put('x.png', 'x')
    await adoptPageImages('A')
    await adoptPageImages('B')
    assert.deepEqual([await has('x.png'), await get(`${attachments(1)}/x.png`), await get(`${attachments(2)}/x.png`)], [false, 'x', 'x'])
  })

  test('a taken name: the same picture is reused, another one gets a number', async () => {
    await put('A.md', page(1, '![x](./x.png) ![y](./y.png)'))
    await put('x.png', 'new')
    await put('y.png', 'same')
    await put(`${attachments(1)}/x.png`, 'old')
    await put(`${attachments(1)}/y.png`, 'same')
    await adoptPageImages('A')
    assert.equal(await get(`${attachments(1)}/x.png`), 'old')
    assert.equal(await get(`${attachments(1)}/x-2.png`), 'new')
    assert.equal(await has(`${attachments(1)}/y-2.png`), false)
    assert.match(await get('A.md'), /x-2\.png\) !\[y\]\(.*\/y\.png\)/)
  })

  test('an old link that came back is updated again, never to another picture', async () => {
    const source = page(1, '![x](./x.png)')
    await put('A.md', source)
    await put('x.png', 'new')
    await put(`${attachments(1)}/x.png`, 'old')
    await adoptPageImages('A')
    await put('A.md', source)
    await adoptPageImages('A')
    assert.match(await get('A.md'), /x-2\.png/)
    // Not known from this run, as after a restart.
    await put('B.md', page(3, '![x](./b.png) ![y](./c.png)'))
    await put(`${attachments(3)}/b.png`, 'b')
    await put(`${attachments(3)}/c.png`, 'c')
    await put(`${attachments(3)}/c-2.png`, 'c2')
    const { skipped } = await adoptPageImages('B')
    assert.match(await get('B.md'), /attachments\/pg_3+\/b\.png\) !\[y\]\(\.\/c\.png\)/)
    assert.deepEqual(skipped, [{ path: 'B.md', reason: 'Image not found: c.png' }])
  })

  test('steps up are corrected for an attachment that exists', async () => {
    await put('a/_Index.md', page(7, 'x'))
    await put('a/b/_Index.md', page(8, 'x'))
    await put('a/b/C.md', page(1, `![x](../${attachments(1)}/x.png) ![y](../${attachments(1)}/y.png)`))
    await put(`${attachments(1)}/x.png`, 'x')
    const result = await adoptPageImages('a/b/C')
    assert.deepEqual([result.moved.length, result.written], [0, 1])
    assert.equal(await get('a/b/C.md'), page(1, `![x](../../${attachments(1)}/x.png) ![y](../${attachments(1)}/y.png)`))
  })

  test('missing, outside, private and conflicting files are left as they are', async () => {
    const source = page(1, '![a](./no.png) ![b](../../b.png) ![c](https://x.y/c.png) ![d](.hidden/d.png) ![e](/api/attachments/a/b/e.png)')
    await put('A.md', source)
    await put('.hidden/d.png', 'd')
    await adoptPageImages('A')
    assert.equal(await get('A.md'), source)
    const conflict = page(2, '<<<<<<< HEAD', '![x](./x.png)', '=======', '>>>>>>> b')
    await put('B.md', conflict)
    await put('x.png', 'x')
    assert.equal((await adoptPageImages('B')).skipped.length, 1)
    assert.equal(await get('B.md'), conflict)
    assert.ok(await has('x.png'))
  })

  test('a page without an id gets one', async () => {
    await put('A.md', '![x](./x.png)\n')
    await put('x.png', 'x')
    await adoptPageImages('A')
    const { id: created, content } = await readPage('A')
    assert.equal(content.trim(), `![x](./.wikindie/attachments/${created}/x.png)`)
    assert.ok(await has(`.wikindie/attachments/${created}/x.png`))
  })

  test('sections and card comments', async () => {
    await put('A/_Index.md', lines('---', `id: ${id(1)}`, 'sections:', '  - title: S', '    path: _sections/s.md', '---', 'x', ''))
    await put('A/_sections/s.md', '![s](./s.png)\n')
    await put('A/_sections/s.png', 's')
    await adoptPageImages('A')
    assert.equal(await get('A/_sections/s.md'), `![s](../../${attachments(1)}/s.png)\n`)

    await put('Board.md', lines('---', `id: ${id(2)}`, 'kanban: true', 'taskComments:', '  card_1:', '    - id: c', "      body: 'see ![c](./c.png)'", '---', '## Todo', '', '- Card', '  ![d](./d.png)', ''))
    await put('c.png', 'c')
    await put('d.png', 'd')
    await adoptPageImages('Board')
    const board = await get('Board.md')
    assert.ok(board.includes(`![c](./${attachments(2)}/c.png)`) && board.includes(`  ![d](./${attachments(2)}/d.png)`), board)
    assert.deepEqual([await has('c.png'), await has('d.png')], [false, false])
  })

  test('uploads linked by a relative path survive a save', async () => {
    const upload = `${attachments(1)}/att_${'a'.repeat(32)}/x.png`
    await put('A.md', page(1, 'x'))
    await put(upload, 'x')
    await writePage('A', `![x](./${upload})\n`, {})
    assert.ok(await has(upload))
    await writePage('A', 'x\n', {})
    assert.equal(await has(upload), false)
  })

  test('old links to uploads become relative when a page is saved', async () => {
    const upload = `pg_${'1'.repeat(32)}/att_${'a'.repeat(32)}`
    const old = `/api/attachments/${upload}`
    await put(`.wikindie/attachments/${upload}/image (7).png`, 'x')
    await put(`.wikindie/attachments/${upload}/f.pdf`, 'x')
    await put('a/_Index.md', page(7, 'x'))
    await put('a/B.md', page(1, 'x'))
    const kept = `![gone](/api/attachments/pg_${'1'.repeat(32)}/att_${'b'.repeat(32)}/x.png) [f](${old}/f.pdf) \`![x](${old}/image%20(7).png)\``
    const saved = await writePage('a/B', `![x](${old}/image%20\\(7\\).png#w=300) ${kept}\n`, {})
    const expected = `![x](../.wikindie/attachments/${upload}/image%20%287%29.png#w=300) ${kept}`
    assert.equal(saved.content.trim(), expected)
    assert.ok(await has(`.wikindie/attachments/${upload}/image (7).png`))
    // The same for a file written on disk, and from the Utils tab.
    for (const run of [() => adoptPageImages('a/B'), adoptAllImages]) {
      await put('a/B.md', page(1, `![x](${old}/image%20(7).png#w=300) ${kept}`))
      const { moved, written } = await run()
      assert.deepEqual([moved.length, written], [0, 1])
      assert.equal(await get('a/B.md'), page(1, expected))
    }
  })

  test('resaving all documents moves images first', async () => {
    await put('A.md', page(1, '* one', '', '![x](./x.png)![y](./y.png)'))
    await put('x.png', 'x')
    await put('y.png', 'y')
    const { resaved, images } = await resaveAll()
    assert.deepEqual([resaved, images.moved.length, images.written], [1, 2, 1])
    assert.equal(await get('A.md'), page(1, '- one', '', `![x](./${attachments(1)}/x.png)`, '', `![y](./${attachments(1)}/y.png)`).replace('date:', 'title: A\ndate:'))
  })

  test('all pages at once', async () => {
    await put('A.md', page(1, '![x](./x.png)'))
    await put('b/_Index.md', page(7, 'x'))
    await put('b/C.md', page(2, '![x](../x.png) ![n](./none.png)'))
    await put('Broken.md', '---\na: [\n---\n![x](./x2.png)\n')
    await put('x.png', 'x')
    const { moved, skipped } = await adoptAllImages()
    assert.equal(moved.length, 2)
    assert.deepEqual(skipped.map((item) => item.path).sort(), ['Broken', 'b/C.md'])
    assert.equal(await has('x.png'), false)
  })
})

describe('moving pages', () => {
  beforeEach(clearSpace)
  const shows = async (file) => {
    const [url] = imageUrls(await get(file))
    const target = literalPath(url, file)
    assert.ok(target && (await has(target)), `${file}: ${url}`)
    return target
  }

  test('a single page', async () => {
    await put('A.md', page(1, '![x](./x.png)'))
    await put('x.png', 'x')
    await put('b/_Index.md', page(2, 'b'))
    await movePage('A', 'b/A')
    assert.equal(await shows('b/A.md'), `${attachments(1)}/x.png`)
  })

  test('a folder with children, and a page outside that shows an image from it', async () => {
    await put('A/_Index.md', page(1, '![x](./x.png)'))
    await put('A/x.png', 'x')
    await put('A/Child.md', page(2, '![y](./img/y.png)'))
    await put('A/img/y.png', 'y')
    await put('A/Other.md', page(3, `![z](../${attachments(3)}/z.png)`))
    await put(`${attachments(3)}/z.png`, 'z')
    await put('Out.md', page(4, '![y](./A/img/y.png)'))
    await put('b/_Index.md', page(5, 'b'))
    await movePage('A', 'b/A')
    assert.equal(await shows('b/A/_Index.md'), `${attachments(1)}/x.png`)
    assert.equal(await shows('b/A/Child.md'), 'b/A/img/y.png')
    assert.match(await get('b/A/Child.md'), /\(\.\/img\/y\.png\)/)
    assert.equal(await shows('b/A/Other.md'), `${attachments(3)}/z.png`)
    assert.equal(await shows('Out.md'), 'b/A/img/y.png')
  })

  test('a page with unreadable frontmatter still moves', async () => {
    await put('A.md', '---\na: [\n---\n![x](./x.png)\n')
    await put('b/_Index.md', page(2, 'b'))
    await movePage('A', 'b/A')
    assert.ok(await has('b/A.md'))
  })

  test('a page that becomes a folder', async () => {
    await put('a/_Index.md', page(7, 'x'))
    await put('a/B.md', page(1, `![x](../${attachments(1)}/x.png)`))
    await put(`${attachments(1)}/x.png`, 'x')
    await createChildPage('a/B', 'Child')
    assert.equal(await shows('a/B/_Index.md'), `${attachments(1)}/x.png`)
  })
})

describe('waiting for quiet', () => {
  beforeEach(clearSpace)
  const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
  const until = async (check) => {
    for (let i = 0; i < 100; i += 1) {
      if (await check()) return
      await pause(20)
    }
    assert.fail('did not happen in time')
  }

  test('a page and an image, in either order', async () => {
    const queue = createImageQueue(60)
    await put('A.md', page(1, '![x](./x.png)'))
    queue.changed('A.md')
    await pause(120)
    assert.match(await get('A.md'), /\.\/x\.png/)
    await put('x.png', 'x')
    queue.changed('x.png')
    await until(async () => (await get('A.md')).includes('attachments') && !(await has('x.png')))
    await put('y.png', 'y')
    await put('B.md', page(2, '![y](./y.png)'))
    queue.changed('y.png')
    queue.changed('B.md')
    await until(async () => (await get('B.md')).includes('attachments') && !(await has('y.png')))
    queue.close()
  })

  test('each change of the page or the image starts the wait again', async () => {
    const queue = createImageQueue(150)
    await put('A.md', page(1, '![x](./x.png)'))
    await put('x.png', 'x')
    queue.changed('A.md')
    for (let i = 0; i < 4; i += 1) {
      queue.changed('x.png')
      await pause(80)
    }
    assert.ok(await has('x.png'))
    await until(async () => !(await has('x.png')))
    queue.close()
  })

  test('private files and other types are ignored', async () => {
    const queue = createImageQueue(10)
    await put('A.md', page(1, '![x](./x.png)'))
    await put('x.png', 'x')
    for (const file of ['.wikindie/attachments/a.png', '.git/A.md', 'a.txt']) queue.changed(file)
    await pause(60)
    assert.ok(await has('x.png'))
    queue.close()
  })
})
