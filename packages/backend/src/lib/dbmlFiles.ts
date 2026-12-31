// File access for `.dbml` schemas. They are not pages: no frontmatter, no page id.

import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import { Worker } from 'node:worker_threads'
import { parseDbml, type DbmlParseResult } from './dbml.js'
import { applyGroups } from './dbmlGroups.js'
import { layoutPath, mergeLayout, parseChange, parseLayout, readLayout, serializeLayout, writeLayout, type DbmlLayout } from './dbmlLayout.js'
import { AppError, notFound } from './errors.js'
import { deleteItem, ensureMoveTargetParent, isReadOnlyDir, moveItem, readOnlyError, safePath } from './files.js'

export const GENERATED_MARKER = '@generated'

export interface DbmlDocument extends DbmlParseResult {
  source: string
  /** Hash of the source, sent back on save to detect changes made on disk. */
  version: string
  generated: boolean
  /** The file is in a folder without `_Index.md`, so nothing about it is saved. */
  readOnly?: boolean
  layout: DbmlLayout
  /** Why the layout file could not be used; positions are then not saved. */
  layoutError?: string
  /** Why the groups of the schema were not moved to the layout. */
  groupConflict?: string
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
// It is matched by content: a changed file can keep its size and modification time.
const parsed = new Map<string, { version: string; result: DbmlParseResult }>()

/** Above this size a parse takes long enough (about 150 ms) to stall other requests. */
const WORKER_THRESHOLD = 100_000

// Under tsx (dev and tests) this module is still TypeScript, and so are its neighbors.
const extension = import.meta.url.endsWith('.ts') ? '.ts' : '.js'

function parseInWorker(source: string): Promise<DbmlParseResult> {
  return new Promise((resolve, reject) => {
    const workerData = { source, parser: new URL(`./dbml${extension}`, import.meta.url).href }
    const worker = new Worker(new URL(`./dbmlWorker${extension}`, import.meta.url), { workerData })
    worker.once('message', resolve)
    worker.once('error', reject)
    // Settling twice is a no-op, so this only matters if the worker died silently.
    worker.once('exit', (code) => reject(new Error(`DBML parser exited with code ${code}`)))
  })
}

async function parseSource(source: string): Promise<DbmlParseResult> {
  if (source.length < WORKER_THRESHOLD) return parseDbml(source)
  try {
    return await parseInWorker(source)
  } catch (error) {
    // A slow answer beats none, for example on a Node that cannot load the TypeScript worker.
    console.warn('DBML worker failed, parsing on the main thread:', error)
    return parseDbml(source)
  }
}

export async function readDbmlDocument(input: string): Promise<DbmlDocument> {
  const relativePath = dbmlPath(input)
  const source = await readDbmlSource(relativePath)
  const version = sourceVersion(source)
  let cached = parsed.get(relativePath)
  if (cached?.version !== version) {
    cached = { version, result: await parseSource(source) }
    parsed.set(relativePath, cached)
  }
  const { layout, error } = await readLayout(relativePath)
  const { model, errors } = cached.result
  // Groups taken from the schema reach the file with the next saved change.
  const grouped = model ? applyGroups(model, layout) : { model, layout, conflict: undefined }
  const readOnly = await isReadOnlyDir(folderOf(relativePath))
  return {
    ...(readOnly ? { readOnly } : {}),
    source,
    version,
    generated: hasGeneratedMarker(source),
    model: grouped.model,
    errors,
    layout: grouped.layout,
    ...(error ? { layoutError: error } : {}),
    ...(grouped.conflict ? { groupConflict: grouped.conflict } : {}),
  }
}

// One save at a time per file: each reads the layout, changes it and writes it back.
const queues = new Map<string, Promise<unknown>>()

function inTurn<T>(key: string, task: () => Promise<T>) {
  const run = (queues.get(key) ?? Promise.resolve()).then(task)
  queues.set(key, run.catch(() => undefined))
  return run
}

export async function saveDbmlLayout(input: string, body: unknown) {
  const change = parseChange(body)
  const relativePath = dbmlPath(input)
  return inTurn(relativePath, async () => {
    await assertWritable(relativePath)
    const { model, layout, layoutError } = await readDbmlDocument(relativePath)
    // Cleaning up against a schema that did not parse would drop every position.
    if (!model) throw new AppError(422, 'The schema has errors, so positions were not saved')
    if (layoutError) throw new AppError(409, `${layoutError} Positions were not saved.`)
    const text = serializeLayout(mergeLayout(layout, change, model))
    await writeLayout(relativePath, text)
    return parseLayout(text).layout
  })
}

/** Only tools outside Wikindie may protect a file, so typed markers lose their `@`. */
const withoutMarker = (source: string) => source.replace(/@+(?=generated)/g, '')

async function assertWritable(relativePath: string) {
  if (await isReadOnlyDir(folderOf(relativePath))) throw readOnlyError()
}

/** Reads the file on disk: what the client sent says nothing about protection. */
async function readEditable(relativePath: string) {
  await assertWritable(relativePath)
  const source = await readDbmlSource(relativePath)
  if (hasGeneratedMarker(source)) throw new AppError(403, 'This file is @generated, so it cannot be changed here')
  return source
}

export async function writeDbmlDocument(input: string, body: unknown) {
  const { source, baseVersion } = (body ?? {}) as { source?: unknown; baseVersion?: unknown }
  if (typeof source !== 'string' || typeof baseVersion !== 'string') throw new AppError(400, 'Expected source and baseVersion')
  const relativePath = dbmlPath(input)
  await inTurn(relativePath, async () => {
    const current = await readEditable(relativePath)
    if (sourceVersion(current) !== baseVersion) throw new AppError(409, 'The file changed on disk')
    await fs.writeFile(safePath(relativePath), withoutMarker(source), 'utf8')
  })
  return readDbmlDocument(relativePath)
}

const statOrNothing = (relativePath: string) =>
  fs.stat(safePath(relativePath)).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return undefined
    throw error
  })

/** Taken by another file. A case-only rename finds itself, which is not taken. */
async function isTaken(target: string, source: string) {
  const [there, here] = await Promise.all([statOrNothing(target), statOrNothing(source)])
  return Boolean(there && !(here && there.ino === here.ino && there.dev === here.dev))
}

const folderOf = (relativePath: string) => relativePath.split('/').slice(0, -1).join('/')

export async function moveDbml(input: string, newInput: string) {
  const from = dbmlPath(input)
  const to = dbmlPath(newInput)
  await inTurn(from, async () => {
    await readEditable(from)
    if (from === to) return
    if ((await isTaken(to, from)) || (await isTaken(layoutPath(to), layoutPath(from)))) throw new AppError(409, 'A file with that name already exists')
    await assertWritable(to)
    const folder = folderOf(to)
    if (folder && folder !== folderOf(from)) {
      // A folder without a page of its own is a fine home for a schema.
      await ensureMoveTargetParent(folder).catch(async (error) => {
        if (!(await statOrNothing(folder))?.isDirectory()) throw error
      })
    }
    await moveItem(from, to)
    if (await statOrNothing(layoutPath(from))) await moveItem(layoutPath(from), layoutPath(to))
    parsed.delete(from)
  })
  return to
}

export async function deleteDbml(input: string) {
  const relativePath = dbmlPath(input)
  await inTurn(relativePath, async () => {
    await readEditable(relativePath)
    await deleteItem(relativePath)
    await deleteItem(layoutPath(relativePath))
    parsed.delete(relativePath)
  })
}
