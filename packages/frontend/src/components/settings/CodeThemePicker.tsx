import type { ThemedToken } from '@shikijs/types'
import { useEffect, useState } from 'react'
import { useCodeThemeStore } from '../../lib/highlight/themeChoice'
import { CODE_THEMES, type CodeTheme, type Mode } from '../../lib/highlight/themes'
import { CodeLines } from '../editor/CodeBlock'

const SAMPLE = `type SpecKey = Brand<string, 'SpecKey'>;

// The best score, or zero.
export function best(scores: number[]) {
  return Math.max(0, ...scores);
}`

const GROUPS: { mode: Mode; title: string }[] = [
  { mode: 'dark', title: 'In the dark theme' },
  { mode: 'light', title: 'In the light theme' },
]

/** The sample in one theme, the same whichever app theme is on. */
function Sample({ theme }: { theme: CodeTheme }) {
  const [lines, setLines] = useState<ThemedToken[][] | null>(null)

  useEffect(() => {
    let cancelled = false
    import('../../lib/highlight/highlighter')
      .then(({ tokenize }) => tokenize(SAMPLE, 'ts', { dark: theme, light: theme }))
      .then((result) => { if (!cancelled) setLines(result) })
      .catch((error: unknown) => console.warn(`Could not show the ${theme.name} code theme:`, error))
    return () => { cancelled = true }
  }, [theme])

  return (
    <pre className="overflow-hidden whitespace-pre-wrap break-words rounded border border-border p-3 text-xs leading-relaxed" style={{ background: theme.background, color: theme.text }} aria-hidden>
      <code>{lines ? <CodeLines lines={lines} /> : SAMPLE}</code>
    </pre>
  )
}

export function CodeThemePicker() {
  const chosen = useCodeThemeStore()

  return (
    <div className="space-y-6 rounded-md border border-border bg-surface p-4">
      <div>
        <h3 className="font-semibold text-text">Code theme</h3>
        <p className="mt-1 text-sm text-text-muted">Colors of code blocks and of the DBML source. Saved in this browser.</p>
      </div>
      {GROUPS.map(({ mode, title }) => (
        <fieldset key={mode}>
          <legend className="mb-2 text-sm font-medium text-text">{title}</legend>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {CODE_THEMES[mode].map((theme) => {
              const selected = chosen[mode].id === theme.id
              return (
                <label
                  key={theme.id}
                  className={`block min-w-0 cursor-pointer rounded-md border p-3 transition focus-within:ring-2 focus-within:ring-accent ${selected ? 'border-accent bg-accent-soft' : 'border-border hover:bg-surface-hover'}`}
                >
                  <span className="mb-2 flex items-center gap-2 text-sm text-text">
                    <input type="radio" className="accent-accent" name={`code-theme-${mode}`} checked={selected} onChange={() => chosen.choose(mode, theme.id)} />
                    {theme.name}
                  </span>
                  <Sample theme={theme} />
                </label>
              )
            })}
          </div>
        </fieldset>
      ))}
    </div>
  )
}
