import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { api, type DbmlDocument } from '../../lib/api'
import { resolveLanguage } from '../../lib/highlight/languages'
import { CodeLines } from '../editor/CodeBlock'
import { createDraft } from './draft'

interface Props {
  path: string
  doc: DbmlDocument
  /** Shown on screen: leaving saves at once, without waiting for the pause. */
  active: boolean
  canEdit: boolean
  onSaved: (doc: DbmlDocument) => void
}

const button = 'rounded border border-control-border bg-control px-2 py-1 text-xs text-accent hover:bg-control-hover'

/** The text as colored tokens, or null while the grammar loads and for text too long to color. */
function useColors(text: string) {
  const [tokenizer, setTokenizer] = useState<{ run: Awaited<ReturnType<typeof import('../../lib/highlight/highlighter').loadTokenizer>> } | null>(null)
  useEffect(() => {
    let cancelled = false
    import('../../lib/highlight/highlighter')
      .then(({ loadTokenizer }) => loadTokenizer(resolveLanguage('dbml')!))
      .then((run) => { if (!cancelled) setTokenizer({ run }) })
      .catch((error: unknown) => console.warn('Could not highlight DBML:', error))
    return () => { cancelled = true }
  }, [])
  return useMemo(() => tokenizer?.run(text) ?? null, [tokenizer, text])
}

export function DbmlSource({ path, doc, active, canEdit, onSaved }: Props) {
  const [draft] = useState(() =>
    createDraft<DbmlDocument>({ doc, save: (source, baseVersion) => api.saveDbml(path, source, baseVersion), load: () => api.dbml(path), onSaved }),
  )
  const state = useSyncExternalStore(draft.subscribe, draft.getState)
  const lines = useColors(state.text)
  const textarea = useRef<HTMLTextAreaElement>(null)
  const colors = useRef<HTMLElement>(null)
  // Where the cursor goes after the text was changed under it.
  const cursor = useRef<number | null>(null)

  useEffect(() => draft.receive(doc), [draft, doc])
  useEffect(() => {
    if (!active) void draft.flush()
  }, [active, draft])
  useEffect(() => () => void draft.flush(), [draft])

  useLayoutEffect(() => {
    if (cursor.current === null) return
    textarea.current?.setSelectionRange(cursor.current, cursor.current)
    cursor.current = null
  }, [state.text])

  // The colored text lies under the textarea and has no scrolling of its own.
  const followScroll = () => {
    if (!textarea.current || !colors.current) return
    colors.current.style.transform = `translate(${-textarea.current.scrollLeft}px, ${-textarea.current.scrollTop}px)`
  }
  useLayoutEffect(followScroll, [lines])

  const status = state.saving ? 'Saving…' : state.dirty ? 'Unsaved changes' : 'Saved'

  return (
    <div className="flex h-full flex-col">
      {state.generated ? (
        <div className="flex flex-wrap items-center gap-2 border-b border-border bg-card px-4 py-2 text-sm text-warning">
          {state.dirty ? (
            <>
              <span>This file is now @generated. Your unsaved text was not saved.</span>
              <button className={button} type="button" onClick={() => void draft.reload()}>Load from disk</button>
            </>
          ) : (
            <span>This file is @generated: its generator owns the text, so it cannot be edited here.</span>
          )}
        </div>
      ) : state.conflict ? (
        <div className="flex flex-wrap items-center gap-2 border-b border-border bg-card px-4 py-2 text-sm text-warning" role="alert">
          <span>The file changed on disk while you were editing.</span>
          <button className={button} type="button" onClick={() => void draft.reload()}>Load from disk</button>
          <button className={button} type="button" onClick={() => void draft.overwrite()}>Overwrite</button>
        </div>
      ) : null}

      <div className="dbml-source-frame relative min-h-0 flex-1 overflow-hidden">
        {lines && (
          <pre aria-hidden className="dbml-source pointer-events-none absolute inset-0 overflow-hidden p-4">
            <code ref={colors} className="block w-max">
              <CodeLines lines={lines} />
            </code>
          </pre>
        )}
        <textarea
          ref={textarea}
          aria-label="DBML source"
          className={`dbml-source workspace-scroll relative block h-full w-full resize-none bg-transparent p-4 outline-none ${lines ? 'dbml-source-colored' : ''}`}
          value={state.text}
          readOnly={!canEdit || state.generated}
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          wrap="off"
          onScroll={followScroll}
          onChange={(event) => {
            const { value, selectionStart } = event.target
            const next = draft.change(value, selectionStart)
            if (draft.getState().text !== value) cursor.current = next
          }}
        />
      </div>

      {doc.errors.length > 0 && (
        <ul className="workspace-scroll max-h-32 space-y-1 overflow-auto border-t border-border px-4 py-2 text-sm text-danger">
          {doc.errors.map((item, index) => (
            <li key={index}>Line {item.line}, column {item.column}: {item.message}</li>
          ))}
        </ul>
      )}

      {canEdit && !state.generated && (
        <p className={`border-t border-border px-4 py-1.5 text-xs ${state.error ? 'text-danger' : 'text-text-muted'}`} aria-live="polite">
          {state.error ? `${state.error}. The next edit tries again.` : status}
        </p>
      )}
    </div>
  )
}
