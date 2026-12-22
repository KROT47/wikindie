import { Router } from 'express'
import { deleteDbml, moveDbml, readDbmlDocument, saveDbmlLayout, writeDbmlDocument } from '../lib/dbmlFiles.js'
import { AppError } from '../lib/errors.js'
import { requirePermission } from '../middleware/permissions.js'

export const dbmlRouter = Router()

const joinedPath = (value: unknown) => (Array.isArray(value) ? value.join('/') : String(value ?? ''))

dbmlRouter.get('/dbml/*path', requirePermission('read'), async (req, res) => {
  res.json(await readDbmlDocument(joinedPath(req.params.path)))
})

dbmlRouter.put('/dbml-layout/*path', requirePermission('write'), async (req, res) => {
  res.json({ layout: await saveDbmlLayout(joinedPath(req.params.path), req.body) })
})

dbmlRouter.put('/dbml/*path', requirePermission('write'), async (req, res) => {
  res.json(await writeDbmlDocument(joinedPath(req.params.path), req.body))
})

dbmlRouter.patch('/dbml/*path/move', requirePermission('write'), async (req, res) => {
  const { newPath } = (req.body ?? {}) as { newPath?: unknown }
  if (typeof newPath !== 'string') throw new AppError(400, 'Expected newPath')
  res.json({ path: await moveDbml(joinedPath(req.params.path), newPath) })
})

dbmlRouter.delete('/dbml/*path', requirePermission('delete'), async (req, res) => {
  await deleteDbml(joinedPath(req.params.path))
  res.json({ ok: true })
})
