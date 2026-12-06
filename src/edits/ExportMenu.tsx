// Export and Share of the image on view (docs/adr/0031-stencil-studio.md): a PNG, mirrored on request.
// The desktop app saves through a native dialog and shares through the macOS share menu (AirDrop,
// Messages, …); a browser downloads the file and shares through the Web Share API where it can.
import { useState } from "react";
import { desktopBridge } from "../desktop/bridge.ts";
import { flipHorizontal } from "../render/builtinOps.ts";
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

export function ExportMenu({ src, name }: { src: string | null; name: string }) {
  const [open, setOpen] = useState(false);
  const [mirror, setMirrorState] = useState(storedMirror);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ text: string; error?: boolean } | null>(null);
  const desktop = desktopBridge();
  const canShare = desktop ? !!desktop.canShare && !!desktop.shareImage : webShareFiles();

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
        className="ghost"
        disabled={!src}
        aria-haspopup="dialog"
        aria-expanded={open}
        title={src ? "Save or share this image as a PNG" : "Nothing to export yet"}
        onClick={() => {
          setNote(null);
          setOpen((o) => !o);
        }}
      >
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
