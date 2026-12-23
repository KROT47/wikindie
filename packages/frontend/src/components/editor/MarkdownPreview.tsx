import { Children, isValidElement, useEffect, useMemo, useState, type ComponentPropsWithoutRef, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { api, isAttachmentUrl } from '../../lib/api'
import { createRemarkHeadingIds } from '../../lib/anchors'
import { pageFile } from '../../../../backend/src/lib/imagePaths'
import { resolveFileObjectUrl } from '../../lib/attachmentCache'
import { findTreeNode, previewNavigationHref } from '../../lib/paths'
import { useFilesStore } from '../../lib/store'
import { parseImageWidth } from './imageWidths'
import { CodeBlock } from './CodeBlock'
import { MermaidDiagram } from './MermaidDiagram'
import { CopyAnchorButton } from './CopyAnchorButton'
import { remarkBreakTags } from '../../lib/lineBreaks'
import { preparePreviewMarkdown } from './wikiReferences'

function isExternalUrl(href: string) {
  return /^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith('//')
}

function internalPathFor(href: string, pagePath: string, index: boolean): string | null {
  const preview = previewNavigationHref(href, pagePath, index)
  if (preview) return preview
  if (!href) return null
  try {
    const url = new URL(href, window.location.origin)
    if (url.origin === window.location.origin && url.pathname.startsWith('/page/')) {
      return url.pathname + url.search + url.hash
    }
  } catch {
    // not a parseable URL, fall through
  }
  // Malformed protocol-only forms (e.g. "https:///page/Foo") can come from
  // typed paths that are missing a recognised scheme. Do not match real hosts.
  const malformedProtocolPath = href.match(/^[a-z][a-z0-9+.-]*:\/\/(\/page\/.*)$/i)
  if (malformedProtocolPath) return malformedProtocolPath[1]
  return null
}

function filenameFromUrl(url: string) {
  try {
    const parts = new URL(url, window.location.origin).pathname.split('/').filter(Boolean)
    return decodeURIComponent(parts[parts.length - 1] ?? 'attachment')
  } catch {
    return 'attachment'
  }
}

function WikiImage({ src = '', alt = '', style, sourceFile, ...props }: React.ImgHTMLAttributes<HTMLImageElement> & { sourceFile: string }) {
  const { src: cleanSrc, width } = parseImageWidth(src)
  // Undefined while loading, null when the file cannot be loaded.
  const [resolvedSrc, setResolvedSrc] = useState<string | null>()
  const failed = resolvedSrc === null

  useEffect(() => {
    // Never render the address of a workspace file: an <img> cannot send the bearer
    // token, and a relative one would be read from the address of the page.
    const file = resolveFileObjectUrl(cleanSrc, sourceFile)
    if (!file) {
      setResolvedSrc(cleanSrc)
      return
    }

    let cancelled = false
    setResolvedSrc(undefined)
    file
      .then((objectUrl) => { if (!cancelled) setResolvedSrc(objectUrl) })
      .catch(() => { if (!cancelled) setResolvedSrc(null) })

    return () => { cancelled = true }
  }, [cleanSrc, sourceFile])

  const sizeStyle = width ? { width, maxWidth: '100%', ...style } : style

  if (failed) {
    return <span className="inline-block rounded border border-border bg-surface px-2 py-1 text-xs text-text-muted">Image unavailable{alt ? `: ${alt}` : ''}</span>
  }
  if (!resolvedSrc) {
    return <span className="inline-block h-24 w-40 max-w-full animate-pulse rounded bg-border/40 align-middle" style={width ? { width, height: undefined } : undefined} aria-label={alt || 'Loading image'} />
  }
  return <img src={resolvedSrc} alt={alt} style={sizeStyle} {...props} />
}

function nodeText(children: ReactNode): string {
  return Children.toArray(children).map((child) => {
    if (typeof child === 'string' || typeof child === 'number') return String(child)
    if (isValidElement<{ children?: ReactNode }>(child)) return nodeText(child.props.children)
    return ''
  }).join('')
}

function fencedCode(children: ReactNode) {
  const code = Children.toArray(children).find((child) => isValidElement(child) && child.type === 'code')
  if (!isValidElement<{ className?: string; children?: ReactNode }>(code)) return null
  return {
    tag: /(?:^|\s)language-(\S+)/.exec(code.props.className ?? '')?.[1] ?? '',
    source: nodeText(code.props.children).replace(/\n$/, ''),
  }
}

function AttachmentLink({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) {
  const handleClick = async (event: React.MouseEvent<HTMLAnchorElement>) => {
    event.preventDefault()
    const objectUrl = URL.createObjectURL(await api.attachmentBlob(href))
    const link = document.createElement('a')
    link.href = objectUrl
    link.download = filenameFromUrl(href)
    document.body.appendChild(link)
    link.click()
    link.remove()
    URL.revokeObjectURL(objectUrl)
  }

  return <a href={href} onClick={handleClick} {...props}>{children}</a>
}

type HeadingLevel = 1 | 2 | 3 | 4 | 5 | 6

function MarkdownHeading({
  level,
  pagePath,
  children,
  node: _node,
  ...props
}: ComponentPropsWithoutRef<'h2'> & {
  level: HeadingLevel
  pagePath: string
  node?: unknown
}) {
  const Tag = `h${level}` as 'h2'
  const anchorId = typeof props.id === 'string' && props.id ? props.id : undefined
  const name = nodeText(children).trim() || 'heading'
  return (
    <Tag {...props} id={anchorId} className={`group scroll-my-0 ${props.className ?? ''}`.trim()}>
      {children}
      {pagePath && anchorId ? <CopyAnchorButton variant="heading" pagePath={pagePath} anchorId={anchorId} name={name} /> : null}
    </Tag>
  )
}

function headingComponent(level: HeadingLevel, pagePath: string) {
  return function Heading(props: ComponentPropsWithoutRef<'h2'> & { node?: unknown }) {
    return <MarkdownHeading level={level} pagePath={pagePath} {...props} />
  }
}

export function MarkdownPreview({
  content,
  compact = false,
  frameless = false,
  pagePath = '',
  pageIndex,
  sourceFile,
  headingIds,
}: {
  content: string
  compact?: boolean
  frameless?: boolean
  pagePath?: string
  pageIndex?: boolean
  /** The file the text comes from, when it is not the file of the page. */
  sourceFile?: string
  headingIds?: readonly string[]
}) {
  const tree = useFilesStore((state) => state.tree)
  const index = pageIndex ?? Boolean(findTreeNode(tree, pagePath)?.index)
  const file = sourceFile ?? (pagePath ? pageFile(pagePath, index) : '')
  const source = useMemo(() => preparePreviewMarkdown(content), [content])
  const remarkPlugins = useMemo(
    () => (headingIds ? [remarkGfm, remarkBreakTags, createRemarkHeadingIds(headingIds)] : [remarkGfm, remarkBreakTags]),
    [headingIds],
  )
  const components = useMemo(() => ({
    h1: headingComponent(1, pagePath),
    h2: headingComponent(2, pagePath),
    h3: headingComponent(3, pagePath),
    h4: headingComponent(4, pagePath),
    h5: headingComponent(5, pagePath),
    h6: headingComponent(6, pagePath),
    a: ({ href = '', children, ...props }: ComponentPropsWithoutRef<'a'>) => {
      const internal = internalPathFor(href, pagePath, index)
      if (internal) return <Link to={internal}>{children}</Link>
      if (isAttachmentUrl(href)) return <AttachmentLink href={href} {...props}>{children}</AttachmentLink>
      if (isExternalUrl(href)) return <a href={href} target="_blank" rel="noreferrer" {...props}>{children}</a>
      return <a href={href} {...props}>{children}</a>
    },
    img: ({ src = '', alt = '', ...props }: ComponentPropsWithoutRef<'img'>) => <WikiImage src={src} alt={alt} sourceFile={file} {...props} />,
    pre: ({ children }: { children?: ReactNode }) => {
      const code = fencedCode(children)
      if (!code) return <pre>{children}</pre>
      if (code.tag === 'mermaid') return <MermaidDiagram source={code.source} />
      return <CodeBlock source={code.source} tag={code.tag} />
    },
    table: ({ children, ...props }: ComponentPropsWithoutRef<'table'>) => (
      <div className="markdown-table-scroll">
        <table {...props}>{children}</table>
      </div>
    ),
  }), [file, index, pagePath])

  return (
    <article className={`markdown-preview ${compact ? 'markdown-preview-compact text-sm' : ''} text-text ${frameless ? '' : 'rounded-md border border-border bg-surface p-5'}`}>
      <ReactMarkdown remarkPlugins={remarkPlugins} components={components}>
        {source}
      </ReactMarkdown>
    </article>
  )
}
