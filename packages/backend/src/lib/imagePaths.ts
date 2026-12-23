// Paths of images in the workspace and the relative links to them. The frontend
// imports this module at run time: keep it free of Node APIs.

export const ATTACHMENTS_DIR = '.wikindie/attachments'

const IMAGE_FILE = /\.(png|jpe?g|gif|webp|avif|svg)$/i
// The page id makes this path unique, so it is found with any number of `../` before it.
const ATTACHMENT_IN_PATH = /(?:^|\/)(\.wikindie\/attachments\/pg_[a-f0-9]{32}\/(?!.*(?:^|\/)\.\.(?:\/|$)).+)$/
// How images uploaded in the editor used to be linked. Other Markdown viewers cannot open it.
const ATTACHMENT_URL = /^\/api\/attachments\/(pg_[a-f0-9]{32}\/att_[a-f0-9]{32}\/[^/?#]+)/

export const isImagePath = (path: string) => IMAGE_FILE.test(path)

export const isAttachmentPath = (path: string) => path.startsWith(`${ATTACHMENTS_DIR}/`)

/** The Markdown file of a page. Links on the page are relative to it. */
export const pageFile = (pagePath: string, index: boolean) => (index ? `${pagePath}/_Index.md` : `${pagePath}.md`)

/** The file part of a relative URL, or null for an absolute one. */
function relativePart(url: string) {
  if (!url || /^(?:[a-z][a-z0-9+.-]*:|[/\\#?])/i.test(url)) return null
  const path = url.split(/[?#]/)[0]
  try {
    return decodeURIComponent(path)
  } catch {
    return path
  }
}

function join(folder: string[], path: string) {
  const parts = [...folder]
  for (const part of path.split('/')) {
    if (!part || part === '.') continue
    if (part !== '..') parts.push(part)
    else if (parts.pop() === undefined) return null
  }
  return parts.join('/')
}

/** The workspace path a relative URL in `file` names, or null if it leads elsewhere. */
export function literalPath(url: string, file: string) {
  const path = relativePart(url)
  return path === null ? null : join(file.split('/').slice(0, -1), path)
}

/** The image a URL in `file` means. An attachment is found even if the page has moved since. */
export function resolveImagePath(url: string, file: string) {
  const uploaded = url.match(ATTACHMENT_URL)?.[1]
  if (uploaded) return resolveImagePath(`./${ATTACHMENTS_DIR}/${uploaded}`, '')
  const attachment = relativePart(url)?.match(ATTACHMENT_IN_PATH)?.[1]
  const path = attachment === undefined ? literalPath(url, file) : join([], attachment)
  return path && isImagePath(path) ? path : null
}

// Letters outside ASCII stay readable. Parentheses would end the link.
const encodeSegment = (segment: string) =>
  segment.replace(/[\x00-\x7f]+/g, (text) => encodeURIComponent(text).replace(/[()]/g, (item) => (item === '(' ? '%28' : '%29')))

/** The link to `target` from the Markdown file `file`. */
export function relativeImageUrl(file: string, target: string) {
  const from = file.split('/').slice(0, -1)
  const to = target.split('/')
  let common = 0
  while (common < from.length && common < to.length - 1 && from[common] === to[common]) common += 1
  const ups = from.length - common
  return [...(ups ? Array<string>(ups).fill('..') : ['.']), ...to.slice(common).map(encodeSegment)].join('/')
}
