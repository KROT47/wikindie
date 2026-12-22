# Code highlighting and neutral inline code

## Why

Inline code was tinted blue, and fenced blocks inherited the same tint, so a whole block read as one blue mass. Code should be readable: neutral inline, colored by syntax in blocks, the same while reading and while editing.

## Decisions

- Shiki (`@shikijs/core`, `engine-javascript`, `langs`): VS Code grammars, no WebAssembly, and BlockNote already has a hook for it. highlight.js was the alternative: simpler, but less accurate, and the editor would need its own integration.
- One highlighter for the preview, comments, the editor and the DBML source view. Its theme uses CSS variables (`--code-*` in `index.css`), so switching the app theme recolors without parsing again. Every color has a contrast of at least 4.5:1.
- A grammar loads only when a block needs it. The text shows at once; a failed load leaves plain text.
- Text over 50,000 characters is not colored.
- Language tags in existing files are never rewritten: `js` stays `js` and shows as JavaScript in the picker. An unknown tag shows under its own name. A tag typed in the editor (three backticks, then `js`) is saved as `javascript`.
- A fence without a language stays without one. It used to come back as `text` after an edit.
- Shiki has no DBML grammar, so Wikindie has its own.
- The DBML source view keeps its textarea; colors are a layer under it.

## Plan

- [x] Inline code: neutral chip in `index.css` and `blocknote.css`.
- [x] `lib/highlight/`: `languages.ts` (list, `resolveLanguage`), `theme.ts`, `highlighter.ts` (`loadHighlighter`, `tokenize`); `components/editor/CodeBlock.tsx` used by `MarkdownPreview`.
- [x] `components/editor/codeBlockSpec.ts`: BlockNote code block with the highlighter and the language picker; used by `BlockEditor`.
- [x] `lib/highlight/dbml.ts`: the DBML grammar.
- [x] `DbmlSource.tsx`: the colored layer. A commit of its own.

Check with `node scripts/check-highlight.mjs`, `node scripts/check-markdown.mjs`, `node scripts/check-dbml.mjs`, `npm run typecheck`, `npm run build`, and the dev server in both themes.

## Review focus

- A grammar that fails to load must not make the editor retry forever.
- Opening and editing a page changes no language tag, known or not.
- `//` inside a DBML string is not a comment.
- The DBML layer stays aligned when scrolled both ways, with tabs, and at the end of a long file.
- Text over the limit stays readable and editable.
