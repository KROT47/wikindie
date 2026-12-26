import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'

export type TocItem = { id: string; text: string; depth: number }

// The narrowest page column that still has room for the contents beside the text.
const MIN_WIDTH = 1000

// Headings of the rendered Markdown, and the titles of the section cards.
const entrySelector = '[data-toc-section], .markdown-preview :is(h1, h2, h3, h4, h5, h6)[id]:not(.sr-only)'

function readItems(root: HTMLElement): TocItem[] {
  return [...root.querySelectorAll<HTMLElement>(entrySelector)].flatMap((node) => {
    const section = node.dataset.tocSection
    const text = (section ?? node.textContent ?? '').trim()
    if (!node.id || !text) return []
    return [{ id: node.id, text, depth: section === undefined ? Number(node.tagName[1]) : 1 }]
  })
}

/** The contents of the preview, or nothing when the column is too narrow for them. */
export function useTableOfContents(
  scrollRef: RefObject<HTMLElement | null>,
  contentRef: RefObject<HTMLElement | null>,
  enabled: boolean,
) {
  const [items, setItems] = useState<TocItem[]>([])
  const [size, setSize] = useState({ width: 0, height: 0 })

  useLayoutEffect(() => {
    const node = scrollRef.current
    if (!node) return
    const measure = () => setSize((current) => (
      current.width === node.clientWidth && current.height === node.clientHeight
        ? current
        : { width: node.clientWidth, height: node.clientHeight }
    ))
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [scrollRef])

  useLayoutEffect(() => {
    const root = contentRef.current
    if (!root || !enabled) return
    let frame = 0
    const read = () => {
      frame = 0
      const next = readItems(root)
      setItems((current) => (JSON.stringify(current) === JSON.stringify(next) ? current : next))
    }
    read()
    const observer = new MutationObserver(() => {
      if (!frame) frame = window.requestAnimationFrame(read)
    })
    observer.observe(root, { childList: true, characterData: true, attributes: true, attributeFilter: ['id', 'data-toc-section'], subtree: true })
    return () => {
      observer.disconnect()
      window.cancelAnimationFrame(frame)
    }
  }, [contentRef, enabled])

  return {
    items,
    height: size.height,
    visible: enabled && size.width >= MIN_WIDTH && items.length > 1,
  }
}

// Every heading on screen, or, inside a long part of the text, the one above it.
function activeIds(root: HTMLElement, items: TocItem[]) {
  const view = root.getBoundingClientRect()
  const onScreen: string[] = []
  let above = ''
  let aboveTop = -Infinity
  for (const { id } of items) {
    const node = document.getElementById(id)
    if (!node) continue
    // A section card is as tall as its text: only its title counts.
    const top = node.getBoundingClientRect().top
    if (top >= view.top - 1 && top < view.bottom - 24) onScreen.push(id)
    else if (top < view.top && top > aboveTop) {
      above = id
      aboveTop = top
    }
  }
  if (onScreen.length) return onScreen
  return above ? [above] : items.slice(0, 1).map((item) => item.id)
}

function motion(): ScrollBehavior {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'
}

const JUMP_MS = 180
const interrupts = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const

// The browser's smooth scroll takes too long over a long page. This one takes the
// same short time over any distance, and gives way to the reader at once.
function jumpTo(root: HTMLElement, target: HTMLElement) {
  const from = root.scrollTop
  const start = performance.now()
  const duration = motion() === 'auto' ? 0 : JUMP_MS
  let frame = 0
  const stop = () => {
    window.cancelAnimationFrame(frame)
    for (const type of interrupts) root.removeEventListener(type, stop)
  }
  const step = (now: number) => {
    const progress = duration ? Math.min(1, Math.max(0, (now - start) / duration)) : 1
    // Read every frame: images can load and move the heading on the way.
    const to = root.scrollTop + target.getBoundingClientRect().top - root.getBoundingClientRect().top - 8
    const eased = 1 - (1 - progress) ** 3
    root.scrollTop = from + (to - from) * eased
    if (progress < 1) frame = window.requestAnimationFrame(step)
    else stop()
  }
  for (const type of interrupts) root.addEventListener(type, stop, { passive: true })
  frame = window.requestAnimationFrame(step)
  return stop
}

export function TableOfContents({ items, height, scrollRef }: {
  items: TocItem[]
  height: number
  scrollRef: RefObject<HTMLElement | null>
}) {
  const [active, setActive] = useState<string[]>([])
  const [thumb, setThumb] = useState({ top: 0, height: 0 })
  const navRef = useRef<HTMLElement>(null)
  const listRef = useRef<HTMLUListElement>(null)
  const stopJump = useRef<() => void>(() => {})
  useEffect(() => () => stopJump.current(), [])
  const minDepth = Math.min(...items.map((item) => item.depth))

  useEffect(() => {
    const root = scrollRef.current
    if (!root) return
    let frame = 0
    const update = () => {
      frame = 0
      const next = activeIds(root, items)
      setActive((current) => (current.join('\0') === next.join('\0') ? current : next))
    }
    const schedule = () => {
      if (!frame) frame = window.requestAnimationFrame(update)
    }
    update()
    root.addEventListener('scroll', schedule, { passive: true })
    // Images and diagrams move the headings when they load.
    const observer = new ResizeObserver(schedule)
    observer.observe(root)
    for (const child of root.children) observer.observe(child)
    return () => {
      root.removeEventListener('scroll', schedule)
      observer.disconnect()
      window.cancelAnimationFrame(frame)
    }
  }, [items, scrollRef])

  // Stretch the marker over the active entries and keep them in sight.
  useLayoutEffect(() => {
    const links = [...(listRef.current?.querySelectorAll<HTMLElement>('[aria-current]') ?? [])]
    const first = links[0]
    const last = links[links.length - 1]
    if (!first || !last) return setThumb({ top: 0, height: 0 })
    const top = first.offsetTop
    const bottom = last.offsetTop + last.offsetHeight
    setThumb({ top, height: bottom - top })

    const nav = navRef.current
    const list = listRef.current
    if (!nav || !list) return
    const offset = list.offsetTop
    const margin = 40
    if (offset + top - margin < nav.scrollTop) nav.scrollTo({ top: offset + top - margin, behavior: motion() })
    else if (offset + bottom + margin > nav.scrollTop + nav.clientHeight) {
      nav.scrollTo({ top: Math.min(offset + top - margin, offset + bottom + margin - nav.clientHeight), behavior: motion() })
    }
  }, [active, items])

  const goTo = (id: string) => {
    const root = scrollRef.current
    const target = document.getElementById(id)
    if (!root || !target) return
    stopJump.current()
    stopJump.current = jumpTo(root, target)
  }

  return (
    <nav
      ref={navRef}
      aria-label="Table of contents"
      className="action-menu-scroll sticky top-0 col-start-2 row-start-1 self-start overflow-y-auto py-10 pr-5"
      style={{ maxHeight: height }}
    >
      <p className="mb-3 text-sm font-semibold text-text">On this page</p>
      <ul ref={listRef} className="relative border-l border-border">
        <li
          aria-hidden="true"
          className="absolute -left-px w-0.5 rounded-full bg-accent transition-[top,height] duration-300 ease-out motion-reduce:transition-none"
          style={thumb}
        />
        {items.map((item) => {
          const current = active.includes(item.id)
          return (
            <li key={item.id}>
              <a
                href={`#${item.id}`}
                aria-current={current ? 'location' : undefined}
                className={`block py-1 text-sm leading-snug break-words transition-colors duration-300 ${current ? 'text-text-link' : 'text-text-muted hover:text-text'}`}
                style={{ paddingLeft: `${0.75 + Math.min(item.depth - minDepth, 3) * 0.75}rem` }}
                onClick={(event) => {
                  if (event.metaKey || event.ctrlKey || event.shiftKey) return
                  event.preventDefault()
                  goTo(item.id)
                }}
              >
                {item.text}
              </a>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}
