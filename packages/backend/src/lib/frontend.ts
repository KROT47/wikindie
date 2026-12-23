import express from 'express'
import path from 'node:path'

/** Serves the built frontend from `publicDir`. */
export function serveFrontend(publicDir: string) {
  const router = express.Router()
  router.use(express.static(publicDir))
  // A tab opened before an update asks for files of the earlier build. The app page in their
  // place would be cached under the file's name and fail as a script.
  router.use('/assets', (_req, res) => {
    res.status(404).set('Cache-Control', 'no-store').type('text').send('Not found')
  })
  router.get('*splat', (_req, res) => res.sendFile(path.join(publicDir, 'index.html')))
  return router
}
