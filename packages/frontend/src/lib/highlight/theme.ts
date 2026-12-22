import type { ThemeRegistration } from '@shikijs/types'

// Colors are CSS variables from `index.css`: changing the app theme recolors
// the code without highlighting it again. The most specific scope wins.
const rule = (foreground: string, scope: string[]) => ({ scope, settings: { foreground } })

export const codeTheme: ThemeRegistration = {
  name: 'wikindie',
  fg: 'var(--code-text)',
  bg: 'transparent',
  settings: [
    rule('var(--code-comment)', ['comment', 'punctuation.definition.comment', 'meta.diff.header', 'meta.diff.range']),
    rule('var(--code-string)', ['string', 'punctuation.definition.string', 'markup.inline.raw', 'markup.inserted', 'punctuation.definition.inserted']),
    rule('var(--code-number)', ['constant', 'support.constant', 'variable.language', 'markup.changed']),
    rule('var(--code-keyword)', ['keyword', 'storage', 'entity.name.tag', 'markup.heading', 'markup.deleted', 'punctuation.definition.deleted']),
    rule('var(--code-function)', [
      'entity.name.function', 'support.function', 'entity.other.attribute-name',
      'support.type.property-name', 'entity.name.tag.yaml', 'keyword.other.definition.ini', 'support.type.property-name.toml', 'variable.other.key.toml',
    ]),
    rule('var(--code-type)', [
      'entity.name.type', 'entity.name.class', 'entity.name.namespace', 'entity.other.inherited-class',
      'support.type', 'support.class', 'keyword.type', 'storage.type.java', 'storage.type.primitive', 'storage.type.built-in',
    ]),
    rule('var(--code-text)', ['keyword.operator', 'punctuation', 'variable', 'meta.template.expression', 'punctuation.definition.template-expression']),
    rule('var(--code-keyword)', ['keyword.operator.new', 'keyword.operator.expression', 'keyword.operator.logical.python', 'keyword.operator.word']),
  ],
}
