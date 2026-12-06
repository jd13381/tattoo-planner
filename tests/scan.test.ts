import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { scanDataFolder } from "../server/scanFolder.ts";
import { assetSchema } from "../src/assets/manifest.ts";
import { assetIdFromPath, scanCandidates, scanKind } from "../src/assets/scan.ts";

describe("assets:scan", () => {
  it("derives ids from paths", () => {
    expect(assetIdFromPath("cards/Rhonas the Indomitable.jpg")).toBe("cards-rhonas-the-indomitable");
    expect(assetIdFromPath("arm-photos/anubis1_nr.JPG")).toBe("arm-photos-anubis1-nr");
    expect(assetIdFromPath("refs/__.png")).toBe("refs");
  });

  it("catalogues every image in the project, outside exports/ and dot folders", () => {
    const { candidates, unsupported } = scanCandidates([
      "refs/pin/medusa.webp",
      "cards/rhonas.jpg",
      "cards/rhonas.txt",
      "existing/anubis.HEIC",
      "arm-photos/front.JPG",
      "ideas/page-01-img-01.png",
      "ideas.pdf",
      "loose.png",
      "exports/handout.png",
      "exports/v1/arm.png",
      "edits/medusa-edit-1.png",
      "generated/wolf-1.png",
      "uploads/drop.jpeg",
      "new/pegasus.jpg",
      "new/deep/er/still/found.png",
      ".trash/x.png",
    ]);
    expect(candidates.map((c) => [c.file, c.kind])).toEqual([
      ["arm-photos/front.JPG", "arm-photo"],
      ["cards/rhonas.jpg", "card-art"],
      ["edits/medusa-edit-1.png", "reference"],
      ["generated/wolf-1.png", "idea"],
      ["ideas/page-01-img-01.png", "idea"],
      ["loose.png", "reference"],
      ["new/deep/er/still/found.png", "reference"],
      ["new/pegasus.jpg", "reference"],
      ["refs/pin/medusa.webp", "reference"],
      ["uploads/drop.jpeg", "reference"],
    ]);
    expect(candidates[1]).toEqual({
      id: "cards-rhonas",
      file: "cards/rhonas.jpg",
      kind: "card-art",
      tags: [],
    });
    for (const c of candidates) expect(assetSchema.parse(c)).toEqual(c);
    expect(unsupported).toEqual(["existing/anubis.HEIC"]);
  });

  it("knows the sub-folders, persons and backgrounds, and skips dot folders and exports", () => {
    expect(scanKind("photos/measuring/front.jpg")).toBe("arm-photo");
    expect(scanKind("photos/existing/rose.jpg")).toBe("existing");
    expect(scanKind("photos/side.jpg")).toBe("arm-photo");
    expect(scanKind("persons/anna/photos/existing/a.jpg")).toBe("existing");
    expect(scanKind("persons/anna/photos/b.jpg")).toBe("arm-photo");
    expect(scanKind("persons/anna/notes/x.png")).toBe("arm-photo");
    expect(scanKind("persons/anna/loose.png")).toBe("arm-photo");
    expect(scanKind("persons/anna/exports/x.png")).toBeNull();
    expect(scanKind("persons/anna/existing/rose.jpg")).toBe("existing");
    expect(scanKind("persons/Bad_Id/photos/b.jpg")).toBe("reference");
    expect(scanKind("backgrounds/paper.png")).toBe("background");
    expect(scanKind("photos/.trash/x.png")).toBeNull();
    expect(scanKind(".trash-pending/abc/files/images/a.png")).toBeNull();
    expect(scanKind(".hidden.png")).toBeNull();
    expect(scanKind("exports/x.png")).toBeNull();
    expect(scanKind("exports.png")).toBe("reference");
    expect(scanKind("loose.png")).toBe("reference");
    const { candidates } = scanCandidates([
      "persons/anna/photos/a.jpg",
      "persons/anna/notes/b.png",
      ".trash/2026/images/old.png",
    ]);
    expect(candidates.map((c) => c.id)).toEqual(["persons-anna-notes-b", "persons-anna-photos-a"]);
  });
});

describe("scanDataFolder", () => {
  it("catalogues images in any folder, deeply, and never walks into exports/", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "tattoo-scan-"));
    try {
      const put = async (rel: string) => {
        await mkdir(path.dirname(path.join(dir, rel)), { recursive: true });
        await writeFile(path.join(dir, rel), "x");
      };
      await put("inspiration/a/b/c/d/e/f/g/deep.png");
      await put("uploads/drop.jpg");
      await put("exports/layout/arm.png");
      const r = await scanDataFolder(dir);
      expect(r.added.sort()).toEqual(["inspiration-a-b-c-d-e-f-g-deep", "uploads-drop"]);
      expect(r.truncated).toBe(false);
      const text = await readFile(path.join(dir, "manifest.yaml"), "utf8");
      expect(text).not.toContain("exports/");
      expect((await scanDataFolder(dir)).added).toEqual([]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
