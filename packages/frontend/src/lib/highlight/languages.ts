import type { LanguageRegistration } from '@shikijs/types'

export interface Language {
  /** The tag the editor writes after the backticks. Shiki must know the grammar by this name too. */
  id: string
  name: string
  aliases: string[]
  load: () => Promise<{ default: LanguageRegistration[] }>
}

/** What the editor's language picker offers. A grammar is fetched only when a block needs it. */
export const LANGUAGES: Language[] = [
  { id: 'bash', name: 'Bash', aliases: ['sh', 'shell', 'zsh', 'shellscript'], load: () => import('@shikijs/langs/bash') },
  { id: 'c', name: 'C', aliases: ['h'], load: () => import('@shikijs/langs/c') },
  { id: 'cpp', name: 'C++', aliases: ['c++', 'cc', 'hpp'], load: () => import('@shikijs/langs/cpp') },
  { id: 'csharp', name: 'C#', aliases: ['cs', 'c#'], load: () => import('@shikijs/langs/csharp') },
  { id: 'css', name: 'CSS', aliases: [], load: () => import('@shikijs/langs/css') },
  { id: 'dbml', name: 'DBML', aliases: [], load: () => import('./dbml') },
  { id: 'diff', name: 'Diff', aliases: ['patch'], load: () => import('@shikijs/langs/diff') },
  { id: 'dockerfile', name: 'Dockerfile', aliases: ['docker'], load: () => import('@shikijs/langs/dockerfile') },
  { id: 'gdscript', name: 'GDScript', aliases: ['gd'], load: () => import('@shikijs/langs/gdscript') },
  { id: 'glsl', name: 'GLSL', aliases: ['vert', 'frag'], load: () => import('@shikijs/langs/glsl') },
  { id: 'go', name: 'Go', aliases: ['golang'], load: () => import('@shikijs/langs/go') },
  { id: 'graphql', name: 'GraphQL', aliases: ['gql'], load: () => import('@shikijs/langs/graphql') },
  { id: 'hlsl', name: 'HLSL', aliases: [], load: () => import('@shikijs/langs/hlsl') },
  { id: 'html', name: 'HTML', aliases: ['htm'], load: () => import('@shikijs/langs/html') },
  { id: 'ini', name: 'INI', aliases: ['properties'], load: () => import('@shikijs/langs/ini') },
  { id: 'java', name: 'Java', aliases: [], load: () => import('@shikijs/langs/java') },
  { id: 'javascript', name: 'JavaScript', aliases: ['js', 'mjs', 'cjs'], load: () => import('@shikijs/langs/javascript') },
  { id: 'json', name: 'JSON', aliases: [], load: () => import('@shikijs/langs/json') },
  { id: 'jsonc', name: 'JSON with comments', aliases: ['json5'], load: () => import('@shikijs/langs/jsonc') },
  { id: 'jsx', name: 'JSX', aliases: [], load: () => import('@shikijs/langs/jsx') },
  { id: 'kotlin', name: 'Kotlin', aliases: ['kt', 'kts'], load: () => import('@shikijs/langs/kotlin') },
  { id: 'lua', name: 'Lua', aliases: [], load: () => import('@shikijs/langs/lua') },
  { id: 'makefile', name: 'Makefile', aliases: ['make'], load: () => import('@shikijs/langs/makefile') },
  { id: 'markdown', name: 'Markdown', aliases: ['md'], load: () => import('@shikijs/langs/markdown') },
  { id: 'mermaid', name: 'Mermaid', aliases: ['mmd'], load: () => import('@shikijs/langs/mermaid') },
  { id: 'php', name: 'PHP', aliases: [], load: () => import('@shikijs/langs/php') },
  { id: 'powershell', name: 'PowerShell', aliases: ['ps1', 'ps', 'pwsh'], load: () => import('@shikijs/langs/powershell') },
  { id: 'python', name: 'Python', aliases: ['py'], load: () => import('@shikijs/langs/python') },
  { id: 'ruby', name: 'Ruby', aliases: ['rb'], load: () => import('@shikijs/langs/ruby') },
  { id: 'rust', name: 'Rust', aliases: ['rs'], load: () => import('@shikijs/langs/rust') },
  { id: 'scss', name: 'SCSS', aliases: [], load: () => import('@shikijs/langs/scss') },
  { id: 'shaderlab', name: 'ShaderLab', aliases: ['shader'], load: () => import('@shikijs/langs/shaderlab') },
  { id: 'sql', name: 'SQL', aliases: [], load: () => import('@shikijs/langs/sql') },
  { id: 'swift', name: 'Swift', aliases: [], load: () => import('@shikijs/langs/swift') },
  { id: 'toml', name: 'TOML', aliases: [], load: () => import('@shikijs/langs/toml') },
  { id: 'tsx', name: 'TSX', aliases: [], load: () => import('@shikijs/langs/tsx') },
  { id: 'typescript', name: 'TypeScript', aliases: ['ts', 'mts', 'cts'], load: () => import('@shikijs/langs/typescript') },
  { id: 'vue', name: 'Vue', aliases: [], load: () => import('@shikijs/langs/vue') },
  { id: 'xml', name: 'XML', aliases: ['svg'], load: () => import('@shikijs/langs/xml') },
  { id: 'yaml', name: 'YAML', aliases: ['yml'], load: () => import('@shikijs/langs/yaml') },
]

const byTag = new Map(LANGUAGES.flatMap((language) => [language.id, ...language.aliases].map((tag) => [tag, language] as const)))

/** The language of a fence tag, or undefined when the text stays plain. */
export function resolveLanguage(tag: string) {
  return byTag.get(tag.toLowerCase())
}
