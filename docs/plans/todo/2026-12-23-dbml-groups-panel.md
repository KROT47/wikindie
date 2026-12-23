# DBML panel of tables and groups

## Why

Colors and group membership live in `schema.dbml.wikindie.json`, and could only be changed there by hand. The diagram gets a panel for both. The idea comes from the dddbml extension.

## Decisions

- A button in the top right corner opens the panel, under the exit cross in full screen. It is there outside full screen too.
- The panel lists every group with its tables, and "No group" last. Groups and tables are sorted by name; a section folds; a search filters by table or group name.
- A swatch opens a palette with a HEX field and a reset. A hollow swatch means no color of its own: a table then takes `headercolor` or the group's color, a group the color of the schema.
- A table is dragged to another section (native HTML5 drag, as in the page tree and on boards). The same is in the menu of its row, for touch and the keyboard.
- **A table that changes group moves on the canvas**, to free space beside its new group, or out of all frames. It stays where it is when that already fits. Otherwise the frame would stretch over the diagram.
- A click on a name selects the table and brings it to the middle. A click on a group selects its tables and fits its frame beside the panel. Only the arrow folds a section.
- While the pointer is on a table in the panel, it is outlined and its relations are animated, as for a selection, but all other tables are dimmed, the related ones too. On a group (or "No group") the same goes for all of its tables. It takes the place of the selection while it lasts, and there is no popover.
- An emptied group stays in the panel, so that tables can come back. It is not drawn.
- Changes are saved at once. One undo step takes back the group and the position together, and colors too.
- Editing works in "All tables" only, as moving tables does. In a `DiagramView` the panel is for looking and searching.
- The `.dbml` file is never changed, so `@generated` schemas can be arranged too.

**A table without a group.** `applyGroups` puts a table the layout lists nowhere into the group the schema names, so taking it out would not last. The layout gets `"ungrouped": ["public.a"]`, which the schema does not override. A group that lists the table wins over it.

Approaches considered: `dnd-kit` (touch and keyboard, but a new dependency and a second way of dragging; there is no order to sort here); leaving the table where it is (frames would cover each other).

Out of scope: hiding, collapsing, "PK/FK only", and creating, renaming or deleting groups.

## Plan

- [x] `dbmlMerge.ts`: `DbmlLayout.ungrouped?: string[]`; `PositionChange.colors?: { tables?, groups? }` (name to HEX, null resets) and `PositionChange.grouping?` (table to group, null takes it out). `mergeLayout` applies them; an unknown table or group is ignored.
- [x] `dbmlLayout.ts`: read and write `ungrouped` (sorted, left out when empty); `parseChange` accepts the new parts and only the colors the diagram draws.
- [x] `dbmlGroups.ts`: skip `ungrouped` tables. The frontend runs it too, so that a change of group shows at once.
- [x] `history.ts`: colors and groups in a step. Histories stored before this still load.
- [x] `components/dbml/grouping.ts`: `panelSections` and `moveTableChange`, free of React. `colors.ts`: `PALETTE`, `parseHex`.
- [x] `selection.ts`: `pointedTables` and `pointedHighlight`, for what the pointer is on in the panel.
- [x] `GroupsPanel.tsx`, `ColorButton.tsx`, and their place in `DbmlDiagram.tsx`.
- [x] README and AGENTS.md.

Check with `node scripts/check-dbml.mjs`, `npm run typecheck`, `npm run build`, and the dev server.

## Review focus

- A table taken out of a schema group is still out after a reload.
- Undo after a move brings back the group, the position and the automatic bends.
- A group emptied and filled again keeps its color.
- Two quick changes in a row: the answer to the first does not undo the second.
- A group removed from the file by someone else meanwhile: the table stays where it was.
