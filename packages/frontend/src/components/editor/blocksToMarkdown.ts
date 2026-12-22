import type { BlockNoteEditor } from '@blocknote/core'
import type { Root } from 'hast'
import type { List, Nodes, Root as MarkdownRoot } from 'mdast'
import rehypeParse from 'rehype-parse'
import rehypeRemark from 'rehype-remark'
import remarkGfm from 'remark-gfm'
import remarkStringify, { type Options } from 'remark-stringify'
import { unified } from 'unified'
import { SKIP, visit } from 'unist-util-visit'

// BlockNote calls remark-stringify with no options and offers no way to pass any,
// so its Markdown export uses `*` bullets and a blank line between items. This is
// the same pipeline as `blocksToMarkdownLossy` with the list style fixed.

type Join = NonNullable<Options['join']>[number]

/** Whether a list may start on the line right after a paragraph without changing meaning. */
function canFollowText(list: List) {
  // An empty item cannot interrupt a paragraph, and a bare `-` under text reads
  // as a heading underline. Autosave hits this right after Enter.
  const first = list.children[0]
  const empty = !first?.children.some((child) => child.type !== 'paragraph' || child.children.length > 0)
  // An ordered list can interrupt a paragraph only when it starts at 1.
  return !empty && (!list.ordered || (list.start ?? 1) === 1)
}

const tightLists: Join = (left, right, parent) => {
  if (left.type === 'listItem' && right.type === 'listItem') return 0
  if (parent.type !== 'listItem' || left.type !== 'paragraph' || right.type !== 'list') return undefined
  return canFollowText(right) ? 0 : 1
}

// Equivalents of BlockNote's three private rehype plugins.
function blockNoteCleanup() {
  return (tree: Root) => {
    visit(tree, 'element', (node, index, parent) => {
      if (parent && index !== undefined) {
        // Markdown has no underline: keep the text, drop the tag.
        if (node.tagName === 'u') {
          parent.children.splice(index, 1, ...node.children)
          return [SKIP, index]
        }
        if (node.tagName === 'video') {
          const src = node.properties.src || node.properties.dataUrl || ''
          const name = node.properties.title || node.properties.dataName || ''
          parent.children[index] = { type: 'text', value: `![${name}](${src})` }
          return undefined
        }
      }
      // A checkbox needs its text on the same line, separated by a space.
      node.children.forEach((child, childIndex) => {
        const next = node.children[childIndex + 1]
        if (child.type !== 'element' || child.tagName !== 'input' || child.properties.type !== 'checkbox') return
        if (next?.type !== 'element' || next.tagName !== 'p') return
        next.tagName = 'span'
        next.children.unshift({ type: 'text', value: ' ' })
      })
      return undefined
    })
  }
}

// An empty line between two bullet items splits them into two lists. Markdown
// cannot hold that line, and the serializer would mark the second list with `*`.
function mergeSplitLists() {
  const merge = (node: Nodes) => {
    if (!('children' in node)) return
    const children: Nodes[] = []
    for (const child of node.children as Nodes[]) {
      const previous = children.at(-1)
      if (previous?.type === 'list' && child.type === 'list' && !previous.ordered && !child.ordered) {
        previous.children.push(...child.children)
      } else {
        children.push(child)
      }
    }
    node.children = children as typeof node.children
    children.forEach(merge)
  }
  return (tree: MarkdownRoot) => merge(tree)
}

export function htmlToMarkdown(html: string) {
  return String(
    unified()
      .use(rehypeParse, { fragment: true })
      .use(blockNoteCleanup)
      .use(rehypeRemark)
      .use(mergeSplitLists)
      .use(remarkGfm)
      .use(remarkStringify, {
        bullet: '-',
        rule: '-',
        handlers: { text: (node: { value: string }) => node.value },
        join: [tightLists],
      })
      .processSync(html),
  )
}

export function blocksToMarkdown(editor: Pick<BlockNoteEditor<any, any, any>, 'blocksToHTMLLossy' | 'document'>) {
  return htmlToMarkdown(editor.blocksToHTMLLossy(editor.document))
}
