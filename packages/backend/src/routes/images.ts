import { Router } from 'express'
import { readPage } from '../lib/files.js'
import { adoptAllImages, adoptPageImages, imageFile } from '../lib/images.js'
import { requirePermission } from '../middleware/permissions.js'

export const imagesRouter = Router()

const joinedPath = (value: unknown) => (Array.isArray(value) ? value.join('/') : String(value ?? ''))

imagesRouter.get('/images/*path', requirePermission('read'), async (req, res) => {
  const { fullPath, contentType } = await imageFile(joinedPath(req.params.path))
  res.setHeader('Content-Type', contentType)
  // An SVG opened on its own could run scripts on our origin. Inside `<img>` it cannot.
  res.setHeader('Content-Disposition', contentType === 'image/svg+xml' ? 'attachment' : 'inline')
  res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox")
  // The file can be replaced at any time, so the browser asks again and gets a 304.
  res.sendFile(fullPath, { dotfiles: 'allow', cacheControl: false, headers: { 'Cache-Control': 'private, no-cache' } })
})

/** Before a page is edited: the editor must not save links to images that are about to move. */
imagesRouter.post('/page/*path/images', requirePermission('write'), async (req, res) => {
  const pagePath = joinedPath(req.params.path)
  const { written } = await adoptPageImages(pagePath)
  res.json({ written, page: await readPage(pagePath) })
})

imagesRouter.post('/pages/images', requirePermission('write'), async (_req, res) => {
  const { moved, skipped, written } = await adoptAllImages()
  res.json({ moved, skipped, written })
})
