// Catalogue images that Jan drops into the data folder (ADR 0003): every image in the project that no
// manifest entry references yet becomes a new entry with an id derived from its path.
import { PERSON_ID, PERSONS_FOLDER } from "../project/persons.ts";
import type { Asset } from "./manifest.ts";

/** Top-level folders whose images get a kind of their own; images anywhere else are references. */
export const SCAN_FOLDERS: Readonly<Record<string, string>> = {
  // A project's folders (docs/adr/0012-project-folder.md, docs/adr/0020-asset-structure.md) …
  images: "reference",
  photos: "arm-photo",
  // Tileable backgrounds for background layers (docs/adr/0019); the Image studio keeps its own here too.
  backgrounds: "background",
  // Dropped into the Image studio's upload area.
  uploads: "reference",
  // Folders the planner fills itself; a file copied there by hand is catalogued too (Jan, 2026-12-02).
  ideas: "idea",
  generated: "idea",
  edits: "reference",
  // … and those of the older data folder, which stay valid.
  cards: "card-art",
  refs: "reference",
  existing: "existing",
  "arm-photos": "arm-photo",
};

/** Top-level folders that hold the planner's output, not images to plan with: never catalogued. */
export const SKIPPED_FOLDERS = ["exports"];

/**
 * The kind a scanned file gets, by its path; null when the scan leaves it alone. Every image in the
 * project is catalogued (Jan, 2026-12-02: "all images from all folders") except inside dot folders
 * (.trash, .trash-pending) and the planner's exports/. Rules: photos/existing/ → existing; a person's
 * folder persons/<id>/ (docs/adr/0017-persons.md): existing/ and photos/existing/ → existing, anything
 * else → arm-photo; otherwise the top-level folder's kind (SCAN_FOLDERS), else reference, also for
 * images loose in the project root.
 */
export function scanKind(file: string): string | null {
  const parts = file.split("/");
  if (parts.some((p) => p === "" || p.startsWith("."))) return null;
  if (parts.length > 1 && SKIPPED_FOLDERS.includes(parts[0]!)) return null;
  if (parts[0] === PERSONS_FOLDER && parts.length >= 3 && PERSON_ID.test(parts[1]!)) {
    const rest = parts.slice(2);
    if (rest.length > 1 && SKIPPED_FOLDERS.includes(rest[0]!)) return null;
    const existing = rest[0] === "existing" || (rest[0] === "photos" && rest[1] === "existing");
    return existing && rest.length > 1 ? "existing" : "arm-photo";
  }
  if (parts.length === 1) return "reference";
  if (parts[0] === "photos" && parts.length > 2 && parts[1] === "existing") return "existing";
  return SCAN_FOLDERS[parts[0]!] ?? "reference";
}

/** Formats the browser can show; other image files are reported but not catalogued. */
export const IMAGE_EXTENSIONS = ["png", "jpg", "jpeg", "webp", "gif", "avif"];
export const UNSUPPORTED_IMAGE_EXTENSIONS = ["heic", "heif", "tif", "tiff", "bmp", "psd"];

function extension(file: string): string {
  const name = file.split("/").pop() ?? "";
  return name.includes(".") ? (name.split(".").pop() ?? "").toLowerCase() : "";
}

/** Lowercase, digits and dashes only, as asset ids and tags need. */
export function slug(s: string): string {
  return s
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/** Id for a scanned file: its path without extension, e.g. cards/Rhonas.jpg → cards-rhonas. */
export function assetIdFromPath(file: string): string {
  const withoutExt = file.replace(/\.[^./]+$/, "");
  return slug(withoutExt) || "asset";
}

export type ScanResult = {
  candidates: Asset[];
  unsupported: string[];
};

/** Manifest candidates for the given data-folder paths (forward slashes, relative to the folder). */
export function scanCandidates(files: string[]): ScanResult {
  const candidates: Asset[] = [];
  const unsupported: string[] = [];
  for (const file of [...files].sort()) {
    const kind = scanKind(file);
    const ext = extension(file);
    if (!kind) continue;
    if (IMAGE_EXTENSIONS.includes(ext)) candidates.push({ id: assetIdFromPath(file), file, kind, tags: [] });
    else if (UNSUPPORTED_IMAGE_EXTENSIONS.includes(ext)) unsupported.push(file);
  }
  return { candidates, unsupported };
}
