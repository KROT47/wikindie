// Waits until a page or an image has been left alone for a while, then moves the
// images of the pages concerned. An agent may still be writing until then.

import { isImagePath } from './imagePaths.js'
import { adoptPageImages, pageOfFile, pagesUsingImage } from './images.js'

export function createImageQueue(delay = 5000) {
  const timers = new Map<string, NodeJS.Timeout>()

  const settle = async (file: string) => {
    for (const page of isImagePath(file) ? await pagesUsingImage(file) : [pageOfFile(file)]) {
      // Files still being changed are left out here and get their own turn.
      const { retry } = await adoptPageImages(page, (path) => timers.has(path))
      if (retry) changed(file)
    }
  }

  const changed = (file: string) => {
    if (file.split('/').some((part) => part.startsWith('.')) || !(isImagePath(file) || file.endsWith('.md'))) return
    clearTimeout(timers.get(file))
    timers.set(file, setTimeout(() => {
      timers.delete(file)
      settle(file).catch((error) => {
        // The page may have been removed or renamed since.
        if ((error as { status?: number }).status !== 404) console.warn(`Could not move the images of ${file}:`, error instanceof Error ? error.message : error)
      })
    }, delay))
  }

  return {
    changed,
    close() {
      for (const timer of timers.values()) clearTimeout(timer)
      timers.clear()
    },
  }
}
