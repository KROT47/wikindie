import { autoUpdate, flip, FloatingPortal, offset, shift, useFloating } from '@floating-ui/react'
import { Check, RotateCcw } from 'lucide-react'
import { useEffect, useState, type FormEvent } from 'react'
import { useEscapeLayer } from '../../hooks/useEscapeLayer'
import { PALETTE, parseHex, textOn } from './colors'

interface Props {
  /** What the color is of, for screen readers. */
  label: string
  /** Its own color; undefined when it is drawn in one that comes from elsewhere. */
  own?: string
  /** The color it is drawn in; undefined is the color of the theme. */
  shown?: string
  /** Where the color comes from after a reset. */
  resetLabel: string
  /** Missing when the color cannot be changed here. */
  onPick?: (color: string | null) => void
}

/** A swatch that opens a palette. It is hollow when there is no color of its own. */
export function ColorButton({ label, own, shown, resetLabel, onPick }: Props) {
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  const { refs, elements, floatingStyles } = useFloating({
    open,
    placement: 'bottom-start',
    strategy: 'fixed',
    middleware: [offset(6), flip({ padding: 8 }), shift({ padding: 8 })],
    whileElementsMounted: autoUpdate,
  })
  useEscapeLayer(open, () => setOpen(false))
  const { domReference, floating } = elements
  useEffect(() => {
    if (!open) return
    const outside = (event: PointerEvent) => {
      const target = event.target as Node
      if (!domReference?.contains(target) && !floating?.contains(target)) setOpen(false)
    }
    window.addEventListener('pointerdown', outside, true)
    return () => window.removeEventListener('pointerdown', outside, true)
  }, [open, domReference, floating])

  const color = own ?? shown ?? 'var(--color-text-muted)'
  // Pastel colors would vanish on the light theme, so the border is darkened.
  const swatch = <span className="size-3.5 rounded-sm border-2" style={{ borderColor: `color-mix(in srgb, ${color} 65%, var(--color-text-muted))`, background: own ? color : 'transparent' }} />
  if (!onPick) return <span className="grid size-7 shrink-0 place-items-center">{swatch}</span>

  const pick = (next: string | null) => {
    setOpen(false)
    if ((next ?? undefined) !== own) onPick(next)
  }
  const typed = parseHex(text)
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (typed) pick(typed)
  }

  return (
    <>
      <button
        ref={refs.setReference}
        type="button"
        className="grid size-7 shrink-0 place-items-center rounded-md transition hover:bg-surface-hover"
        aria-label={`Color of ${label}`}
        aria-expanded={open}
        title="Change color"
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => {
          setText(own ?? '')
          setOpen(!open)
        }}
      >
        {swatch}
      </button>
      {open && (
        <FloatingPortal>
          <div ref={refs.setFloating} role="dialog" aria-label={`Color of ${label}`} style={floatingStyles} className="z-50 w-52 rounded-md border border-border bg-popover p-2.5 text-xs shadow-lg shadow-heavy">
            <div className="grid grid-cols-6 gap-1.5">
              {PALETTE.map((item) => (
                <button
                  key={item}
                  type="button"
                  className="grid aspect-square place-items-center rounded-md transition hover:scale-110"
                  style={{ background: item, color: textOn(item) }}
                  aria-label={item}
                  aria-pressed={own?.toLowerCase() === item}
                  onClick={() => pick(item)}
                >
                  {own?.toLowerCase() === item && <Check size={14} />}
                </button>
              ))}
            </div>
            <form className="mt-2.5 flex items-center gap-1.5" onSubmit={submit}>
              <input
                className="h-8 min-w-0 flex-1 rounded-md border border-border bg-input px-2 font-mono text-xs text-text outline-none focus:border-accent"
                aria-label="HEX color"
                placeholder="#64b5f6"
                spellCheck={false}
                value={text}
                onChange={(event) => setText(event.target.value)}
              />
              <button
                type="submit"
                className="grid size-8 shrink-0 place-items-center rounded-md border border-border text-text-muted disabled:opacity-40"
                style={typed ? { background: typed, color: textOn(typed) } : undefined}
                aria-label="Apply color"
                title="Apply color"
                disabled={!typed}
              >
                <Check size={14} />
              </button>
            </form>
            <button
              type="button"
              className="mt-2 flex w-full items-center gap-2 rounded px-1.5 py-1.5 text-left text-xs text-text-muted transition not-disabled:hover:bg-surface-hover not-disabled:hover:text-text disabled:opacity-40"
              disabled={!own}
              onClick={() => pick(null)}
            >
              <RotateCcw size={13} />
              {resetLabel}
            </button>
          </div>
        </FloatingPortal>
      )}
    </>
  )
}
