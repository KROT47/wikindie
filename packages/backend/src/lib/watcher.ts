import chokidar from 'chokidar'
import path from 'node:path'
import type { WebSocketServer } from 'ws'
import { SPACE_DIR } from './files.js'
import { createImageQueue } from './imageQueue.js'

function broadcast(wss: WebSocketServer, payload: unknown) {
  const message = JSON.stringify(payload)
  for (const client of wss.clients) {
    if (client.readyState === client.OPEN) client.send(message)
  }
}

export function startWatcher(wss: WebSocketServer) {
  const watcher = chokidar.watch(SPACE_DIR, {
    ignoreInitial: true,
    awaitWriteFinish: { stabilityThreshold: 300, pollInterval: 100 },
  })

  const images = createImageQueue()
  const treeChanged = () => broadcast(wss, { type: 'tree:changed' })
  const relative = (filePath: string) => path.relative(SPACE_DIR, filePath).replaceAll(path.sep, '/')
  const fileChanged = (filePath: string) => {
    const rel = relative(filePath)
    // Layout files are rewritten on every table drag and never change the tree.
    // The temporary file they are written through is nobody's concern.
    if (rel.endsWith('.dbml.wikindie.json.tmp')) return
    const layout = rel.endsWith('.dbml.wikindie.json')
    if (layout || rel.endsWith('.md') || rel.endsWith('.dbml')) broadcast(wss, { type: 'file:changed', path: rel })
    if (!layout) treeChanged()
  }

  watcher.on('add', (filePath) => images.changed(relative(filePath))).on('change', (filePath) => images.changed(relative(filePath)))
  watcher.on('add', fileChanged).on('change', fileChanged).on('unlink', fileChanged).on('addDir', treeChanged).on('unlinkDir', treeChanged)
  return watcher
}
