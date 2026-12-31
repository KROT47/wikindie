import type { Dirent } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { hasGeneratedMarker } from './dbmlFiles.js'
import { folderTitle } from './pageTitle.js'
import { SPACE_DIR, isHiddenPage, pageIdFromFrontmatter, readPageMarkdownByPath, safePath } from './files.js'

export interface TreeNode {
  id?: string
  name: string
  title: string
  path: string
  index?: boolean
  /** A folder without `_Index.md`. */
  virtual?: boolean
  /** In a folder without `_Index.md`, or that folder itself. */
  readOnly?: boolean
  type: 'page' | 'board' | 'dbml'
  generated?: boolean
  icon?: string
  order?: number
  children?: TreeNode[]
}

async function readFrontmatter(relativePath: string) {
  try {
    return (await readPageMarkdownByPath(relativePath)).frontmatter
  } catch {
    return {}
  }
}

function displayNameFromPath(relativePath: string) {
  const parts = relativePath.split('/').filter(Boolean)
  return parts.length ? parts[parts.length - 1] : 'Home'
}

function orderFromFrontmatter(frontmatter: Record<string, unknown>) {
  const order = Number(frontmatter.order)
  return Number.isFinite(order) ? order : undefined
}

function sortNodes(nodes: TreeNode[]) {
  return nodes.sort((a, b) => {
    const orderA = a.order ?? Number.POSITIVE_INFINITY
    const orderB = b.order ?? Number.POSITIVE_INFINITY
    return orderA - orderB || a.title.localeCompare(b.title)
  })
}

/** The page tree without schemas, for clients that can only read pages. */
export function withoutDbml(nodes: TreeNode[]): TreeNode[] {
  return nodes.filter((node) => node.type !== 'dbml').map((node) => (node.children ? { ...node, children: withoutDbml(node.children) } : node))
}

/** The pages of a folder named as a leaf page and lacking an index of its own. */
async function leafChildren(pagePath: string, siblings: Dirent[], readOnly: boolean) {
  const name = displayNameFromPath(pagePath)
  if (!siblings.some((entry) => entry.isDirectory() && entry.name === name && name !== '_sections')) return []
  if (await fs.stat(safePath(`${pagePath}/_Index.md`)).then(() => true, () => false)) return []
  return buildTree(pagePath, readOnly)
}

export async function buildTree(relativePath = '', readOnly = false): Promise<TreeNode[]> {
  const locked = readOnly ? { readOnly } : {}
  const dir = safePath(relativePath)
  const entries = await fs.readdir(dir, { withFileTypes: true })

  const nodes: TreeNode[] = []
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue

    const rel = path.relative(SPACE_DIR, path.join(dir, entry.name)).replaceAll(path.sep, '/')
    if (entry.isDirectory()) {
      if (entry.name === '_sections') continue
      const indexPath = `${rel}/_Index.md`
      try {
        await fs.stat(safePath(indexPath))
        const frontmatter = await readFrontmatter(indexPath)
        if (isHiddenPage(indexPath, frontmatter)) continue
        const children = await buildTree(rel)
        const order = orderFromFrontmatter(frontmatter)
        nodes.push({
          id: pageIdFromFrontmatter(frontmatter),
          name: entry.name,
          title: String(frontmatter.title ?? entry.name),
          path: rel,
          index: true,
          type: frontmatter.kanban === true ? 'board' : 'page',
          icon: typeof frontmatter.icon === 'string' ? frontmatter.icon : undefined,
          ...(order !== undefined ? { order } : {}),
          children,
        })
      } catch {
        // Beside a page of the same name the folder holds that page's children.
        if (entries.some((other) => other.isFile() && other.name === `${entry.name}.md`)) continue
        const children = await buildTree(rel, true)
        if (children.length) nodes.push({ name: entry.name, title: folderTitle(entry.name), path: rel, index: true, virtual: true, readOnly: true, type: 'page', children })
      }
      continue
    }

    if (entry.isFile() && entry.name.endsWith('.dbml')) {
      const source = await fs.readFile(safePath(rel), 'utf8').catch(() => '')
      nodes.push({ name: entry.name, title: entry.name, path: rel, index: false, type: 'dbml', generated: hasGeneratedMarker(source), ...locked, children: [] })
      continue
    }

    if (!entry.name.endsWith('.md') || entry.name === '_Index.md') continue
    const pagePath = rel.replace(/\.md$/, '')
    const frontmatter = await readFrontmatter(rel)
    if (isHiddenPage(rel, frontmatter)) continue
    const name = displayNameFromPath(pagePath)
    const order = orderFromFrontmatter(frontmatter)
    nodes.push({
      id: pageIdFromFrontmatter(frontmatter),
      name,
      title: String(frontmatter.title ?? name),
      path: pagePath,
      index: false,
      type: frontmatter.kanban === true ? 'board' : 'page',
      icon: typeof frontmatter.icon === 'string' ? frontmatter.icon : undefined,
      ...(order !== undefined ? { order } : {}),
      ...locked,
      children: await leafChildren(pagePath, entries, readOnly),
    })
  }

  return sortNodes(nodes)
}
