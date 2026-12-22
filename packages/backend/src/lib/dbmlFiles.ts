// File access for `.dbml` schemas. They are not pages: no frontmatter, no page id.

import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import { parseDbml, type DbmlParseResult } from './dbml.js'
import { AppError, notFound } from './errors.js'
import { safePath } from './files.js'

export const GENERATED_MARKER = '@generated'

export interface DbmlDocument extends DbmlParseResult {
  source: string
  /** Hash of the source, sent back on save to detect changes made on disk. */
  version: string
  generated: boolean
}

/** The workspace-relative path of a schema, or an error if it may not be one. */
export function dbmlPath(input: string) {
  const clean = input.replaceAll('\\', '/').replace(/^\/+/, '')
  // Dot segments cover traversal and private folders such as `.wikindie`.
  if (!clean.endsWith('.dbml') || clean.split('/').some((part) => !part || part.startsWith('.'))) {
    throw new AppError(400, 'Not a DBML file path')
  }
  return clean
}

/** Whether a comment in the source contains `@generated`. Strings are skipped. */
export function hasGeneratedMarker(source: string) {
  // Alternation order matters: each string form is consumed before a comment can
  // start inside it. Only the two comment forms are captured.
  const tokens = /'''(?:\\[\s\S]|(?!''')[^\\])*'''|'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"|`[^`]*`|(\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$))/g
  for (const match of source.matchAll(tokens)) {
    if (match[1]?.includes(GENERATED_MARKER)) return true
  }
  return false
}

export const sourceVersion = (source: string) => createHash('sha1').update(source).digest('hex')

export async function readDbmlSource(input: string) {
  const relativePath = dbmlPath(input)
  try {
    return await fs.readFile(safePath(relativePath), 'utf8')
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'ENOENT' || code === 'EISDIR' || code === 'ENOTDIR') throw notFound('DBML file not found')
    throw error
  }
}

// Parsing is synchronous and repeats on every open, so keep the last result per file.
const parsed = new Map<string, { stamp: string; result: DbmlParseResult }>()

export async function readDbmlDocument(input: string): Promise<DbmlDocument> {
  const relativePath = dbmlPath(input)
  const source = await readDbmlSource(relativePath)
  const stat = await fs.stat(safePath(relativePath))
  const stamp = `${stat.mtimeMs}:${stat.size}`
  let cached = parsed.get(relativePath)
  if (cached?.stamp !== stamp) {
    cached = { stamp, result: await parseDbml(source) }
    parsed.set(relativePath, cached)
  }
  return { source, version: sourceVersion(source), generated: hasGeneratedMarker(source), ...cached.result }
}
