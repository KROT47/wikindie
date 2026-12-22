import type { ThemedToken } from '@shikijs/types'
import { memo, useEffect, useState, type CSSProperties } from 'react'
import { resolveLanguage } from '../../lib/highlight/languages'

/** A fenced block. The text shows at once and gets its colors when the grammar arrives. */
export function CodeBlock({ source, tag }: { source: string; tag: string }) {
  const [colored, setColored] = useState<{ source: string; tag: string; lines: ThemedToken[][] } | null>(null)

  useEffect(() => {
    if (!resolveLanguage(tag)) return
    let cancelled = false
    import('../../lib/highlight/highlighter')
      .then(({ tokenize }) => tokenize(source, tag))
      .then((lines) => { if (!cancelled && lines) setColored({ source, tag, lines }) })
      .catch((error: unknown) => console.warn(`Could not highlight ${tag}:`, error))
    return () => { cancelled = true }
  }, [source, tag])

  const lines = colored?.source === source && colored.tag === tag ? colored.lines : null
  return (
    <pre>
      <code className={tag ? `language-${tag}` : undefined}>
        {lines ? <CodeLines lines={lines} /> : source}
      </code>
    </pre>
  )
}

const sameStyle = (a: ThemedToken['htmlStyle'] = {}, b: ThemedToken['htmlStyle'] = {}) => {
  const names = Object.keys(a)
  return names.length === Object.keys(b).length && names.every((name) => a[name] === b[name])
}

const sameLine = (a: ThemedToken[], b: ThemedToken[]) =>
  a.length === b.length && a.every((token, index) => token.content === b[index].content && sameStyle(token.htmlStyle, b[index].htmlStyle))

// While typing only the changed lines are drawn again.
const CodeLine = memo(
  ({ line, last }: { line: ThemedToken[]; last: boolean }) => (
    <span>
      {line.map((token, index) => <span key={index} className="shiki" style={token.htmlStyle as CSSProperties}>{token.content}</span>)}
      {last ? '' : '\n'}
    </span>
  ),
  (before, after) => before.last === after.last && sameLine(before.line, after.line),
)

export function CodeLines({ lines }: { lines: ThemedToken[][] }) {
  return lines.map((line, index) => <CodeLine key={index} line={line} last={index === lines.length - 1} />)
}
