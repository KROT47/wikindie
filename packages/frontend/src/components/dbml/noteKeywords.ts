// What a note may carry besides its text, written as `@keyword: value`.

// A name (`Paid`, `Prisma.JsonValue`) with generics, or a literal; arrays and unions of those.
const NAME = String.raw`[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*`
const GENERICS = String.raw`<(?:[^<>\n]|<[^<>\n]*>)*>`
const ATOM = String.raw`(?:${NAME}(?:${GENERICS})?|'[^'\n]*'|"[^"\n]*")(?:\[\])*`
// What cannot be taken whole, such as generics nested deeper, is left in the text.
const TS_TYPE = String.raw`${ATOM}(?:[ \t]*[|&][ \t]*${ATOM})*(?![\w<\[])`

/** The keywords a note may use: what the popover calls each, and what its value looks like. */
export const NOTE_KEYWORDS = {
  tsType: { title: 'TS type', value: TS_TYPE },
}

export type NoteKeyword = keyof typeof NOTE_KEYWORDS

export type ParsedNote = { note?: string } & Partial<Record<NoteKeyword, string>>

const keywords = Object.keys(NOTE_KEYWORDS) as NoteKeyword[]
const opensWithKeyword = new RegExp(`^\\s*@(?:${keywords.join('|')}):`)

/** `'Sent @tsType: Paid. Hello'` is the note `'Sent. Hello'` and the `tsType` `'Paid'`. */
export function parseNote(text?: string): ParsedNote {
  if (!text) return {}
  const found: Partial<Record<NoteKeyword, string>> = {}
  const lines = text.split('\n').flatMap((line) => {
    let rest = line
    for (const keyword of keywords) {
      const pattern = new RegExp(`[ \\t]*@${keyword}:[ \\t]*(${NOTE_KEYWORDS[keyword].value})`, 'g')
      rest = rest.replace(pattern, (_match, value: string) => {
        found[keyword] ??= value
        return ''
      })
    }
    if (rest === line) return [line]
    // Punctuation that only closed the keyword's own sentence goes with it.
    if (opensWithKeyword.test(line)) rest = rest.replace(/^[\s.,;]+/, '')
    return rest.trim() ? [rest] : []
  })
  const note = lines.join('\n').trim()
  return { ...(note ? { note } : {}), ...found }
}
