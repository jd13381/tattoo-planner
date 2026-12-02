import { describe, expect, it } from "vitest";
import type { AssetInfo } from "../src/assets/types.ts";
import { buildGenerativePrompt } from "../src/edits/openai.ts";
import {
  browse,
  cleared,
  DEFAULT_VIEW,
  folderChoices,
  folderOf,
  groupBySection,
  isFiltered,
  parseView,
  sectionChoices,
  tagChoices,
  toggle,
  type StudioView,
} from "../src/edits/studioList.ts";
import { EDIT_PRESETS, STENCIL_INSTRUCTION } from "../src/edits/types.ts";

function asset(id: string, file: string, more: Partial<AssetInfo> = {}): AssetInfo {
  return {
    id,
    file,
    kind: "reference",
    tags: [],
    exists: true,
    effectiveCategory: "reference",
    effectivePerson: null,
    ...more,
  };
}

const ASSETS: AssetInfo[] = [
  asset("medusa", "images/medusa.png", { tags: ["snake"] }),
  asset("wolf", "uploads/wolf.jpg"),
  asset("medusa-edit-1", "edits/medusa-edit-1.png", { effectiveCategory: "edit", tags: ["snake"] }),
  asset("arm", "photos/arm.jpg", { effectiveCategory: "measuring", effectivePerson: "me", hidden: true }),
  asset("loose", "loose.png"),
  asset("anna-arm", "persons/anna/photos/a.jpg", { effectiveCategory: "existing", effectivePerson: "anna" }),
];
const view = (v: Partial<StudioView>): StudioView => ({ ...DEFAULT_VIEW, ...v });
const ids = (list: readonly AssetInfo[]) => list.map((a) => a.id);

describe("Image studio list", () => {
  it("names an image's folder", () => {
    expect(folderOf("images/a/b.png")).toBe("images");
    expect(folderOf("persons/anna/photos/a.jpg")).toBe("persons/anna");
    expect(folderOf("loose.png")).toBe("");
  });

  it("lists newest first by default, hidden ones only on request or when kept", () => {
    expect(ids(browse(ASSETS, DEFAULT_VIEW))).toEqual([
      "anna-arm",
      "loose",
      "medusa-edit-1",
      "wolf",
      "medusa",
    ]);
    expect(ids(browse(ASSETS, view({ sort: "oldest" })))).toEqual([
      "medusa",
      "wolf",
      "medusa-edit-1",
      "loose",
      "anna-arm",
    ]);
    expect(ids(browse(ASSETS, view({ sort: "name", showHidden: true })))).toEqual([
      "anna-arm",
      "arm",
      "loose",
      "medusa",
      "medusa-edit-1",
      "wolf",
    ]);
    expect(ids(browse(ASSETS, view({ sort: "oldest" }), ["arm"]))).toContain("arm");
    // The input stays in manifest order.
    expect(ASSETS[0]!.id).toBe("medusa");
  });

  it("filters by several sections, folder, tag and words", () => {
    expect(ids(browse(ASSETS, view({ sections: ["edit", "body"], sort: "oldest" })))).toEqual([
      "medusa-edit-1",
      "anna-arm",
    ]);
    expect(ids(browse(ASSETS, view({ folder: "uploads" })))).toEqual(["wolf"]);
    expect(ids(browse(ASSETS, view({ folder: "", text: "LOOSE" })))).toEqual(["loose"]);
    expect(ids(browse(ASSETS, view({ tag: "snake", text: "edits/", sort: "oldest" })))).toEqual([
      "medusa-edit-1",
    ]);
  });

  it("counts each choice under the other filters", () => {
    const v = view({ sections: ["reference"], tag: "snake" });
    expect(sectionChoices(ASSETS, v).map((c) => [c.value, c.count])).toEqual([
      ["reference", 1],
      ["edit", 1],
    ]);
    expect(folderChoices(ASSETS, view({ sections: ["reference"] })).map((c) => [c.label, c.count])).toEqual([
      ["images", 1],
      ["Project folder", 1],
      ["uploads", 1],
    ]);
    expect(tagChoices(ASSETS, view({ tag: "gone" })).map((c) => [c.value, c.count])).toEqual([
      ["gone", 0],
      ["snake", 2],
    ]);
  });

  it("groups by section in a fixed order and knows when it is filtered", () => {
    const groups = groupBySection(browse(ASSETS, view({ sort: "oldest" })));
    expect(groups.map((g) => [g.facet, ids(g.assets)])).toEqual([
      ["reference", ["medusa", "wolf", "loose"]],
      ["edit", ["medusa-edit-1"]],
      ["body", ["anna-arm"]],
    ]);
    expect(isFiltered(DEFAULT_VIEW)).toBe(false);
    expect(isFiltered(view({ text: " x " }))).toBe(true);
    expect(isFiltered(cleared(view({ folder: "images", size: "l" })))).toBe(false);
    expect(cleared(view({ size: "l" })).size).toBe("l");
    expect(toggle(["a"], "b")).toEqual(["a", "b"]);
    expect(toggle(["a", "b"], "a")).toEqual(["b"]);
  });

  it("reads a stored view leniently and never restores a filter that hides images", () => {
    expect(parseView(null)).toEqual(DEFAULT_VIEW);
    expect(
      parseView({
        text: "x",
        folder: "images",
        tag: "t",
        sections: ["edit", "nope"],
        showHidden: true,
        sort: "name",
        size: "xl",
        collapsed: ["body"],
      }),
    ).toEqual({ ...DEFAULT_VIEW, sections: ["edit"], showHidden: true, sort: "name", collapsed: ["body"] });
  });
});

describe("Tattoo stencil preset", () => {
  it("is offered and asks for black line work on opaque white", () => {
    expect(EDIT_PRESETS.find((p) => p.label === "Tattoo stencil")?.instruction).toBe(STENCIL_INSTRUCTION);
    const prompt = buildGenerativePrompt({
      instructions: [STENCIL_INSTRUCTION],
      asset: { id: "medusa", kind: "reference" },
    });
    expect(prompt).toContain("tattoo stencil");
    expect(prompt).toMatch(/pure white background/);
    expect(prompt).toMatch(/No shading/);
  });
});
