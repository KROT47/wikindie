import { ArrowLeft } from 'lucide-react'
import { Fragment } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { breadcrumbsFromPath, findTreeNode, goBack, pageUrl } from '../../lib/paths'
import { useFilesStore } from '../../lib/store'

/** Back button and breadcrumb trail. A page at the root shows just its title. */
export function Breadcrumbs({ path, title }: { path: string; title: string }) {
  const navigate = useNavigate()
  const tree = useFilesStore((state) => state.tree)
  const breadcrumbs = breadcrumbsFromPath(path).map((crumb) => ({ ...crumb, label: findTreeNode(tree, crumb.path)?.title ?? crumb.label }))
  const showBreadcrumbs = breadcrumbs.length > 1

  return (
    <div className="flex min-w-0 items-center gap-2 overflow-hidden">
      <button
        className="grid size-8 shrink-0 place-items-center rounded-md text-text-muted transition hover:bg-accent/10 hover:text-text"
        onClick={() => goBack(navigate)}
        title="Go back"
        aria-label="Go back"
      >
        <ArrowLeft size={16} />
      </button>
      <nav className="flex min-w-0 items-center gap-1 overflow-hidden text-sm text-text-muted" aria-label="Page breadcrumbs">
        {(showBreadcrumbs ? breadcrumbs : [{ label: title, path }]).map((crumb, index) => (
          <Fragment key={crumb.path}>
            {showBreadcrumbs && breadcrumbs.length > 2 && index === breadcrumbs.length - 2 && <span className="shrink-0 rounded px-1 py-1 text-text-muted/70 sm:hidden">...</span>}
            <span className={`flex min-w-0 items-center gap-1 ${showBreadcrumbs && breadcrumbs.length > 2 && index < breadcrumbs.length - 2 ? 'hidden sm:flex' : ''}`}>
              {index > 0 && <span className="text-text-muted/50">/</span>}
              <Link className="max-w-[110px] truncate rounded px-1.5 py-1 hover:bg-accent/10 hover:text-text sm:max-w-[130px] md:max-w-[180px]" to={pageUrl(crumb.path)}>
                {crumb.label}
              </Link>
            </span>
          </Fragment>
        ))}
      </nav>
    </div>
  )
}
