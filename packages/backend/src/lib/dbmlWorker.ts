// Parsing is synchronous, so large schemas are parsed here, off the main thread.

import { parentPort, workerData } from 'node:worker_threads'

// The parser is imported by URL: in dev this file runs without a TypeScript loader,
// which would not map a `./dbml.js` import back to the source.
const { parser, source } = workerData as { parser: string; source: string }
const { parseDbml } = (await import(parser)) as typeof import('./dbml.js')

parentPort?.postMessage(await parseDbml(source))
