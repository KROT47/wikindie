import { useEffect, useRef, useState, type ComponentPropsWithoutRef } from 'react'
import { createPortal } from 'react-dom'
import { useLocation } from 'react-router-dom'
import { Maximize2, X } from 'lucide-react'
import { useEscapeLayer } from '../../hooks/useEscapeLayer'

/** A table of the preview. One too wide for its place gets a button that opens it over the whole window. */
export function MarkdownTable({ children, ...props }: ComponentPropsWithoutRef<'table'>) {
  const [expanded, setExpanded] = useState(false)
  const [scrolls, setScrolls] = useState(false)
  const scrollRef = useRef<HTMLDivElement>(null)
  const openRef = useRef<HTMLButtonElement>(null)
  const closeRef = useRef<HTMLButtonElement>(null)
  const { key: locationKey } = useLocation()
  const close = () => setExpanded(false)

  useEscapeLayer(expanded, close)
  // A link in a cell can lead elsewhere while the table covers the page.
  useEffect(close, [locationKey])

  useEffect(() => {
    const box = scrollRef.current
    if (!box) return
    // The box changes with the window, the table with its text and images.
    const observer = new ResizeObserver(() => setScrolls(box.scrollWidth > box.clientWidth))
    observer.observe(box)
    if (box.firstElementChild) observer.observe(box.firstElementChild)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    if (!expanded) return
    closeRef.current?.focus()
    const opener = openRef.current
    return () => opener?.focus({ preventScroll: true })
  }, [expanded])

  const table = <table {...props}>{children}</table>

  return (
    <div className="markdown-table-frame">
      {/* Kept while expanded, so that focus has somewhere to return to. */}
      {(scrolls || expanded) && (
        <button ref={openRef} className="markdown-table-tool" type="button" aria-label="Expand to full screen" title="Expand to full screen" onClick={() => setExpanded(true)}>
          <Maximize2 size={15} aria-hidden />
        </button>
      )}
      <div ref={scrollRef} className="markdown-table-scroll">{table}</div>
      {/* The table in the page stays where it is, so the page does not move under the full screen one. */}
      {expanded && createPortal(
        <div className="markdown-table-expanded markdown-preview text-text" role="dialog" aria-modal="true" aria-label="Table">
          <div className="markdown-table-toolbar">
            <button ref={closeRef} className="markdown-table-tool" type="button" aria-label="Close" title="Close (Esc)" onClick={close}>
              <X size={15} aria-hidden />
            </button>
          </div>
          <div className="markdown-table-scroll">{table}</div>
        </div>,
        document.body,
      )}
    </div>
  )
}
