import type { BlockNoteEditor } from '@blocknote/core'

type EditorState = BlockNoteEditor['prosemirrorState']

/** The selected text when the selection is inside one code block. */
function selectedCode({ selection }: EditorState) {
  const { $from, $to } = selection
  if (selection.empty || !$from.sameParent($to) || !$from.parent.type.spec.code) return null
  return $from.parent.textBetween($from.parentOffset, $to.parentOffset, undefined, '\n')
}

/**
 * BlockNote writes a selection inside a code block to the clipboard as Markdown prose: every
 * line ends with a `\` and loses its indentation. Puts the code itself there instead.
 */
export function copyCodeAsText(root: HTMLElement, getState: () => EditorState) {
  let code: string | null = null
  // Read before BlockNote handles the event: a cut removes the selection.
  const read = () => {
    code = selectedCode(getState())
  }
  const write = (event: ClipboardEvent) => {
    // Not prevented means that BlockNote left the event to the browser.
    if (code !== null && event.defaultPrevented) event.clipboardData?.setData('text/plain', code)
    code = null
  }
  const types = ['copy', 'cut'] as const
  for (const type of types) {
    root.addEventListener(type, read, true)
    root.addEventListener(type, write)
  }
  return () => {
    for (const type of types) {
      root.removeEventListener(type, read, true)
      root.removeEventListener(type, write)
    }
  }
}
