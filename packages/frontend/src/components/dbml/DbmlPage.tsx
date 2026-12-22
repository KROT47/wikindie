import { ListChecks } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { api, type DbmlDocument, type PositionChange } from '../../lib/api'
import { pageNameFromPath } from '../../lib/paths'
import { canWrite, useAuthStore } from '../../lib/store'
import { useMobileTaskPanel } from '../layout/AppLayout'
import { Breadcrumbs } from '../layout/Breadcrumbs'
import { ModeToggle } from '../ui/ModeToggle'
import { Spinner } from '../ui/Spinner'
import DbmlDiagram from './DbmlDiagram'

export function DbmlPage({ path }: { path: string }) {
  const [doc, setDoc] = useState<DbmlDocument | null>(null)
  const [error, setError] = useState('')
  const [editing, setEditing] = useState(false)
  const { openTasks } = useMobileTaskPanel()

  const mayWrite = canWrite(useAuthStore((state) => state.role))
  const [saveError, setSaveError] = useState('')
  // While positions are being saved, what is on disk lags behind the screen.
  const saving = useRef(0)
  const stale = useRef(false)

  const load = useCallback(async () => {
    try {
      const next = await api.dbml(path)
      if (saving.current) {
        stale.current = true
        return
      }
      // Unchanged content keeps the diagram as it is, without laying it out again.
      setDoc((current) => (JSON.stringify(current) === JSON.stringify(next) ? current : next))
      setError('')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load the schema')
    }
  }, [path])

  const savePositions = useCallback(
    async (change: PositionChange) => {
      saving.current++
      try {
        const { layout } = await api.saveDbmlLayout(path, change)
        // An older answer would move back tables dragged since.
        if (saving.current === 1) setDoc((current) => current && { ...current, layout })
        setSaveError('')
      } catch (err) {
        setSaveError(err instanceof Error ? err.message : 'Failed to save positions')
      } finally {
        saving.current--
        if (!saving.current && stale.current) {
          stale.current = false
          void load()
        }
      }
    },
    [path, load],
  )

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent).detail as { type: string; path?: string }
      if (detail.type !== 'file:changed') return
      if (detail.path === path || detail.path === `${path}.layout.json`) void load()
    }
    window.addEventListener('wikindie:event', handler)
    return () => window.removeEventListener('wikindie:event', handler)
  }, [load, path])

  return (
    <section className="flex h-full min-h-0 flex-col">
      <header className="flex min-h-14 shrink-0 items-center justify-between gap-3 border-b border-border bg-panel px-3 md:px-4">
        <Breadcrumbs path={path} title={pageNameFromPath(path)} />
        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          {doc?.generated && <span className="rounded-full border border-border bg-card px-2.5 py-1 text-xs text-text-muted">Generated</span>}
          <ModeToggle editing={editing} onEdit={() => setEditing(true)} onPreview={() => setEditing(false)} />
          <button
            className="grid size-9 shrink-0 place-items-center rounded-md text-text-muted transition hover:bg-accent/10 hover:text-text xl:hidden"
            onClick={openTasks}
            title="Task overview"
            aria-label="Open task overview"
            type="button"
          >
            <ListChecks size={16} />
          </button>
        </div>
      </header>

      <div className="min-h-0 flex-1 overflow-hidden bg-content">
        {error ? (
          <div className="p-8 text-danger">{error}</div>
        ) : !doc ? (
          <div className="p-8"><Spinner /></div>
        ) : editing ? (
          <pre className="workspace-scroll h-full overflow-auto p-4 font-mono text-sm leading-5 text-text">{doc.source}</pre>
        ) : doc.model ? (
          <div className="flex h-full flex-col">
            {doc.layoutError && <p className="border-b border-border bg-card px-4 py-2 text-sm text-warning">{doc.layoutError} Positions are not saved until it is fixed.</p>}
            {saveError && <p className="border-b border-border bg-card px-4 py-2 text-sm text-danger">{saveError}</p>}
            <div className="min-h-0 flex-1">
              <DbmlDiagram model={doc.model} layout={doc.layout} onMove={mayWrite && !doc.layoutError ? savePositions : undefined} />
            </div>
          </div>
        ) : (
          <ul className="space-y-1 p-8 text-sm text-danger">
            {doc.errors.map((item, index) => (
              <li key={index}>Line {item.line}, column {item.column}: {item.message}</li>
            ))}
          </ul>
        )}
      </div>
    </section>
  )
}
