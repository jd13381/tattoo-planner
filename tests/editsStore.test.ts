// Persistent editing sessions (server/editsStore.ts, docs/adr/0031-stencil-studio.md).
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { EditManager } from "../server/editsApi.ts";
import { readSnapshot, restore, workDir, type Snapshot } from "../server/editsStore.ts";
import type { EditJob } from "../src/edits/types.ts";

/** Header-only PNG, as in tests/edits.test.ts. */
function png(width: number, height: number): Buffer {
  const b = Buffer.alloc(8 + 25 + 12);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
  b.writeUInt32BE(13, 8);
  b.write("IHDR", 12, "latin1");
  b.writeUInt32BE(width, 16);
  b.writeUInt32BE(height, 20);
  b[24] = 8;
  b[25] = 6;
  b.write("IEND", 37, "latin1");
  return b;
}

const MANIFEST = `version: 1
assets:
  - id: rose
    file: uploads/rose.png
    kind: reference
`;

describe("persistent sessions", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "stencil-sessions-"));
    await mkdir(path.join(dir, "uploads"));
    await writeFile(path.join(dir, "uploads", "rose.png"), png(100, 50));
    await writeFile(path.join(dir, "manifest.yaml"), MANIFEST);
  });
  afterEach(() => rm(dir, { recursive: true, force: true }));

  it("keeps sessions, versions and results across a restart", async () => {
    const a = new EditManager(dir, {}, true);
    await a.load();
    const s = await a.startSession({ mode: "edit", assetId: "rose" });
    const v1 = await a.apply(s.id, png(100, 50), { step: "Line art", base: "0" });
    await a.apply(s.id, png(100, 50), { step: "Mirror", base: "1" });
    await a.persistSoon();
    await a.close();
    // Working folders live in the library's dot folder, not in os.tmpdir().
    expect(a.file(v1.id, "output").startsWith(workDir(dir))).toBe(true);

    const b = new EditManager(dir, {}, true);
    await b.load();
    const overview = await b.overview();
    expect(overview.persistent).toBe(true);
    expect(overview.sessions).toHaveLength(1);
    expect(overview.sessions[0]!.versions).toHaveLength(2);
    expect(overview.jobs.map((j) => j.instructions.at(-1))).toEqual(["Line art", "Mirror"]);
    expect(await readFile(b.file(v1.id, "output"))).toEqual(png(100, 50));
    // The restored session goes on: a new version and a save.
    await b.apply(s.id, png(100, 50), { step: "Invert", base: "2" });
    const kept = await b.save(s.id, {});
    expect(kept.state).toBe("kept");
    // Closing the session removes every working folder, saved ones too.
    await b.closeSession(s.id);
    await b.persistSoon();
    expect(await readdir(workDir(dir))).toEqual([]);
    const c = new EditManager(dir, {}, true);
    await c.load();
    expect((await c.overview()).sessions).toEqual([]);
  });

  it("removes working folders nothing refers to", async () => {
    await mkdir(path.join(workDir(dir), "tattoo-edit-stale"), { recursive: true });
    const m = new EditManager(dir, {}, true);
    await m.load();
    expect(await readdir(workDir(dir))).toEqual([]);
  });

  it("stays in memory without persistence", async () => {
    const m = new EditManager(dir, {});
    await m.load();
    const s = await m.startSession({ mode: "edit", assetId: "rose" });
    await m.apply(s.id, png(100, 50), { step: "Line art", base: "0" });
    expect((await m.overview()).persistent).toBe(false);
    expect(await readSnapshot(dir)).toBeNull();
    await m.close();
  });
});

describe("restore", () => {
  const job = (id: string, state: EditJob["state"], session = "s1"): Snapshot["jobs"][number] => ({
    info: {
      id,
      assetId: "rose",
      session,
      engine: "builtin",
      instructions: ["x"],
      tools: ["built-in"],
      state,
      startedAt: "2026-12-06T00:00:00Z",
      log: [],
    },
    asset: { id: "rose", file: "uploads/rose.png", kind: "reference", tags: [] },
    folder: `f-${id}`,
    input: "input.png",
    ...(state === "done" ? { output: "output.png" } : {}),
    refs: [],
  });

  it("fails running jobs, cuts versions at a missing job and drops jobs of closed sessions", () => {
    const state = restore({
      version: 1,
      sessions: [{ id: "s1", mode: "edit", assetId: "rose", versions: ["e1", "e2", "e3"], startedAt: "" }],
      jobs: [job("e1", "done"), job("e3", "done"), job("e4", "running"), job("e5", "done", "gone")],
      sources: { s1: { folder: "src", file: "input.png" }, gone: { folder: "x", file: "y.png" } },
    });
    expect(state.sessions[0]!.versions).toEqual(["e1"]);
    expect(state.jobs.map((j) => [j.info.id, j.info.state])).toEqual([
      ["e1", "done"],
      ["e3", "done"],
      ["e4", "failed"],
    ]);
    expect(Object.keys(state.sources)).toEqual(["s1"]);
  });

  it("ignores entries that would point outside the work folder", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "stencil-state-"));
    try {
      await mkdir(path.join(dir, ".sessions"));
      const bad = { ...job("e1", "done"), folder: "../../etc" };
      await writeFile(
        path.join(dir, ".sessions", "state.json"),
        JSON.stringify({ version: 1, sessions: [], jobs: [bad, job("e2", "done")], sources: {} }),
      );
      const s = await readSnapshot(dir);
      expect(s?.jobs.map((j) => j.info.id)).toEqual(["e2"]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
