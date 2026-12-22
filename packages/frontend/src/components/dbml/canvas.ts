// What the canvas lets the pointer do, and what the panel under it offers.
// Kept free of React.

import type { DbmlModel } from '../../lib/api'

export type Mode = 'select' | 'pan'

/** A held space bar pans for as long as it is down. */
export const effectiveMode = (mode: Mode, spaceHeld: boolean): Mode => (spaceHeld ? 'pan' : mode)

/** The view of all tables. A view deleted since it was chosen shows that too. */
export const isMainView = (model: DbmlModel, view: string | null) => !model.views.some((item) => item.name === view)

/** Tables are arranged in the main view only, and not while dragging pans. */
export const tablesMove = (mode: Mode, main: boolean) => mode === 'select' && main

interface Target {
  tagName: string
  isContentEditable?: boolean
  matches(selector: string): boolean
}

/** Whether a space bar pressed on this element is its own to use. */
export function keepsSpace(target: Target | null) {
  if (!target) return false
  if (target.isContentEditable || /^(input|textarea|select)$/i.test(target.tagName)) return true
  // Reached with the keyboard, space presses it. After a mouse click it does not.
  return /^(button|a|summary)$/i.test(target.tagName) && target.matches(':focus-visible')
}

export interface ToolbarState {
  mode: Mode
  main: boolean
  canUndo: boolean
  canRedo: boolean
  /** Auto layout was pressed once and waits for the second press. */
  confirming: boolean
}

export interface ToolbarButton {
  id: 'mode' | 'auto' | 'undo' | 'redo'
  tooltip: string
  disabled: boolean
}

const ONLY_MAIN = 'Доступно только в виде «All tables»'

export function toolbarButtons({ mode, main, canUndo, canRedo, confirming }: ToolbarState): ToolbarButton[] {
  const arranging = (id: ToolbarButton['id'], tooltip: string, enabled = true): ToolbarButton => ({
    id,
    tooltip: main ? tooltip : `${tooltip}. ${ONLY_MAIN}`,
    disabled: !main || !enabled,
  })
  return [
    {
      id: 'mode',
      tooltip: mode === 'select' ? 'Режим: выделение. Переключить на перемещение по доске' : 'Режим: перемещение по доске. Переключить на выделение',
      disabled: false,
    },
    arranging('auto', main && confirming ? 'Нажмите ещё раз, чтобы подтвердить' : 'Автоматический лейаут'),
    arranging('undo', 'Отменить', canUndo),
    arranging('redo', 'Повторить', canRedo),
  ]
}
