import { create } from 'zustand'
import { findCodeTheme, type CodeTheme, type Mode } from './themes'

// Kept in the browser, like the app theme: it is about this screen, not about the workspace.
const storageKey = (mode: Mode) => `wikindie:code-theme-${mode}`

function stored(mode: Mode) {
  try {
    return findCodeTheme(mode, localStorage.getItem(storageKey(mode)))
  } catch {
    return findCodeTheme(mode, null)
  }
}

/** Block colors that are needed before, or without, highlighting. `index.css` picks the ones of the app theme. */
function applyColors(mode: Mode, { background, text }: CodeTheme) {
  if (typeof document === 'undefined') return
  document.documentElement.style.setProperty(`--code-${mode}-background`, background)
  document.documentElement.style.setProperty(`--code-${mode}-text`, text)
}

interface CodeThemeState extends Record<Mode, CodeTheme> {
  choose: (mode: Mode, id: string) => void
}

export const useCodeThemeStore = create<CodeThemeState>((set) => ({
  dark: stored('dark'),
  light: stored('light'),
  choose: (mode, id) => {
    const theme = findCodeTheme(mode, id)
    applyColors(mode, theme)
    set({ [mode]: theme })
    try {
      localStorage.setItem(storageKey(mode), theme.id)
    } catch {
      // The choice still applies until the page is reloaded.
    }
  },
}))

export function applyCodeThemes() {
  const { dark, light } = useCodeThemeStore.getState()
  applyColors('dark', dark)
  applyColors('light', light)
}
