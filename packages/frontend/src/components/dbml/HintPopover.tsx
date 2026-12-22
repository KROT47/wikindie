import { arrow, autoUpdate, flip, FloatingArrow, FloatingPortal, offset, shift, size, useFloating } from '@floating-ui/react'
import { useLayoutEffect, useRef } from 'react'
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
  // Indexes, keys and constraints are bulleted lists; values and types are just indented.
  const listed = title === 'Indexes' || title === 'Foreign Keys' || title === 'Check Constraints'
  return (
    <section className="space-y-1 border-t border-border px-3 py-2">
      <h4 className="font-semibold text-text-heading">
        {title}
        {subject && <span className="font-mono font-normal" style={{ color: readable('--color-accent') }}> {subject}</span>}
      </h4>
      {text && <p className="whitespace-pre-wrap">{text}</p>}
      {items && (
        <ul className={listed ? 'list-disc space-y-0.5 pl-4' : 'space-y-0.5 pl-3'}>
          {items.map((item, index) => (
            <li key={index}>
              {item.of && <span className="font-mono text-text-muted">{item.of} → </span>}
              <span className="font-mono break-words" style={{ color: readable(listed ? '--color-accent-warm' : '--color-accent') }}>{item.code}</span>
              {item.target && (
                <>
                  {' '}
                  {/* Kept together, so that a long target goes to the next line as a whole. */}
                  <span className="inline-block">
                    <span className="text-text-muted">→ </span>
                    <span className="font-mono break-words" style={{ color: readable('--color-accent') }}>{item.target}</span>
                  </span>
                </>
              )}
              {item.detail && <span className={`text-text-muted ${item.target ? 'block' : ''}`}> {item.detail}</span>}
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
  scale: number
  onEnter: () => void
  onLeave: () => void
}

/** Lives outside the canvas, so the canvas's zoom reaches it only as `scale`. */
export function HintPopover({ target, scale, onEnter, onLeave }: Props) {
  const pointer = useRef<SVGSVGElement>(null)
  const body = useRef<HTMLDivElement>(null)
  const { refs, floatingStyles, isPositioned, context } = useFloating({
    placement: 'right-start',
    strategy: 'fixed',
    middleware: [
      // Room for the pointer between the table and the popover.
      offset(9 * scale),
      flip({ padding: 8 }),
      shift({ padding: 8 }),
      size({
        padding: 8,
        apply({ availableHeight }) {
          // Lengths inside the body are scaled, and the available height is not.
          if (body.current) body.current.style.maxHeight = `${Math.max(availableHeight, 120) / scale}px`
        },
      }),
      arrow({ element: pointer, padding: 8 * scale }),
    ],
    whileElementsMounted: autoUpdate,
  })
  // Not `elements.reference`: the library keeps the first element given there.
  useLayoutEffect(() => refs.setPositionReference(target.anchor), [refs, target.anchor])
  const { hint } = target

  return (
    <FloatingPortal>
      <div
        ref={refs.setFloating}
        role="tooltip"
        className="z-50"
        // One shadow round the popover and its pointer, so that they read as one shape.
        style={{ ...floatingStyles, visibility: isPositioned ? 'visible' : 'hidden', filter: `drop-shadow(0 0 1px var(--color-shadow-heavy)) drop-shadow(0 ${8 * scale}px ${20 * scale}px var(--color-shadow-heavy))` }}
        // Mouse events, as the node's: pointer events would all come before them,
        // and the node's leave would start closing what was just reached.
        onMouseEnter={onEnter}
        onMouseLeave={onLeave}
      >
        {/* Points at the header or row that the popover is about. */}
        <FloatingArrow ref={pointer} context={context} width={14 * scale} height={7 * scale} fill="var(--color-hint)" />
        <div
          // Each hint starts scrolled to its top.
          key={target.key}
          ref={body}
          // Not a transform: the popover is placed by its laid out size, which `zoom` changes too.
          style={{ zoom: scale }}
          className="workspace-scroll w-80 max-w-[calc(100vw-1rem)] overflow-y-auto rounded-lg bg-hint text-xs leading-5 text-text"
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
      </div>
    </FloatingPortal>
  )
}
