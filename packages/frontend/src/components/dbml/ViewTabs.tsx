interface Props {
  views: string[]
  /** A name no longer in the schema counts as no view. */
  current: string | null
  onChoose: (view: string | null) => void
}

export function ViewTabs({ views, current, onChoose }: Props) {
  const active = current !== null && views.includes(current) ? current : null
  return (
    <nav className="workspace-scroll flex shrink-0 gap-1 overflow-x-auto border-b border-border bg-panel px-3 py-1.5" aria-label="Diagram views">
      {[null, ...views].map((view) => (
        <button
          key={view ?? ''}
          className={`shrink-0 rounded-md px-2.5 py-1 text-xs transition ${view === active ? 'bg-accent/15 text-accent' : 'text-text-muted hover:bg-surface-hover hover:text-text'}`}
          aria-pressed={view === active}
          onClick={() => onChoose(view)}
          type="button"
        >
          {view ?? 'All tables'}
        </button>
      ))}
    </nav>
  )
}
