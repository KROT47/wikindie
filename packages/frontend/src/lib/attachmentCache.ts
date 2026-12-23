import { resolveImagePath } from '../../../backend/src/lib/imagePaths'
import { api, isAttachmentUrl } from './api'

// Shared, session-lived cache of attachment URL -> object URL. Both the editor
// (resolveFileUrl) and the Markdown preview resolve through here, so an image
// is fetched and turned into an object URL once and reused across every mount.
// Attachments are immutable (unique att_ id per upload), so entries never go stale.
const cache = new Map<string, Promise<string>>()

export function resolveAttachmentObjectUrl(url: string): Promise<string> {
  const existing = cache.get(url)
  if (existing) return existing

  const pending = api
    .attachmentBlob(url)
    .then((blob) => URL.createObjectURL(blob))
    .catch((error) => {
      cache.delete(url)
      throw error
    })

  cache.set(url, pending)
  return pending
}

// Images linked by a relative path can be replaced on disk, so each use asks the
// server again. An unchanged one keeps its object URL.
const images = new Map<string, { version: string; url: string }>()

async function resolveImageObjectUrl(path: string) {
  const { blob, version } = await api.image(path)
  const known = images.get(path)
  if (known && version && known.version === version) return known.url
  const url = URL.createObjectURL(blob)
  images.set(path, { version, url })
  return url
}

/** The object URL of a file of the workspace linked from `sourceFile`, or null for any other address. */
export function resolveFileObjectUrl(url: string, sourceFile: string): Promise<string> | null {
  if (isAttachmentUrl(url)) return resolveAttachmentObjectUrl(url)
  const image = sourceFile ? resolveImagePath(url, sourceFile) : null
  return image ? resolveImageObjectUrl(image) : null
}
