# AGENTS.md

Single source of truth for all coding agents working in this repository (Claude Code, opencode, Codex, etc.). `CLAUDE.md` imports this file; edit instructions here, not there.

## Commands

- npm workspaces with the root `package-lock.json`; do not switch to pnpm/yarn. Node.js 22+. Install with `npm install` from the repo root.
- `npm run dev` (root) runs backend + frontend concurrently. Frontend at `http://localhost:5173`, backend at `http://localhost:3000` with Vite proxying `/api`, `/mcp`, and `/ws`.
- Per-workspace: `npm run dev -w packages/backend`, `npm run dev -w packages/frontend`, `npm run typecheck -w packages/<pkg>`.
- Verification is `npm run typecheck` + `npm run build`. There is **no test runner, lint, or formatter** configured; `node scripts/check-markdown.mjs` checks Markdown conversion `node scripts/check-resave.mjs` checks resaving all documents, `node scripts/check-images.mjs` checks local images and moving them to attachments, `node scripts/check-dbml.mjs` checks the DBML backend and diagram logic, `node scripts/check-highlight.mjs` checks code highlighting, and `node scripts/check-frontend-files.mjs` checks how the backend serves the built frontend.
- `npm run build` builds backend, builds frontend, then `scripts/copy-frontend.mjs` copies `packages/frontend/dist` to `packages/backend/public`. `npm run start` requires that build output to exist.
- MCP stdio bridge entrypoint after build: `packages/backend/dist/mcp-stdio.js`. It requires `WIKINDIE_URL` and `WIKINDIE_API_KEY`.

## Task completion workflow

When finishing a roadmap task (a `WK-*` card on the `Wikindie/Roadmap` board), do all of the following:

- **Bump the version before committing.** Run `npm run bump` (`major|minor|patch`, default `patch`); it updates the root and both package versions together. Include the bump in the same commit as the feature, or as a dedicated follow-up commit. Do not commit feature work without a version bump.
- **Update the board over MCP** once the work is committed: add a comment to the matching `WK-*` card referencing the commit (convention: `Implemented in [`<short-sha>`](https://github.com/dexgamedev/wikindie/commit/<short-sha>)` plus a one-line summary), then move the card to the `done` column.
- **Tag the card with the current version label when moving it to `done`.** The label tracks the minor version as `v0.N` (e.g. version `0.6.11` → `#v0.6`). Add it alongside the card's existing labels. If a bump introduced a new minor/major whose label does not exist yet (e.g. first task on `0.7.x`), create the new `v0.7` label.
- Never `git commit --amend` a commit that is already on `origin` (e.g. a pushed merge commit); put new work on a fresh commit instead.

## Runtime & environment

- Node does **not** auto-load `.env`. Pass `WIKINDIE_USER`, `JWT_SECRET`, `SPACE_DIR`, `PORT` through the shell, Docker, or host env.
- Auth falls back to `dev:dev` only when `WIKINDIE_USER` is unset and `NODE_ENV !== 'production'`.
- `SPACE_DIR` resolves from the backend process cwd. Root `npm run dev` starts the backend in `packages/backend`, so local data lives at `packages/backend/space`. Docker Compose mounts root `./space` to `/space`.

## Architecture

### Storage model (filesystem, no DB)

- All workspace data is Markdown under `SPACE_DIR`. There is no database.
- A page is either a **leaf** `Page.md` or an **index** `Page/_Index.md` (the latter when it has children). Creating a child page may convert a leaf into an `_Index.md` container; see `ensurePageContainer` in `packages/backend/src/lib/files.ts`.
- A folder of pages without `_Index.md` is a virtual page (`isVirtualFolder` in `lib/files.ts`): it stays in the tree with a folder icon, its title is `folderTitle` of its name, its content is that heading, and it has no id and no file. A folder beside a leaf of the same name holds that leaf's children.
- A virtual folder and the files in it can only be viewed (`isReadOnlyPage`, `isReadOnlyDir`): every write path must refuse them, including the ones that run by themselves (lazy page ids, missing section files, moving images, resaving). A folder inside with its own `_Index.md` can be changed. A page holding a read-only folder can be moved but not deleted. The default workspace has an example in `Workspace/imported-docs`. `node scripts/check-tree.mjs` checks this.
- Pages have stable frontmatter IDs (`id: pg_...`) generated on creation and lazily for existing pages. Prefer IDs for agent/MCP references; paths remain the human-readable handles.
- All path handling must go through `safePath`, `normalizePagePath`, `normalizeFilePath`, `pageToLeafPath`, `pageToIndexPath`, `resolvePageStoragePath` in `packages/backend/src/lib/files.ts`. `safePath` enforces traversal protection; never bypass it.
- **Frontmatter is the schema.** It carries `title`, `icon`, `sections` (array of `{title, path}`), and `kanban: true` for boards. Sections are separate Markdown files (typically under `_sections/` inside the page folder) referenced from frontmatter; `readPage` loads and inlines them.
- **Kanban boards are Markdown.** `##` headings are columns and plain bullet items are cards. `kanbanColumns` frontmatter stores stable column IDs and workflow statuses. Completion is represented by moving cards into a column with `status: done`. Archived cards use a trailing `!archived` metadata token. Labels use `#label`, while `#high`, `#medium`, and `#low` are reserved for priority. Parser/serializer is `packages/backend/src/lib/kanban.ts`. Saving a board always sets `kanban: true` and refreshes `kanbanColumns` in frontmatter.

- "Resave all documents" is `lib/resave.ts`, with the Markdown style in `lib/markdownFormat.ts`. The style repeats `components/editor/blocksToMarkdown.ts` of the frontend: change both together. It does not go through the editor, which drops raw HTML. It moves images to attachments first (`adoptAllImages`). In frontmatter it only sets a missing `title`, by editing that line; the rest stays as written. It skips a file whose formatted text would parse differently; only images that touch are split into paragraphs, as the editor saves them.

- A title made from a page's name leaves out a date at its start (`26_05_02_PLAN` → `PLAN`) and turns `_` into spaces. The rule is `lib/pageTitle.ts`, shared by resaving and the editor. A title that repeats the name together with its date counts as made from it; any other title is the user's. `new_page.sh` of the `wikindie-pages` skill repeats the rule.

### Images

- An image can be linked by a path relative to its Markdown file (for a section, the section's file). `/api/images/<workspace path>` serves it. The browser cannot send the token from `<img>`, so preview and editor load it through `lib/attachmentCache.ts`.
- `lib/images.ts` moves such images to `.wikindie/attachments/<page id>/` and rewrites the links: 5 seconds after the last change of the page or the image (`lib/imageQueue.ts`), before the page is edited, moved or turned into `_Index.md`, and from the Utils tab. Viewing a page and starting the server move nothing.
- The order is copy, write the link, remove the original, so a failure never leaves a link without its file. The original stays while anything in the workspace links to it.
- Links must work in other Markdown viewers, so do not add a syntax of our own. After a page moves, `followMove` updates its image links; links to `.md` files are not updated.
- `lib/imageLinks.ts` replaces addresses by their position in the source. Do not serialize the parsed Markdown: that would reformat the page.
- An attachment is found by the page id in its path even when the number of `../` is wrong.
- Images uploaded in the editor get relative links too. Older `/api/attachments/...` image links still open, and become relative on every save (`writeMarkdownByPath`) and whenever images are moved. Links to other files keep that address: it is their download.

### Database schemas (`.dbml`)

- Not pages: no frontmatter, page id, or MCP tools. Page APIs reject `.dbml` paths (`assertPagePath` in `lib/files.ts`); file access lives in `lib/dbmlFiles.ts` and `routes/dbml.ts`.
- `lib/dbml.ts` turns `@dbml/core` output into the model the frontend draws. It has only type imports and a lazy `@dbml/core` import because the worker (`lib/dbmlWorker.ts`, used for large files) loads it without a TypeScript loader; keep it that way.
- A comment containing `@generated` forbids write, move, and delete (checked against the file on disk); layout saves stay allowed. Text saved through the API has `@generated` rewritten to `generated`.
- `<file>.dbml.wikindie.json` holds positions, groups, colors and line bends. It is ours alone: no other tool has to read it. Saved positions assume the table sizes in `components/dbml/geometry.ts`. Nothing is written while the schema or the layout file cannot be parsed.
- The layout file decides which tables a group holds; `lib/dbmlGroups.ts` only fills in groups and tables it does not list, and takes nothing on a conflict. It runs on every read and never writes. Tables taken out of every group are listed in `ungrouped`, or the schema would put them back.
- `lib/dbmlMerge.ts` is the rule for applying a change to a layout, run by the server and, for what is on screen, by the frontend. It, `lib/dbmlGroups.ts`, `lib/imagePaths.ts` and `lib/pageTitle.ts` are the only backend modules the frontend imports at run time: keep them free of Node APIs and of imports other than types.
- `@keyword: value` tags in notes are read by the frontend; add a keyword to `NOTE_KEYWORDS` in `components/dbml/noteKeywords.ts`. The model carries notes as written.
- Diagram logic lives in pure modules under `components/dbml/` (`layout`, `routing`, `selection`, `positions`, `views`, `draft`, `canvas`, `history`, `bends`, `hints`, `noteKeywords`, `edges`, `geometry`, `grouping`, `colors`) that `scripts/check-dbml.mjs` imports directly; put behavior there, not in the React components.
- A line's `waypoints` are its vertical parts in order: each is reached along x, then along y. The last one's `y` is ignored in favor of the field row, and the sides come from the first and last `x`, so a bent line follows its tables. No `waypoints`, `dx` or sides means the automatic route.
- React Flow's own space-bar panning and node raising are off (`panActivationKeyCode`, `elevateNodesOnSelect`): the first still drags tables, the second draws their lines over other tables.
- The hint popover sets its anchor with `refs.setPositionReference`: `useFloating` keeps the first element passed in `elements.reference`.

### Backend (Express 5)

- Entry: `packages/backend/src/index.ts` wires CORS, JSON parsing, `authRouter` (public), `filesRouter` (under `requireAuth`), static frontend serving from `../public`, and a WebSocket upgrade handler at `/ws` that verifies a JWT from the `?token=` query param.
- MCP: `packages/backend/src/routes/mcp.ts` exposes authenticated Streamable HTTP at `/mcp`; `packages/backend/src/mcp/server.ts` defines tools/resources/prompts; `packages/backend/src/mcp-stdio.ts` bridges stdio clients to `/mcp` using `WIKINDIE_URL` and `WIKINDIE_API_KEY`. The MCP server reads `SPACE_DIR/_AGENT.md` as workspace-level agent instructions when present.
- Routes use **Express 5 wildcard syntax** like `/page/*path`, so `req.params.path` may be an array; normalize with `joinedPath = (v) => Array.isArray(v) ? v.join('/') : String(v ?? '')` (see `routes/files.ts`).
- The built frontend is served by `lib/frontend.ts`: a missing file under `/assets` is a 404, never the app page, because tabs opened before an update still ask for the old hashed names. The catch-all is `router.get('*splat', ...)`, also Express 5 syntax.
- `chokidar` watches `SPACE_DIR` and broadcasts `tree:changed` and `file:changed` (with relative `.md` path) over the WS to all connected clients (`lib/watcher.ts`).
- Backend TS uses `module: NodeNext`. **Relative imports must use `.js` extensions** (e.g., `import { foo } from './lib/files.js'`) even though the source is `.ts`.

### Frontend (React 19 + Vite 7 + Tailwind 4)

- Entry: `packages/frontend/src/App.tsx`. Auth-gated routes redirect to `/login`; root redirects to `/page/Workspace`.
- API client: `src/lib/api.ts` uses same-origin `/api/*` paths (Vite proxies in dev, backend serves directly in prod). All requests inject `Authorization: Bearer <token>`; a `401` triggers `logout()`.
- Hotkeys are TanStack Hotkeys. Anything that opens and closes on Escape calls `useEscapeLayer` (`openEscapeLayer` outside React): the layer opened last gets the key and the ones under it do not. Do not add `keydown` listeners on `window` for Escape: hotkeys listen on `document` and stop the event there. Do not turn on `ignoreDefaultPrevented` for Escape: ProseMirror prevents every Escape, so a dialog would not close from its editor. A focused combobox keeps Escape from all layers, so quick find also handles it in its own `onKeyDown`.
- State: Zustand. `useAuthStore` persists `token`/`username` in `localStorage` under keys `wikindie:token` and `wikindie:username`. `useFilesStore` holds the page tree.
- WebSocket file events arrive as Markdown paths like `Page.md` or `Page/_Index.md`; refresh logic in `pages/PageView.tsx` matches against those exact forms.
- Editor stack: BlockNote (`@blocknote/*`, pinned at 0.50) for the rich editor; `react-markdown` + `remark-gfm` for rendering. Mermaid diagrams are fenced `mermaid` code blocks drawn only in preview by `MarkdownPreview`; do not upgrade BlockNote to get a diagram block.
- Code highlighting is Shiki with the JavaScript engine, in `src/lib/highlight/`; the preview, the editor (`codeBlockSpec.ts`) and the DBML source view share it. Code themes are listed in `themes.ts` and the choice is kept in `localStorage` (`themeChoice.ts`); tokens carry the colors of both app themes as `--shiki-dark` and `--shiki-light`. Repeat a new theme's background and text color in its entry. Import grammars one by one from `@shikijs/langs/*` in `languages.ts`, never the `shiki` package, which bundles them all. `dbml.ts` is our own grammar.
- The preview's table of contents (`components/editor/TableOfContents.tsx`) reads headings and section titles from the rendered page, not from the Markdown. It shows only when the page column is wide enough, measured in JavaScript: a CSS container on the column could trap the `position: fixed` of an expanded diagram.
- Page icons are emoji glyphs picked from the full emoji-mart set (shared `IconPicker`, stored as the raw glyph). Legacy friendly ids in `src/lib/icons.ts` (e.g., `project`, `idea`, `devlog`) still resolve for back-compat, and Markdown supports matching shortcodes like `:idea:`.

### Build pipeline

`tsc -b && vite build` (frontend) → `tsc` (backend) → `scripts/copy-frontend.mjs` copies `packages/frontend/dist` → `packages/backend/public`. The Dockerfile reproduces this and serves everything from the backend on port 3000.
