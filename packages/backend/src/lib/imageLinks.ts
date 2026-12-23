// Finds and replaces the addresses of images in Markdown. Only the address
// changes: the text around it stays byte for byte as written.

import type { Definition, Nodes } from 'mdast'
import remarkGfm from 'remark-gfm'
import remarkParse from 'remark-parse'
import { unified } from 'unified'

const parser = unified().use(remarkParse).use(remarkGfm)

function walk(node: Nodes, visit: (node: Nodes) => void) {
  visit(node)
  if ('children' in node) for (const child of node.children) walk(child, visit)
}

const DESTINATION = String.raw`<(?:\\.|[^<>\\\n])*>|(?:\\.|[^\s\\<])(?:\\.|[^\s\\])*`
const TITLE = String.raw`(?:\s+(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\((?:\\.|[^()\\])*\)))?`
const IMAGE_END = new RegExp(String.raw`^(\]\(\s*)(${DESTINATION}?)${TITLE}\s*\)$`)
const DEFINITION = new RegExp(String.raw`^(\[(?:\\.|[^\]\\])+\]:\s*)(${DESTINATION})${TITLE}\s*$`)

/** What the parser reads as the address, with escapes and entities resolved. */
function addressOf(destination: string) {
  let url: string | undefined
  walk(parser.parse(`![](${destination})`), (node) => {
    if (node.type === 'image') url ??= node.url
  })
  return url
}

interface Address { url: string; start: number; end: number }

/** Where the address of an image or a definition stands in the source. */
function locate(source: string, node: Extract<Nodes, { url: string }>): Address | undefined {
  const start = node.position?.start.offset
  const end = node.position?.end.offset
  if (start === undefined || end === undefined) return undefined
  const text = source.slice(start, end)
  const found = (match: RegExpMatchArray | null, offset: number) => {
    if (!match || addressOf(match[2]) !== node.url) return undefined
    const from = start + offset + match[1].length
    return { url: node.url, start: from, end: from + match[2].length }
  }
  if (node.type === 'definition') return found(text.match(DEFINITION), 0)
  // The alternative text can hold `](` too, so take the first one that reads as the end of this image.
  for (let at = text.indexOf(']('); at >= 0; at = text.indexOf('](', at + 1)) {
    const address = found(text.slice(at).match(IMAGE_END), at)
    if (address) return address
  }
  return undefined
}

function imageAddresses(markdown: string) {
  const addresses: Address[] = []
  const definitions = new Map<string, Definition>()
  const references = new Set<string>()
  const add = (node: Extract<Nodes, { url: string }>) => {
    const address = locate(markdown, node)
    if (address) addresses.push(address)
  }
  walk(parser.parse(markdown), (node) => {
    if (node.type === 'image') add(node)
    else if (node.type === 'imageReference') references.add(node.identifier)
    // The first definition of a name is the one in use.
    else if (node.type === 'definition' && !definitions.has(node.identifier)) definitions.set(node.identifier, node)
  })
  for (const name of references) {
    const definition = definitions.get(name)
    if (definition) add(definition)
  }
  return addresses.sort((a, b) => a.start - b.start)
}

export const imageUrls = (markdown: string) => imageAddresses(markdown).map((address) => address.url)

/** Gives images the address `replace` returns; `undefined` keeps the one they have. */
export function rewriteImageUrls(markdown: string, replace: (url: string) => string | undefined) {
  let result = ''
  let cursor = 0
  for (const { url, start, end } of imageAddresses(markdown)) {
    const next = replace(url)
    if (next === undefined || next === url) continue
    result += markdown.slice(cursor, start) + next
    cursor = end
  }
  return result + markdown.slice(cursor)
}

/** Every address the text points at: images, links and HTML attributes. */
export function linkedUrls(markdown: string) {
  const urls: string[] = []
  walk(parser.parse(markdown), (node) => {
    if ('url' in node) urls.push(node.url)
    if (node.type !== 'html') return
    for (const match of node.value.matchAll(/\b(?:src|href)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi)) urls.push(match[1] ?? match[2] ?? match[3])
  })
  return urls
}
