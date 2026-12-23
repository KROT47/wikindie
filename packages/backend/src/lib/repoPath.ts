import { existsSync } from 'node:fs'
import path from 'node:path'
import { SPACE_DIR } from './files.js'

/**
 * The folder of the workspace inside its git repository, such as `wiki`, or an empty string when
 * the workspace is the root of the repository or is in none. A container that mounts only the
 * workspace cannot see the repository, so `WIKINDIE_REPO_PATH` names the folder there.
 */
export function workspaceRepoPath() {
  const configured = process.env.WIKINDIE_REPO_PATH?.trim()
  if (configured) return configured.split(/[\\/]/).filter((part) => part && part !== '.').join('/')

  for (let dir = SPACE_DIR; ; dir = path.dirname(dir)) {
    if (existsSync(path.join(dir, '.git'))) return path.relative(dir, SPACE_DIR).replaceAll(path.sep, '/')
    if (dir === path.dirname(dir)) return ''
  }
}
