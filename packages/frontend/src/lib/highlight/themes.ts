import type { ThemeRegistration } from '@shikijs/types'
import { wikindieDark, wikindieLight } from './theme'

export type Mode = 'dark' | 'light'

export interface CodeTheme {
  id: string
  name: string
  /** Repeated from the theme, so that a block has its background before the theme is fetched. */
  background: string
  text: string
  load: () => Promise<ThemeRegistration>
}

type Module = Promise<{ default: ThemeRegistration }>
const fetched = (module: Module) => module.then((loaded) => loaded.default)

/** The same theme with some of its colors replaced. */
function recolor(theme: ThemeRegistration, name: string, type: Mode, colors: Record<string, string>): ThemeRegistration {
  const json = JSON.stringify(theme).replace(/#[0-9a-f]{6}\b/gi, (color) => colors[color.toLowerCase()] ?? color)
  return { ...(JSON.parse(json) as ThemeRegistration), name, type }
}

const loadMonokai = () => fetched(import('@shikijs/themes/monokai'))

// Monokai as published, but for its comments: those are lighter, for a contrast of 4.5:1.
const MONOKAI: CodeTheme = {
  id: 'monokai', name: 'Monokai', background: '#272822', text: '#f8f8f2',
  load: async () => recolor(await loadMonokai(), 'monokai', 'dark', { '#88846f': '#959179', '#75715e': '#959179' }),
}

// Monokai has no light version, so this one is ours: its hues, dark enough for white.
const MONOKAI_LIGHT: CodeTheme = {
  id: 'monokai-light', name: 'Monokai Light', background: '#ffffff', text: '#272822',
  load: async () => recolor(await loadMonokai(), 'monokai-light', 'light', {
    '#272822': '#ffffff', '#f8f8f2': '#272822', '#88846f': '#716d5b', '#f92672': '#c9125a', '#66d9ef': '#00708a',
    '#a6e22e': '#4a7600', '#e6db74': '#846600', '#ae81ff': '#7440c9', '#fd971f': '#ad5200', '#cfcfc2': '#5a5a50',
  }),
}

export const CODE_THEMES: Record<Mode, CodeTheme[]> = {
  dark: [
    MONOKAI,
    { id: 'gruvbox-dark-medium', name: 'Gruvbox', background: '#282828', text: '#ebdbb2', load: () => fetched(import('@shikijs/themes/gruvbox-dark-medium')) },
    { id: 'dracula', name: 'Dracula', background: '#282a36', text: '#f8f8f2', load: () => fetched(import('@shikijs/themes/dracula')) },
    { id: 'one-dark-pro', name: 'One Dark Pro', background: '#282c34', text: '#abb2bf', load: () => fetched(import('@shikijs/themes/one-dark-pro')) },
    { id: 'wikindie-dark', name: 'Wikindie', background: wikindieDark.bg!, text: wikindieDark.fg!, load: async () => wikindieDark },
  ],
  light: [
    MONOKAI_LIGHT,
    { id: 'gruvbox-light-medium', name: 'Gruvbox Light', background: '#fbf1c7', text: '#3c3836', load: () => fetched(import('@shikijs/themes/gruvbox-light-medium')) },
    { id: 'github-light', name: 'GitHub Light', background: '#ffffff', text: '#24292e', load: () => fetched(import('@shikijs/themes/github-light')) },
    { id: 'one-light', name: 'One Light', background: '#fafafa', text: '#383a42', load: () => fetched(import('@shikijs/themes/one-light')) },
    { id: 'wikindie-light', name: 'Wikindie', background: wikindieLight.bg!, text: wikindieLight.fg!, load: async () => wikindieLight },
    { ...MONOKAI, name: 'Monokai, dark blocks' },
  ],
}

/** The theme with this id, or the mode's first one, which is the default. */
export const findCodeTheme = (mode: Mode, id: string | null | undefined) =>
  CODE_THEMES[mode].find((theme) => theme.id === id) ?? CODE_THEMES[mode][0]
