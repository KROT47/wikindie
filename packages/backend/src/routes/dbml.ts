import { Router } from 'express'
import { readDbmlDocument, saveDbmlLayout } from '../lib/dbmlFiles.js'
import { requirePermission } from '../middleware/permissions.js'

export const dbmlRouter = Router()

const joinedPath = (value: unknown) => (Array.isArray(value) ? value.join('/') : String(value ?? ''))

dbmlRouter.get('/dbml/*path', requirePermission('read'), async (req, res) => {
  res.json(await readDbmlDocument(joinedPath(req.params.path)))
})

dbmlRouter.put('/dbml-layout/*path', requirePermission('write'), async (req, res) => {
  res.json({ layout: await saveDbmlLayout(joinedPath(req.params.path), req.body) })
})
