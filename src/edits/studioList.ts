// The Image studio's image list (Jan, 2026-12-02: "more ways to show or hide images; the long list on
// the left is hard to use"): section chips, a folder and a tag filter, search, hidden images on
// request, sort order, thumbnail size and collapsible section groups. Framework-free; the page keeps
// the view in localStorage as a per-viewer convenience.
import type { AssetInfo } from "../assets/types.ts";
import { STUDIO_FACET_LABELS, studioFacetOf, type StudioFacet } from "./edit.ts";

export type ThumbSize = "s" | "m" | "l";
export type StudioSort = "newest" | "oldest" | "name";

export type StudioView = {
  /** Free text over id, file, notes, source and tags; every word must match. */
  text: string;
  /** Sections shown; empty: all of them. */
  sections: StudioFacet[];
  /** Folder shown (folderOf); "": every folder. */
  folder: string;
  tag: string;
  /** Hidden images (Assets tab → Hide) are listed too, marked. */
  showHidden: boolean;
  /** "newest": the manifest's last entries (the latest saved or found) first. */
  sort: StudioSort;
  size: ThumbSize;
  /** Section groups folded away. */
  collapsed: StudioFacet[];
};

export const FACET_ORDER: readonly StudioFacet[] = ["reference", "generated", "edit", "background", "body"];
export const THUMB_SIZES: readonly ThumbSize[] = ["s", "m", "l"];
export const SORTS: readonly StudioSort[] = ["newest", "oldest", "name"];
export const SORT_LABELS: Record<StudioSort, string> = {
  newest: "Newest first",
  oldest: "Oldest first",
  name: "By name",
};
/** Smallest thumbnail width per size, in px. */
export const THUMB_MIN_PX: Record<ThumbSize, number> = { s: 64, m: 96, l: 150 };

export const DEFAULT_VIEW: StudioView = {
  text: "",
  sections: [],
  folder: "",
  tag: "",
  showHidden: false,
  sort: "newest",
  size: "m",
  collapsed: [],
};

/** Label for images directly in the project folder. */
export const ROOT_FOLDER_LABEL = "Project folder";

/** The folder an image is listed under: its top-level folder, persons/<id> for a person's files, "" in the root. */
export function folderOf(file: string): string {
  const parts = file.split("/");
  if (parts.length < 2) return "";
  if (parts[0] === "persons" && parts.length > 2) return `persons/${parts[1]}`;
  return parts[0]!;
}

/** The view without search and filters; order, size, hidden and folded groups stay. */
export function cleared(v: StudioView): StudioView {
  return { ...v, text: "", sections: [], folder: "", tag: "" };
}

/** Whether anything narrows the list (the "Clear" link shows then). */
export function isFiltered(v: StudioView): boolean {
  return v.text.trim() !== "" || v.sections.length > 0 || v.folder !== "" || v.tag !== "";
}

function matchesText(a: AssetInfo, words: readonly string[]): boolean {
  if (words.length === 0) return true;
  const hay = [a.id, a.file, a.notes ?? "", a.source ?? "", ...a.tags].join(" ").toLowerCase();
  return words.every((w) => hay.includes(w));
}

type Narrowing = Partial<Record<"sections" | "folder" | "tag", boolean>>;

/** The view's filters except those named in `skip` (for the counts next to each choice). */
function narrow(
  assets: readonly AssetInfo[],
  v: StudioView,
  keep: ReadonlySet<string>,
  skip: Narrowing = {},
): AssetInfo[] {
  const words = v.text.toLowerCase().split(/\s+/).filter(Boolean);
  return assets.filter(
    (a) =>
      (v.showHidden || !a.hidden || keep.has(a.id)) &&
      (skip.sections || v.sections.length === 0 || v.sections.includes(studioFacetOf(a))) &&
      (skip.folder || !v.folder || folderOf(a.file) === v.folder) &&
      (skip.tag || !v.tag || a.tags.includes(v.tag)) &&
      matchesText(a, words),
  );
}

function sorted(assets: AssetInfo[], sort: StudioSort): AssetInfo[] {
  if (sort === "oldest") return assets;
  if (sort === "newest") return assets.reverse();
  return assets.sort((a, b) => a.id.localeCompare(b.id));
}

/**
 * The images the list shows, in the view's order. `assets` comes in manifest order; `keep` are ids
 * listed even when hidden (the image being edited, one sent here on purpose).
 */
export function browse(
  assets: readonly AssetInfo[],
  v: StudioView,
  keep: Iterable<string> = [],
): AssetInfo[] {
  return sorted(narrow(assets, v, new Set(keep)), v.sort);
}

export type Choice = { value: string; label: string; count: number };

/** Section chips: each section with images under the other filters, in a fixed order. */
export function sectionChoices(
  assets: readonly AssetInfo[],
  v: StudioView,
  keep: Iterable<string> = [],
): Choice[] {
  const counts = new Map<StudioFacet, number>();
  for (const a of narrow(assets, v, new Set(keep), { sections: true }))
    counts.set(studioFacetOf(a), (counts.get(studioFacetOf(a)) ?? 0) + 1);
  // A picked section stays as a chip even at 0, so it can be switched off again.
  return FACET_ORDER.filter((f) => counts.has(f) || v.sections.includes(f)).map((f) => ({
    value: f,
    label: STUDIO_FACET_LABELS[f],
    count: counts.get(f) ?? 0,
  }));
}

function counted(values: readonly string[], label: (v: string) => string, picked: string): Choice[] {
  const counts = new Map<string, number>();
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
  if (picked && !counts.has(picked)) counts.set(picked, 0);
  return [...counts]
    .map(([value, count]) => ({ value, label: label(value), count }))
    .sort((a, b) => a.label.localeCompare(b.label));
}

/** Folders with images under the other filters, by name; the picked one always. */
export function folderChoices(
  assets: readonly AssetInfo[],
  v: StudioView,
  keep: Iterable<string> = [],
): Choice[] {
  const list = narrow(assets, v, new Set(keep), { folder: true });
  return counted(
    list.map((a) => folderOf(a.file)),
    (f) => f || ROOT_FOLDER_LABEL,
    v.folder,
  );
}

/** Tags with images under the other filters, by name; the picked one always. */
export function tagChoices(
  assets: readonly AssetInfo[],
  v: StudioView,
  keep: Iterable<string> = [],
): Choice[] {
  const list = narrow(assets, v, new Set(keep), { tag: true });
  return counted(
    list.flatMap((a) => a.tags),
    (t) => t,
    v.tag,
  );
}

export type Group = { facet: StudioFacet; label: string; assets: AssetInfo[] };

/** The shown images by section, in FACET_ORDER, keeping each section's order; empty ones left out. */
export function groupBySection(assets: readonly AssetInfo[]): Group[] {
  const by = new Map<StudioFacet, AssetInfo[]>();
  for (const a of assets) {
    const f = studioFacetOf(a);
    by.set(f, [...(by.get(f) ?? []), a]);
  }
  return FACET_ORDER.filter((f) => by.has(f)).map((f) => ({
    facet: f,
    label: STUDIO_FACET_LABELS[f],
    assets: by.get(f)!,
  }));
}

/** Adds or removes one value. */
export function toggle<T>(list: readonly T[], value: T): T[] {
  return list.includes(value) ? list.filter((x) => x !== value) : [...list, value];
}

/** A stored view, read leniently: unknown or broken values fall back to the default. */
export function parseView(raw: unknown): StudioView {
  if (typeof raw !== "object" || raw === null) return DEFAULT_VIEW;
  const r = raw as Record<string, unknown>;
  const facets = (x: unknown): StudioFacet[] =>
    Array.isArray(x) ? FACET_ORDER.filter((f) => x.includes(f)) : [];
  return {
    // The search and the folder and tag filters start empty: an old filter would only hide images.
    text: "",
    sections: facets(r.sections),
    folder: "",
    tag: "",
    showHidden: r.showHidden === true,
    sort: SORTS.includes(r.sort as StudioSort) ? (r.sort as StudioSort) : DEFAULT_VIEW.sort,
    size: THUMB_SIZES.includes(r.size as ThumbSize) ? (r.size as ThumbSize) : DEFAULT_VIEW.size,
    collapsed: facets(r.collapsed),
  };
}
