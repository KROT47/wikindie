/** The Edit / Preview switch in a page header. */
export function ModeToggle({ editing, onEdit, onPreview, previewDisabled, className = 'flex' }: {
  editing: boolean
  onEdit: () => void
  onPreview: () => void
  previewDisabled?: boolean
  className?: string
}) {
  const style = (active: boolean) =>
    `rounded-md px-3 py-1.5 transition ${active ? 'bg-accent text-white shadow-sm shadow-accent/30' : 'text-text-muted hover:bg-control-hover hover:text-text'}`

  return (
    <div className={`rounded-md border border-control-border bg-control p-0.5 text-sm ${className}`}>
      <button className={style(editing)} onClick={onEdit} type="button">
        Edit
      </button>
      <button className={style(!editing)} onClick={onPreview} disabled={previewDisabled} type="button">
        Preview
      </button>
    </div>
  )
}
