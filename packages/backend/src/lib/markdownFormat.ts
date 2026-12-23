import type { List, Node, Nodes, Root, RootContent, Table } from 'mdast'
import remarkGfm from 'remark-gfm'
import remarkParse from 'remark-parse'
import remarkStringify, { type Options } from 'remark-stringify'
import { unified } from 'unified'

// The style of the frontend's `components/editor/blocksToMarkdown.ts`, applied to
// Markdown without the editor, which drops raw HTML and rewrites wiki links.
// Only blocks are laid out again; the text inside them stays as written.
// `scripts/check-resave.mjs` checks that the two styles agree.

type Join = NonNullable<Options['join']>[number]

/** Text written out as it is. It takes the place of nodes we do not want rewritten. */
interface Verbatim extends Node {
  type: 'verbatim'
  value: string
}

declare module 'mdast' {
  interface RootContentMap { verbatim: Verbatim }
  interface PhrasingContentMap { verbatim: Verbatim }
}

/** Whether a list may start on the line right after a paragraph without changing meaning. */
function canFollowText(list: List) {
  const first = list.children[0]
  const empty = !first?.children.some((child) => child.type !== 'paragraph' || child.children.length > 0)
  return !empty && (!list.ordered || (list.start ?? 1) === 1)
}

const tightBlocks: Join = (left, right, parent) => {
  if (left.type === 'listItem' && right.type === 'listItem') return 0
  // Link definitions stay in the groups they were written in.
  if (left.type === 'verbatim' && right.type === 'verbatim') return left.position?.end.line === (right.position?.start.line ?? 0) - 1 ? 0 : 1
  if (parent.type !== 'listItem' || left.type !== 'paragraph') return undefined
  // `---` right under text is a heading underline.
  if (right.type === 'thematicBreak') return 1
  if (right.type !== 'list') return undefined
  return canFollowText(right) ? 0 : 1
}

const parser = unified().use(remarkParse).use(remarkGfm)
const serializer = unified()
  .use(remarkGfm)
  .use(remarkStringify, {
    bullet: '-',
    rule: '-',
    join: [tightBlocks],
    handlers: { verbatim: (node: Verbatim) => node.value },
  })

/** The source of a node without the indent and `>` its lines carry inside lists and quotes. */
function sourceOf(node: Nodes, source: string, quotes: number) {
  const { start, end } = node.position ?? {}
  if (start?.offset === undefined || end?.offset === undefined) throw new Error(`No position for ${node.type}`)
  // Indent past the node's own column belongs to the text.
  const prefix = new RegExp(`^(?:[ \\t]*>){0,${quotes}}[ \\t]{0,${start.column - 1}}`)
  return source
    .slice(start.offset, end.offset)
    .split('\n')
    .map((line, index) => (index ? line.replace(prefix, '') : line))
    .join('\n')
    .trim()
}

function headingText(raw: string) {
  const atx = raw.match(/^#{1,6}(?=\s|$)/)
  if (!atx) return raw.replace(/\n[^\n]*$/, '').trim()
  return raw.slice(atx[0].length).replace(/(^|[ \t])#+$/, '').trim()
}

const hasExtraCells = (table: Table) => table.children.some((row) => row.children.length > table.children[0].children.length)

/** Puts the original text in place of everything whose inside must not be rewritten. */
function keepText(parent: Nodes, source: string, quotes = 0) {
  if (!('children' in parent)) return
  const depth = parent.type === 'blockquote' ? quotes + 1 : quotes
  parent.children = (parent.children as RootContent[]).map((node) => {
    const raw = () => sourceOf(node, source, depth)
    if (node.type === 'definition') return { type: 'verbatim', value: raw(), position: node.position }
    // Rendering ignores cells past the last column. Laying them out would add a column.
    if (node.type === 'table' && hasExtraCells(node)) return { type: 'verbatim', value: raw(), position: node.position }
    if (node.type === 'paragraph' || node.type === 'heading' || node.type === 'tableCell') {
      if (!node.children.length) return node
      let text = raw()
      if (node.type === 'heading') text = headingText(text)
      // The parser counts the checkbox as text unless plain text follows it.
      const inner = node.children[0].position?.start.offset
      if (parent.type === 'listItem' && parent.checked != null && inner !== node.position?.start.offset) text = text.replace(/^\[[ xX]\]\s+/, '')
      if (node.type === 'tableCell') text = text.replace(/^\|/, '').replace(/(?<!\\)\|$/, '').trim()
      return { ...node, children: [{ type: 'verbatim', value: text }] }
    }
    keepText(node, source, depth)
    return node
  }) as typeof parent.children
}

/** Images with nothing between them are blocks that an earlier editor put on one line. */
function separateImages(parent: Nodes) {
  if (!('children' in parent)) return
  parent.children = (parent.children as RootContent[]).flatMap((node) => {
    separateImages(node)
    if (node.type !== 'paragraph' || !node.children.every((child) => child.type === 'image')) return [node]
    return node.children.map((image) => ({ ...node, children: [image], position: image.position }))
  }) as typeof parent.children
}

/** What a document says, without what formatting may change: positions, blank lines in lists, missing table cells. */
function meaning(root: Root) {
  return JSON.stringify(root, function (key, value) {
    if (key === 'position' || key === 'spread') return undefined
    if (value?.type === 'table') {
      const table = value as Table
      const columns = table.children[0].children.length
      return {
        ...table,
        children: table.children.map((row) => ({
          ...row,
          children: [...row.children, ...Array.from({ length: Math.max(0, columns - row.children.length) }, () => ({ type: 'tableCell', children: [] }))],
        })),
      }
    }
    return value
  })
}

/** Markdown in the standard style, or `null` when the result would not mean the same. */
export function formatMarkdown(markdown: string): string | null {
  const source = markdown.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  const tree = parser.parse(source)
  separateImages(tree)
  const before = meaning(tree)
  keepText(tree, source)
  const text = serializer.stringify(tree).trimEnd()
  const result = text ? `${text}\n` : ''
  return meaning(parser.parse(result)) === before ? result : null
}
