<table width="100%">
  <tr>
    <td align="left" width="120">
      <img src="assets/wikindie_logo.png" alt="Wikindie Logo" width="100" />
    </td>
    <td align="right">
      <h1>Wikindie</h1>
      <h3 style="margin-top: -10px;">Your wiki. Your files. Your AI.</h3>
    </td>
  </tr>
</table>

[![X](https://img.shields.io/badge/follow-%40Wikindie-000?logo=x&logoColor=fff&style=flat)](https://x.com/WikindieApp)
[![License: MIT](https://img.shields.io/badge/license-MIT-green?style=flat)](LICENSE)
[![GitHub Stars](https://img.shields.io/github/stars/dexgamedev/wikindie?style=flat&logo=github)](https://github.com/dexgamedev/wikindie)

A self-hosted, MCP-native Markdown wiki and kanban for indie devs and small teams. One container, one folder of `.md` files, no database.

[Live showcase](https://wikindie.dexgamedev.com) · [Docker quickstart](#try-it-in-60-seconds) · [Connect your AI](#connect-your-ai-in-30-seconds) · [Follow progress](https://wikindie.dexgamedev.com/page/Wikindie/Roadmap)

![Wikindie page view](assets/screenshots/hero-page.png)

> One self-hosted container for the indie dev who does not want five different apps to run a small project.

Wikindie is a no-database wiki and lightweight kanban board for solo builders, tiny teams, and small organizations. Keep your product notes, specs, meeting notes, personal backlog, and delivery board in one place, stored as plain Markdown files you can back up, edit, diff, and move around like normal files.

It is also **agent-native**: a built-in MCP server lets Claude Code, Cursor, OpenCode, or Claude Desktop read, edit, and reorganize your workspace directly. Same Markdown files the UI shows, no scraping, no glue scripts.

## Why Wikindie

- **Plain `.md` files on disk.** Your workspace is a folder. `grep` it, `git` it, back it up by copying. If Wikindie disappears tomorrow, your wiki still opens in any text editor.
- **MCP-native, not bolted on.** One config line connects an AI agent to your workspace: pages, boards, frontmatter, comments, and all.
- **One container, no SaaS.** Self-host on a $5 VPS, share with a tiny team, or publish a read-only space to the world.

## See it work

| Pages | Kanban | Connect AI |
| --- | --- | --- |
| ![Page view](assets/screenshots/hero-page.png) | ![Kanban board](assets/screenshots/kanban-roadmap.png) | ![AI connect](assets/screenshots/connect-ai.png) |

| Sign in | On mobile (pages) | On mobile (kanban) |
| --- | --- | --- |
| ![Login screen](assets/screenshots/login.png) | ![Mobile page view](assets/screenshots/mobile-page.png) | ![Mobile kanban](assets/screenshots/mobile-kanban.png) |

The live showcase at [wikindie.dexgamedev.com](https://wikindie.dexgamedev.com) is itself a Wikindie instance running in public read-only mode, with its own Roadmap board as the live source of truth.

## Try it in 60 seconds

macOS / Linux:

```bash
docker run -d -p 3000:3000 -v $(pwd)/space:/space \
  -e WIKINDIE_USER=you:your-strong-password \
  -e JWT_SECRET=$(openssl rand -hex 32) \
  ghcr.io/dexgamedev/wikindie:latest
```

Windows (PowerShell):

```powershell
docker run -d -p 3000:3000 -v "${PWD}/space:/space" `
  -e WIKINDIE_USER=you:your-strong-password `
  -e JWT_SECRET=$(-join ((48..57) + (97..102) | Get-Random -Count 64 | ForEach-Object {[char]$_})) `
  ghcr.io/dexgamedev/wikindie:latest
```

Open `http://localhost:3000`, sign in with the credentials above, and you have a working wiki. Your workspace lives in `./space` on the host as plain Markdown files.

For Docker Compose, reverse proxies, and production hardening, see [Self-hosting](#self-hosting).

## Connect your AI in 30 seconds

After you generate an API key in **Account menu → Connect to AI**, add Wikindie as an MCP server to Claude Code:

```bash
claude mcp add wikindie -t http https://your-wikindie.example.com/mcp \
  --header "Authorization: Bearer wk_YOUR_API_KEY"
```

That is the entire setup. Open Claude Code in any project and the `wikindie` MCP tools are available globally. Cursor, OpenCode, and Claude Desktop are supported too, with the UI auto-generating connection snippets for each (your key already filled in).

The agent sees the same workspace you do: pages, sections, kanban cards, frontmatter, labels, priorities, comments. Stable page IDs in frontmatter survive renames so agent references don't break mid-session. Drop an `_AGENT.md` at the root of `SPACE_DIR` and every connecting client gets the same workspace-level instructions.

## Features

- **Markdown pages on disk.** Each page is a file, not a database row.
- **Nested page tree** with drag-and-drop moves and stable `id: pg_...` frontmatter references.
- **Modular page sections** stored as separate Markdown files, composed via frontmatter.
- **Kanban boards** serialized as plain Markdown bullet lists, with columns, cards, labels, priorities, archive, task comments, and table view.
- **Database schemas.** `.dbml` files open as interactive diagrams.
- **MCP server** at `/mcp` (Streamable HTTP) plus a stdio bridge for desktop clients.
- **Workspace agent instructions** via `_AGENT.md` for repo-wide AI house rules.
- **HTTP API** for pages, sections, frontmatter, boards, tasks, comments, and schema files.
- **Public read-only mode** for sharing a workspace as a public site.
- **Role-based access** for admin, editor, and readonly. Revocable `wk_`-prefixed API keys.
- **Realtime UI.** Page and board changes push to connected clients over WebSocket.
- **Docker image** that serves the built frontend from the backend on a single port.

## Local development

Requires Node.js 22 or newer.

```bash
npm install
npm run dev
```

Open `http://localhost:5173`. The API runs on `http://localhost:3000` and Vite proxies API and WebSocket traffic during development. Local development defaults to `dev:dev` unless `WIKINDIE_USER` is set, and the workspace lives at `packages/backend/space`.

## Code highlighting

A fenced code block with a language tag is colored in page previews, kanban comments and the editor, in both themes. The editor shows a language picker in the block's corner. Tags already in a file, short ones such as `js` included, are kept as they are; a tag Wikindie does not know, or none at all, leaves the text plain. DBML is supported, in code blocks and in the source view of `.dbml` files. Text over 50,000 characters is not colored.

The **Appearance** tab of the dashboard sets the code theme, one for the dark app theme and one for the light: Monokai (the default), Gruvbox, Dracula, One Dark Pro, GitHub Light, One Light, or Wikindie's own. The choice is kept in the browser.

A new starter workspace includes `Workspace/Code Examples.md`, with blocks in common languages. `npm run dev` also restores it when it is missing, unless `SPACE_DIR` is set.

## Resaving all documents

The **Utils** tab of the dashboard, shown to admins and editors, has a button that moves images to attachments, as described below, and reformats every Markdown file in the workspace: table columns are lined up, and lists, headings, rules and code fences get the style the editor saves. Text inside them and `.dbml` files stay as they are. In frontmatter, a page without a `title` gets one from its file name, without a date at the start: `26_05_02_PLAN.md` becomes `PLAN`. A title that repeats the file name loses the date too; other titles and fields do not change. A file is left untouched, and listed after the run, when formatting it could change what it says.

## Images

Upload an image in the editor, or put it next to the Markdown file and link to it: `![Alt text](./image.png)`. Links are relative, so other Markdown viewers show the image too. Supported types are png, jpg, jpeg, gif, webp, avif and svg.

Five seconds after the last change, Wikindie moves an image it finds next to a page to `.wikindie/attachments/<page id>/` and updates the link. That way the link survives a move of the page, which Wikindie updates as well. The original stays if anything else in the workspace links to it. Images that were there before the server started are moved when their page is edited or moved, or all at once with **Move images** in the **Utils** tab. Links to uploaded images in the old format, `/api/attachments/...`, become relative at the same moments and when a page is saved.

## Mermaid diagrams

A fenced code block tagged `mermaid` stays in the Markdown file. Page preview, section preview, and kanban comment preview draw it in the browser. The editor shows the source; the button in the corner of any code block copies its code. In the slash menu, choose **Mermaid diagram** to insert a block with that language.

```mermaid
flowchart TD
  A --> B
```

A syntax error or a failed library load shows a short message and the source; the rest of the page stays up. The library fails to load in a tab that was open while Wikindie was updated, so that message has a **Reload page** button. Wide diagrams scroll inside the page column. There is no visual diagram editor. Saving a page goes through the editor's Markdown conversion: ordinary top-level mermaid fences are kept, while a fence nested in a quote or list can be rewritten. Diagram text is untrusted and rendered in Mermaid's strict mode. Icon packs are not loaded.

```bash
node scripts/check-markdown.mjs
WIKINDIE_URL=http://localhost:5173 node scripts/check-mermaid.mjs
```

`check-mermaid.mjs` needs the dev servers and Playwright. It uses Playwright's Chromium, or system Chrome when that browser is not installed. `scripts/fixtures/mermaid-acceptance.md` is the manual sample; the script copies it into the local workspace, which is not committed.

## Database schemas (DBML)

Put a [DBML](https://dbml.dbdiagram.io/) file anywhere in the workspace and it appears in the page tree. **Preview** draws it; **Edit** shows the text.

- Tables show a key icon beside primary keys, unique and not-null markers, and notes, with composite keys listed under the fields. `TableGroup` frames, header colors, sticky notes, and `DiagramView` switching are supported.
- Hover a table header or a field for a popover with its note, indexes, check constraints, default, or enum values. A table also lists its foreign keys: its own columns, what they refer to, and the `delete` and `update` actions. It points at what it describes, and stays while the pointer is on it. Tables and fields with nothing more to say have none.
- `@tsType: Name` in the note of a table, field, or enum value is shown in a `TS type` section of the popover, apart from the text. A name, generics, arrays, literals, and unions of those are recognised.
- Hovering a table header animates all of its relations, and hovering a field only those of that field; lights run along them from the primary key to the foreign key. A click on a field selects that field, a click on a header the table: the selection stays lit and dims the rest. `Cmd`/`Ctrl` + click adds to it, and Escape or a click on the background clears it.
- Hovering a relation line animates it and lights the fields it joins. A click selects the line: it stays lit and is drawn over the tables, and nothing else is dimmed. Where lines run together, the shortest is taken. Escape, a second click, or a click on the background clears it.
- A selected line has a handle on each straight part. Drag it to move that part; dragging a part that is held by a field adds a bend. Bends stay when tables move. A bent line shows a reset button near the place of the click, which brings back the automatic route and keeps the color.
- The panel under the diagram switches between two modes. In selection mode (the default) dragging empty canvas draws a selection box, and selected tables and notes move together. In pan mode dragging moves the canvas; holding the space bar does the same for a moment. Two fingers pan and a pinch zooms in both.
- The last button of the panel expands the diagram over the whole window; the cross, the same button, or Escape brings it back.
- The palette button in the top right corner opens the panel of tables and groups. It lists every group with its tables, and the tables without a group last; a search filters both. While the pointer is on a table or a group, the diagram outlines its tables, animates their relations, and dims all other tables, related ones included. A click on a table selects it and brings it to the middle; a click on a group does so with all of its tables. The arrow folds the group.
- A swatch in the panel sets the color of a table or a group: from the palette, or as HEX. A hollow swatch means no color of its own: a table then takes `headercolor` or the color of its group.
- To change a table's group, drag it to another section of the panel or use the menu of its row; **No group** takes it out. The table moves on the diagram too, beside its new group, unless it is in a fitting place already. The schema itself does not change.
- Auto layout (press twice) arranges the whole schema again and drops saved line bends, keeping colors. Undo and redo step through drags, line bends, colors, changes of group, and auto layouts, with the buttons or `Cmd`/`Ctrl` + `Z` and `Cmd`/`Ctrl` + `Shift` + `Z`; the history is kept by the browser, per schema.
- Positions are saved to `schema.dbml.wikindie.json` next to the file. Readonly users and guests can change the diagram on their screen, but nothing is saved.
- Table groups live in the same file. A `TableGroup` the file does not have yet is moved there, and so is a new table of a group it already has; the file gets them with the next saved change. After that the file decides: a table taken out of its group is listed under `ungrouped`, and moving or recoloring in the schema changes nothing (delete the group from the file to take it from the schema again). If a group to be moved holds a table the file has in another group, nothing is moved and the page says why.
- Tables move, lines bend, and colors and groups change only in **All tables**. In a `DiagramView`, auto layout, undo, and redo are off.
- Editors can change, rename, move, and delete schema files; deleting needs the admin role, as for pages. The diagram itself never changes the schema.
- A file with `@generated` in a comment belongs to its generator: Wikindie will not edit, rename, move, or delete it, and only saves its layout. Typing `@generated` in the editor is turned into `generated`, so protection can only be added outside Wikindie.
- The `Project` block, `Records`, `Dep`, and the name and note of a relation are accepted but not shown. `use` imports from other files are not supported.

```bash
node scripts/check-dbml.mjs
```

A new starter workspace includes `Workspace/Example Schema.dbml` and, next to it, the read-only `Workspace/Generated Schema.dbml`. `npm run dev` also restores them when they are missing, unless `SPACE_DIR` is set.

## Links to headings and sections

A preview heading gets an id from the GitHub heading algorithm: lowercase, punctuation removed, Unicode letters kept, spaces turned into hyphens. The id is not written into the Markdown file. Repeated headings on the same page, including headings inside sections, become `installation`, `installation-1`, `installation-2`. An empty heading becomes `heading`. Changing the heading text changes its id.

```md
[Installation](/page/Guide#installation)
[Installation](./Guide#installation)
[Installation](#installation)
```

The editor keeps the fragment when it saves a link. `[[path|label]]` does not take a fragment; `#` stays part of the wikilink path.

Each section file has its own anchor, `section-` plus the file stem from its stored path. `_sections/start-here.md` is `#section-start-here`. Renaming the section title does not change that anchor. Replacing the section path does. If a heading already uses the same id, the section anchor gains `-1`, `-2`, and so on.

```md
[Start here](/page/Guide#section-start-here)
```

Opening any of these URLs loads the page and scrolls the page column so the heading or section sits at the top of that column. A target in the last screen stops at the end of the content. The **Copy link** control is on preview headings and on each section. It copies an absolute URL such as `http://localhost:5173/page/Guide#installation`. Spaces and Unicode stay as characters, so the heading `## Instalación` is `#instalación`, not a percent-encoded fragment. Pasting that URL into the editor link form stores the relative link, for example `./Guide#installation`. The control is not shown while that body or section is in the block editor, and kanban comments do not get anchors.

## Stack

- React 19, Vite 7, Tailwind CSS 4, Zustand, React Router, TipTap, BlockNote.
- Express 5, TypeScript, `ws`, `chokidar`, `gray-matter`, MCP SDK (Streamable HTTP).
- npm workspaces for `packages/frontend` and `packages/backend`.

## Self-hosting

Docker Compose reads environment values from your shell or a root `.env` file. Start from `.env.example` and replace the credentials before running the container.

```bash
cp .env.example .env
docker compose up --build
```

The compose file mounts `./space` into the container as `/space`, so your Docker workspace lives in a root-level `space` directory.

### Production data safety

Production deployments must mount `SPACE_DIR` to persistent storage. The container filesystem is disposable and must not be treated as workspace storage.

Common production settings when mounting storage at `/space`:

```bash
NODE_ENV=production
SPACE_DIR=/space
```

If `SPACE_DIR` is not set in the Docker image, Wikindie uses `./space`, which resolves to `/app/space` because the container workdir is `/app`. Mount persistent storage at `/app/space` and omit `SPACE_DIR`, or mount at another path such as `/space` and set `SPACE_DIR` to match.

For hosted Docker platforms (CapRover, Coolify, etc.), configure the workspace path as persistent storage before first start. The path inside the container must match `SPACE_DIR`; if `SPACE_DIR` is unset, use `/app/space`. Do not change the mounted workspace path after data exists unless you also migrate the files.

In production, Wikindie starts with an empty workspace when the configured directory is empty. It does not seed placeholder content unless you explicitly opt in with `WIKINDIE_INIT_DEFAULT_SPACE=true` for the first start only. This prevents a bad deploy or missing volume mount from silently replacing your real workspace.

Workspace metadata lives alongside your Markdown:

```text
<SPACE_DIR>/.wikindie/users.json
<SPACE_DIR>/.wikindie/apikeys.json
```

Keep this hidden `.wikindie` directory with the rest of your workspace data. Backups are "copy the folder", so `tar`, `git`, or `rsync` all work fine because Wikindie does not lock files.

### Environment

| Variable | Default in development | Description |
| --- | --- | --- |
| `WIKINDIE_USER` | `dev:dev` | Login credentials in `username:password` format. Required in production. |
| `JWT_SECRET` | Dev-only fallback | Secret used to sign session tokens. Required in production. |
| `SPACE_DIR` | `./space` | Directory containing Markdown workspace files, resolved from the backend process working directory. |
| `WIKINDIE_INIT_DEFAULT_SPACE` | unset | Set to `true` only when you want to seed the starter/demo workspace into an empty `SPACE_DIR`. |
| `WIKINDIE_REPO_PATH` | detected | Folder of the workspace inside its git repository, such as `wiki`. "Copy Path" in the page menu puts it before the file's path. Set it in Docker, where only the workspace is mounted and the repository cannot be seen. |
| `WIKINDIE_PUBLIC_READONLY` | unset | Set to `true` to let anonymous visitors browse read-only while keeping writes behind login. |
| `WIKINDIE_PUBLIC_DEFAULT_PAGE` | unset | Page path to open from `/` in public showcase mode, such as `Wikindie`. |
| `WIKINDIE_ALLOWED_HOSTS` | unset | Comma-separated hostnames allowed to serve the app, such as `wiki.example.com`. Unknown hosts return 404. |
| `WIKINDIE_CORS_ORIGINS` | unset | Optional comma-separated origins allowed for cross-origin API calls. If omitted, allowed hosts are used when configured. |
| `WIKINDIE_LOGIN_RATE_LIMIT_MAX` | `10` | Maximum login attempts per client IP in the rate-limit window. |
| `WIKINDIE_LOGIN_RATE_LIMIT_WINDOW_MS` | `900000` | Login rate-limit window in milliseconds. |
| `WIKINDIE_PASSWORD_RATE_LIMIT_MAX` | `5` | Maximum failed password-change attempts per user in the rate-limit window. |
| `WIKINDIE_PASSWORD_RATE_LIMIT_WINDOW_MS` | `900000` | Password-change rate-limit window in milliseconds. |
| `WIKINDIE_ATTACHMENT_MAX_BYTES` | `26214400` | Maximum bytes accepted for one attachment upload. |
| `WIKINDIE_SESSION_TTL` | `7d` | Lifetime of password-login sessions (`30m`, `12h`, `7d`). |
| `PORT` | `3000` | Backend HTTP port. |

`.env.example` documents the expected variables, but the Node app does not automatically load `.env` files. Pass variables through your shell, process manager, Docker, or hosting platform.

Change `WIKINDIE_USER` and `JWT_SECRET` before exposing the app outside your local machine.

### Single sign-on (OIDC)

Wikindie can sign users in through any OpenID Connect provider (Discovery, authorization code flow with PKCE). It runs next to password login, and the local admin created from `WIKINDIE_USER` always keeps working, so a provider outage never locks you out. API keys (`wk_`), MCP and public read-only mode are unchanged. With no `WIKINDIE_OIDC_*` variables set, nothing changes.

**At your provider**, create a client with:

- authorization code grant with PKCE (S256); a client secret is optional (without one Wikindie acts as a public client);
- redirect URI `<WIKINDIE_PUBLIC_URL>/api/auth/oidc/callback`;
- post-logout redirect URI `<WIKINDIE_PUBLIC_URL>/login` (for provider logout);
- scopes `openid profile email`, plus a claim that carries roles/groups (in the ID token, or in userinfo as a fallback).

| Variable | Default | Description |
| --- | --- | --- |
| `WIKINDIE_OIDC_ISSUER` | unset | Issuer URL; discovery is read from `/.well-known/openid-configuration`. OIDC is enabled when this and the client ID are set. |
| `WIKINDIE_OIDC_CLIENT_ID` | unset | Client ID. |
| `WIKINDIE_OIDC_CLIENT_SECRET` | unset | Client secret (confidential client). Omit for a public PKCE-only client. |
| `WIKINDIE_PUBLIC_URL` | unset | Public base URL of Wikindie; the redirect URI is derived from it. |
| `WIKINDIE_OIDC_REDIRECT_URI` | derived | Overrides the redirect URI. |
| `WIKINDIE_OIDC_POST_LOGOUT_URI` | `<origin>/login` | Where the provider sends the user after logout. |
| `WIKINDIE_OIDC_SCOPES` | `openid profile email` | Requested scopes. |
| `WIKINDIE_OIDC_ROLES_CLAIM` | unset | Claim name or dotted path holding roles (array of strings, a string, or an object whose keys are the roles). |
| `WIKINDIE_OIDC_ADMIN_VALUES`, `..._EDITOR_VALUES`, `..._READONLY_VALUES` | unset | Comma-separated claim values granting each role; the highest matching role wins. |
| `WIKINDIE_OIDC_DEFAULT_ROLE` | `deny` | Role for users with no matching value: `deny`, `readonly` or `editor`. |
| `WIKINDIE_PASSWORD_LOGIN` | `admin-only` with OIDC, else `on` | `admin-only` limits password login to local admins. |
| `WIKINDIE_OIDC_BUTTON_LABEL` | `Sign in with SSO` | Label of the login button. |
| `WIKINDIE_OIDC_SESSION_TTL` | `12h` | Lifetime of SSO sessions. Signing in again is usually silent while the provider session is alive. |

Behaviour worth knowing:

- Users are created at first sign-in and linked by `issuer + sub` only, never by email or username, so an SSO user can not take over a local account.
- The role is recomputed from the provider on every sign-in. A provider-side change applies at the next sign-in (or when the session expires); lowering a role also lowers that user's API keys. SSO users cannot have their role or password changed in Wikindie.
- A user disabled at the provider keeps access until their Wikindie session expires, so keep `WIKINDIE_OIDC_SESSION_TTL` short.
- Logout revokes every session of that user on the server, then redirects to the provider's `end_session_endpoint` when it has one.
- Pending sign-in codes and rate limits live in memory, so run a single instance.
- The server refuses to start with a partial or inconsistent OIDC configuration and logs the final role mapping at startup.

## Data model

Pages are Markdown files. Nested pages can be stored as either `Page.md` leaf files or `Page/_Index.md` index files with children. Frontmatter controls display metadata and board behavior. Wikindie also stores stable page IDs in frontmatter as `id: pg_...`; these IDs survive page moves and are preferred for agent references.

Sections are declared in page frontmatter and stored as additional Markdown files, usually under `_sections/` inside the page folder.

`.dbml` files are not pages: they have no frontmatter or page id, and the page API and MCP tools leave them out.

Kanban boards are Markdown files with `kanban: true` frontmatter. Each `## Heading` becomes a column and plain bullet items become cards; `kanbanColumns` frontmatter stores stable column IDs and workflow statuses. Completion is represented by moving cards into a column whose status is `done`. Archived cards use a trailing `!archived` metadata token. Labels use `#label`; `#high`, `#medium`, and `#low` are reserved for priority. A trailing `!bug` marks a card as a bug (tasks are the default and carry no token, though `!task` is accepted when reading). Cards carry stable UIDs in HTML comments so task comments stay attached across edits and renames.

## MCP

Wikindie exposes a Model Context Protocol server at `/mcp`. Initial MCP auth uses existing `wk_` API keys as bearer tokens; OAuth is out of scope for the first version.

Use the **Connect to AI** menu entry to generate a personal API key and copy agent configuration snippets. Streamable HTTP clients connect directly:

```text
http://localhost:3000/mcp
Authorization: Bearer wk_...
```

For clients that only support stdio MCP servers, build the backend and use the stdio bridge:

```json
{
  "mcpServers": {
    "wikindie": {
      "command": "node",
      "args": ["/absolute/path/to/wikindie/packages/backend/dist/mcp-stdio.js"],
      "env": {
        "WIKINDIE_URL": "http://localhost:3000/mcp",
        "WIKINDIE_API_KEY": "wk_..."
      }
    }
  }
}
```

The MCP server exposes page/tree/search tools, page and section mutation tools, kanban task tools, task comment tools, workspace resources, and prompt templates. It also serves `_AGENT.md` from the workspace root as a workspace-level instructions resource. Use `readonly` keys for browsing and `editor` keys for agents that should update pages or boards.

## Project layout

```text
packages/backend   Express API, filesystem storage, WebSocket watcher, MCP server
packages/frontend  React application
scripts            Repository maintenance and screenshot scripts
```

## Scripts

| Command | Description |
| --- | --- |
| `npm run dev` | Run backend and frontend development servers. |
| `npm run build` | Build both packages and copy frontend assets into `packages/backend/public`. |
| `npm run start` | Start the built backend, serving the copied frontend assets. |
| `npm run typecheck` | Type-check backend and frontend workspaces. |
| `npm run screenshots` | Capture marketing/launch screenshots via Playwright (requires `playwright` installed; see `scripts/screenshots.mjs`). |
| `node scripts/check-markdown.mjs` | Check wiki links, heading anchors, icon shortcodes, and image widths. |
| `node scripts/check-images.mjs` | Check images linked by a relative path and moving them to attachments. |
| `node scripts/check-highlight.mjs` | Check code highlighting: languages, color contrast, and the DBML grammar. |
| `node scripts/check-frontend-files.mjs` | Check how the backend serves the built frontend, including files of an earlier build. |
| `node scripts/check-mermaid.mjs` | Render Mermaid against a running dev server. Set `WIKINDIE_URL` when the app is not on port 5173. |

## Status

Active development, currently `0.6.x`. The live showcase at [wikindie.dexgamedev.com](https://wikindie.dexgamedev.com) runs the same image you can pull from GHCR. There is no automated test suite yet, so `npm run typecheck` and `npm run build` are the current verification commands.

## License

MIT license. Created by **Andy Lázaro** ([@dexgamedev on X](https://x.com/dexgamedev)).
