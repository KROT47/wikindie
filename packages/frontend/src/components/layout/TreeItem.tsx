import { useHotkey } from '@tanstack/react-hotkeys'
import { Check, ChevronRight, Copy, Link, Pencil, Trash2, X } from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { NavLink, useLocation, useNavigate } from 'react-router-dom'
import { useEscapeLayer } from '../../hooks/useEscapeLayer'
import { api, type TreeNode } from '../../lib/api'
import { setDragPreview } from '../../lib/dragPreview'
import { getPageDragPayload, hasPageDragPayload, moveDragged, setPageDragPayload, type PageDragPayload } from '../../lib/pageDrag'
import { canonicalPagePath, nodeIcon, pageUrl, pagePathFromLocation, repoFilePath, shareableUrl } from '../../lib/paths'
import { canDelete, canWrite, useAuthStore, useRuntimeConfigStore } from '../../lib/store'
import { ActionMenu, ActionMenuItem } from '../ui/ActionMenu'
import { PageIcon } from '../ui/PageIcon'

function dirname(path: string) {
  const parts = path.split('/')
  parts.pop()
  return parts.join('/')
}
function basename(path: string) {
  return path.split('/').pop() ?? path
}

function joinPath(...parts: string[]) {
  return parts.filter(Boolean).join('/').replace(/\/+/g, '/')
}

function openStateKey(path: string) {
  return `wikindie:open:${path}`
}

let suppressRevealPath: string | null = null

/** Deleting a page would delete the folders under it that can only be viewed. */
const holdsReadOnly = (node: TreeNode): boolean => Boolean(node.children?.some((child) => child.readOnly || holdsReadOnly(child)))

export function persistCollapsedPageTree(nodes: TreeNode[]) {
  for (const node of nodes) {
    if (!node.children?.length) continue
    localStorage.setItem(openStateKey(node.path), 'false')
    persistCollapsedPageTree(node.children)
  }
}

function validMove(source: PageDragPayload, targetParent: string) {
  if (source.path === targetParent) return false
  if (targetParent.startsWith(`${source.path}/`)) return false
  return joinPath(targetParent, basename(source.path)) !== source.path
}

function validSiblingDrop(source: PageDragPayload, targetPath: string, targetParent: string) {
  if (source.path === targetPath) return false
  if (source.path === targetParent) return false
  if (targetParent.startsWith(`${source.path}/`)) return false
  return true
}

/** Stays in the open menu for a moment to say how the copying went, then closes it. */
function CopyItem({ icon, label, value, close }: { icon: React.ReactNode; label: string; value: string; close: () => void }) {
  const [result, setResult] = useState<null | 'copied' | 'failed'>(null)
  const closeRef = useRef(close)
  closeRef.current = close

  useEffect(() => {
    if (!result) return
    const timer = window.setTimeout(() => closeRef.current(), result === 'copied' ? 700 : 2000)
    return () => window.clearTimeout(timer)
  }, [result])

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value)
      setResult('copied')
    } catch {
      setResult('failed')
    }
  }

  return (
    <ActionMenuItem onSelect={() => void copy()}>
      {result === 'copied' ? <Check size={15} /> : icon}
      <span role="status">{result === 'copied' ? 'Copied' : result === 'failed' ? 'Could not copy' : label}</span>
    </ActionMenuItem>
  )
}

type TreeDropMode = 'before' | 'inside' | 'after'

export function TreeItem({
  node,
  depth = 0,
  collapsed,
  siblings,
  onRefresh,
  onPageDragChange,
  collapseAllNonce,
}: {
  node: TreeNode
  depth?: number
  collapsed: boolean
  siblings: TreeNode[]
  onRefresh: () => Promise<void>
  onPageDragChange: (active: boolean) => void
  collapseAllNonce: number
}) {
  const [open, setOpen] = useState(() => localStorage.getItem(openStateKey(node.path)) !== 'false')
  const collapseAllNonceRef = useRef(collapseAllNonce)
  const [renaming, setRenaming] = useState(false)
  const [renameValue, setRenameValue] = useState(node.title)
  const [moving, setMoving] = useState(false)
  const [moveValue, setMoveValue] = useState(dirname(node.path))
  const [creating, setCreating] = useState<null | 'page' | 'board'>(null)
  const [createValue, setCreateValue] = useState('')
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [dragMode, setDragMode] = useState<TreeDropMode | null>(null)
  const [dragging, setDragging] = useState(false)
  const rowRef = useRef<HTMLDivElement>(null)
  const openAtGestureStart = useRef(open)
  const navigate = useNavigate()
  const location = useLocation()
  const role = useAuthStore((state) => state.role)
  const repoPath = useRuntimeConfigStore((state) => state.config?.repoPath)
  // What lies in a folder without `_Index.md` can only be viewed.
  const mayWrite = canWrite(role) && !node.readOnly
  const mayDelete = canDelete(role) && !node.readOnly
  // Schema files have no frontmatter, so they take no order and hold no pages.
  const isSchema = node.type === 'dbml'
  // An `@generated` schema belongs to its generator: no rename, move or delete.
  const mayMove = mayWrite && !node.generated
  const mayRemove = mayDelete && !node.generated && !holdsReadOnly(node)
  const move = (from: string, to: string) => moveDragged({ type: node.type, path: from }, to)

  const cancelRename = useCallback(() => {
    setRenameValue(node.title)
    setRenaming(false)
  }, [node.title])

  const startRename = useCallback(() => {
    setRenameValue(node.title)
    setRenaming(true)
  }, [node.title])

  const toggle = () => {
    localStorage.setItem(openStateKey(node.path), String(!open))
    setOpen(!open)
  }

  useLayoutEffect(() => {
    if (collapseAllNonceRef.current === collapseAllNonce) return
    collapseAllNonceRef.current = collapseAllNonce
    setOpen(false)
  }, [collapseAllNonce])

  const submitRename = useCallback(async () => {
    if (!mayWrite) return
    const clean = renameValue.trim()
    if (!clean) {
      cancelRename()
      return
    }
    let newBasename = clean.replaceAll('/', '-').replaceAll('\\', '-')
    // A schema keeps its extension, whatever was typed.
    if (isSchema) newBasename = `${newBasename.replace(/\.dbml$/i, '')}.dbml`
    const newPath = joinPath(dirname(node.path), newBasename)
    const pathChanged = newPath !== node.path
    const currentPath = pagePathFromLocation(location.pathname)
    const isCurrentOrAncestor = currentPath === node.path || currentPath.startsWith(`${node.path}/`)
    if (pathChanged) await move(node.path, newPath)
    if (!isSchema) await api.patchPageMeta(newPath, { title: clean })
    await onRefresh()
    if (pathChanged && isCurrentOrAncestor) {
      const remappedPath = currentPath === node.path ? newPath : `${newPath}${currentPath.slice(node.path.length)}`
      navigate(pageUrl(remappedPath))
    }
    setRenaming(false)
  }, [cancelRename, isSchema, location.pathname, mayWrite, navigate, node.path, node.type, onRefresh, renameValue])

  useEffect(() => {
    if (!renaming) setRenameValue(node.title)
  }, [node.title, renaming])

  useEscapeLayer(renaming, cancelRename)
  // For when the focus has left the name; in the field, Enter submits the form.
  useHotkey(renaming ? 'Enter' : null, () => void submitRename(), { requireReset: true })

  const submitCreate = async () => {
    if (!creating || !mayWrite) return
    const clean = createValue.trim()
    if (!clean) return
    const created = await api.createPage(clean, node.path, creating)
    await onRefresh()
    navigate(pageUrl(created.path))
    setCreating(null)
    setCreateValue('')
    setOpen(true)
  }

  const cancelCreate = () => {
    setCreating(null)
    setCreateValue('')
  }

  const submitMove = async () => {
    if (!mayWrite) return
    const parent = moveValue.trim().replace(/\/+$/, '')
    const newPath = joinPath(parent, basename(node.path))
    if (!newPath || newPath === node.path) {
      setMoving(false)
      return
    }
    await move(node.path, newPath)
    await onRefresh()
    navigate(pageUrl(newPath))
    setMoving(false)
  }

  const remove = async () => {
    if (!mayRemove) return
    if (!isSchema) {
      await api.removePage(node.path)
      await onRefresh()
      navigate('/page/Home')
      return
    }
    const viewing = pagePathFromLocation(location.pathname) === node.path
    await api.removeDbml(node.path)
    await onRefresh()
    if (viewing) navigate(pageUrl(dirname(node.path) || 'Workspace'))
  }

  const patchSiblingOrder = async (orderedPaths: string[]) => {
    await Promise.all(orderedPaths.map((path, index) => api.patchPageMeta(path, { order: index })))
  }

  const dropAsSibling = async (payload: PageDragPayload, mode: 'before' | 'after') => {
    const targetParent = dirname(node.path)
    if (!validSiblingDrop(payload, node.path, targetParent)) return
    const newPath = joinPath(targetParent, basename(payload.path))
    if (newPath !== payload.path && siblings.some((item) => item.path === newPath)) return

    const orderedPaths = siblings.filter((item) => item.type !== 'dbml' && !item.readOnly).map((item) => item.path).filter((path) => path !== payload.path && path !== newPath)
    const targetIndex = orderedPaths.indexOf(node.path)
    if (targetIndex < 0) return
    orderedPaths.splice(mode === 'before' ? targetIndex : targetIndex + 1, 0, newPath)

    const followingMovedPage = newPath !== payload.path && pagePathFromLocation(location.pathname) === payload.path
    if (newPath !== payload.path) await moveDragged(payload, newPath)
    // A schema only changes folders: it has no frontmatter to hold an order.
    if (payload.type !== 'dbml') await patchSiblingOrder(orderedPaths)
    await onRefresh()
    if (followingMovedPage) navigate(pageUrl(newPath))
  }

  const dropModeFromEvent = (event: React.DragEvent): TreeDropMode => {
    const rect = rowRef.current?.getBoundingClientRect()
    if (!rect) return 'inside'
    const offset = event.clientY - rect.top
    if (offset < rect.height * 0.3) return 'before'
    if (offset > rect.height * 0.7) return 'after'
    return 'inside'
  }

  const startPageDrag = (event: React.DragEvent) => {
    if (!mayMove) return
    event.stopPropagation()
    setPageDragPayload(event.dataTransfer, { path: node.path, type: node.type })
    setDragPreview(event.dataTransfer, 'Move page', node.title)
    setDragging(true)
    onPageDragChange(true)
  }

  const endPageDrag = () => {
    setDragging(false)
    setDragMode(null)
    onPageDragChange(false)
  }

  const dropOnNode = async (event: React.DragEvent) => {
    event.preventDefault()
    if (!mayWrite) return
    event.stopPropagation()
    const mode = dragMode ?? dropModeFromEvent(event)
    setDragMode(null)
    onPageDragChange(false)
    const payload = getPageDragPayload(event.dataTransfer)
    if (!payload) return
    if (mode === 'before' || mode === 'after') {
      await dropAsSibling(payload, mode)
      return
    }
    if (!validMove(payload, node.path)) return
    const newPath = joinPath(node.path, basename(payload.path))
    await moveDragged(payload, newPath)
    await onRefresh()
    setOpen(true)
    navigate(pageUrl(newPath))
  }

  const currentPagePath = canonicalPagePath(pagePathFromLocation(location.pathname))
  const isActive = currentPagePath === node.path || currentPagePath.startsWith(`${node.path}/`)
  const hasChildren = Boolean(node.children?.length)

  const expand = () => {
    localStorage.setItem(openStateKey(node.path), 'true')
    setOpen(true)
  }

  useLayoutEffect(() => {
    if (!hasChildren || !currentPagePath) return
    const selectedHere = currentPagePath === node.path || currentPagePath.startsWith(`${node.path}/`)
    if (!selectedHere) {
      if (suppressRevealPath === node.path) suppressRevealPath = null
      return
    }
    if (suppressRevealPath === node.path && currentPagePath === node.path) return
    if (suppressRevealPath === node.path) suppressRevealPath = null
    expand()
  }, [currentPagePath, hasChildren, node.path])

  return (
    <div
      className={`${dragMode === 'inside' ? 'rounded-md bg-accent/10 ring-1 ring-accent/40' : ''} ${dragging ? 'opacity-60' : ''} ${depth > 0 ? 'border-l border-border/60' : ''}`}
      onDragOver={(event) => {
        if (!mayWrite) return
        if (!hasPageDragPayload(event.dataTransfer)) return
        // Stop here so the folder around a schema does not offer to take the drop.
        event.stopPropagation()
        if (isSchema) return
        event.preventDefault()
        event.dataTransfer.dropEffect = 'move'
        setDragMode(dropModeFromEvent(event))
      }}
      onDragLeave={() => setDragMode(null)}
      onDrop={dropOnNode}
      style={{ paddingLeft: depth * 8 }}
    >
      <div
        className={`group relative flex items-center rounded-md transition-colors ${isActive ? 'bg-accent/10' : 'hover:bg-surface-hover'}`}
        ref={rowRef}
      >
        <span aria-hidden className={`pointer-events-none absolute inset-y-1 left-0 w-0.5 rounded-full bg-accent ${isActive ? '' : 'opacity-0'}`} />
        {(dragMode === 'before' || dragMode === 'after') && (
          <div className={`pointer-events-none absolute left-4 right-1.5 z-10 flex items-center ${dragMode === 'before' ? '-top-1.5' : '-bottom-1.5'}`}>
            <span className="h-1 flex-1 rounded-full bg-accent shadow-[0_0_12px_var(--color-accent)]" />
            <span className="ml-2 rounded-full border border-control-border bg-panel px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-accent shadow-sm shadow-shadow">
              {dragMode === 'before' ? 'Place before' : 'Place after'}
            </span>
          </div>
        )}
        {hasChildren ? (
          <button
            aria-label={open ? `Collapse ${node.title}` : `Expand ${node.title}`}
            className={`grid size-5 shrink-0 place-items-center rounded text-text-muted transition hover:bg-accent/15 hover:text-text ${collapsed ? 'lg:hidden' : ''}`}
            onClick={toggle}
            type="button"
          >
            <ChevronRight size={14} className={`transition ${open ? 'rotate-90' : ''}`} />
          </button>
        ) : (
          <span aria-hidden className={`size-5 shrink-0 ${collapsed ? 'lg:hidden' : ''}`} />
        )}

        {renaming ? (
          <>
            <form
              className={`min-w-0 flex-1 ${collapsed ? 'lg:hidden' : ''}`}
              onSubmit={(event) => {
                event.preventDefault()
                void submitRename()
              }}
            >
              <div className="flex min-w-0 items-center gap-1.5 rounded-md bg-surface-hover px-1 py-1 text-sm text-text">
                <PageIcon icon={node.icon} fallback={nodeIcon(node)} className="size-5 text-base" />
                <input
                  autoFocus
                  className="w-full rounded border border-accent bg-input px-2 py-1 text-sm text-text outline-none"
                  value={renameValue}
                  onChange={(event) => setRenameValue(event.target.value)}
                />
              </div>
            </form>
            <NavLink
              className={({ isActive }) =>
                `${collapsed ? 'hidden lg:flex' : 'hidden'} min-w-0 flex-1 items-center justify-center rounded-md px-0 py-1 text-sm hover:bg-surface-hover ${
                  isActive ? 'bg-surface-hover text-text' : 'text-text-muted'
                }`
              }
              to={pageUrl(node.path)}
              title={node.title}
            >
              <PageIcon icon={node.icon} fallback={nodeIcon(node)} className="size-5 text-base" />
            </NavLink>
          </>
        ) : (
          <NavLink
            className={
              `flex min-w-0 flex-1 items-center gap-1.5 rounded-md py-1 pl-1 pr-2 text-sm leading-tight ${mayMove ? 'cursor-grab active:cursor-grabbing' : ''} ${collapsed ? 'lg:justify-center lg:px-0' : ''} ${
                isActive ? 'text-text' : 'text-text-muted'
              }`
            }
            to={pageUrl(node.path)}
            title={node.title}
            draggable={mayMove}
            onDragStart={mayMove ? startPageDrag : undefined}
            onDragEnd={endPageDrag}
            onPointerDown={(event) => {
              if (event.button !== 0 || event.detail > 1) return
              openAtGestureStart.current = open
            }}
            onClick={(event) => {
              if (!hasChildren || event.detail > 1) return
              expand()
            }}
            onDoubleClick={() => {
              if (!hasChildren) return
              const next = !openAtGestureStart.current
              suppressRevealPath = next ? null : node.path
              localStorage.setItem(openStateKey(node.path), String(next))
              setOpen(next)
            }}
          >
            <PageIcon icon={node.icon} fallback={nodeIcon(node)} className="size-5 text-base" />
            <span className={`min-w-0 truncate ${hasChildren ? 'select-none' : ''} ${collapsed ? 'lg:hidden' : ''}`}>{node.title}</span>
          </NavLink>
        )}

        <ActionMenu
          align="start"
          buttonClassName={`mr-0.5 grid size-7 place-items-center rounded-md text-text-muted opacity-100 hover:bg-accent/15 hover:text-text focus-visible:opacity-100 group-focus-within:opacity-100 lg:opacity-0 lg:group-hover:opacity-100 ${collapsed ? 'lg:hidden' : ''}`}
          label="Page actions"
          menuClassName="w-[200px]"
          onClose={() => setConfirmDelete(false)}
          onOpen={() => setConfirmDelete(false)}
        >
          {({ close }) => (
            <>
              {mayMove && (
                <>
                  <ActionMenuItem onSelect={() => { startRename(); close() }}>
                    <Pencil size={15} /> Rename
                  </ActionMenuItem>
                  {!isSchema && (
                    <>
                      <ActionMenuItem onSelect={() => { setCreating('page'); setCreateValue(''); setOpen(true); close() }}>
                        <PageIcon icon="page" /> New page
                      </ActionMenuItem>
                      <ActionMenuItem onSelect={() => { setCreating('board'); setCreateValue(''); setOpen(true); close() }}>
                        <PageIcon icon="board" /> New board
                      </ActionMenuItem>
                    </>
                  )}
                  <ActionMenuItem onSelect={() => { setMoving(true); close() }}>
                    <PageIcon icon="folder" /> Move to...
                  </ActionMenuItem>
                </>
              )}
              <CopyItem icon={<Copy size={15} />} label="Copy Path" value={repoFilePath(node, repoPath)} close={close} />
              <CopyItem icon={<Link size={15} />} label="Copy URL" value={shareableUrl(node.path, window.location.origin)} close={close} />
              {mayRemove &&
                (confirmDelete ? (
                  <ActionMenuItem danger onSelect={() => { void remove(); close() }}>
                    <Trash2 size={15} /> Confirm delete
                  </ActionMenuItem>
                ) : (
                  <ActionMenuItem danger onSelect={() => setConfirmDelete(true)}>
                    <Trash2 size={15} /> Delete
                  </ActionMenuItem>
                ))}
            </>
          )}
        </ActionMenu>

      </div>

      {mayWrite && moving && (
        <form
          className={`mt-1 flex items-center gap-2 pl-10 ${collapsed ? 'lg:hidden' : ''}`}
          onSubmit={(event) => {
            event.preventDefault()
            void submitMove()
          }}
        >
          <input
            autoFocus
            className="min-w-0 flex-1 rounded border border-accent bg-input px-2 py-1 text-sm text-text outline-none"
            value={moveValue}
            onChange={(event) => setMoveValue(event.target.value)}
            placeholder="Target parent path"
            onKeyDown={(event) => {
              if (event.key !== 'Escape') return
              event.stopPropagation()
              setMoving(false)
            }}
          />
          <button className="rounded border border-control-border bg-control px-2 py-1 text-xs text-accent hover:bg-control-hover" type="submit">Move</button>
        </form>
      )}

      {mayWrite && creating && (
        <form
          className={`mt-1 flex items-center gap-2 pl-10 ${collapsed ? 'lg:hidden' : ''}`}
          onSubmit={(event) => {
            event.preventDefault()
            void submitCreate()
          }}
        >
          <input
            autoFocus
            className="min-w-0 flex-1 rounded border border-accent bg-input px-2 py-1 text-sm text-text outline-none"
            value={createValue}
            onChange={(event) => setCreateValue(event.target.value)}
            placeholder={creating === 'board' ? 'Board title' : 'Page title'}
            onKeyDown={(event) => {
              if (event.key !== 'Escape') return
              event.stopPropagation()
              cancelCreate()
            }}
          />
          <button className="rounded border border-control-border bg-control px-2 py-1 text-xs text-accent hover:bg-control-hover" type="submit">Add</button>
          <button className="rounded p-1 text-text-muted hover:bg-accent/10 hover:text-text" type="button" onClick={cancelCreate} aria-label="Cancel create">
            <X size={14} />
          </button>
        </form>
      )}

      {open && (
        <div className={collapsed ? 'lg:hidden' : ''}>
          {node.children?.map((child) => (
            <TreeItem
              key={child.path}
              node={child}
              depth={depth + 1}
              collapsed={collapsed}
              siblings={node.children ?? []}
              onRefresh={onRefresh}
              onPageDragChange={onPageDragChange}
              collapseAllNonce={collapseAllNonce}
            />
          ))}
        </div>
      )}
    </div>
  )
}
