# DBML table groups in the layout file

## Why

Group membership should live next to the positions, so that it can be changed without touching the schema, `@generated` ones included. Wikindie no longer tries to share the layout file with the dddbml extension.

## Decisions

- The layout file is `schema.dbml.wikindie.json`. The old `.layout.json` name is not read: the DBML viewer is not on `main` yet, so there is nothing released to migrate.
- A layout group holds its tables: `"work": { "color": "#D5F5E3", "tables": ["public.projects", "public.tasks"] }`.
- A schema group whose layout entry has no `tables` is moved to the layout. A layout color is kept; otherwise the schema color is copied.
- A table the layout lists in no group, but the schema does, is added to that group.
- Conflict: a table of a group being moved is already in another group in the layout. Then nothing is taken from the schema, the layout alone is drawn, and the page says why.
- The layout stays the source of truth: moving, removing or recoloring in the schema does not change a group already in the layout.
- Reading never writes. The groups reach the file with the next saved drag or auto layout.
- Group notes still come from the schema. The `.dbml` file is never changed.

Approaches considered: a separate top-level key (no benefit once the file is ours) and writing on open (merely viewing a schema would change files in git).

## Plan

- [x] Rename the layout file: `lib/dbmlLayout.ts` (`layoutPath`), `lib/watcher.ts`, `DbmlPage.tsx`, comments, tests, README, AGENTS.md, the pages skill.
- [x] `dbmlMerge.ts`: `groups[name].tables?: string[]`. `dbmlLayout.ts`: parse it; write it sorted, one table per line.
- [x] New `lib/dbmlGroups.ts`: `applyGroups(model, layout): { model, layout, conflict? }`, pure, never mutating the cached model.
- [x] `dbml.ts`: views that list groups also carry `byGroup: { groups, tables }`, so they follow the layout's members.
- [x] `dbmlFiles.ts` applies the groups on read and returns `groupConflict`; `DbmlPage.tsx` shows it.

Check with `node scripts/check-dbml.mjs`, `npm run typecheck`, `npm run build`, and the dev server.

## Review focus

- A broken layout file still shows the schema's groups, and nothing is written.
- A table renamed or deleted in the schema leaves no stale name behind and causes no conflict.
- A hand edit listing one table in two groups draws it in the first only.
- A view listing a group that was not moved (conflict) still shows that group's tables.
- Opening the same schema twice gives the same result (the parse cache is untouched).
