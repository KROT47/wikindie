// Checks how the backend serves the built frontend.
//
//   node scripts/check-frontend-files.mjs

import assert from 'node:assert/strict'
import { once } from 'node:events'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { after, before, test } from 'node:test'
import express from 'express'
import { register } from 'tsx/esm/api'

register()

const { serveFrontend } = await import('../packages/backend/src/lib/frontend.ts')

let dir
let server
let origin

before(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'wikindie-frontend-'))
  await fs.mkdir(path.join(dir, 'assets'))
  await fs.writeFile(path.join(dir, 'index.html'), '<!doctype html><title>App</title>')
  await fs.writeFile(path.join(dir, 'assets/mermaid-new.js'), 'export default 1')
  server = express().use(serveFrontend(dir)).listen(0, '127.0.0.1')
  await once(server, 'listening')
  origin = `http://127.0.0.1:${server.address().port}`
})

after(async () => {
  server?.close()
  await fs.rm(dir, { recursive: true, force: true })
})

test('a built file is served as it is', async () => {
  const response = await fetch(`${origin}/assets/mermaid-new.js`)
  assert.equal(response.status, 200)
  assert.match(response.headers.get('content-type'), /javascript/)
})

test('a file of an earlier build is a 404 that is not cached, not the app page', async () => {
  const response = await fetch(`${origin}/assets/mermaid-old.js`)
  assert.equal(response.status, 404)
  assert.equal(response.headers.get('cache-control'), 'no-store')
  assert.doesNotMatch(await response.text(), /<title>App/)
})

test('app routes get the app page, also when a page is called assets', async () => {
  for (const route of ['/', '/page/Workspace', '/page/assets/Logo.js']) {
    const response = await fetch(origin + route)
    assert.equal(response.status, 200, route)
    assert.match(await response.text(), /<title>App/, route)
  }
})
