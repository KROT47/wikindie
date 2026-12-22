import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { api, type DbmlDocument } from '../../lib/api'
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

export function DbmlSource({ path, doc, active, canEdit, onSaved }: Props) {
  const [draft] = useState(() =>
    createDraft<DbmlDocument>({ doc, save: (source, baseVersion) => api.saveDbml(path, source, baseVersion), load: () => api.dbml(path), onSaved }),
  )
  const state = useSyncExternalStore(draft.subscribe, draft.getState)
  const textarea = useRef<HTMLTextAreaElement>(null)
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

      <textarea
        ref={textarea}
        aria-label="DBML source"
        className="dbml-source workspace-scroll min-h-0 w-full flex-1 resize-none bg-transparent p-4 text-text outline-none"
        value={state.text}
        readOnly={!canEdit || state.generated}
        spellCheck={false}
        autoCapitalize="off"
        autoCorrect="off"
        wrap="off"
        onChange={(event) => {
          const { value, selectionStart } = event.target
          const next = draft.change(value, selectionStart)
          if (draft.getState().text !== value) cursor.current = next
        }}
      />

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
