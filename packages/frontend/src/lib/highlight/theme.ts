import type { ThemeRegistration } from '@shikijs/types'

type Palette = Record<'background' | 'text' | 'comment' | 'keyword' | 'string' | 'number' | 'function' | 'type', string>

const rule = (foreground: string, scope: string[]) => ({ scope, settings: { foreground } })

/** Wikindie's own theme. The most specific scope wins. */
const ownTheme = (type: 'dark' | 'light', color: Palette): ThemeRegistration => ({
  name: `wikindie-${type}`,
  type,
  fg: color.text,
  bg: color.background,
  settings: [
    rule(color.comment, ['comment', 'punctuation.definition.comment', 'meta.diff.header', 'meta.diff.range']),
    rule(color.string, ['string', 'punctuation.definition.string', 'markup.inline.raw', 'markup.inserted', 'punctuation.definition.inserted']),
    rule(color.number, ['constant', 'support.constant', 'variable.language', 'markup.changed']),
    rule(color.keyword, ['keyword', 'storage', 'entity.name.tag', 'markup.heading', 'markup.deleted', 'punctuation.definition.deleted']),
    rule(color.function, [
      'entity.name.function', 'support.function', 'entity.other.attribute-name',
      'support.type.property-name', 'entity.name.tag.yaml', 'keyword.other.definition.ini', 'support.type.property-name.toml', 'variable.other.key.toml',
    ]),
    rule(color.type, [
      'entity.name.type', 'entity.name.class', 'entity.name.namespace', 'entity.other.inherited-class',
      'support.type', 'support.class', 'keyword.type', 'storage.type.java', 'storage.type.primitive', 'storage.type.built-in',
    ]),
    rule(color.text, ['keyword.operator', 'punctuation', 'variable', 'meta.template.expression', 'punctuation.definition.template-expression']),
    rule(color.keyword, ['keyword.operator.new', 'keyword.operator.expression', 'keyword.operator.logical.python', 'keyword.operator.word']),
  ],
})

export const wikindieDark = ownTheme('dark', {
  background: '#0e1118', text: '#d4d7de', comment: '#8b909e', keyword: '#e08bb8',
  string: '#8fc38a', number: '#e0a35c', function: '#e3c878', type: '#5fc4b0',
})

export const wikindieLight = ownTheme('light', {
  background: '#ffffff', text: '#24272e', comment: '#6b6f7a', keyword: '#a3356f',
  string: '#2f7a3b', number: '#a05a00', function: '#7d5a00', type: '#0f766e',
})
