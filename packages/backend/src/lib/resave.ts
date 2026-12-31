import fs from 'node:fs/promises'
import { isDeepStrictEqual } from 'node:util'
import matter from 'gray-matter'
import { AGENT_INSTRUCTIONS_PATH, joinStoragePath, pageTitleFromPath, safePath, isReadOnlyFile } from './files.js'
import { adoptAllImages, type AdoptResult } from './images.js'
import { parseKanban, serializeKanban } from './kanban.js'
import { formatMarkdown } from './markdownFormat.js'
import { pageTitle } from './pageTitle.js'

export interface ResaveResult {
  resaved: number
  unchanged: number
  /** Files left as they were, because formatting could have changed what they say. */
  skipped: Array<{ path: string; reason: string }>
  /** What moving images to attachments did before that. */
  images: Omit<AdoptResult, 'retry'>
}

class SkipError extends Error {}

/** Every Markdown file of the workspace, sections included. */
export async function markdownFiles(dir = ''): Promise<string[]> {
  const entries = await fs.readdir(safePath(dir), { withFileTypes: true })
  const found = await Promise.all(
    entries
      .filter((entry) => !entry.name.startsWith('.'))
      .map((entry) => {
        const relativePath = joinStoragePath(dir, entry.name)
        if (entry.isDirectory()) return markdownFiles(relativePath)
        return entry.isFile() && entry.name.endsWith('.md') ? [relativePath] : []
      }),
  )
  return found.flat().sort()
}

// `matter` without options answers a second read of broken frontmatter from its
// cache, with no error and no data.
const parseFile = (raw: string) => {
  try {
    return matter(raw, {})
  } catch {
    throw new SkipError('Its frontmatter cannot be read')
  }
}

const words = (text: string) => text.toLowerCase().split(/\s+/).filter(Boolean).sort().join(' ')

/** A board has its own format. Its parser ignores what is not a column or a card, so check that nothing is lost. */
function formatBoard(content: string) {
  const board = parseKanban(content)
  const result = `${serializeKanban(board).trimEnd()}\n`
  if (JSON.stringify(parseKanban(result)) !== JSON.stringify(board)) throw new SkipError('Formatting would change its cards')
  if (words(result) !== words(content)) throw new SkipError('This board has text outside its columns and cards')
  return result
}

function formatPage(content: string) {
  const result = formatMarkdown(content)
  if (result === null) throw new SkipError('Formatting would change its meaning')
  return result
}

/** Sections and the agent instructions are not shown under a title of their own. */
const hasTitle = (file: string) => !file.includes('/_sections/') && file !== AGENT_INSTRUCTIONS_PATH && file !== '_Index.md'

/** The frontmatter with the title the page should have. Its other lines stay as written. */
function withTitle(header: string, data: Record<string, unknown>, file: string) {
  if (!hasTitle(file) || (data.title != null && typeof data.title !== 'string')) return header
  const title = pageTitle(data.title, pageTitleFromPath(file))
  if (title === data.title?.trim()) return header
  const line = matter.stringify('', { title }).split('---\n')[1]
  if (!header.trim()) return `---\n${line}---\n`
  const next = /^title:/m.test(header)
    ? header.replace(/^title:[^\n]*\n/m, () => line)
    : header.replace(/^id:[^\n]*\n/m.test(header) ? /^id:[^\n]*\n/m : /^---[^\n]*\n/, (start) => start + line)
  try {
    // Anything but a plain line, such as a title over several lines, is left alone.
    return isDeepStrictEqual(matter(next, {}).data, { ...data, title }) ? next : header
  } catch {
    return header
  }
}

function formatFile(raw: string, file: string) {
  const { content, data } = parseFile(raw)
  // Keep the frontmatter as written: saving it again would turn dates into timestamps and drop comments.
  const header = withTitle(raw.slice(0, raw.length - content.length), data, file)
  const body = data.kanban === true ? formatBoard(content) : formatPage(content)
  const result = header + body
  if (parseFile(result).content !== body) throw new SkipError('Its first line would be read as frontmatter')
  return result
}

async function resaveFiles(): Promise<ResaveResult> {
  const { moved, skipped, written } = await adoptAllImages()
  const result: ResaveResult = { resaved: 0, unchanged: 0, skipped: [], images: { moved, skipped, written } }
  for (const relativePath of await markdownFiles()) {
    try {
      if (await isReadOnlyFile(relativePath)) {
        result.skipped.push({ path: relativePath, reason: 'It is in a folder without _Index.md' })
        continue
      }
      const raw = await fs.readFile(safePath(relativePath), 'utf8')
      const formatted = formatFile(raw, relativePath)
      if (formatted === raw) {
        result.unchanged += 1
        continue
      }
      await fs.writeFile(safePath(relativePath), formatted, 'utf8')
      result.resaved += 1
    } catch (error) {
      if (!(error instanceof SkipError)) console.error(`Could not resave ${relativePath}:`, error)
      result.skipped.push({ path: relativePath, reason: error instanceof SkipError ? error.message : 'The file could not be read, formatted or written' })
    }
  }
  return result
}

let running: Promise<ResaveResult> | undefined

/** Moves images to attachments, then rewrites every Markdown file in the standard style and gives pages a title. A call during a run gets that run's result. */
export function resaveAll() {
  running ??= resaveFiles().finally(() => { running = undefined })
  return running
}
