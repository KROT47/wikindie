import { useEffect, useState } from 'react'
import { keepsSpace } from './canvas'

/** Whether the space bar is down for the canvas, not for a text field or a button. */
export function useSpaceHeld() {
  const [held, setHeld] = useState(false)

  useEffect(() => {
    let down = false
    const set = (next: boolean) => {
      down = next
      setHeld(next)
    }
    const press = (event: KeyboardEvent) => {
      if (event.code !== 'Space' || event.metaKey || event.ctrlKey || event.altKey) return
      if (!down && keepsSpace(event.target instanceof Element ? event.target : null)) return
      // Neither scrolls the page nor presses the button that was clicked last.
      event.preventDefault()
      if (!down) set(true)
    }
    const release = (event: KeyboardEvent) => {
      if (event.code !== 'Space' || !down) return
      event.preventDefault()
      set(false)
    }
    // The key can be let go in another window.
    const blur = () => set(false)
    window.addEventListener('keydown', press)
    window.addEventListener('keyup', release)
    window.addEventListener('blur', blur)
    return () => {
      window.removeEventListener('keydown', press)
      window.removeEventListener('keyup', release)
      window.removeEventListener('blur', blur)
    }
  }, [])

  return held
}
