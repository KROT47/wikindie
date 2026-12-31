import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useParams } from 'react-router-dom'
import { Editor } from '../components/editor/Editor'
import { KanbanBoard } from '../components/kanban/KanbanBoard'
import { Spinner } from '../components/ui/Spinner'
import { api, type PageBundle } from '../lib/api'
import { isDbmlPath } from '../lib/paths'

function paramToPath(value = '') {
  return value.split('/').filter(Boolean).map(decodeURIComponent).join('/')
}

const DbmlPage = lazy(() => import('../components/dbml/DbmlPage').then((module) => ({ default: module.DbmlPage })))

const pageCache = new Map<string, PageBundle>()

function isCurrentPageEvent(currentPath: string, changedFilePath?: string) {
  if (!changedFilePath) return false
  if (changedFilePath === `${currentPath}.md`) return true
  if (changedFilePath === `${currentPath}/_Index.md`) return true
  if (changedFilePath.startsWith(`${currentPath}/_sections/`)) return true
  return false
}

export function PageView() {
  const params = useParams()
  const path = useMemo(() => paramToPath(params['*']), [params])

  if (!isDbmlPath(path)) return <MarkdownPageView path={path} />
  return (
    <Suspense fallback={<div className="p-8"><Spinner /></div>}>
      <DbmlPage key={path} path={path} />
    </Suspense>
  )
}

function MarkdownPageView({ path }: { path: string }) {
  const [page, setPage] = useState<PageBundle | null>(() => pageCache.get(path) ?? null)
  const [loadedPath, setLoadedPath] = useState(path)
  const [error, setError] = useState('')
  const [anchorLoad, setAnchorLoad] = useState({ path: '', id: 0 })
  const localEditingRef = useRef(false)
  const setLocalEditing = useCallback((active: boolean) => {
    localEditingRef.current = active
  }, [])

  // Swap in the cached page during render so Back restores scroll before paint,
  // instead of leaving the previous page mounted for an effect tick.
  if (loadedPath !== path) {
    localEditingRef.current = false
    setLoadedPath(path)
    setPage(pageCache.get(path) ?? null)
    setError('')
  }

  useEffect(() => {
    let cancelled = false
    localEditingRef.current = false

    api
      .page(path)
      .then((result) => {
        if (cancelled) return
        pageCache.set(path, result)
        setPage(result)
        setAnchorLoad((current) => ({ path, id: current.id + 1 }))
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Failed to load page')
      })

    return () => {
      cancelled = true
    }
  }, [path])

  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent).detail as { type: string; path?: string }
      if (detail.type !== 'file:changed' || !isCurrentPageEvent(path, detail.path)) return
      if (localEditingRef.current) return
      void api.page(path).then((fresh) => {
        pageCache.set(path, fresh)
        setPage(fresh)
      })
    }
    window.addEventListener('wikindie:event', handler)
    return () => window.removeEventListener('wikindie:event', handler)
  }, [path])

  if (error) return <div className="p-8 text-danger">{error}</div>
  if (!page) return <div className="p-8"><Spinner /></div>
  if (page.type === 'board' && page.board) {
    return (
      <KanbanBoard
        path={page.path}
        initial={page.board}
        title={typeof page.frontmatter.title === 'string' ? page.frontmatter.title : undefined}
        icon={typeof page.frontmatter.icon === 'string' ? page.frontmatter.icon : undefined}
        frontmatter={page.frontmatter}
        readOnly={page.readOnly}
        onPageChange={(next) => { pageCache.set(next.path, next); setPage(next) }}
      />
    )
  }
  return <Editor key={page.path} page={page} anchorLoad={anchorLoad} onEditingChange={setLocalEditing} onPageChange={(next) => { pageCache.set(next.path, next); setPage(next) }} />
}
