// Images linked by a relative path. They are served from where they lie, and moved
// to `.wikindie/attachments/<page id>/`, where a move of the page does not reach them.

import fs from 'node:fs/promises'
import path from 'node:path'
import matter from 'gray-matter'
import { AppError, notFound } from './errors.js'
import { SPACE_DIR, isReadOnlyFile, isReadOnlyPage, normalizePagePath, parseSections, readPageMarkdownByPath, resolvePageStoragePath, safePath } from './files.js'
import { imageUrls, linkedUrls, rewriteImageUrls } from './imageLinks.js'
import { ATTACHMENTS_DIR, isAttachmentPath, isImagePath, literalPath, relativeImageUrl, resolveImagePath } from './imagePaths.js'
import { markdownFiles } from './resave.js'

export interface MovedImage { page: string; from: string; to: string }
export interface SkippedImage { path: string; reason: string }

export interface AdoptResult {
  moved: MovedImage[]
  skipped: SkippedImage[]
  /** How many Markdown files got new links. */
  written: number
  /** A file changed while its images were being moved, so it was left for the next try. */
  retry: boolean
}

const CONTENT_TYPES: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  svg: 'image/svg+xml',
}

const isMissing = (error: unknown) => ['ENOENT', 'ENOTDIR', 'EISDIR'].includes((error as NodeJS.ErrnoException).code ?? '')
const isHidden = (relativePath: string) => relativePath.split('/').some((part) => part.startsWith('.'))
const read = (relativePath: string) => fs.readFile(safePath(relativePath), 'utf8')

/** An image file as the browser may ask for it. Hidden folders are private, attachments aside. */
export async function imageFile(input: string) {
  const parts = input.replaceAll('\\', '/').split('/')
  const visible = isAttachmentPath(parts.join('/')) ? parts.slice(2) : parts
  if (visible.some((part) => !part || part.startsWith('.')) || !isImagePath(input)) throw notFound('Image not found')
  try {
    // A link on disk must not lead out of the workspace or into its private folders.
    const fullPath = await fs.realpath(safePath(parts.join('/')))
    const real = path.relative(await fs.realpath(SPACE_DIR), fullPath).replaceAll(path.sep, '/')
    if (real.startsWith('../') || path.isAbsolute(real) || (isHidden(real) && !isAttachmentPath(real))) throw notFound('Image not found')
    if (!(await fs.stat(fullPath)).isFile()) throw notFound('Image not found')
    return { fullPath, contentType: CONTENT_TYPES[path.extname(input).slice(1).toLowerCase()] }
  } catch (error) {
    if (!(error instanceof AppError) && isMissing(error)) throw notFound('Image not found')
    throw error
  }
}

/** A Markdown file split into what holds links: the text, and card comments in the frontmatter. */
function parseFile(raw: string) {
  // Without options `matter` answers a second read of broken frontmatter from its cache.
  const { content, data } = matter(raw, {})
  const threads = data.taskComments && typeof data.taskComments === 'object' ? Object.values(data.taskComments as Record<string, unknown>) : []
  const comments = threads.flat().filter((item): item is { body: string } => typeof (item as { body?: unknown } | null)?.body === 'string')
  return { content, data, comments, header: raw.slice(0, raw.length - content.length) }
}

function imagesOf(raw: string) {
  const { content, comments } = parseFile(raw)
  return [content, ...comments.map((comment) => comment.body)].flatMap(imageUrls)
}

function rewriteFile(raw: string, replace: (url: string) => string | undefined) {
  const { content, data, comments, header } = parseFile(raw)
  const body = rewriteImageUrls(content, replace)
  let commentsChanged = false
  for (const comment of comments) {
    const next = rewriteImageUrls(comment.body, replace)
    commentsChanged ||= next !== comment.body
    comment.body = next
  }
  // Written as it was where possible: saving frontmatter again changes its dates and drops its comments.
  return commentsChanged ? `${matter.stringify(body, data).trimEnd()}\n` : header + body
}

/** Writes the file unless it is gone or no longer says `before`. */
async function replaceFile(relativePath: string, before: string, after: string) {
  let handle
  try {
    handle = await fs.open(safePath(relativePath), 'r+')
  } catch (error) {
    if (isMissing(error)) return false
    throw error
  }
  try {
    if ((await handle.readFile('utf8')) !== before) return false
    const data = Buffer.from(after)
    await handle.write(data, 0, data.length, 0)
    await handle.truncate(data.length)
    return true
  } finally {
    await handle.close()
  }
}

/** A link to `target` that keeps what `url` says after the path, such as the width. */
const relinked = (url: string, file: string, target: string) => relativeImageUrl(file, target) + url.slice(url.split(/[?#]/)[0].length)

async function isRealFile(relativePath: string) {
  try {
    return (await fs.lstat(safePath(relativePath))).isFile()
  } catch (error) {
    if (isMissing(error)) return false
    throw error
  }
}

async function sameContent(a: string, b: string) {
  const [first, second] = await Promise.all([a, b].map((file) => fs.readFile(safePath(file)).catch(() => null)))
  return Boolean(first && second && first.equals(second))
}

/** Text about to be saved in `file`, with uploaded images linked by a relative path. */
export async function withRelativeAttachments(markdown: string, file: string) {
  if (!markdown.includes('/api/attachments/')) return markdown
  const links = new Map<string, string>()
  for (const url of new Set(imageUrls(markdown))) {
    const image = url.startsWith('/api/attachments/') ? resolveImagePath(url, file) : null
    if (image && (await isRealFile(image))) links.set(url, relinked(url, file, image))
  }
  return rewriteImageUrls(markdown, (url) => links.get(url))
}

/** Copies an image to the folder of its page. The same picture is not stored twice. */
async function copyToAttachments(image: string, folder: string) {
  const { name, ext } = path.posix.parse(image)
  await fs.mkdir(safePath(folder), { recursive: true })
  for (let number = 1; ; number += 1) {
    const target = `${folder}/${name}${number > 1 ? `-${number}` : ''}${ext}`
    try {
      await fs.copyFile(safePath(image), safePath(target), fs.constants.COPYFILE_EXCL)
      return target
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
      if (await sameContent(image, target)) return target
    }
  }
}

// Where images went, so that a page written again with its old links finds them.
const movedTo = new Map<string, string>()
const moveKey = (pageId: string, image: string) => `${pageId}\0${image}`

/** The attachment a link to a moved image means, or nothing if that is a guess. */
async function findMoved(pageId: string, image: string, folder: string) {
  const known = movedTo.get(moveKey(pageId, image))
  if (known && (await isRealFile(known))) return known
  const { base, name, ext } = path.posix.parse(image)
  const names = await fs.readdir(safePath(folder)).catch((): string[] => [])
  const numbered = names.some((item) => item.startsWith(`${name}-`) && item.endsWith(ext) && /^\d+$/.test(item.slice(name.length + 1, item.length - ext.length)))
  return names.includes(base) && !numbered ? `${folder}/${base}` : undefined
}

const sectionOwner = (file: string) => file.match(/^(.+?)\/_sections\//)?.[1]
export const pageOfFile = (file: string) => sectionOwner(file) ?? normalizePagePath(file)

// A file system may ignore case and the way accents are written, so a match has to as well.
const comparable = (file: string) => file.normalize('NFC').toLowerCase()

/** Every file some page points at, by any kind of link. */
async function linkedFiles() {
  const files = new Set<string>()
  for (const file of await markdownFiles()) {
    const raw = await read(file).catch(() => '')
    let texts = [raw]
    try {
      const { content, comments, header } = parseFile(raw)
      texts = [content, ...comments.map((comment) => comment.body)]
      // Other tools keep image paths in the frontmatter too.
      for (const word of header.split(/[\s"'[\],]+/)) if (isImagePath(word)) texts.push(`[x](<${word}>)`)
    } catch {
      // Unreadable frontmatter: read the whole file as text.
    }
    for (const url of texts.flatMap(linkedUrls)) {
      const target = literalPath(url, file)
      if (target) files.add(comparable(target))
    }
  }
  return files
}

const never = () => false
const errorText = (error: unknown) => (error instanceof Error ? error.message.split('\n')[0] : String(error))

async function adopt(pagePath: string, isBusy: (path: string) => boolean): Promise<AdoptResult> {
  const result: AdoptResult = { moved: [], skipped: [], written: 0, retry: false }
  if (await isReadOnlyPage(pagePath)) return result
  const page = await resolvePageStoragePath(pagePath)
  const { frontmatter } = await readPageMarkdownByPath(page.relativePath, false)
  const sections = parseSections(frontmatter).map((section) => `${page.pagePath}/${section.path}`.replace(/\/+/g, '/'))

  for (const file of new Set([page.relativePath, ...sections])) {
    // A file still being changed gets its own turn.
    if (isBusy(file) || (file !== page.relativePath && !(await isRealFile(file)))) continue
    if (!imagesOf(await read(file)).some((url) => resolveImagePath(url, file))) continue
    if (/^<{7}(?: |$)/m.test(await read(file))) {
      result.skipped.push({ path: file, reason: 'It has unresolved merge conflicts' })
      continue
    }
    // Giving the page an id rewrites its file, so read the text after that.
    const { id } = await readPageMarkdownByPath(page.relativePath)
    const folder = `${ATTACHMENTS_DIR}/${id}`
    const raw = await read(file)
    const links = new Map<string, string>()
    const moved: MovedImage[] = []

    for (const url of new Set(imagesOf(raw))) {
      const image = resolveImagePath(url, file)
      if (!image || isBusy(image)) continue
      let target: string | undefined
      if (isAttachmentPath(image)) {
        if (await isRealFile(image)) target = image
      } else if (isHidden(image)) {
        continue
      } else if (await isRealFile(image)) {
        target = await copyToAttachments(image, folder)
        movedTo.set(moveKey(id, image), target)
        if (!moved.some((item) => item.from === image)) moved.push({ page: page.pagePath, from: image, to: target })
      } else {
        target = await findMoved(id, image, folder)
      }
      if (!target) result.skipped.push({ path: file, reason: `Image not found: ${image}` })
      else if (literalPath(url, file) !== target) links.set(url, relinked(url, file, target))
    }

    if (!links.size) continue
    if (await replaceFile(file, raw, rewriteFile(raw, (url) => links.get(url)))) {
      result.written += 1
      result.moved.push(...moved)
    } else {
      result.retry = true
    }
  }
  return result
}

/** Removes images that were copied, unless something still points at them or they have changed since. */
async function removeOriginals(moved: MovedImage[]) {
  if (!moved.length) return
  const linked = await linkedFiles()
  for (const { from, to } of moved) {
    if (!linked.has(comparable(from)) && (await sameContent(from, to))) await fs.rm(safePath(from), { force: true })
  }
}

let last: Promise<unknown> = Promise.resolve()

/** One at a time: two pages can share an image, and each run looks at all pages before removing one. */
function inTurn<T>(task: () => Promise<T>) {
  const run = last.then(task)
  last = run.catch(() => undefined)
  return run
}

/** Moves the images of a page and its sections to the page's attachments and updates their links. */
export function adoptPageImages(pagePath: string, isBusy: (path: string) => boolean = never) {
  return inTurn(async () => {
    const result = await adopt(pagePath, isBusy)
    await removeOriginals(result.moved)
    return result
  })
}

/** Moves the images of a page that is about to move itself. A page that cannot be read still moves. */
export async function adoptBeforeMove(pagePath: string) {
  try {
    await adoptPageImages(pagePath)
  } catch (error) {
    console.warn(`Could not move the images of ${pagePath}: ${errorText(error)}`)
  }
}

/** Moves the images of every page of the workspace. */
export function adoptAllImages() {
  return inTurn(async () => {
    const result: AdoptResult = { moved: [], skipped: [], written: 0, retry: false }
    for (const pagePath of new Set((await markdownFiles()).map(pageOfFile))) {
      try {
        const { moved, skipped, written, retry } = await adopt(pagePath, never)
        result.moved.push(...moved)
        result.skipped.push(...skipped)
        result.written += written
        if (retry) result.skipped.push({ path: pagePath, reason: 'It was changed at the same time' })
      } catch (error) {
        console.warn(`Could not move the images of ${pagePath}: ${errorText(error)}`)
        result.skipped.push({ path: pagePath, reason: 'The page or its images could not be read or written' })
      }
    }
    await removeOriginals(result.moved)
    return result
  })
}

/** Pages that show an image. */
export async function pagesUsingImage(image: string) {
  const pages = new Set<string>()
  for (const file of await markdownFiles()) {
    try {
      const shown = imagesOf(await read(file)).map((url) => resolveImagePath(url, file))
      if (shown.some((item) => item && comparable(item) === comparable(image))) pages.add(pageOfFile(file))
    } catch {
      // A file that cannot be read shows nothing.
    }
  }
  return [...pages]
}

/** Updates image links after a file or folder moved: in what moved, and in pages that show an image from it. */
export async function followMove(from: string, to: string) {
  const moved = (file: string, source: string, target: string) => (file === source || file.startsWith(`${source}/`) ? target + file.slice(source.length) : file)
  for (const file of await markdownFiles()) {
    try {
      if (await isReadOnlyFile(file)) continue
      const raw = await read(file)
      const before = moved(file, to, from)
      const next = rewriteFile(raw, (url) => {
        const image = resolveImagePath(url, before)
        if (!image) return undefined
        const target = moved(image, from, to)
        if ((file === before && target === image) || literalPath(url, file) === target) return undefined
        return relinked(url, file, target)
      })
      if (next !== raw) await replaceFile(file, raw, next)
    } catch (error) {
      // The page has moved already. A link that could not be updated must not undo that.
      console.warn(`Could not update the image links of ${file}: ${errorText(error)}`)
    }
  }
}
