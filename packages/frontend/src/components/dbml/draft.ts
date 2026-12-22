// The text being edited and how it stays in step with the file: autosave, changes
// made on disk, and files that become `@generated`. Kept free of React.

export interface DraftDoc {
  source: string
  version: string
  generated: boolean
}

export interface DraftState {
  text: string
  generated: boolean
  dirty: boolean
  saving: boolean
  /** The file changed on disk under unsaved text: someone has to choose. */
  conflict: boolean
  error: string
}

interface Options<D extends DraftDoc> {
  doc: D
  save: (source: string, baseVersion: string) => Promise<D>
  load: () => Promise<D>
  onSaved: (doc: D) => void
  delay?: number
}

/** Textareas turn CRLF into LF, so text is edited with LF and converted back. */
const toEditor = (source: string) => source.replaceAll('\r\n', '\n')

export function createDraft<D extends DraftDoc>({ doc, save, load, onSaved, delay = 500 }: Options<D>) {
  const baseOf = (from: D) => ({ version: from.version, text: toEditor(from.source), crlf: from.source.includes('\r\n') })
  let base = baseOf(doc)
  let state: DraftState = { text: base.text, generated: doc.generated, dirty: false, saving: false, conflict: false, error: '' }
  let timer: ReturnType<typeof setTimeout> | undefined
  let running: Promise<void> | undefined
  // A change seen on disk while a save was under way; it may be that very save.
  let seen: D | undefined
  const listeners = new Set<() => void>()

  const set = (next: Partial<DraftState>) => {
    state = { ...state, ...next }
    for (const listener of listeners) listener()
  }

  const take = (from: D) => {
    base = baseOf(from)
    set({ text: base.text, generated: from.generated, dirty: false, conflict: false, error: '' })
  }

  const schedule = () => {
    clearTimeout(timer)
    timer = setTimeout(() => void flush(), delay)
  }

  function receive(from: D) {
    if (running) {
      seen = from
      return
    }
    if (from.version === base.version) return
    if (!state.dirty) return take(from)
    if (from.generated) {
      // The unsaved text stays on screen, so it can still be copied.
      clearTimeout(timer)
      set({ generated: true, conflict: false })
      return
    }
    if (toEditor(from.source) === state.text) return take(from)
    clearTimeout(timer)
    set({ conflict: true })
  }

  async function send() {
    const text = state.text
    set({ saving: true, error: '' })
    try {
      const saved = await save(base.crlf ? text.replaceAll('\n', '\r\n') : text, base.version)
      base = baseOf(saved)
      const unchanged = state.text === text
      set({ text: unchanged ? base.text : state.text, dirty: !unchanged && state.text !== base.text })
      onSaved(saved)
    } catch (error) {
      const status = (error as { status?: number }).status
      if (status === 409) return set({ conflict: true })
      // A refusal usually means the file became `@generated`, which locks the editor.
      const latest = status === 403 ? await load().catch(() => undefined) : undefined
      if (latest?.generated) seen = latest
      else set({ error: error instanceof Error ? error.message : 'Failed to save' })
    } finally {
      set({ saving: false })
    }
  }

  /** Saves now what the pause would have saved. */
  async function flush(): Promise<void> {
    clearTimeout(timer)
    if (running) await running
    if (running || !state.dirty || state.conflict || state.generated) return
    running = send()
    await running
    running = undefined
    const latest = seen
    seen = undefined
    if (latest) receive(latest)
    if (state.dirty && !state.conflict && !state.generated && !state.error) schedule()
  }

  return {
    getState: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    /** Takes an edit and returns where the cursor belongs afterwards. */
    change(value: string, cursor: number) {
      if (state.generated) return cursor
      let removed = 0
      // Only tools outside Wikindie may protect a file, so a typed marker loses its `@`.
      const text = value.replace(/@+(?=generated)/g, (ats, index: number) => {
        removed += Math.max(0, Math.min(ats.length, cursor - index))
        return ''
      })
      set({ text, dirty: text !== base.text, error: '' })
      if (state.dirty && !state.conflict) schedule()
      else clearTimeout(timer)
      return cursor - removed
    },
    receive,
    flush,
    /** Keeps the text on screen, replacing what is on disk. */
    async overwrite() {
      if (state.generated) return
      const latest = await load()
      if (latest.generated) return receive(latest)
      base = { ...baseOf(latest), crlf: base.crlf }
      set({ conflict: false, dirty: state.text !== base.text })
      await flush()
    },
    /** Drops the text on screen for what is on disk. */
    async reload() {
      clearTimeout(timer)
      const latest = await load()
      take(latest)
      onSaved(latest)
    },
  }
}
