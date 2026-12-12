// Export and Share of the image on view (docs/adr/0031-stencil-studio.md): a PNG, mirrored on request.
// The desktop app saves through a native dialog and shares through the macOS share menu (AirDrop,
// Messages, …); a browser downloads the file and shares through the Web Share API where it can.
import { useEffect, useState } from "react";
import { desktopBridge } from "../desktop/bridge.ts";
import { flipHorizontal } from "../render/builtinOps.ts";
import { ExportIcon } from "../ui/icons.tsx";
import { Popover } from "../ui/Popover.tsx";
import { exportFileName } from "./exportImage.ts";
import { encodePng, loadPixels } from "./pixelsDom.ts";

const MIRROR_KEY = "tattoo-planner:export-mirror";

function storedMirror(): boolean {
  try {
    return window.localStorage.getItem(MIRROR_KEY) === "1";
  } catch {
    return false;
  }
}

async function pngFile(src: string, base: string, mirrored: boolean): Promise<File> {
  const { pixels } = await loadPixels(src);
  const blob = await encodePng(mirrored ? flipHorizontal(pixels) : pixels);
  return new File([blob], exportFileName(base, mirrored), { type: "image/png" });
}

function download(file: File) {
  const url = URL.createObjectURL(file);
  const a = document.createElement("a");
  a.href = url;
  a.download = file.name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** The browser can share a PNG file (Safari, Chrome on macOS and Windows, …). */
function webShareFiles(): boolean {
  try {
    const probe = new File([new Uint8Array(1)], "x.png", { type: "image/png" });
    return typeof navigator.canShare === "function" && navigator.canShare({ files: [probe] });
  } catch {
    return false;
  }
}

/** ⌘E on a Mac, Ctrl+E elsewhere: how the shortcut reads in the tooltip. */
const SHORTCUT = /Mac|iPhone|iPad/.test(globalThis.navigator?.platform ?? "") ? "⌘E" : "Ctrl+E";

/**
 * Exporting is where a stencil job ends, so the trigger is the bar's primary action, last in the bar,
 * and ⌘E / Ctrl+E opens it while `active` (the studio is the page on view).
 */
export function ExportMenu({
  src,
  name,
  active = true,
}: {
  src: string | null;
  name: string;
  active?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [mirror, setMirrorState] = useState(storedMirror);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ text: string; error?: boolean } | null>(null);
  const desktop = desktopBridge();
  const canShare = desktop ? !!desktop.canShare && !!desktop.shareImage : webShareFiles();

  useEffect(() => {
    if (!active || !src) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== "e" || !(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey) return;
      e.preventDefault();
      setNote(null);
      setOpen(true);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active, src]);

  const setMirror = (on: boolean) => {
    setMirrorState(on);
    try {
      window.localStorage.setItem(MIRROR_KEY, on ? "1" : "0");
    } catch {
      // remembered for this page only
    }
  };

  const run = async (fn: (file: File) => Promise<string | null>) => {
    if (!src) return;
    setBusy(true);
    setNote(null);
    try {
      const file = await pngFile(src, name, mirror);
      const done = await fn(file);
      if (done) setNote({ text: done });
    } catch (e) {
      // A cancelled Web Share is not an error.
      if (!(e instanceof DOMException && e.name === "AbortError"))
        setNote({ text: e instanceof Error ? e.message : String(e), error: true });
    } finally {
      setBusy(false);
    }
  };

  const save = () =>
    run(async (file) => {
      if (desktop?.saveImage) {
        const written = await desktop.saveImage({
          name: file.name,
          data: new Uint8Array(await file.arrayBuffer()),
        });
        return written ? `Saved ${written.split("/").pop() ?? file.name}` : null;
      }
      download(file);
      return `Downloaded ${file.name}`;
    });

  const share = () =>
    run(async (file) => {
      if (desktop?.shareImage) {
        await desktop.shareImage({ name: file.name, data: new Uint8Array(await file.arrayBuffer()) });
        return null;
      }
      await navigator.share({ files: [file], title: file.name });
      return null;
    });

  return (
    <span className="popover-anchor">
      <button
        type="button"
        className="primary export-button"
        disabled={!src}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-keyshortcuts="Meta+E Control+E"
        title={src ? `Save or share this image as a PNG (${SHORTCUT})` : "Nothing to export yet"}
        onClick={() => {
          setNote(null);
          setOpen((o) => !o);
        }}
      >
        <ExportIcon />
        Export
      </button>
      <Popover open={open} onClose={() => setOpen(false)} label="Export" align="end" className="export-menu">
        <label className="export-mirror">
          <input type="checkbox" checked={mirror} onChange={(e) => setMirror(e.target.checked)} />
          Mirror left to right
        </label>
        <p className="small faint export-hint">
          For printers that need a mirrored stencil. Exports are always PNG; the image in the library stays as
          it is.
        </p>
        <div className="export-actions">
          <button
            type="button"
            className="primary"
            disabled={busy}
            onClick={() => void save()}
            data-autofocus
          >
            {desktop ? "Save as PNG…" : "Download PNG"}
          </button>
          {canShare && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void share()}
              title="AirDrop, Messages, Mail and the other ways this computer can share"
            >
              Share…
            </button>
          )}
        </div>
        {note && (
          <p className={`small export-note${note.error ? " error-text" : " ok-text"}`} role="status">
            {note.text}
          </p>
        )}
      </Popover>
    </span>
  );
}
