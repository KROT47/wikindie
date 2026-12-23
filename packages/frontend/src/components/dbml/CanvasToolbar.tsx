import { useFormatForDisplay } from '@tanstack/react-hotkeys'
import { Check, Hand, LayoutDashboard, Maximize2, Minimize2, MousePointer2, Redo2, Undo2, type LucideIcon } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useEscapeLayer } from '../../hooks/useEscapeLayer'
import { redoHotkey, undoHotkey } from '../../lib/hotkeys'
import { toolbarButtons, type ToolbarButton, type ToolbarState } from './canvas'

interface Props extends Omit<ToolbarState, 'confirming'> {
  onToggleMode: () => void
  onAutoLayout: () => void
  onUndo: () => void
  onRedo: () => void
  onToggleFullScreen: () => void
}

/** The panel under the canvas. */
export function CanvasToolbar({ mode, main, canUndo, canRedo, fullScreen, onToggleMode, onAutoLayout, onUndo, onRedo, onToggleFullScreen }: Props) {
  const [confirming, setConfirming] = useState(false)
  const autoButton = useRef<HTMLButtonElement>(null)

  // Anything but a second press calls the auto layout off.
  useEffect(() => {
    if (!confirming) return
    const outside = (event: PointerEvent) => {
      if (!autoButton.current?.contains(event.target as Node)) setConfirming(false)
    }
    window.addEventListener('pointerdown', outside, true)
    return () => window.removeEventListener('pointerdown', outside, true)
  }, [confirming])
  // Escape answers the question only; the selection stays.
  useEscapeLayer(confirming, () => setConfirming(false))
  useEffect(() => {
    if (!main) setConfirming(false)
  }, [main])

  const icons: Record<ToolbarButton['id'], LucideIcon> = {
    mode: mode === 'select' ? MousePointer2 : Hand,
    auto: confirming ? Check : LayoutDashboard,
    undo: Undo2,
    redo: Redo2,
    screen: fullScreen ? Minimize2 : Maximize2,
  }
  const formatForDisplay = useFormatForDisplay()
  const hotkeys: Partial<Record<ToolbarButton['id'], string>> = { undo: formatForDisplay(undoHotkey), redo: formatForDisplay(redoHotkey) }
  const press: Record<ToolbarButton['id'], () => void> = {
    mode: onToggleMode,
    auto: () => {
      if (confirming) onAutoLayout()
      setConfirming(!confirming)
    },
    undo: onUndo,
    redo: onRedo,
    screen: onToggleFullScreen,
  }

  return (
    <div className="absolute bottom-4 left-1/2 z-10 flex -translate-x-1/2 gap-1 rounded-lg border border-border bg-panel p-1 shadow-lg" role="toolbar" aria-label="Canvas controls">
      {toolbarButtons({ mode, main, canUndo, canRedo, confirming, fullScreen }).map((button) => {
        const Icon = icons[button.id]
        const asking = confirming && button.id === 'auto'
        return (
          <div key={button.id} className="group relative">
            <button
              ref={button.id === 'auto' ? autoButton : undefined}
              type="button"
              data-button={button.id}
              className={`grid size-8 place-items-center rounded-md transition aria-disabled:cursor-default aria-disabled:opacity-35 ${asking ? 'bg-accent text-white' : 'text-text-muted not-aria-disabled:hover:bg-surface-hover not-aria-disabled:hover:text-text'}`}
              // Not `disabled`: a switched off button still has to show why.
              aria-disabled={button.disabled || undefined}
              aria-label={button.tooltip}
              // A click must not leave focus behind, or the space bar would press the button.
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => !button.disabled && press[button.id]()}
            >
              <Icon size={16} />
            </button>
            <span
              role="tooltip"
              className={`pointer-events-none absolute bottom-full left-1/2 mb-2.5 w-max max-w-56 -translate-x-1/2 rounded-md border border-border bg-popover px-2 py-1 text-center text-xs text-text shadow-lg ${asking ? 'block' : confirming ? 'hidden' : 'hidden group-hover:block group-has-focus-visible:block'}`}
            >
              {button.tooltip}
              {!button.disabled && hotkeys[button.id] && <kbd className="ml-1.5 text-text-muted">{hotkeys[button.id]}</kbd>}
            </span>
          </div>
        )
      })}
    </div>
  )
}
