import { createHighlighterCore } from '@shikijs/core'
import { createJavaScriptRegexEngine } from '@shikijs/engine-javascript'
import type { HighlighterCore, ThemedToken } from '@shikijs/types'
import { resolveLanguage, type Language } from './languages'
import { codeTheme } from './theme'

/** Longer text stays plain: coloring it on every keystroke would make typing lag. */
export const MAX_LENGTH = 50_000

let highlighter: Promise<HighlighterCore> | undefined

export function loadHighlighter() {
  highlighter ??= createHighlighterCore({ themes: [codeTheme], langs: [], engine: createJavaScriptRegexEngine() })
  return highlighter
}

export async function loadLanguage(shiki: HighlighterCore, { id, load }: Language) {
  if (!shiki.getLoadedLanguages().includes(id)) await shiki.loadLanguage(load())
}

type Tokenizer = (code: string) => ThemedToken[][] | null

/** Colors text of one language at once, or null for text over the limit. Rejects when the grammar cannot be fetched. */
export async function loadTokenizer(language: Language): Promise<Tokenizer> {
  const shiki = await loadHighlighter()
  await loadLanguage(shiki, language)
  return (code) => (code.length > MAX_LENGTH ? null : shiki.codeToTokens(code, { lang: language.id, theme: codeTheme.name! }).tokens)
}

/** Lines of colored tokens, or null when the text stays plain. */
export async function tokenize(code: string, tag: string): Promise<ThemedToken[][] | null> {
  const language = resolveLanguage(tag)
  if (!language || code.length > MAX_LENGTH) return null
  return (await loadTokenizer(language))(code)
}
