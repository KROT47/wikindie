import { BlockNoteSchema, defaultStyleSpecs } from '@blocknote/core'
import { codeBlockSpec } from './codeBlockSpec'

const { code } = defaultStyleSpecs

// Tiptap's inline code rules out every other mark, so opening a page would drop
// the link or bold around code, and the next save would write that to the file.
const codeStyle: typeof code = {
  ...code,
  implementation: { ...code.implementation, mark: code.implementation.mark.extend({ excludes: 'code' }) },
}

export const schema = BlockNoteSchema.create().extend({
  blockSpecs: { codeBlock: codeBlockSpec },
  styleSpecs: { code: codeStyle },
})
