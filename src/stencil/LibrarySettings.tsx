// Where Stencil Studio keeps its images (server/library.ts): the folder, Show in Finder, another folder
// and back to the default. A changed library reloads the page, as switching projects does.
import { useState } from "react";
import { desktopBridge } from "../desktop/bridge.ts";
import { FolderGlyph, useFolderPicker } from "../project/FolderPicker.tsx";
import { shortPath } from "../project/startForm.ts";
import { PageFrame } from "../settings/PageFrame.tsx";
import { libraryStatus, openLibraryFolder, resetLibrary, type LibraryStatus } from "./library.ts";

function useLibraryActions() {
  const { pickFolder, dialog } = useFolderPicker();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (fn: () => Promise<LibraryStatus | null>) => {
    setBusy(true);
    setError(null);
    try {
      const next = await fn();
      // Another library: the image list, sessions and settings start over.
      if (next?.path) window.location.reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const chooseOther = () =>
    run(async () => {
      const path = await pickFolder({ title: "Choose a folder for the library", purpose: "create" });
      return path ? openLibraryFolder(path) : null;
    });
  const backToDefault = () => run(resetLibrary);
  return { busy, error, chooseOther, backToDefault, dialog };
}

export function LibrarySettings({ initial }: { initial: LibraryStatus | null }) {
  const [status] = useState(initial);
  const desktop = desktopBridge();
  const { busy, error, chooseOther, backToDefault, dialog } = useLibraryActions();
  const [revealError, setRevealError] = useState<string | null>(null);
  if (!status?.path) return null;
  const path = status.path;
  return (
    <PageFrame
      title="Library"
      description="Every image you upload, edit or create is kept here, with the versions it came from. Stencil Studio looks after this folder; you don't need to open it."
    >
      <div className="prj-page">
        <header className="prj-head">
          <span className="prj-head-icon" aria-hidden="true">
            <FolderGlyph />
          </span>
          <div className="prj-head-text">
            <p className="prj-eyebrow">{status.isDefault ? "Library, in the app's own folder" : "Library"}</p>
            <p className="prj-path">
              <code title={path}>{shortPath(path)}</code>
              {desktop && (
                <button
                  type="button"
                  className="link prj-reveal"
                  onClick={() =>
                    void desktop.revealInFinder(path).catch((e: unknown) => setRevealError(String(e)))
                  }
                >
                  Show in Finder
                </button>
              )}
            </p>
          </div>
          <div className="prj-head-actions">
            <button
              type="button"
              onClick={() => void chooseOther()}
              disabled={busy}
              title="Use an empty folder for a new library, or a folder that already is one. The current library stays where it is."
            >
              Use another folder…
            </button>
            {!status.isDefault && (
              <button
                type="button"
                className="ghost"
                onClick={() => void backToDefault()}
                disabled={busy}
                title={`Back to ${shortPath(status.defaultPath)}`}
              >
                Back to the default
              </button>
            )}
          </div>
        </header>
        <p className="small muted">
          Another folder starts a new, empty library there (or opens the library already in it); nothing is
          moved. To take your images along, copy the whole folder in the Finder first, then choose the copy.
        </p>
        {(error ?? revealError) && <p className="notice error">{error ?? revealError}</p>}
      </div>
      {dialog}
    </PageFrame>
  );
}

/** No library could be opened: say why and offer the default folder or another one. */
export function LibraryProblem({
  status,
  loadError,
}: {
  status: LibraryStatus | null;
  loadError: string | null;
}) {
  const { busy, error, chooseOther, backToDefault, dialog } = useLibraryActions();
  const [current, setCurrent] = useState(status);
  if (loadError || !current)
    return (
      <section className="empty">
        <h2>Stencil Studio's server did not answer</h2>
        <p>{loadError ?? "No answer."} Quit Stencil Studio and start it again.</p>
        <button type="button" onClick={() => void libraryStatus().then(setCurrent, () => undefined)}>
          Try again
        </button>
      </section>
    );
  return (
    <section className="empty">
      <h2>The library cannot be opened</h2>
      <p>{current.problem}</p>
      <div className="studio-hint-actions">
        <button type="button" className="primary" onClick={() => void backToDefault()} disabled={busy}>
          Use the default library
        </button>
        <button type="button" onClick={() => void chooseOther()} disabled={busy}>
          Choose a folder…
        </button>
      </div>
      <p className="small muted">The default library is {shortPath(current.defaultPath)}.</p>
      {error && <p className="notice error">{error}</p>}
      {dialog}
    </section>
  );
}
