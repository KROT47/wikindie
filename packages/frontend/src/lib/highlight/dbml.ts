import type { LanguageRegistration } from '@shikijs/types'

// Shiki has no DBML grammar. This one follows the keywords of `@dbml/parse`,
// which ignores case. A double-quoted text is a name, a single-quoted one is a value.

const NAME = String.raw`(?:"[^"\n]*"|[\w$]+)`
const PATH = String.raw`${NAME}(?:\.${NAME})*`

const block = (keywords: string) => ({
  // The header runs up to the block's own closing brace, which `#body` or `#braces` consumes.
  begin: String.raw`(?i)^\s*(${keywords})\s+(?=["\w$])`,
  beginCaptures: { 1: { name: 'keyword.control.dbml' } },
  end: String.raw`(?<=\})`,
})

const header = [
  { include: '#comments' },
  { include: '#settings' },
  { match: String.raw`(?i)\b(as)\s+(${NAME})`, captures: { 1: { name: 'keyword.other.dbml' }, 2: { name: 'entity.name.type.dbml' } } },
  { match: PATH, name: 'entity.name.type.dbml' },
]

const grammar: LanguageRegistration = {
  name: 'dbml',
  scopeName: 'source.dbml',
  patterns: [
    { ...block('table|tablepartial'), patterns: [{ include: '#columns' }, ...header] },
    { ...block('enum'), patterns: [{ include: '#values' }, ...header] },
    { match: String.raw`(?i)^\s*(ref|dep|tablegroup|note|project|diagramview|records)\b(?=\s*(?:${PATH})?\s*[:{(\[])`, captures: { 1: { name: 'keyword.control.dbml' } } },
    { include: '#common' },
  ],
  repository: {
    columns: {
      begin: String.raw`\{`,
      end: String.raw`\}`,
      patterns: [
        { include: '#members' },
        {
          match: String.raw`(?:^|(?<=\{))\s*(${NAME})\s+(${PATH})(\([^)\n]*\))?`,
          captures: { 1: { name: 'variable.other.dbml' }, 2: { name: 'support.type.dbml' }, 3: { patterns: [{ include: '#common' }] } },
        },
        { match: String.raw`(~)\s*(${PATH})`, captures: { 1: { name: 'keyword.other.dbml' }, 2: { name: 'entity.name.type.dbml' } } },
        { include: '#common' },
      ],
    },
    values: {
      begin: String.raw`\{`,
      end: String.raw`\}`,
      patterns: [
        { include: '#members' },
        { match: String.raw`(?:^|(?<=\{))\s*(${NAME})`, captures: { 1: { name: 'constant.other.enum.dbml' } } },
        { include: '#common' },
      ],
    },
    // Inside a table a keyword is also a possible column name, so it needs its `:` or `{`.
    members: {
      match: String.raw`(?i)(?:^|(?<=\{))\s*(?:(note|indexes|checks|metadata)(?=\s*[:{])|(records)(?=\s*[({]))`,
      captures: { 1: { name: 'keyword.control.dbml' }, 2: { name: 'keyword.control.dbml' } },
    },
    braces: {
      begin: String.raw`\{`,
      end: String.raw`\}`,
      patterns: [
        { match: String.raw`(?i)\b(tables|notes|tablegroups|schemas|note)\b(?=\s*[:{])`, name: 'keyword.control.dbml' },
        { include: '#common' },
      ],
    },
    settings: {
      begin: String.raw`\[`,
      end: String.raw`\]`,
      patterns: [
        { match: String.raw`(?i)(?<=:)\s*(null|true|false|cascade|restrict|set null|set default|no action)\b`, captures: { 1: { name: 'constant.language.dbml' } } },
        { match: String.raw`(?i)\b(primary key|pk|not null|null|unique|increment|default|note|ref|dep|name|type|check|update|delete|inactive|example|color|headercolor)\b(?=\s*[:,\]]|\s*$)`, name: 'entity.other.attribute-name.dbml' },
        { include: '#common' },
      ],
    },
    comments: {
      patterns: [
        { match: '//.*$', name: 'comment.line.dbml' },
        { begin: String.raw`/\*`, end: String.raw`\*/`, name: 'comment.block.dbml' },
      ],
    },
    common: {
      patterns: [
        { include: '#comments' },
        { begin: "'''", end: "'''", name: 'string.quoted.triple.dbml', patterns: [{ match: String.raw`\\.` }] },
        { begin: "'", end: String.raw`'|$`, name: 'string.quoted.single.dbml', patterns: [{ match: String.raw`\\.` }] },
        { begin: '`', end: '`', name: 'string.other.expression.dbml' },
        { include: '#settings' },
        { include: '#braces' },
        { match: String.raw`#(?:[0-9A-Fa-f]{6}|[0-9A-Fa-f]{3})\b`, name: 'constant.other.color.dbml' },
        { match: String.raw`(?<=[\s:"\w)])(?:<>|[<>]|(?<=[\s:])-(?=\s))`, name: 'keyword.other.relation.dbml' },
        // Whole names first, so that a digit in one is not a number.
        { match: String.raw`(?<![\w$])\d+(?:\.\d+)?(?![\w$])`, name: 'constant.numeric.dbml' },
        { match: PATH },
      ],
    },
  },
}

export default [grammar]
