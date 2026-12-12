# ADR 0031: Stencil Studio, a second app from the same code

- Status: accepted (2026-12-06, Jan; details decided by Claude, see docs/claude-decisions.md). Plan: "Stencil-App für Xenia: Vorschlag" (Claude Doc, German).
- Context: Jan wants a second, simpler app for a friend who prepares tattoo stencils: only the Image studio, workflow "image in, edit, export". Jan's decisions: same repository (shared code, no drift), two DMGs from the release workflow, one shared version number; generative edits (GPT Image, own key) and the browser mode stay; no project or Seafile folder, but a history of the edits; name **Stencil Studio**; the images live in the app's own folder by default and the folder can be changed; export as PNG with a mirror option and, if possible, sharing (AirDrop) from the desktop app; English UI; "Create new" and reference images stay; its own OpenAI key.

## Decision

**One code base, two flavours chosen at start-up.** Nothing is copied; the planner is unchanged when started as before.

### Page

- A second Vite entry `stencil.html` (marked `<html data-app="stencil">`) loads `src/stencil/main.tsx` → `StencilApp`: a top bar with **Studio** and **Settings**, the shared `ImageEditPage`, and a Settings tab with **Library**, **Image generation** and **Appearance**. No Home, Layout, Compare, Assets tab, people, projects or sample.
- `src/appFlavour.ts` tells shared components which app they are in (`appFlavour()`, `appWords()`: "the planner" / "Stencil Studio", "project folder" / "library"). The studio hides the **Background** mode (tiles for the body's background layers) in Stencil Studio; everything else (Edit, Create new, Upload, built-in tools, GPT Image with the stencil preset) is the planner's.
- `npm run build` builds both pages into `dist/`; each server serves its own page at `/`.

### Server

- `createContext({ flavour: "stencil" })` builds a `ProjectStore` without `TATTOO_DATA_DIR`, sample or legacy `config/`, and a `Library` (`server/library.ts`). With a library, `createApi` leaves out `/api/data-files`, `/api/exports`, `/api/layouts` and `/api/projections`, allows only `GET /api/project` (status) and `GET /api/project/browse` (the in-browser folder picker), and adds `/api/library` (`GET`, `POST /use { path }`, `POST /reset`).
- **The library is a project folder the app makes itself:** `project.yaml` (name "Stencil Studio library") and an empty `manifest.yaml`; `uploads/`, `edits/` and `generated/` appear when first used. Every existing mechanism (scan, manifest lock, provenance with `derived_from` and the instruction in the notes, sessions) works unchanged, which is most of the history Jan asked for.
- **Where:** the app's settings folder `stencilHome()`: macOS `~/Library/Application Support/Stencil Studio` (the desktop app's Electron `userData`), Windows `%APPDATA%\Stencil Studio`, otherwise `$XDG_CONFIG_HOME/stencil-studio` or `~/.config/stencil-studio`; `TATTOO_STENCIL_HOME` overrides it (tests, CI). It holds `config.json` (the open library, as the planner's user config) and the default library `Library/`. `npm run dev:stencil` and the installed app therefore share library and settings; the planner's `~/.config/tattoo-planner/` is never read.
- **First start:** the first API request creates and opens the default library. A library that was opened before and has gone missing (an unplugged drive) is not replaced silently: the page says so and offers the default library or another folder.
- **Another folder:** an empty or new folder becomes a new library; a folder that is already a library (or any planner project) opens; a folder with other files is refused. Nothing is moved; the old library stays where it was.
- **Key:** outside the desktop app a key saved in Settings goes next to Stencil Studio's `config.json`; `TATTOO_OPENAI_API_KEY` from a checkout's `.env` still applies to `npm run dev:stencil`. The desktop app keeps its own key in the Keychain ("Stencil Studio Safe Storage").

### Desktop

- `desktop/app.ts` holds the whole main process as `runDesktopApp(app)`; `desktop/main.ts` (package.json `main`) passes `PLANNER_APP`, `desktop/stencil.ts` passes `STENCIL_APP` (name, which is also the `userData` folder, server flavour and page). Window security, CSP, fuses and IPC are the same for both.
- `desktop/electron-builder.stencil.config.mjs` extends the planner's configuration: app id `dev.tattooplanner.stencil`, product name "Stencil Studio", `extraMetadata.main` → `dist-desktop/desktop/stencil.js`, DMGs `Stencil-Studio-<version>-<arch>.dmg` in `release/stencil/`, no sample project. Both apps pack the same files.
- Icon drawn at build time like the planner's (`scripts/desktop-icon.mjs --stencil`): a sheet of paper with a heart traced in stencil purple; no image is committed.

### Export and Share

- An **Export** menu in the studio's top bar, in both apps, for the image on view. It is the bar's primary button, last in the bar, and ⌘E / Ctrl+E opens it (Jan, 2026-12-12: export is how a stencil job ends, and a ghost button was too easy to miss); in a session "Save & close" is a plain button beside it. It exports: the result shown large, else the version on view in a session, else the picked image. Always a PNG (decoded and re-encoded in the page, so a JPEG upload exports as PNG), optionally **mirrored left to right** for stencil printers (`flipHorizontal`, remembered in the browser). The image in the library is never changed.
- **Desktop app:** **Save as PNG…** opens a native Save dialog (default folder Downloads); **Share…** (macOS) opens the system share menu (AirDrop, Messages, Mail, …) through Electron's `ShareMenu`, for a copy written to `<temp>/<app name> share/` (emptied on the next share and on quit). The main process accepts only a plain `.png` file name and bytes that start with the PNG signature, at most 200 MB (`desktop/exportFiles.ts`).
- **Browser:** **Download PNG**, and **Share…** where the browser can share files (Web Share API).

### History: sessions that survive a restart

- Stencil Studio's editing sessions (ADR 0010) are kept in the library's dot folder `.sessions/`: `state.json` (sessions and jobs, file names relative to `work/`) and `work/<folder>/` for each job's input, references and result, instead of `os.tmpdir()` (`server/editsStore.ts`). Every changing request and every finished GPT Image run writes the state; the first request after a start restores it.
- On restore, a job that was still running becomes failed ("Stopped when the app closed"), a session keeps its versions up to the first missing one, jobs of closed sessions are dropped and working folders nothing refers to are removed. Names in `state.json` that are not plain file names are ignored.
- **Close** discards the unsaved results as before and now also removes the working folders of saved versions; **Save & close** keeps the result in the library with its provenance, as before. The status bar says "Unsaved versions are kept until you close the session".
- The planner keeps its sessions in memory (unchanged), because its project folder is often synced (Seafile) and the working copies would be synced too. `editsHandler(…, persist)` switches it on.

### Scripts

`npm run dev:stencil` (port 4330), `serve:stencil` (4332), `desktop:stencil`, `dist:mac:stencil`, `dist:dir:stencil`.

## Alternatives

- **A second repository:** the studio would drift apart from the planner's (Jan's reason for one repository).
- **npm workspaces / a `packages/` split:** a large move of files for two entry points; the shared code already lives in framework-free modules.
- **A build-time define instead of a second HTML entry:** two different `dist/` folders and a second Vite build; the HTML marker keeps one build and lets each server choose.
- **The library as a hidden option of the planner's project screen:** Stencil Studio's users should never see projects, persons or bodies.
- **Moving the images to a newly chosen folder:** copying across volumes with a half-finished state on failure; choosing another folder plus "copy the folder in the Finder first" is simpler and loses nothing.

## Consequences

- One version number for both apps (`package.json`), one tag `v<version>`.
- The Stencil Studio page loads the shared studio chunk, which also holds the planner's 3D code (about 1.4 MB, loaded from disk); splitting it is possible later and not needed for a local app.
- The planner's server still serves `stencil.html` from `dist/`; that page then works on the planner's current project, which is harmless.
