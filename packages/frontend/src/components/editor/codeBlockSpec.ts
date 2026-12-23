import { createCodeBlockSpec, createExtension, type Extension } from '@blocknote/core'
import type { HighlighterGeneric } from '@shikijs/types'
import { LANGUAGES, resolveLanguage } from '../../lib/highlight/languages'
import { createCopyCodeButton } from './copyCodeButton'

const PLAIN = 'text'

/** What BlockNote needs of Shiki. It loads a grammar by id, but colors by the block's own tag. */
export async function createHighlighter() {
  const { MAX_LENGTH, colorize, loadHighlighter, loadLanguage } = await import('../../lib/highlight/highlighter')
  const shiki = await loadHighlighter()
  // BlockNote asks again until the language is loaded, so one that failed counts as loaded and stays plain.
  const failed = new Set<string>()
  const adapter = {
    getLoadedThemes: () => shiki.getLoadedThemes(),
    getLoadedLanguages: () => [...shiki.getLoadedLanguages(), ...failed],
    loadLanguage: async (id: string) => {
      try {
        await loadLanguage(shiki, resolveLanguage(id)!)
      } catch (error) {
        failed.add(id)
        console.warn(`Could not highlight ${id}:`, error)
      }
    },
    // The adapter lives as long as the page does, so the chosen themes are read on every call.
    codeToTokens: (code: string, { lang }: { lang: string }) => {
      const language = resolveLanguage(lang)
      if (!language || failed.has(language.id) || code.length > MAX_LENGTH) return { tokens: [] }
      return { tokens: colorize(shiki, code, language) }
    },
  }
  return adapter as unknown as HighlighterGeneric<any, any>
}

const spec = createCodeBlockSpec({
  // Empty, so that a fence without a language is saved without one.
  defaultLanguage: '',
  supportedLanguages: {
    [PLAIN]: { name: 'Plain text', aliases: ['plaintext', 'txt'] },
    ...Object.fromEntries(LANGUAGES.map(({ id, name, aliases }) => [id, { name, aliases }])),
  },
  createHighlighter,
})

/** The picker lists ids only. Make it show the block's own tag (`js`, or one we do not know) without changing it. */
function showTag(select: HTMLSelectElement, tag: string) {
  select.setAttribute('aria-label', 'Code language')
  if (!tag || select.value === tag) return
  const id = resolveLanguage(tag)?.id
  const option = [...select.options].find(({ value }) => value === id)
  if (option) option.value = tag
  else select.prepend(new Option(tag, tag))
  select.value = tag
}

type InputRule = NonNullable<Extension['inputRules']>[number]

// BlockNote's rule for a typed fence gives the new block empty content. That erases the
// text already in the paragraph and leaves the cursor in the next block. Without
// `content` the paragraph becomes code in place, as it does for a heading.
const keepText = (rule: InputRule): InputRule => ({
  ...rule,
  replace: (context) => {
    const block = rule.replace(context)
    if (!block) return block
    const { content: _content, ...rest } = block
    return rest
  },
})

const extensions = spec.extensions?.map((factory) => {
  const extension = (factory as () => Extension)()
  return extension.inputRules ? createExtension({ ...extension, inputRules: extension.inputRules.map(keepText) }) : factory
})

const { render } = spec.implementation

export const codeBlockSpec: typeof spec = {
  ...spec,
  extensions,
  implementation: {
    ...spec.implementation,
    render(block, editor) {
      const view = render.call(this, block, editor)
      const select = (view.dom as HTMLElement).querySelector('select')
      if (select) showTag(select, block.props.language)

      const copy = createCopyCodeButton(() => {
        // `block` is the one first drawn; its text may have changed since.
        const content = editor.getBlock(block.id)?.content
        return Array.isArray(content) ? content.map((part) => ('text' in part ? part.text : '')).join('') : ''
      })
      view.dom.appendChild(copy.dom)
      return {
        ...view,
        // Otherwise the editor draws the block again when the button changes its icon.
        ignoreMutation: (mutation) => copy.dom.contains(mutation.target) || (view.ignoreMutation?.(mutation) ?? false),
        destroy: () => {
          copy.destroy()
          view.destroy?.()
        },
      }
    },
  },
}
