# Local Images Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Show images linked by relative path, and move them to `.wikindie/attachments/<page id>/` so that links survive page moves.

**Architecture:** One pure module resolves and writes relative image paths for both the backend and the frontend. A second backend module finds and replaces image URLs in Markdown source by position. `images.ts` does the file work, `imageQueue.ts` the 5-second wait.

**Spec:** `docs/superpowers/specs/2026-12-23-local-images-design.md`

## Global Constraints

- Types: png, jpg, jpeg, gif, webp, avif, svg.
- Hidden folders are closed except `.wikindie/attachments/`.
- Only the address of an image changes in a page. Links in code are not touched.
- Order of a move: copy, write the link, remove the original.
- Old `/api/attachments/…` image links keep working and become relative on save.
- No commits without the user's request.

## Review Focus

- A name with spaces, parentheses, `%` or Cyrillic: the link still points to the file after every rewrite.
- The page is written while its images are being moved: the newer text wins.
- The original changes after it was copied: it is not removed.
- An image that arrives after the page that links to it: it is moved too.
- Two different images with one name, and a restored old link: the page never gets the wrong image.

## Tasks

### Task 1: Paths and the image route

**Files:** create `backend/src/lib/imagePaths.ts` (no Node APIs, imported by the frontend), `backend/src/lib/images.ts`, `backend/src/routes/images.ts`; mount in `index.ts`; test in `scripts/check-images.mjs`.

**Produces:**
- `isImagePath(path: string): boolean`
- `literalImagePath(url: string, file: string): string | null`: workspace path a relative URL names, or null
- `resolveImagePath(url: string, file: string): string | null`: the same, but a path holding `.wikindie/attachments/pg_…/` counts from the root
- `relativeImageUrl(file: string, target: string): string`
- `imageFile(input: string): Promise<{ fullPath: string; contentType: string }>`

Tests: relative, nested, encoded and escaping paths; hidden folders 404; svg is sent as a download; unchanged file answers 304.

### Task 2: Links in Markdown

**Files:** create `backend/src/lib/imageLinks.ts`.

**Produces:**
- `rewriteImageUrls(markdown: string, replace: (url: string) => string | undefined): string`
- `linkedUrls(markdown: string): string[]`: images, links, definitions and HTML `src`/`href`

Tests: titles, `<…>`, parentheses, brackets in alt, references, lists, tables, code left alone, the rest byte for byte the same.

### Task 3: Moving images

**Files:** extend `images.ts`.

**Produces:**
- `adoptPageImages(pagePath: string, isBusy?: (path: string) => boolean): Promise<{ moved: MovedImage[]; skipped: SkippedImage[]; written: number; retry: boolean }>`
- `adoptAllImages(): Promise<{ moved: MovedImage[]; skipped: SkippedImage[] }>`
- `pagesUsingImage(path: string): Promise<string[]>`
- `POST /api/page/*path/images` and `POST /api/pages/images`, both need write permission

Tests: every rule of the spec's "Правила" and "Если вернулась старая ссылка".

### Task 4: Moving pages

**Files:** `files.ts` (`movePage`, `ensurePageContainer`), `images.ts`.

**Produces:** `followMove(from: string, to: string): Promise<void>`, called after files moved; `from` and `to` are files or folders.

Tests: a leaf page, a folder with children, a leaf that becomes a folder, a page outside that links into a moved folder.

### Task 5: The 5-second wait

**Files:** create `backend/src/lib/imageQueue.ts`; call from `watcher.ts`.

**Produces:** `createImageQueue(delay = 5000): { changed(path: string): void; close(): void }`

Tests with a short delay: page first, image first, a change restarts the wait, hidden files ignored.

### Task 6: Preview and editor

**Files:** `attachmentCache.ts`, `api.ts`, `MarkdownPreview.tsx`, `BlockEditor.tsx`, `Editor.tsx`, `wikiReferences.ts`, `imageWidths.ts`; tests in `check-markdown.mjs`.

- Preview and editor get `sourceFile`, the Markdown file the text comes from.
- Uploaded images are linked with `relativeImageUrl`; other files keep `/api/attachments/…`.
- Edit buttons call `POST /api/page/*path/images` first and open the editor even if it fails.
- `restoreProtectedWikiReferences` leaves image URLs alone; widths match names with parentheses.

### Task 7: Utils button, instructions, docs

**Files:** `UtilsPanel.tsx`, `defaultSpace.ts`, `AGENTS.md`, `README.md`, `/Users/dmitry/repos/skills/wikindie-pages`.

### Task 8: Verification

`npm run typecheck`, `npm run build`, every `scripts/check-*.mjs` that needs no server, then the browser on a copy of the darvis wiki.
