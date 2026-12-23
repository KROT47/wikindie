import { getHotkeyManager } from '@tanstack/react-hotkeys'

/** Opens quick find. On a Mac, Control works as well as Command. */
export const quickFindHotkey = { default: 'Mod+K', alternates: ['Control+K'] } as const

/** Step through the changes of a diagram. */
export const undoHotkey = 'Mod+Z'
export const redoHotkey = 'Mod+Shift+Z'

let layers = 0

/**
 * Gives Escape to something that has just opened, until the returned function is called.
 * The layer opened last gets the key, and the ones under it do not see it.
 */
export function openEscapeLayer(onEscape: () => void) {
  const manager = getHotkeyManager()
  // Of the active scopes that share a hotkey, the one activated last wins.
  const scope = `escape-layer-${++layers}`
  const deactivate = manager.activateScope(scope)
  const hotkey = manager.register('Escape', onEscape, { scope })
  return () => {
    hotkey.unregister()
    deactivate()
  }
}
