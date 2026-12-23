import { useLayoutEffect, useRef } from 'react'
import { openEscapeLayer } from '../lib/hotkeys'

/** Calls `onEscape` on Escape while `open`, unless something opened later takes the key. */
export function useEscapeLayer(open: boolean, onEscape: () => void) {
  const latest = useRef(onEscape)
  latest.current = onEscape
  useLayoutEffect(() => (open ? openEscapeLayer(() => latest.current()) : undefined), [open])
}
