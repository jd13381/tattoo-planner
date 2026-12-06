// Stencil Studio's library (docs/adr/0031-stencil-studio.md): the app has no project screen. Its images
// live in one project folder that the app creates by itself, by default in its own settings folder
// (macOS: ~/Library/Application Support/Stencil Studio/Library). The user may move to another folder;
// the choice is the `project` of the app's config.json, so the planner's ProjectStore does the rest.
//
//   GET  /api/library        → LibraryStatus
//   POST /api/library/use    body { path } → LibraryStatus: open that library, or start one in an empty or new folder
//   POST /api/library/reset  → LibraryStatus: back to the default folder (created when missing)
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { MANIFEST_FILE } from "../src/assets/manifest.ts";
import { mergeManifest } from "../src/assets/manifestDoc.ts";
import { PROJECT_FILE } from "../src/project/schema.ts";
import { newProjectText } from "../src/project/yamlDoc.ts";
import type { LibraryStatus } from "../src/stencil/library.ts";
import { expandUser } from "./dataDir.ts";
import { HttpError, isCrossSite, readJson, send, sendError, subPath, type Handler } from "./http.ts";
import { inspectFolder } from "./project/folder.ts";
import type { ProjectStore } from "./project/store.ts";
import { readUserConfig } from "./project/userConfig.ts";

export const STENCIL_APP_NAME = "Stencil Studio";
export const LIBRARY_NAME = "Stencil Studio library";
/** Overrides the app's settings folder (tests, the end-to-end smoke run). */
export const STENCIL_HOME_VAR = "TATTOO_STENCIL_HOME";

/**
 * The app's settings folder; the desktop app's Electron userData is the same folder, so `npm run
 * dev:stencil` and the installed app share their library and settings.
 */
export function stencilHome(
  env: Record<string, string | undefined>,
  home: string,
  platform: NodeJS.Platform = process.platform,
): string {
  const set = env[STENCIL_HOME_VAR]?.trim();
  if (set) return path.resolve(expandUser(set, home));
  if (platform === "darwin") return path.join(home, "Library", "Application Support", STENCIL_APP_NAME);
  if (platform === "win32") {
    const appData = env.APPDATA?.trim();
    return path.join(
      appData && path.isAbsolute(appData) ? appData : path.join(home, "AppData", "Roaming"),
      STENCIL_APP_NAME,
    );
  }
  const xdg = env.XDG_CONFIG_HOME?.trim();
  return path.join(xdg && path.isAbsolute(xdg) ? xdg : path.join(home, ".config"), "stencil-studio");
}

/** The default library inside the settings folder. */
export function defaultLibraryDir(appHome: string): string {
  return path.join(appHome, "Library");
}

/**
 * Makes `dir` a library: project.yaml and an empty manifest, nothing else (uploads/, edits/ and
 * generated/ appear when first used). A project or library is left as it is; a folder with other
 * content is refused, so a library never mixes with unrelated files.
 */
export async function ensureLibraryAt(dir: string): Promise<void> {
  const state = await inspectFolder(dir);
  if (state === "project") return;
  if (state === "legacy" || state === "other")
    throw new HttpError(
      400,
      "This folder already holds other files. Choose an empty folder, or a folder that is already a library.",
    );
  if (state === "file") throw new HttpError(400, "This is a file, not a folder.");
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, MANIFEST_FILE), mergeManifest(null, []).text, { flag: "wx" });
  // The body is a required key of project.yaml; the library never shows a body.
  await writeFile(path.join(dir, PROJECT_FILE), newProjectText({ name: LIBRARY_NAME, body: "female" }), {
    flag: "wx",
  });
}

export type LibraryOptions = { store: ProjectStore; configFile: string; defaultDir: string; home: string };

export class Library {
  private readonly opts: LibraryOptions;
  private ready: Promise<void> | null = null;
  /** Why the first start could not create or open the default library (shown on the page). */
  private startError: string | null = null;

  constructor(opts: LibraryOptions) {
    this.opts = opts;
  }

  /**
   * Before every request: on the first start (nothing remembered yet) the default library is created
   * and opened. A remembered library that has gone missing is not replaced silently: the page says so
   * and offers the default or another folder.
   */
  prepare(): Promise<void> {
    this.ready ??= this.firstStart().then(
      () => {
        this.startError = null;
      },
      (e: unknown) => {
        // Tried again on the next request; the page shows why meanwhile.
        this.ready = null;
        this.startError = e instanceof Error ? e.message : String(e);
      },
    );
    return this.ready;
  }

  private async firstStart(): Promise<void> {
    const config = await readUserConfig(this.opts.configFile);
    if (config.project) return;
    await this.useFolder(this.opts.defaultDir);
  }

  private async useFolder(dir: string): Promise<void> {
    await ensureLibraryAt(dir);
    await this.opts.store.open(dir);
  }

  async status(): Promise<LibraryStatus> {
    const project = await this.opts.store.status();
    const dir = project.status === "project" ? project.path : null;
    return {
      path: dir,
      defaultPath: this.opts.defaultDir,
      isDefault: dir !== null && path.resolve(dir) === path.resolve(this.opts.defaultDir),
      problem:
        project.status === "project" ? null : (project.problem ?? this.startError ?? "No library is open."),
    };
  }

  async use(raw: unknown): Promise<LibraryStatus> {
    this.startError = null;
    if (typeof raw !== "string" || !raw.trim() || raw.includes("\0"))
      throw new HttpError(400, "path missing");
    const dir = expandUser(raw.trim(), this.opts.home);
    if (!path.isAbsolute(dir)) throw new HttpError(400, "the path must be absolute");
    await this.useFolder(path.resolve(dir));
    return this.status();
  }

  async reset(): Promise<LibraryStatus> {
    await this.useFolder(this.opts.defaultDir);
    return this.status();
  }

  handler(): Handler {
    return async (req, res, url) => {
      try {
        const sub = subPath(url).replace(/\/+$/, "") || "/";
        const method = req.method ?? "GET";
        if (method === "GET" && sub === "/") return send(res, 200, await this.status());
        if (isCrossSite(req.headers)) throw new HttpError(403, "cross-site request refused");
        if (method !== "POST") throw new HttpError(405, "method not allowed");
        if (sub === "/use") {
          const body = (await readJson(req, 10_000)) as { path?: unknown } | null;
          return send(res, 200, await this.use(body?.path));
        }
        if (sub === "/reset") return send(res, 200, await this.reset());
        throw new HttpError(404, "not found");
      } catch (e) {
        sendError(res, e, 500);
      }
    };
  }
}
