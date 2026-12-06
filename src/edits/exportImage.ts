// Export and share of the image on view (docs/adr/0031-stencil-studio.md): always a PNG, optionally
// mirrored for stencil printers. Pure parts here; src/edits/ExportMenu.tsx does the browser and
// desktop glue, desktop/app.ts writes the file or opens the macOS share menu.

/** The largest PNG the desktop app accepts from the page (a 16k × 16k RGBA image fits). */
export const MAX_EXPORT_BYTES = 200 * 1024 * 1024;

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

export function isPng(bytes: Uint8Array): boolean {
  return bytes.length > PNG_SIGNATURE.length && PNG_SIGNATURE.every((b, i) => bytes[i] === b);
}

/**
 * A file name for the export: the image's id (or any text) made safe for every file system, without
 * an extension it may have had, then `-mirrored` when mirrored, then `.png`.
 */
export function exportFileName(base: string, mirrored: boolean): string {
  const stem =
    base
      .replace(/\.(png|jpe?g|webp|gif|avif)$/i, "")
      .normalize("NFC")
      // Path separators, control characters and the characters Windows and macOS refuse.
      // eslint-disable-next-line no-control-regex
      .replace(/[\u0000-\u001f\u007f/\\:*?"<>|]+/g, "-")
      .replace(/^[.\s-]+|[.\s-]+$/g, "")
      .slice(0, 120) || "image";
  return `${stem}${mirrored ? "-mirrored" : ""}.png`;
}

/** The checked name the desktop app writes to: a plain file name ending in .png, nothing else. */
export function safeExportName(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const name = raw.trim();
  if (!/\.png$/i.test(name) || name.length > 200) return null;
  if (name !== exportFileName(name, false)) return null;
  return name;
}
