# Development

For people who run the planner from a checkout or work on it. Start: [README](../README.md); features: [usage.md](usage.md); Jan's own sleeve: [jans-sleeve.md](jans-sleeve.md).

Technical decisions live in `docs/adr/`, the product plan in `docs/product/roadmap.md`; `docs/history/project-brief.md` is the original brief for Jan's own sleeve. Decisions Claude made without Jan are listed in `docs/claude-decisions.md` for review.

## Setup

```sh
npm ci            # install (install scripts are disabled by .npmrc)
npm run hooks     # enable the pre-commit guard (once per clone)
npm run dev       # http://127.0.0.1:4320
```

Without a project the planner opens a start screen: create a project (name, body, a folder picked in the in-browser folder dialog, which only shows folders inside your home folder) or open an existing one. The open project and the recent ones are remembered in `~/.config/tattoo-planner/config.json` (`$XDG_CONFIG_HOME/tattoo-planner/config.json` when that is set). The desktop app uses the native folder dialog instead.

**Data stays out of git.** Images, PDFs and exports are rejected by `.gitignore`, by the pre-commit guard (`scripts/check-binaries.mjs`) and by CI. The sample project in `samples/demo/` is YAML only; its placeholders are drawn at runtime (`src/sample/placeholders.ts`) and only become PNG files in a folder the user picks with **Save as new project**.

## Settings for git users

The planner opens the project you last chose. To pin it to one folder instead (Jan's Seafile folder, CI), set `TATTOO_DATA_DIR` in the shell or in a git-ignored `.env` (`cp .env.example .env`); it wins over the remembered project, and switching or closing projects is then disabled. Quote the path when it contains spaces; `~` is expanded:

```sh
TATTOO_DATA_DIR="~/Your Secure Cloud/<library>/tattoo-planner-data"
```

The only other settings are optional and for generative edits in the Image studio: `TATTOO_OPENAI_API_KEY` and, rarely needed, `TATTOO_OPENAI_MODEL`, `TATTOO_OPENAI_FIDELITY`, `TATTOO_OPENAI_QUALITY`, `TATTOO_OPENAI_PAD` (see `.env.example`). The key can also be entered in Settings → Image generation (saved in `~/.config/tattoo-planner/openai-key`, wins over `.env`, which is never changed).

## Older data folders and `npm run migrate` (Jan's workflow)

An older data folder (with `manifest.yaml` but no `project.yaml`, such as Jan's) still opens: its images in `refs/`, `cards/`, `existing/`, `arm-photos/` and `ideas/` keep working, and its layouts, projections and measurements keep coming from this repo's `config/` until you press **Move into project** in Settings → Project or run `npm run migrate -- <folder>`. Both copy `config/layouts/*`, `config/projections/*` and `config/measurements.yaml` into the folder (never overwriting) and write `project.yaml`; afterwards the repo's `config/` is no longer read for it.

Jan's own move: [jans-sleeve.md](jans-sleeve.md).

## Desktop app from a checkout

The desktop app (Electron, `desktop/`, docs/adr/0015-desktop-app.md) runs the same server and page as `npm run serve` in its own window. The project choice is remembered in the app's settings folder (`~/Library/Application Support/Tattoo Planner/` on macOS) instead of `~/.config/tattoo-planner/`, and the OpenAI key is entered in Settings → Image generation: it is encrypted with the macOS Keychain (Electron `safeStorage`), stays in the app's main process and is sent only to OpenAI, with a generative edit you start. `TATTOO_DATA_DIR` and a checkout's `.env` still work when the app is started from git.

From a checkout:

```sh
npm run desktop     # builds the page and the shell, then opens the app
```

The first launch downloads the Electron binary for your platform (about 100 MB; Electron no longer uses an install script, so `.npmrc`'s `ignore-scripts` needs no `npm rebuild`). To fetch it ahead of time: `npx install-electron`.

Build the DMGs (macOS only; arm64 and x64 into `release/`, which git ignores):

```sh
npm run dist:mac
```

Without a Developer ID certificate the app is ad-hoc signed and not notarised. Signing switches on when `CSC_LINK` (or `CSC_NAME`) and `CSC_KEY_PASSWORD` are set, notarisation when `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD` and `APPLE_TEAM_ID` are set too. CI (`.github/workflows/desktop.yml`, docs/adr/0028-unsigned-dmg-release.md) builds the DMGs on every `v*` tag and on manual runs, checks them (`hdiutil verify`, `codesign --verify`), writes `SHA256SUMS.txt`, attests their build provenance (public repository only) and uploads them as a workflow artifact; it uses the same variables as repository secrets when they exist.

**Releasing.** Set `version` in `package.json`, merge, then Actions → **Desktop** → **Run workflow** on `main` with **release** ticked. The run creates the tag `v<version>` and a GitHub Release with both DMGs, the checksums and [docs/install-macos.md](install-macos.md) as its text. Pushing a tag `v<version>` does the same (the tag must match `package.json`).

**First start of an unsigned app.** macOS blocks it once; the steps for each macOS version are in [docs/install-macos.md](install-macos.md). Each new version (ad-hoc signed again) may ask once for Keychain access to "Tattoo Planner Safe Storage"; allow it so the stored key can be read.

`npm run dist:dir` packs an unpacked app for the current platform into `release/` (a quick packaging check, also on Linux).

## Stencil Studio

Stencil Studio (docs/adr/0031-stencil-studio.md) is the Image studio as an app of its own, built from the same code. Its images live in a **library** it creates by itself in its settings folder (`~/Library/Application Support/Stencil Studio/Library` on macOS, `~/.config/stencil-studio/Library` on Linux; `TATTOO_STENCIL_HOME` moves the whole settings folder). It never reads `TATTOO_DATA_DIR` or the planner's settings.

```sh
npm run dev:stencil       # http://127.0.0.1:4330
npm run serve:stencil     # the built page on 127.0.0.1:4332 (run `npm run build` first)
npm run desktop:stencil   # as the desktop app
npm run dist:mac:stencil  # its DMGs in release/stencil/ (Stencil-Studio-<version>-<arch>.dmg)
npm run dist:dir:stencil  # an unpacked app for the current platform (packaging check)
npm run smoke:stencil     # end-to-end smoke test in Chromium (CI runs it in the e2e job)
```

## Cataloguing images from the command line

```sh
npm run assets:scan  # catalogue new images anywhere in the project folder except exports/ (Reload and opening the Image studio do the same)
```

It scans the open project (`TATTOO_DATA_DIR`, else the remembered one) and writes only its `manifest.yaml`: an entry for every image no entry references yet, with an id from its path (`cards/rhonas.jpg` → `cards-rhonas`) and the kind from its folder (`images/` → `reference`, `photos/` → `arm-photo`, `backgrounds/` → `background`; older folders: `cards/` → `card-art`, `refs/` → `reference`, `existing/` → `existing`, `arm-photos/` → `arm-photo`). A text file with the same name next to an image (`refs/medusa.txt`) becomes its `source`. Running it again is safe: it only adds entries for new files. Your edits to `manifest.yaml` (ids, notes, tags, comments, order) are kept; a manifest with errors is never overwritten. Details: `docs/adr/0003-ideas-pdf-ingestion.md`.

The former `npm run ingest` (splitting `ideas.pdf` into images with mupdf) was removed: it was specific to one PDF and mupdf's AGPL licence does not fit an open-source product (`docs/product/roadmap.md` §3). Images it extracted into `ideas/` earlier keep working: they are ordinary manifest entries (`page` and `bbox` stay as they are).

## Standard backgrounds

```sh
npm run backgrounds:generate                  # every entry of assets/backgrounds/backgrounds.yaml without a file
npm run backgrounds:generate -- clouds stars  # only these (replacing their files)
npm run backgrounds:generate -- --force       # every entry, replacing the files
```

Sends each fixed prompt to GPT Image (`TATTOO_OPENAI_API_KEY` from the shell or `.env`; one paid request per image), makes the result seamless, writes `assets/backgrounds/<name>.png` (at most 1024 px and 2 MB) and sets `file`, `generated` and `licence` in the catalogue. Review the tiles in the planner (Layers → +), then commit them: they are the one image exception the pre-commit guard allows (`docs/adr/0019-background-layers.md`).

## README screenshots

```sh
npx playwright install chromium   # once
npm run screenshots               # writes docs/screenshots/*.webp from the sample project
```

Starts the planner on a free port with an empty, throwaway settings folder (no `.env`, no data folder, no key), opens the sample project and photographs the views listed in `scripts/screenshots.ts`. The WebP files are the second image exception the pre-commit guard allows (at most 500 KB each, `docs/adr/0026-readme-screenshots.md`). `SCREENSHOTS_CHROMIUM=/path/to/chrome` uses another browser binary.

## The server

The planner's server (`server/`, mounted by `npm run dev` and `npm run serve`) reads `<project>/manifest.yaml` (schema: `src/assets/manifest.ts`) and serves, on `127.0.0.1` only:

- `GET /api/assets`: the manifest entries, each with `exists`; invalid entries become warnings instead of hiding the rest; no manifest yet = an empty list.
- `GET /api/projections`, `PUT /api/projections/<name>`: the calibrations in the project's `projections/` (text YAML, validated, comments kept).
- `GET /api/assets/image/<id>`: the image of one manifest entry, nothing else. Only `png`, `jpg`/`jpeg`, `webp`, `gif` and `avif`; HEIC/HEIF answer 415 (export them as JPEG). Paths must be relative, without `..`, and stay inside the project folder after resolving symlinks.
- `/api/project`: status (`none | legacy | project`, path, name, body, height, recent), `PATCH` (name, body, `height_cm`; comments kept), `POST open | create | close | migrate | open-sample | save-sample`, `GET browse?path=` (sub-folders for the folder dialog: inside the home folder only, no symlink escapes, no dot folders) and `GET`/`PUT measurements` (the raw text of `measurements.yaml`), and `persons` (add, `PATCH`/`DELETE /persons/<id>`, `POST /persons/<id>/select`); body, height, `active` and measurements are the current person's. Details in `server/projectApi.ts`.
- While the sample project is open, every write answers `409` with a read-only message (`server/sampleApi.ts`), `GET /api/exports` and `GET /api/edits` report exports and edits as unavailable, and `GET /api/assets/image/<id>` serves the placeholder drawn for that entry.

## Commands and code layout

| Command                                                                                           | What it does                                                                                                                       |
| ------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `npm run dev`                                                                                     | Vite dev server with the planner's API (`server/`)                                                                                 |
| `npm test`                                                                                        | Vitest unit tests                                                                                                                  |
| `npm run lint`                                                                                    | ESLint and Prettier check                                                                                                          |
| `npm run format`                                                                                  | Prettier write                                                                                                                     |
| `npm run typecheck`                                                                               | TypeScript project build check                                                                                                     |
| `npm run build`                                                                                   | Static production bundle in `dist/`                                                                                                |
| `npm run serve -- [port]`                                                                         | serves `dist/` plus the API on 127.0.0.1 without Vite (run `npm run build` first)                                                  |
| `npm run migrate -- <folder>`                                                                     | moves the repo's `config/` into a project folder (see [Older data folders](#older-data-folders-and-npm-run-migrate-jans-workflow)) |
| `npm run screenshots`                                                                             | the README screenshots in `docs/screenshots/` (see [README screenshots](#readme-screenshots))                                      |
| `npm run check`                                                                                   | lint, typecheck, tests and the binary guard over all files                                                                         |
| `npm run desktop`                                                                                 | builds the page and the desktop shell, then starts the Electron app                                                                |
| `npm run desktop:build`                                                                           | compiles `desktop/` and the server into `dist-desktop/` and draws the app icon                                                     |
| `npm run dist:mac`                                                                                | the macOS DMGs in `release/` (see [Desktop app from a checkout](#desktop-app-from-a-checkout))                                     |
| `npm run dist:dir`                                                                                | an unpacked app for the current platform in `release/` (packaging check)                                                           |
| `npm run dev:stencil`, `serve:stencil`, `desktop:stencil`, `dist:mac:stencil`, `dist:dir:stencil` | the same for Stencil Studio (see [Stencil Studio](#stencil-studio))                                                                |

`npm run serve` takes the port from its argument or `TATTOO_PORT` (default 4322; `0` picks a free one) and prints the URL; the desktop shell reuses `startServer()` from `server/standalone.ts`.

Layout: `src/body/` builds the body regions, sample bodies, placement, mesh and unwrap coordinates (plain TypeScript), `src/render/` paints textures (blockout, reference, patterns), `src/layout/` holds the layout schema, shapes and image-fit rules, `src/assets/` the manifest schema and the asset browser, `src/viewer/` holds the 3D view and panels, `server/` holds every request handler as plain Node modules (`createApi()` in `server/api.ts`, the project folder in `server/project/`, the Vite-free server in `server/standalone.ts`), `src/project/` the project schema, start screen, folder picker and project screen, `src/data/` the folder listing on the project screen, `src/export/` builds the handout and the PNGs, `src/projection/` projects photos onto the skin (model, patch, calibration schema, the workspace's logic in `draft.ts`, `area.ts`, `checks.ts`, `history.ts`, `unwrapDrag.ts` and `layoutLink.ts`, the list, workspace and Advanced pages), `src/edits/` edits reference images with built-in operations or GPT Image and creates new ones (prompts and rules, the Image studio tab; `server/editsApi.ts` runs the generative jobs and keeps the sessions; the pixel operations live in `src/render/builtinOps.ts`), `src/config/` holds the config schemas, `desktop/` the Electron shell (main process, preload, key store, URL rules, electron-builder config; the page's side of the bridge is `src/desktop/bridge.ts`), `scripts/check-binaries.mjs` is the pre-commit guard, `tests/` the unit tests.

### UI conventions

The UI is dark by default, in the "Pro creative tool" style (`docs/claude-decisions.md`, 2026-11-04), with a light theme (Settings → Appearance: System, Light, Dark; ADR 0021). All colours, radii and type sizes are tokens at the top of `src/styles.css`; the comment there lists the rules. In short: `--accent` (blue-violet) is the only interaction colour (selection, focus, primary button, pressed tools), `--red` is for red lines only, `--danger` for errors, `--warn` for notices. Opaque blocks on a page are `.panel` / `.card`; controls over a canvas float in `.float` (with `.float-head`, `.float-title`, `.float-bar`). Buttons: default (hairline), `.primary`, `.ghost`, `.danger`, `.link`, `.icon-button`; `.segmented` for a choice of a few, `input.switch` for on/off, `.chip` for status, `.notices` / `.notice` for messages, `.empty` for empty states, `.mono` for numbers, `<kbd class="kbd">` for key hints. Icons are inline SVG in `src/ui/icons.tsx`. A tab whose page is a full-bleed workspace is listed in `FULL_BLEED` in `src/App.tsx`; the Layout tab puts its controls into the top bar through the slots App passes it (`HeaderSlots`). A full-page flow (measuring wizard, projection workspace, Advanced) keeps its exit in its own bar, at the right end: **Close** when nothing is lost, **Cancel** when leaving drops unsaved input (it asks first only then), and Esc does the same (`src/ui/useEscape.ts`). Fonts (Inter, JetBrains Mono) are bundled from npm, so the planner works offline.

Added with the UX overhaul of 2026-11-10 (`docs/claude-decisions.md`, ADR 0025):

- **Styles per area.** `src/styles.css` keeps the tokens, base controls and the existing sections; rules for new classes live in `src/styles/{shell,layout,viewer,start,library,pages}.css`, imported after it in `src/main.tsx`. A plain class is styled in one place only (`tests/styles.test.ts`), so change an existing class where it is declared.
- **Depth and motion tokens.** `--elev-1` to `--elev-4` are the only shadows for floating chrome; `--ease-out`, `--ease-in-out`, `--dur-1` (120 ms), `--dur-2` (200 ms), `--dur-3` (320 ms) and `--enter-shift` the only motion values. Animate opacity and transform only; `.anim-enter` is the standard entrance. One global `prefers-reduced-motion` rule switches animations off.
- **Tooltips.** `<TooltipLayer />` is mounted once in `App`; give a control `{...tip("Save", "Mod+S")}` (`src/ui/Tooltip.tsx`) instead of a `title`. The layer shows label and key hints after a short delay and on keyboard focus.
- **Command palette.** `src/ui/CommandPalette.tsx` (⌘K / Ctrl+K, or the search field in the top bar) lists the commands `App` builds: tabs, Settings sections, people, layouts, theme. Matching and ranking are in `src/ui/commands.ts` (tested); add a command where `App` builds the list.
- **Page frame.** A page that is a form or a list (Settings sections) wraps its content in `PageFrame` (`src/settings/PageFrame.tsx`: a centred column with title, lead and actions). Empty states use `.pg-empty` with a drawing from `EmptyArt.tsx`, one sentence and one primary action.
- **3D views.** Every viewer builds its canvas from `src/viewer/Stage.tsx` (`StageLights`, `StageShadow`, `useCameraFlight`, `STAGE_GL`) and renders on demand: call `invalidate()` after a change that React does not see. Hints over a stage use `StageHint`.
- **Words.** UI text names things as the user sees them ("Around the arm", "Version 2"), never as the file does (`u`, `v0`); the mappings are `src/editor/labels.ts` and `src/edits/studioWords.ts`.

## Status

Done: the phases of `docs/history/project-brief.md` (0 bootstrap to 6 iteration and polish) and Phases A–C of the product plan (`docs/product/roadmap.md`). Phase D (a fresh public repository) was replaced on 2026-11-15 by publishing this repository as it is. The planner is not actively developed; see the README.
