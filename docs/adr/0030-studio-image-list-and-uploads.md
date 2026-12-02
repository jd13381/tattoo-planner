# ADR 0030: Image studio image list, scan of every folder and uploads

- Status: accepted (2026-12-02, Jan's change requests for the Image studio; details decided by Claude, see docs/claude-decisions.md)
- Context: Jan: (1) still not every image from every folder shows up in the Image studio; (2) the long list on the left needs more ways to show and hide images; (3) an upload mode where an image can be dragged in or picked in the Finder, stored in a new folder `uploads/`; (4) a preset "make a tattoo stencil, add a white background".

## Decision

### Every folder is catalogued (supersedes the folder list of ADR 0003 and docs/claude-decisions.md "Reload runs the scan")

The studio lists manifest entries, and the scan only catalogued `images/`, `photos/`, `backgrounds/` and the older `cards/`, `refs/`, `existing/`, `arm-photos/`. Images anywhere else (a folder of Jan's own, `ideas/`, a file copied by hand into `edits/` or `generated/`, the project root) were reported as "outside" and never shown. The listing behind the scan also stopped at 2000 files (exports count) and 6 folder levels, in the file system's order.

- `scanKind` now gives every image a kind; it skips only dot folders (`.trash`, `.trash-pending`) and `exports/` (also `persons/<id>/exports/`). Unknown folders and the root give `reference`; `uploads/` is `reference`, `ideas/` and `generated/` `idea`. A person's folder keeps its rules (`existing/` → existing, anything else a body photo).
- The scan lists up to 50 000 files, 12 levels deep, sorted per folder, and does not walk into `exports/`. `ScanReport.outside` is gone.
- The Image studio scans quietly whenever its tab is opened (`rescan` in `useAssetListing`): a note only when it found something; failures (no project, the read-only sample) stay silent, the Reload button still reports them. Decoded images are kept by a quiet scan.

Entries are only ever added, as before; the studio's own "Save" writes its file and entry under the manifest lock, so a scan never catalogues a half-saved image twice.

### The image list (src/edits/studioList.ts, src/edits/StudioBrowser.tsx)

- Search over id, file path, notes, source and tags.
- Section chips; several can be on at once, "All" when none is. Counts follow the other filters.
- Folder filter (top-level folder, `persons/<id>` for a person's files, "Project folder" for the root) and tag filter.
- A **View** menu: order (newest first by default, i.e. the manifest's last entries first; oldest first; by name), thumbnail size S/M/L, **Show hidden images**, expand or collapse all section groups.
- The list is grouped by section with foldable headers unless exactly one section is picked.
- A **Hide** / **Show** button on each thumbnail runs the Assets tab's batch `hide` / `unhide`.
- Sections, order, size, hidden and folded groups are remembered in `localStorage` (`tattoo-planner:studio-view`); search, folder and tag start empty, so an old filter never hides a new image.

### Upload mode

A fourth mode **Upload** next to Edit, Create new and Background. The canvas becomes a drop area with **Choose images…** (the Finder), and files dropped onto the studio in any mode are uploaded too. Each file goes through `POST /api/assets/import` with `folder=uploads` (only that folder, only with category `reference`): written under a unique name, never over an existing file, catalogued without an explicit `category`. The first uploaded image opens in Edit mode and the list's filters are cleared so it is visible. Formats as for the Assets tab's drop (HEIC refused with a note). Nothing leaves the computer.

### Tattoo stencil preset

`STENCIL_INSTRUCTION` in `src/edits/types.ts`, first among the generative presets: solid black outlines and inner details that matter, even line weight, no shading, grey, colour or texture, an opaque pure white background, composition and proportions unchanged, no invented details. The general edit prompt keeps everything the instruction does not mention, so line work, shading and background are named explicitly.

## Consequences

- The first scan in Jan's project may add many entries (every image in folders that were skipped so far). They can be hidden in bulk in the Assets tab or with the studio's Hide button.
- Reverting the scan rule: restore `SCAN_FOLDERS` as the only source of kinds in `src/assets/scan.ts`.
