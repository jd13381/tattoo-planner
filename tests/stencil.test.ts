// Stencil Studio (docs/adr/0031-stencil-studio.md): its settings folder, the library it creates by
// itself, the reduced API and its own page at `/`.
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { checkExportImage, writeShareFile } from "../desktop/exportFiles.ts";
import { createContext } from "../server/context.ts";
import { ensureLibraryAt, stencilHome } from "../server/library.ts";
import { inspectFolder } from "../server/project/folder.ts";
import { startServer, STENCIL_PAGE } from "../server/standalone.ts";
import { appWords } from "../src/appFlavour.ts";
import { exportFileName, safeExportName } from "../src/edits/exportImage.ts";
import { parseStencilRoute, stencilRouteHash } from "../src/stencil/routes.ts";

describe("stencilHome", () => {
  it("is the app's own folder per platform, or TATTOO_STENCIL_HOME", () => {
    expect(stencilHome({}, "/Users/x", "darwin")).toBe("/Users/x/Library/Application Support/Stencil Studio");
    expect(stencilHome({}, "/home/x", "linux")).toBe("/home/x/.config/stencil-studio");
    expect(stencilHome({ XDG_CONFIG_HOME: "/cfg" }, "/home/x", "linux")).toBe("/cfg/stencil-studio");
    expect(stencilHome({ TATTOO_STENCIL_HOME: "~/s" }, "/home/x", "darwin")).toBe("/home/x/s");
  });
});

describe("ensureLibraryAt", () => {
  let dir: string;
  beforeAll(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "stencil-lib-"));
  });
  afterAll(() => rm(dir, { recursive: true, force: true }));

  it("makes a new or empty folder a library with only project.yaml and manifest.yaml", async () => {
    const lib = path.join(dir, "new", "Library");
    await ensureLibraryAt(lib);
    expect(await inspectFolder(lib)).toBe("project");
    expect(await readFile(path.join(lib, "project.yaml"), "utf8")).toContain("Stencil Studio library");
    // Calling it again leaves the library as it is.
    await writeFile(path.join(lib, "keep.txt"), "x");
    await ensureLibraryAt(lib);
    expect(await readFile(path.join(lib, "keep.txt"), "utf8")).toBe("x");
  });

  it("refuses a folder with other files", async () => {
    const other = path.join(dir, "other");
    await mkdir(other);
    await writeFile(path.join(other, "notes.txt"), "mine");
    await expect(ensureLibraryAt(other)).rejects.toThrow(/other files/);
  });
});

describe("Stencil Studio server", () => {
  let dir: string;
  let dist: string;
  let server: { url: string; close: () => Promise<void> };
  const get = (p: string) => fetch(new URL(p, server.url));
  const post = (p: string, body: unknown = {}) =>
    fetch(new URL(p, server.url), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });

  beforeAll(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "stencil-serve-"));
    dist = path.join(dir, "dist");
    await mkdir(dist, { recursive: true });
    await writeFile(path.join(dist, "index.html"), "<title>planner</title>");
    await writeFile(path.join(dist, STENCIL_PAGE), "<title>stencil</title>");
    server = await startServer({
      dist,
      port: 0,
      index: STENCIL_PAGE,
      context: createContext({
        flavour: "stencil",
        // TATTOO_DATA_DIR is the planner's; Stencil Studio never opens it.
        env: { TATTOO_STENCIL_HOME: path.join(dir, "app"), TATTOO_DATA_DIR: path.join(dir, "planner-data") },
        root: dir,
        home: dir,
      }),
    });
  });
  afterAll(async () => {
    await server.close();
    await rm(dir, { recursive: true, force: true });
  });

  it("serves its own page at / and /index.html", async () => {
    expect(await (await get("/")).text()).toContain("stencil");
    expect(await (await get("/index.html")).text()).toContain("stencil");
  });

  it("creates the default library on the first request and opens it", async () => {
    const status = await (await get("/api/library")).json();
    const lib = path.join(dir, "app", "Library");
    expect(status).toEqual({ path: lib, defaultPath: lib, isDefault: true, problem: null });
    const project = await (await get("/api/project")).json();
    expect(project).toMatchObject({ status: "project", path: lib, sampleAvailable: false, locked: false });
    const assets = await get("/api/assets");
    expect(assets.status).toBe(200);
  });

  it("leaves out the planner's areas and project changes", async () => {
    expect((await get("/api/layouts")).status).toBe(404);
    expect((await get("/api/projections")).status).toBe(404);
    expect((await get("/api/exports")).status).toBe(404);
    expect((await post("/api/project/close")).status).toBe(404);
    expect((await post("/api/project/open-sample")).status).toBe(404);
    expect((await get("/api/project/measurements")).status).toBe(404);
  });

  it("moves to another folder and back to the default", async () => {
    const other = path.join(dir, "elsewhere");
    const moved = await (await post("/api/library/use", { path: other })).json();
    expect(moved).toMatchObject({ path: other, isDefault: false });
    expect(await inspectFolder(other)).toBe("project");
    const busy = path.join(dir, "busy");
    await mkdir(busy);
    await writeFile(path.join(busy, "x.txt"), "x");
    const refused = await post("/api/library/use", { path: busy });
    expect(refused.status).toBe(400);
    const back = await (await post("/api/library/reset")).json();
    expect(back).toMatchObject({ path: path.join(dir, "app", "Library"), isDefault: true });
  });

  it("refuses cross-site changes", async () => {
    const r = await fetch(new URL("/api/library/reset", server.url), {
      method: "POST",
      headers: { "Sec-Fetch-Site": "cross-site" },
    });
    expect(r.status).toBe(403);
  });

  it("reports a remembered library that has gone missing instead of replacing it", async () => {
    const gone = path.join(dir, "gone");
    await post("/api/library/use", { path: gone });
    await rm(gone, { recursive: true, force: true });
    const status = await (await get("/api/library")).json();
    expect(status.path).toBeNull();
    expect(status.problem).toContain(gone);
    await post("/api/library/reset");
  });
});

describe("Stencil Studio routes and words", () => {
  it("opens the studio for unknown hashes and keeps Settings sections", () => {
    expect(parseStencilRoute("")).toEqual({ tab: "studio" });
    expect(parseStencilRoute("#layout")).toEqual({ tab: "studio" });
    expect(parseStencilRoute("#settings/appearance")).toEqual({ tab: "settings", section: "appearance" });
    expect(parseStencilRoute("#settings/body")).toEqual({ tab: "settings", section: "library" });
    expect(stencilRouteHash({ tab: "settings", section: "image-generation" })).toBe(
      "settings/image-generation",
    );
  });

  it("names the app and its folder", () => {
    expect(appWords("stencil")).toMatchObject({ name: "Stencil Studio", folder: "library" });
    expect(appWords("planner")).toMatchObject({ app: "the planner", folder: "project folder" });
  });
});

describe("export", () => {
  it("makes safe PNG file names", () => {
    expect(exportFileName("rose-edit-2", false)).toBe("rose-edit-2.png");
    expect(exportFileName("rose.jpg", true)).toBe("rose-mirrored.png");
    expect(exportFileName("../a/b:c", false)).toBe("a-b-c.png");
    expect(exportFileName("  ", false)).toBe("image.png");
    expect(safeExportName("rose version 2.png")).toBe("rose version 2.png");
    expect(safeExportName("../x.png")).toBeNull();
    expect(safeExportName("x.jpg")).toBeNull();
  });

  it("accepts only a plain name and real PNG bytes in the desktop app", async () => {
    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]);
    expect(checkExportImage({ name: "a.png", data: pngBytes }).name).toBe("a.png");
    expect(() => checkExportImage({ name: "a/b.png", data: pngBytes })).toThrow(/file name/);
    expect(() => checkExportImage({ name: "a.png", data: new Uint8Array(20) })).toThrow(/PNG/);
    expect(() => checkExportImage({ name: "a.png", data: "x" })).toThrow(/data/);
    const dir = await mkdtemp(path.join(os.tmpdir(), "stencil-share-"));
    try {
      const root = path.join(dir, "share");
      await writeShareFile(root, { name: "old.png", data: pngBytes });
      const file = await writeShareFile(root, { name: "new.png", data: pngBytes });
      expect(file).toBe(path.join(root, "new.png"));
      expect(await readdir(root)).toEqual(["new.png"]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
