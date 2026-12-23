// Lucide's Copy and Check. A block is plain DOM, so the React icons do not fit here.
const icon = (name: string, shapes: string) =>
  `<svg class="code-copy-${name}" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${shapes}</svg>`
const ICONS =
  icon('idle', '<rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>') +
  icon('done', '<path d="M20 6 9 17l-5-5"/>')

/** A button in the corner of a code block that copies all of its code. */
export function createCopyCodeButton(getCode: () => string) {
  const dom = document.createElement('div')
  dom.contentEditable = 'false'
  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'code-copy'
  button.innerHTML = ICONS
  dom.append(button)

  let timer = 0
  const show = (copied: boolean) => {
    window.clearTimeout(timer)
    button.toggleAttribute('data-copied', copied)
    button.title = copied ? 'Copied' : 'Copy code'
    button.setAttribute('aria-label', button.title)
    if (copied) timer = window.setTimeout(() => show(false), 2000)
  }
  show(false)

  // The editor would move the cursor on a press, and type a new line on Enter.
  button.addEventListener('mousedown', (event) => {
    event.preventDefault()
    event.stopPropagation()
  })
  button.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') event.stopPropagation()
  })
  button.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(getCode())
      show(true)
    } catch {
      show(false)
    }
  })

  return { dom, destroy: () => window.clearTimeout(timer) }
}
