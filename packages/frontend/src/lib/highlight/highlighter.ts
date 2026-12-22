import { createHighlighterCore } from '@shikijs/core'
import { createJavaScriptRegexEngine } from '@shikijs/engine-javascript'
import type { HighlighterCore, ThemedToken } from '@shikijs/types'
import { resolveLanguage, type Language } from './languages'
import { wikindieDark, wikindieLight } from './theme'
import { useCodeThemeStore } from './themeChoice'
import type { CodeTheme, Mode } from './themes'

/** Longer text stays plain: coloring it on every keystroke would make typing lag. */
export const MAX_LENGTH = 50_000

type Themes = Record<Mode, CodeTheme>

let core: Promise<HighlighterCore> | undefined

async function loadTheme(shiki: HighlighterCore, theme: CodeTheme) {
  if (shiki.getLoadedThemes().includes(theme.id)) return
  try {
    await shiki.loadTheme(await theme.load())
  } catch (error) {
    console.warn(`Could not load the ${theme.name} code theme:`, error)
  }
}

/** The highlighter with the given themes, or the chosen ones, ready to use. */
export async function loadHighlighter(themes: Themes = useCodeThemeStore.getState()) {
  core ??= createHighlighterCore({ themes: [wikindieDark, wikindieLight], langs: [], engine: createJavaScriptRegexEngine() })
  const shiki = await core
  await Promise.all([loadTheme(shiki, themes.dark), loadTheme(shiki, themes.light)])
  return shiki
}

export async function loadLanguage(shiki: HighlighterCore, { id, load }: Language) {
  if (!shiki.getLoadedLanguages().includes(id)) await shiki.loadLanguage(load())
}

/**
 * Lines of tokens that carry the colors of both app themes as `--shiki-dark` and
 * `--shiki-light`, so switching the app theme needs no new highlighting. A theme
 * that could not be fetched is replaced by Wikindie's own.
 */
export function colorize(shiki: HighlighterCore, code: string, language: Language, themes: Themes = useCodeThemeStore.getState()) {
  const loaded = shiki.getLoadedThemes()
  const dark = loaded.includes(themes.dark.id) ? themes.dark.id : wikindieDark.name!
  const light = loaded.includes(themes.light.id) ? themes.light.id : wikindieLight.name!
  return shiki.codeToTokens(code, { lang: language.id, themes: { dark, light }, defaultColor: false }).tokens
}

type Tokenizer = (code: string) => ThemedToken[][] | null

/** Colors text of one language at once, or null for text over the limit. Rejects when the grammar cannot be fetched. */
export async function loadTokenizer(language: Language, themes?: Themes): Promise<Tokenizer> {
  const shiki = await loadHighlighter(themes)
  await loadLanguage(shiki, language)
  return (code) => (code.length > MAX_LENGTH ? null : colorize(shiki, code, language, themes))
}

/** Lines of colored tokens, or null when the text stays plain. */
export async function tokenize(code: string, tag: string, themes?: Themes): Promise<ThemedToken[][] | null> {
  const language = resolveLanguage(tag)
  if (!language || code.length > MAX_LENGTH) return null
  return (await loadTokenizer(language, themes))(code)
}
