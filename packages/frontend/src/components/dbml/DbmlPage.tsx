import { ListChecks } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { applyGroups } from '../../../../backend/src/lib/dbmlGroups'
import { mergeLayout } from '../../../../backend/src/lib/dbmlMerge'
import { api, type DbmlDocument, type PositionChange } from '../../lib/api'
import { pageNameFromPath } from '../../lib/paths'
import { canWrite, useAuthStore } from '../../lib/store'
import { useMobileTaskPanel } from '../layout/AppLayout'
import { Breadcrumbs } from '../layout/Breadcrumbs'
import { ModeToggle } from '../ui/ModeToggle'
import { Spinner } from '../ui/Spinner'
import DbmlDiagram from './DbmlDiagram'
import { DbmlSource } from './DbmlSource'
import { parseHistory, type History } from './history'
import { ViewTabs } from './ViewTabs'

export function DbmlPage({ path }: { path: string }) {
  const [doc, setDoc] = useState<DbmlDocument | null>(null)
  const [error, setError] = useState('')
  const [editing, setEditing] = useState(false)
  // Once opened, the editor stays mounted so that unsaved text survives a look at the diagram.
  const [opened, setOpened] = useState(false)
  const { openTasks } = useMobileTaskPanel()
  // Which `DiagramView` this browser last chose for this schema.
  const viewKey = `wikindie:dbml-view:${path}`
  const [view, setView] = useState(() => localStorage.getItem(viewKey))

  const chooseView = (name: string | null) => {
    setView(name)
    if (name === null) localStorage.removeItem(viewKey)
    else localStorage.setItem(viewKey, name)
  }

  const mayWrite = canWrite(useAuthStore((state) => state.role)) && !doc?.readOnly
  const [saveError, setSaveError] = useState('')
  // While positions are being saved, what is on disk lags behind the screen.
  const saving = useRef(0)
  const stale = useRef(false)

  // Counts text saves, so that a slower read cannot bring back what was replaced.
  const revision = useRef(0)
  // Counts position saves: a read that started before one may hold older positions.
  const moves = useRef(0)

  const load = useCallback(async function read(): Promise<void> {
    const started = revision.current
    const movedBefore = moves.current
    try {
      const next = await api.dbml(path)
      if (started !== revision.current) return
      if (saving.current) {
        stale.current = true
        return
      }
      if (movedBefore !== moves.current) return read()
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
      moves.current++
      try {
        const { layout } = await api.saveDbmlLayout(path, change)
        // An older answer would move back tables dragged since.
        if (saving.current === 1) setDoc((current) => current && { ...current, layout })
        setSaveError('')
      } catch (err) {
        setSaveError(err instanceof Error ? err.message : 'Failed to save the layout')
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

  // Without the right to save, or a layout file that can be read, changes stay on screen.
  const savable = mayWrite && !doc?.layoutError

  // What undo and redo can step through, kept by this browser for each schema.
  const historyKey = `wikindie:dbml-history:${path}`
  const [history, setHistory] = useState(() => parseHistory(localStorage.getItem(historyKey)))
  const keepHistory = (next: History) => {
    setHistory(next)
    // Changes that are not saved are gone after a reload, and so is their history.
    if (!savable) return
    try {
      localStorage.setItem(historyKey, JSON.stringify(next))
    } catch {
      // A full storage only costs the history after a reload.
    }
  }

  const changeLayout = (change: PositionChange) => {
    // Shown at once, by the rules the server saves it with.
    setDoc((current) => {
      if (!current?.model) return current
      const layout = mergeLayout(current.layout, change, current.model)
      // The model says which group a table is in. It stays the same object for anything else.
      return { ...current, layout, ...(change.grouping ? { model: applyGroups(current.model, layout).model } : {}) }
    })
    if (savable) void savePositions(change)
  }

  const onTextSaved = useCallback((saved: DbmlDocument) => {
    revision.current++
    setDoc(saved)
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent).detail as { type: string; path?: string }
      if (detail.type !== 'file:changed') return
      if (detail.path === path || detail.path === `${path}.wikindie.json`) void load()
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
          <ModeToggle editing={editing} onEdit={() => { setEditing(true); setOpened(true) }} onPreview={() => setEditing(false)} />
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
        {doc && opened && (
          <div className="h-full" hidden={!editing}>
            <DbmlSource path={path} doc={doc} active={editing} canEdit={mayWrite} onSaved={onTextSaved} />
          </div>
        )}
        {editing && doc ? null : error ? (
          <div className="p-8 text-danger">{error}</div>
        ) : !doc ? (
          <div className="p-8"><Spinner /></div>
        ) : doc.model ? (
          <div className="flex h-full flex-col">
            {doc.layoutError && <p className="border-b border-border bg-card px-4 py-2 text-sm text-warning">{doc.layoutError} Positions are not saved until it is fixed.</p>}
            {doc.groupConflict && <p className="border-b border-border bg-card px-4 py-2 text-sm text-warning">{doc.groupConflict}</p>}
            {saveError && <p className="border-b border-border bg-card px-4 py-2 text-sm text-danger">{saveError}</p>}
            {doc.model.views.length > 0 && <ViewTabs views={doc.model.views.map((item) => item.name)} current={view} onChoose={chooseView} />}
            <div className="min-h-0 flex-1">
              <DbmlDiagram model={doc.model} layout={doc.layout} view={view} history={history} onHistory={keepHistory} onChange={changeLayout} />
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
