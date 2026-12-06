// Checks of an image the page asks the desktop app to save or share (docs/adr/0031-stencil-studio.md).
// Kept free of Electron, so tests/desktop.test.ts can run it.
import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { isPng, MAX_EXPORT_BYTES, safeExportName } from "../src/edits/exportImage.ts";

export type CheckedImage = { name: string; data: Uint8Array };

/** The page's `{ name, data }`: a plain .png file name and real PNG bytes, else an Error. */
export function checkExportImage(raw: unknown): CheckedImage {
  const obj = (typeof raw === "object" && raw !== null ? raw : {}) as { name?: unknown; data?: unknown };
  const name = safeExportName(obj.name);
  if (!name) throw new Error("not a plain .png file name");
  const data = obj.data;
  if (!(data instanceof Uint8Array)) throw new Error("no image data");
  if (data.byteLength > MAX_EXPORT_BYTES) throw new Error("the image is too large");
  if (!isPng(data)) throw new Error("not a PNG image");
  return { name, data };
}

/**
 * Writes an image to share into its own folder under `tempRoot` (the share menu needs a file), after
 * removing what an earlier share left there. Returns the file's path.
 */
export async function writeShareFile(tempRoot: string, image: CheckedImage): Promise<string> {
  await rm(tempRoot, { recursive: true, force: true });
  await mkdir(tempRoot, { recursive: true, mode: 0o700 });
  const file = path.join(tempRoot, image.name);
  await writeFile(file, image.data, { mode: 0o600 });
  return file;
}
