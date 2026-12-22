# Wikindie: Markdown lists and DBML viewing

## Context

1. **Lists.** Any edit of a page rewrites the whole `.md`: `-` turns into `*`, and blank lines appear between items. The git diff gets noisy.
2. **DBML.** Dmitry views schemas through two Cursor extensions. Part of dbdiagram is paid. dddbml is free and keeps positions in git, but does not show enums, indexes or sticky notes, does not read the color and note of a TableGroup, and has no relation animation or minimap. A viewer in Wikindie is needed that takes the best of both.

These are two independent improvements. Lists first (small), then DBML in stages.

## What Dmitry decided

| Question | Decision |
|---|---|
| `.md` style | Lists with `-` and no blank lines, the thematic break stays `---`. Italics are left alone. |
| Edit for `.dbml` | The text can be edited, with autosave. The schema cannot be changed with the mouse on the diagram. |
| `@generated` in a comment | Editing, renaming, moving and deleting are forbidden. Moving tables and saving the layout are allowed. Only `@generated` is recognized; the Prisma header does not count. |
| Files without `@generated` | Editing, renaming, moving, deleting, as for pages. |
| Typing `@generated` while editing a `.dbml` | Replaced with `generated` automatically, so that the file is not locked from Wikindie. |
| Where they live | In `SPACE_DIR`, as a separate item in the tree. |
| Layout file | `schema.dbml.layout.json`, compatible with dddbml. |
| Saving positions | Automatically after a drag; the positions of all tables are written. |
| Navigation | Two fingers on the trackpad move the canvas; there is a minimap. |
| Relations | Right angles. Selecting a table animates all its relations, selecting a field animates its relation. The direction is from PK to FK. |
| Rarely used, first version | DiagramView. Records, Dep and `use` between files are not included. |

## Part 1. Lists

**Cause (reproduced on the installed versions).** BlockNote 0.50 calls `remark-stringify` itself without options (`@blocknote/core/src/api/exporters/markdown/markdownExporter.ts`), and they cannot be passed from outside.
- The asterisk: it is the default `bullet` value.
- Blank lines: this is not a remark option. BlockNote wraps the text of an item in `<p>`, so `hast-util-to-mdast` marks the list as loose. `bullet: '-'` alone is not enough.

**Solution.** A new file `packages/frontend/src/components/editor/blocksToMarkdown.ts`: takes `editor.blocksToHTMLLossy(editor.document)` and runs it through our own chain `rehype-parse → rehype-remark → remark-gfm → remark-stringify`. In `BlockEditor.tsx:125` it replaces `blocksToMarkdownLossy`. Sections use the same editor and are fixed together.

- Options: `bullet: '-'`, `rule: '-'`, `handlers.text` as in BlockNote, and a `join` function that removes blank lines between items.
- **`join` keeps a blank line in two cases, otherwise the meaning changes.** An empty nested item: `- a` followed at once by `  -` reads as an H2 heading, and that state appears on autosave right after Enter. A nested ordered list not starting at 1: it merges with the paragraph.
- Three small BlockNote rehype plugins (checkboxes, underline, video) are not exported; we write our own equivalents.
- The `rehype-parse`, `rehype-remark` and `remark-stringify` dependencies are already installed transitively; add them explicitly.

The rule was prototyped in memory on 8 cases (nested, ordered, checkboxes, code and a second paragraph in an item, adjacent lists): the document structure before and after matches.

**Consequence:** the first edit of an old page rewrites all its lists once, including deliberately loose ones.

## Part 2. DBML

### Libraries

| Task | Choice | Why |
|---|---|---|
| Parser | `@dbml/core` 13, **on the backend** | The idea holds, but not for the browser: dddbml's worker with it weighs 15.8 MB. `@dbml/parse` is lighter (129 KB gzip) but does not inject TablePartial into tables. On the backend the weight does not matter, and the server knows the list of tables for cleaning the layout. |
| Drawing | `@xyflow/react` 13 (MIT, 96 KB gzip) | Dragging, minimap, `panOnScroll`, pinch zoom and custom nodes and edges are already there. |
| Automatic layout | `elkjs` `^0.9.3` | Handles groups and ports on field rows; dagre is weaker at that. Mermaid already pulls this version, and ELK is already a separate chunk in the build. |

Alternatives: porting the dddbml webview (Preact, its own renderer, about 200 KB of router and layout sources) costs more to maintain; dbdiagram's code is closed.

### Backend

- **`lib/dbml.ts`** (new): lazy `import('@dbml/core')`, `Parser.parse(src, 'dbmlv2')`, conversion to a plain `DbmlModel`, cache by path and mtime. Table names are `schema.table` (`public.users`), as in dddbml. Errors come back with a line and a column.
  - `Database.export()` loses `diagramViews`; take them from the `Database` object itself.
  - A composite PK arrives only as a `[pk]` index; set the flag on the fields ourselves.
  - The PK side: the end of a relation with a maximum of 1. If there are two (1:1), the one whose fields are the table's PK. This matters: your generator writes `Profile.userId - User.id`, FK first.
- **`lib/dbmlLayout.ts`** (new): reading, merging, cleaning and writing the layout.
- **`lib/dbmlFiles.ts`** (new): reading and writing the text, move, delete, finding `@generated` in comments (strings are skipped).
- **`routes/dbml.ts`** (new), mounted in `index.ts` next to `filesRouter`, with the same `requirePermission`:
  - `GET /api/dbml/*path` → `{ source, version, generated, model, errors, layout }`
  - `PUT /api/dbml/*path` `{ source, baseVersion }` → 409 if the file changed on disk
  - `PUT /api/dbml-layout/*path` `{ moved, placed }`
  - `PATCH /api/dbml/*path/move`, `DELETE /api/dbml/*path`: the layout file is moved or deleted with the schema; a taken name gives 409
  - For `@generated`, write, move and delete return 403. Checked on the server, not only in the interface. The file on disk is checked, not the text sent.
  - A text `PUT` replaces `@generated` with `generated` in all the text sent and returns what it wrote. Protection can only be set outside Wikindie: by a generator, in an editor or through git.
- **`lib/tree.ts`**: a node of `type: 'dbml'` with `generated`; a path with the extension (`Docs/schema.dbml`).
- **`lib/watcher.ts`**: `file:changed` also for `.dbml` and `.dbml.layout.json`; a layout change does not send `tree:changed`, otherwise every drag rereads the whole tree.
- All paths go through `safePath`; reuse `ensureMoveTargetParent`, `moveItem`, `deleteItem` from `lib/files.ts` (some need exporting).

### Layout file

```json
{
  "version": 1,
  "edgeRouting": 2,
  "tables": { "public.users": { "x": 120, "y": 80, "color": "#8b5cf6" } },
  "groups": { "billing": { "color": "#D0E8FF" } },
  "edges": {},
  "notes": { "todo": { "x": 40, "y": 40 } }
}
```

- The written format repeats dddbml's: sorted keys, integer coordinates, one table per line, LF, written through a temporary file and a rename.
- `moved` overwrites positions. `placed` (automatic layout) applies only when there is no position on disk yet. This way edits from dddbml or git are not overwritten.
- On save, positions of vanished tables and the lines that refer to them are removed. Colors and bends of the rest are kept. Auto bends (`auto: true`) of a moved table are reset, manual ones stay.
- **Nothing is written** if the DBML does not parse (otherwise the cleanup would erase all positions) or the layout has broken JSON or git conflict markers. A warning is shown.
- `notes` is our extension for sticky notes; dddbml does not know it.

### Frontend

- **`pages/PageView.tsx`**: a path ending in `.dbml` leads to the new `components/dbml/DbmlPage.tsx`, loaded with `lazy`. Methods in `lib/api.ts`.
- Move the **Edit / Preview switch** out of `Editor.tsx:384-402` into a shared component, breadcrumbs too. Preview by default. For `@generated` and the readonly role the Edit tab shows the code without editing.
- **`DbmlSource.tsx`**: a monospace field, autosave after 500 ms, a list of errors. On 409 a choice: load from disk or overwrite. Keep the original CRLF; a textarea loses it.
  - `@generated` is replaced with `generated` at once on typing and pasting, anywhere in the text, and the cursor stays in place.
  - If a version with `@generated` appears on disk during editing, the field becomes read only and "overwrite" is not offered.
- **`DbmlDiagram.tsx`**: `panOnScroll`, `zoomOnPinch`, `MiniMap pannable zoomable`, connecting and deleting nodes off. Pass the theme through `forceColorMode`: Wikindie's light theme has no class, and React Flow would take the system one. `index.css` needs the layer order `theme, base, xyflow, components, utilities`.
- **`TableNode.tsx`**: sizes as in dddbml (width 240, row 20, header 28), so that a shared layout has no overlaps. In a row: name, type, PK, FK, unique, not null and note markers. On hover: notes, default, enum values, indexes, checks.
- **Groups**: a frame around the tables of a group with its name and note. Table color: layout → `headercolor` → group color (layout, then DBML) → theme color.
- **`RelationEdge.tsx`**: an orthogonal line between field rows, sides chosen by table positions, cardinality markers, saved bends from the file. A composite key: one line, all its fields highlighted. On selection the rest is dimmed; only selected lines are animated, and with `prefers-reduced-motion` there is highlighting instead of movement.
- **`layout.ts`**: an empty layout is arranged by ELK with groups in mind. If some positions are saved, new tables are placed in free space next to their group or neighbors, and old ones do not move.
- **DiagramView**: a list of views above the diagram. Positions are shared by all views, the choice is stored in the browser.
- **Tree** (`TreeItem.tsx`, `QuickFindModal.tsx`, `PageIcon`): its own icon; a `.dbml` has no "create inside" and pages cannot be dropped into it; a `@generated` one has no rename, move or delete.

### Stages

Each stage: a separate commit, `npm run bump` by the rules of `AGENTS.md`.

1. **Viewing code**: the read backend, a tree node, a page with a Preview placeholder and code, the watcher.
2. **Diagram**: tables, keys, groups, colors, notes, enums, indexes, ELK, minimap, trackpad. Check the layout on a real schema here, before the next stages.
3. **Relations**: lines, table and field selection, animation.
4. **Saving the layout**: dragging, merging, cleaning, dddbml compatibility.
5. **Editing and files**: text editing, `@generated`, rename, move, delete.
6. **DiagramView and documentation**: README, `AGENTS.md`, `.agents/skills/wikindie-pages/SKILL.md`.

## Risks

- **Quality of the automatic layout.** dddbml also uses ELK, and you are not happy with its layout. The library alone will not solve the problem; the options will. That is why a check on your schema is in stage 2.
- **Lines may run under other tables.** Accepted for the first version; avoidance can be added later by taking A* from dddbml (MIT).
- **Sticky notes and dddbml.** When dddbml saves the file it drops the unknown `notes` key, and note positions fall back to automatic ones.
- **Dragging in the tree.** Page order is stored in frontmatter, which `.dbml` does not have. `patchSiblingOrder` would now fail on such a sibling: exclude `.dbml`; these files always come after pages with an explicit order.
- **Old page APIs.** `PUT /api/page/x.dbml` would create `x.dbml.md`. Such paths must be rejected. The task panel on a `.dbml` page must be empty, not a 404. Exclude `.dbml` nodes from MCP `get_tree`, because `read_page` cannot open them.
- **Large schemas.** Parsing on the server is synchronous. Measure it; if longer than 200 ms, move it to a worker thread.
- **A folder with `@generated`.** If the parent page is moved or deleted, the file goes with it, like all the contents.

## My suggestions, not confirmed by you

- A "Lay out again" button with undo. Without it, after the first save the automatic layout can only be repeated by deleting the file.
- Selecting a PK field also highlights the relations that reference it. You asked for this only for FKs.
- There is no creating a new `.dbml` from the interface; you did not mention it.

## Needed from Dmitry

- One real `.dbml` schema (preferably with groups and its dddbml layout) for stage 2. In `~/repos` only the example from `prisma-dbml-generator` was found.
- Add `@generated` to the header of `prisma-dbml-generator` (`src/generator/dbml.ts:10`), otherwise schemas from Prisma stay editable. It is a separate repository and not part of this plan.

## Verification

- `npm run typecheck`, `npm run build`, `node scripts/check-markdown.mjs`.
- **Lists**: add the 8 prototype cases, `---` and a repeated save without changes to `scripts/check-markdown.mjs`. In the browser: open a page with nested lists and checkboxes, change a word, make sure `git diff` shows one line. Press Enter in a nested list, wait for the autosave, check that no heading appeared.
- **DBML**: a new `scripts/check-dbml.mjs` with fixtures: composite PK and FK, 1:1 with the FK first, aliases, TablePartial, `@generated` in a comment and inside a string, layout cleanup, refusal to write on a parse error and on conflict markers, path traversal.
- **In the browser** (dev servers, light and dark themes): drag a table, reload, the position stays; rename a table in the file, move another one, the old entry is gone; the animation runs from PK to FK; two fingers move the canvas, pinch zooms; `@generated` cannot be edited, also through the API (403); a typed or pasted `@generated` becomes `generated`, and the file stays editable after saving.
- **Compatibility**: save a layout in Wikindie, open it in dddbml in Cursor, move a table, come back. The diff is only in the moved tables, colors and bends are intact.
- **Roles**: readonly users and guests see the diagram and can move tables, nothing is written to disk.
