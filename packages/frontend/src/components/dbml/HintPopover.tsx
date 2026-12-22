import { autoUpdate, flip, FloatingPortal, offset, shift, size, useFloating } from '@floating-ui/react'
import type { Hint, HintSection } from './hints'
import type { Selection } from './selection'

export interface HintTarget {
  key: string
  /** The header or row the popover sits beside. */
  anchor: Element
  hint: Hint
  hover: Selection
}

/** Warm and accent colors, darkened or lightened towards the text color to stay readable. */
const readable = (color: string) => `color-mix(in srgb, var(${color}) 75%, var(--color-text-heading))`

function Section({ title, subject, text, items }: HintSection) {
  const values = title === 'Enum' || title === 'Default'
  return (
    <section className="space-y-1 border-t border-border px-3 py-2">
      <h4 className="font-semibold text-text-heading">
        {title}
        {subject && <span className="font-mono font-normal" style={{ color: readable('--color-accent') }}> {subject}</span>}
      </h4>
      {text && <p className="whitespace-pre-wrap">{text}</p>}
      {items && (
        <ul className={values ? 'space-y-0.5 pl-3' : 'list-disc space-y-0.5 pl-4'}>
          {items.map((item, index) => (
            <li key={index}>
              <span className="font-mono break-words" style={{ color: readable(values ? '--color-accent' : '--color-accent-warm') }}>{item.code}</span>
              {item.detail && <span className="text-text-muted"> {item.detail}</span>}
              {item.note && <span className="text-text-muted"> — {item.note}</span>}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

interface Props {
  target: HintTarget
  onEnter: () => void
  onLeave: () => void
}

/** Lives outside the canvas, so it reads the same at any zoom. */
export function HintPopover({ target, onEnter, onLeave }: Props) {
  const { refs, floatingStyles, isPositioned } = useFloating({
    elements: { reference: target.anchor },
    placement: 'right-start',
    strategy: 'fixed',
    middleware: [
      offset(10),
      flip({ padding: 8 }),
      shift({ padding: 8 }),
      size({
        padding: 8,
        apply({ availableHeight, elements }) {
          elements.floating.style.maxHeight = `${Math.max(availableHeight, 120)}px`
        },
      }),
    ],
    whileElementsMounted: autoUpdate,
  })
  const { hint } = target

  return (
    <FloatingPortal>
      <div
        ref={refs.setFloating}
        role="tooltip"
        className="workspace-scroll z-50 w-80 max-w-[calc(100vw-1rem)] overflow-y-auto rounded-lg border border-border bg-popover text-xs leading-5 text-text shadow-xl"
        style={{ ...floatingStyles, visibility: isPositioned ? 'visible' : 'hidden' }}
        // Mouse events, as the node's: pointer events would all come before them,
        // and the node's leave would start closing what was just reached.
        onMouseEnter={onEnter}
        onMouseLeave={onLeave}
      >
        <header className="px-3 py-2 text-sm">
          <span className="font-semibold break-words text-text-heading">{hint.title}</span>
          {hint.alias && <span className="text-text-muted"> as {hint.alias}</span>}
          {hint.type && <span className="font-mono text-xs" style={{ color: readable('--color-accent') }}> {hint.type}</span>}
        </header>
        {hint.sections.map((section) => (
          <Section key={section.title} {...section} />
        ))}
      </div>
    </FloatingPortal>
  )
}
