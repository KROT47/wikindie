import { useSyncExternalStore } from 'react'

const root = () => document.documentElement

function subscribe(onChange: () => void) {
  const observer = new MutationObserver(onChange)
  observer.observe(root(), { attributes: true, attributeFilter: ['class'] })
  return () => observer.disconnect()
}

/** Follows the app theme: the `dark` class that `useTheme` toggles. */
export const useDarkTheme = () => useSyncExternalStore(subscribe, () => root().classList.contains('dark'))
