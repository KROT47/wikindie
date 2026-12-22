# DBML diagram: modes, panel, history, highlighting and hints

## Context

Viewing `.dbml` files is already built, following `docs/plans/todo/2026-12-22-markdown-lists-and-dbml.md`, on branch `2026-12-22-markdown-lists-and-dbml`. Work on the same branch. Diagram code: `packages/frontend/src/components/dbml/`, layout file: `packages/backend/src/lib/dbmlLayout.ts`. Repository rules: `AGENTS.md`.

Sample screenshots (dbdiagram) are kept locally and are not in git, because they show a schema that does not belong to this repository:
`.superpowers/sdd/2026-12-22-dbml-canvas-controls/refs/1.png` … `4.png`.

- `1.png`: a table card. In the header the schema prefix is muted and the table name is bold. Under the fields, composite keys are listed in parentheses.
- `2.png`: a table hint on the right: a title, then the `Note`, `Indexes` and `Check Constraints` sections separated by rules. Indexes and constraints are listed and colored. The hovered table has an outline, and fields taking part in relations are highlighted.
- `3.png`: a field hint: name and type (the type in the accent color), the `Note` and `Enum <name>` sections, with enum values in the accent color.
- `4.png`: a table with an outline, fields with relations highlighted by background, the selected field with an outline.

"(assumed)" marks what was not in the user's words. List those decisions in the final report.

## 1. Canvas modes

**Selection** (the default on every opening):
- Dragging empty canvas draws a box, and the tables it catches are selected. Touching a table with the box is enough (assumed).
- Dragging any selected table moves all selected ones.
- `Cmd`/`Ctrl` + click adds or removes a table. `Escape` and a click on the background clear the selection.
- Notes are selected and moved together with tables. There is no frame around the group.

**Panning the board**:
- A hand replaces the cursor. Dragging moves the canvas, even when a table is grabbed. Tables do not move.
- A click without movement selects as usual (assumed).

**Space bar** held in selection mode switches to panning for as long as it is held. In the text editor the space bar works as usual.

Two fingers and pinch work in both modes.

React Flow selection is currently off (`elementsSelectable={false}` in `DbmlDiagram.tsx`; in 13.1.0 no box is drawn without it). The selection must not be lost when the diagram redraws after saving positions.

## 2. Views

Tables and notes can be moved only in the main **All tables** view. In every `DiagramView` moving is forbidden, and Auto Layout, Undo and Redo are disabled, with a tooltip saying why (assumed: it follows from the ban). Selection, highlighting and hints work in views.

## 3. Panel at the bottom center

A set of icon buttons:
1. Mode switch (the icon shows the current mode).
2. Auto layout.
3. Undo.
4. Redo.

- Every button shows a tooltip on hover.
- Auto Layout: the first click replaces the text of **that same tooltip** with "Click again to confirm", and the icon with a check mark. The second click runs the layout. No separate popover is needed. While waiting for confirmation the tooltip stays; a click elsewhere or `Escape` cancels (assumed).
- Panel tooltips are in English, like the rest of the interface. They were first written in Russian; the user later asked for English.
- The panel must not overlap the zoom buttons on the left or the minimap on the right on a narrow screen.

## 4. Automatic layout

- Lays out the whole schema with the same algorithm as a new schema without positions (`arrange(model, {}, {})`), notes included.
- Positions are saved to the layout file. Line bends and sides are reset, colors stay.
- After the layout, fit the diagram to the screen (assumed).
- For readonly users, guests and a broken layout file everything happens on screen only. It is allowed for `@generated` files, like any layout save.

## 5. History, Undo and Redo

- A history of arrangement changes made on the diagram: a drag (of one or several tables, it is one step) and Auto Layout (one step).
- The history is stored **only in `localStorage`**, separately for each schema, and survives a reload. Limit its length (assumed).
- A new action after Undo clears Redo. With nothing to undo or redo, the button is disabled.
- The result of Undo and Redo is saved to the layout file, like an ordinary move.
- Undo after Auto Layout brings back both positions and line bends. At present `mergeLayout` on the server resets auto bends of moved tables and accepts no bends from the client, so the API has to be extended. Do not change the layout file format (`serializeLayout`).
- Renamed and removed tables are skipped silently by Undo.
- No hotkeys were asked for; do not add any.

## 6. Table

- In the header the schema prefix is muted, the table name stays as it is. `public.` is still not shown.
- At the bottom of a table list composite keys in parentheses: all indexes of two or more columns (pk, unique and plain; assumed, as in `1.png`), one per line.
- These lines count towards the table height (`geometry.ts`, ELK, group frames, obstacle avoidance). Field rows and where lines attach do not change. dddbml does not draw such lines, so the height of these tables will differ: note this in the report and in `AGENTS.md`.

## 7. Highlighting and animation: two layers

A hover layer and a selection layer. Their union is shown.

- Hovering a field with a foreign key: only its relation is animated.
- Hovering a table: fields taking part in relations are highlighted and all relations of the table are animated. The user's words: "highlight all fields that have a foreign key, and animate all their relations". `4.png` also highlights the referenced `id`, so take relations in both directions, as the current click does (assumed).
- A field lights only its own relations: the one it is the foreign key of, or else those pointing at it. The table as a whole is hovered by its header only. (At first a field without a foreign key behaved like the table; the user later changed this.)
- What is selected is always highlighted and animated while it is selected, whatever is under the cursor. With several selected tables this applies to all of them.
- Only a selection dims the rest, as now. Hovering dims nothing (assumed).
- The animation direction from PK to FK does not change, and `prefers-reduced-motion` is respected.

Styling:
- Table under the cursor: a small outline. Selected table: a larger outline.
- Field under the cursor: a background. Selected field: an outline.

## 8. Hints on the right

- A field with no extra data has no hint: only a name and a plain type, primary keys included. Extra data: note, enum, default, increment (the last two assumed).
- A table without a note, indexes, foreign keys, checks or alias has no hint either (assumed).
- Added later: a table lists its foreign keys under `Indexes`, its own columns first, then the table and columns they refer to, with the `delete` and `update` actions.
- Sections with headings and rules: `Note`, `Indexes`, `Check Constraints`, `Enum <name>`. Indexes, constraints and enum values are set off nicely (`2.png`, `3.png`).
- The hint does not disappear when the cursor moves onto it. Use a popover. Long content scrolls.
- The hint currently lives inside the node and scales with the canvas; it should read at any zoom (assumed). The frontend has no popover library yet; check the documentation before choosing one.

## Out of scope

Syntax highlighting in the editor, changes to the text editor, hotkeys.

## Verification

- `npm run typecheck`, `npm run build`, `node scripts/check-dbml.mjs` (66/66 now), `node scripts/check-markdown.mjs` (20/20).
- Keep logic (history, the two highlight layers, the ban on moving, sizes) in pure modules covered by tests in `scripts/check-dbml.mjs`, test first.
- In the browser, in the light and dark themes: every item above, including readonly or guest.
- The user's dev server runs on ports 5173 and 3000: do not stop it. Do not change their `packages/backend/space` by dragging. To check, build the project and run `node packages/backend/dist/index.js` with your own `SPACE_DIR` in a temporary folder and your own `PORT`.
- Update the README (the DBML section) and `AGENTS.md`.
- Bump the version with `npm run bump` before committing. Commit and push only when the user asks.
