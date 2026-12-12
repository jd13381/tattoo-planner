// "Image studio" tab. Edit: pick a reference image and change it with a built-in operation (run here in
// the page, ADR 0013) or let GPT Image redraw it (ADR 0008). Create: describe a new motif and let GPT
// Image draw it (ADR 0009). The first run on an image opens its editing session (ADR 0010): a version
// strip v0 → v1 → …; every run starts from the last version. A built-in operation becomes the next
// version at once; for generative results "Continue with this" picks one. "Save & close" writes the
// last version into edits/ (or generated/) as a new manifest entry and ends the session. Originals stay
// untouched. UI only: the rules live in session.ts, studio.ts, builtin.ts, edit.ts, openai.ts and the
// server.
//
// Layout (full-bleed workspace): asset browser | canvas (version strip, attempts, focus view) | inspector.
import { useCallback, useEffect, useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { importFile, runBatch } from "../assets/actions.ts";
import { announceManifestChanged, useAssetListing } from "../assets/useAssets.ts";
import { assetImageUrl, type AssetInfo } from "../assets/types.ts";
import { BuiltinPanel, BuiltinPreview } from "./BuiltinPanel.tsx";
import {
  applyBuiltin,
  builtinOp,
  defaultParams,
  describeStep,
  type BuiltinOpId,
  type BuiltinParams,
} from "./builtin.ts";
import { useResolvedTheme } from "../ui/useTheme.ts";
import { appFlavour, appWords } from "../appFlavour.ts";
import { ExportMenu } from "./ExportMenu.tsx";
import { showInStudio } from "./edit.ts";
import { browse, cleared } from "./studioList.ts";
import { dragHasFiles, StudioBrowser, UploadArea, useStudioView } from "./StudioBrowser.tsx";
import { STUDIO_REQUEST_EVENT, takeStudioRequest, type StudioRequest } from "../projection/studioLink.ts";
import { BACKGROUND_PRESETS } from "./background.ts";
import { encodePng, loadPixels } from "./pixelsDom.ts";
import { needsPngSource, PNG_SOURCE_MAX_SIDE } from "./pad.ts";
import {
  attemptsFrom,
  closeQuestion,
  dropQuestion,
  familyOf,
  parentIndex,
  sessionForAsset,
  sessionJobs,
  unsavedWork,
} from "./session.ts";
import { generativeBlock, runButtonLabel, versionName, versionTitleFor } from "./studioWords.ts";
import { KeyIcon } from "../ui/icons.tsx";
import {
  FocusView,
  JobTile,
  resultUrl,
  TiledPreview,
  VersionStrip,
  type StripVersion,
} from "./StudioResults.tsx";
import { artboardAspect, formatUsd, hasResult, runEstimate, spentUsd, stepId } from "./studio.ts";
import {
  applyUrl,
  CREATE_BACKGROUNDS,
  CREATE_SIZES,
  EDIT_PRESETS,
  EDITS_ENDPOINT,
  jobUrl,
  MAX_VARIANTS_PER_RUN,
  type CreateBackground,
  type CreateSize,
  type EditEngine,
  type EditJob,
  type EditMode,
  type EditOverview,
  type EditRequest,
  type EditSession,
  type SessionRequest,
  sessionUrl,
} from "./types.ts";

/** Generative requests at the same time; the server enforces the same number (MAX_RUNNING_OPENAI). */
const MAX_RUNNING_GENERATIVE = 4;
/** Reference images per request; the server enforces the same number (MAX_REFERENCES). */
const MAX_REFS = 4;
const KEY_HREF = "#settings/image-generation";
const VARIANT_CHOICES = Array.from({ length: MAX_VARIANTS_PER_RUN }, (_, i) => i + 1);

async function call<T>(url: string, method: "GET" | "POST" = "GET", body?: unknown): Promise<T> {
  const r = await fetch(url, {
    method,
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = (await r.json().catch(() => ({}))) as T & { error?: string };
  if (!r.ok) throw new Error(data.error ?? `HTTP ${r.status}`);
  return data;
}

function useEditOverview(): { overview: EditOverview | null; error: string | null; refresh: () => void } {
  const [overview, setOverview] = useState<EditOverview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const refresh = useCallback(() => setTick((n) => n + 1), []);
  const running = overview?.jobs.some((j) => j.state === "running") ?? false;
  useEffect(() => {
    let cancelled = false;
    const load = () =>
      call<EditOverview>(EDITS_ENDPOINT).then(
        (o) => {
          if (cancelled) return;
          setOverview(o);
          setError(null);
        },
        (e: unknown) =>
          !cancelled &&
          setError(
            `Cannot reach ${appWords().app}'s edit service (${String(e)}). Restart ${appWords().app}.`,
          ),
      );
    void load();
    const timer = running ? setInterval(() => void load(), 1500) : undefined;
    return () => {
      cancelled = true;
      if (timer) clearInterval(timer);
    };
  }, [tick, running]);
  return { overview, error, refresh };
}

type Backdrop = "light" | "dark";
const BACKDROP_KEY = "tattoo-planner:studio-backdrop";

/** The theme's backdrop until one is picked; the other stays one click away (black line work). */
function useBackdrop(): [Backdrop, (b: Backdrop) => void] {
  const themed = useResolvedTheme();
  const [picked, setBackdrop] = useState<Backdrop | null>(() => {
    try {
      const v = localStorage.getItem(BACKDROP_KEY);
      return v === "light" || v === "dark" ? v : null;
    } catch {
      return null;
    }
  });
  const backdrop = picked ?? themed;
  const set = useCallback((b: Backdrop) => {
    setBackdrop(b);
    try {
      localStorage.setItem(BACKDROP_KEY, b);
    } catch {
      // per-viewer convenience only
    }
  }, []);
  return [backdrop, set];
}

/** `active`: the tab is shown; the page stays mounted while hidden, so its keys are off then. */
export function ImageEditPage({ active = true }: { active?: boolean }) {
  const stencil = appFlavour() === "stencil";
  const words = appWords();
  const { listing, reload, rescan, scanNote } = useAssetListing();
  const { overview, error: serviceError, refresh } = useEditOverview();
  // Coming back to the tab: fetch the jobs again (they may have finished while it was hidden), and
  // catalogue images copied into the project folder meanwhile, so no Reload click is needed.
  useEffect(() => {
    if (!active) return;
    refresh();
    rescan();
  }, [active, refresh, rescan]);
  const [listView, setListView] = useStudioView();
  // Upload mode (Jan, 2026-12-02): the canvas becomes a drop area; files go to uploads/.
  const [uploadMode, setUploadMode] = useState(false);
  const [uploadBusy, setUploadBusy] = useState(false);
  const [dropOver, setDropOver] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [instruction, setInstruction] = useState("");
  const [engine, setEngine] = useState<EditEngine>("builtin");
  const [opId, setOpId] = useState<BuiltinOpId>("remove-background");
  const [opParams, setOpParams] = useState<Partial<Record<BuiltinOpId, BuiltinParams>>>({});
  const [variants, setVariants] = useState(2);
  const [mode, setMode] = useState<EditMode>("edit");
  const [references, setReferences] = useState<string[]>([]);
  const [name, setName] = useState("");
  const [size, setSize] = useState<CreateSize>("1024x1024");
  const [background, setBackground] = useState<CreateBackground>("transparent");
  const [createSessionId, setCreateSessionId] = useState<string | null>(null);
  // Background mode (docs/adr/0019): "create" with a seamless, square, opaque tile.
  const [tileable, setTileable] = useState(false);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  // Canvas view: the version whose attempts are shown (null: the last one), the job shown large.
  const [viewIndex, setViewIndex] = useState<number | null>(null);
  const [focusId, setFocusId] = useState<string | null>(null);
  const [backdrop, setBackdrop] = useBackdrop();
  // Opened from another page for one image (the projection wizard's clean-up, docs/adr/0023).
  const [errand, setErrand] = useState<StudioRequest | null>(null);
  useEffect(() => {
    const take = () => {
      const r = takeStudioRequest();
      if (!r) return;
      setErrand(r);
      setMode("edit");
      setSelectedId(r.assetId);
      setInstruction(r.instruction);
      setOpId("tattoo-ink");
      setListView(cleared);
      setUploadMode(false);
      setViewIndex(null);
      setFocusId(null);
    };
    take();
    window.addEventListener(STUDIO_REQUEST_EVENT, take);
    return () => window.removeEventListener(STUDIO_REQUEST_EVENT, take);
  }, [setListView]);

  // Every image whose file is there; the list shows hidden ones only on request (studioList.ts).
  const present = useMemo(
    () => (listing?.status === "ok" ? listing.assets.filter((a) => a.exists) : []),
    [listing],
  );
  // Listed even when hidden: the one being edited, one sent here on purpose.
  const keep = useMemo(
    () => [selectedId, errand?.assetId].filter((x): x is string => !!x),
    [selectedId, errand],
  );
  const assets = useMemo(
    () => present.filter((a) => showInStudio(a) || keep.includes(a.id)),
    [present, keep],
  );
  const shownCount = useMemo(() => browse(present, listView, keep).length, [present, listView, keep]);
  const listedCount = present.filter(
    (a) => listView.showHidden || showInStudio(a) || keep.includes(a.id),
  ).length;
  const selected = assets.find((a) => a.id === selectedId) ?? null;
  const sessions = useMemo(() => overview?.sessions ?? [], [overview]);
  const allJobs = useMemo(() => overview?.jobs ?? [], [overview]);
  const editing = new Set(sessions.flatMap((s) => (s.mode === "edit" && s.assetId ? [s.assetId] : [])));
  const createSessions = sessions.filter((s) => s.mode === "create");

  // The session on screen: the one on the picked image, or the new image being made.
  const session: EditSession | null =
    mode === "edit"
      ? selected
        ? sessionForAsset(sessions, selected.id)
        : null
      : (createSessions.find((s) => s.id === createSessionId && !!s.create?.tileable === tileable) ?? null);
  const own = session ? sessionJobs(allJobs, session.id) : [];
  const byId = new Map(own.map((j) => [j.id, j]));
  const last = session?.versions.length ?? 0;
  const view = viewIndex === null || viewIndex > last ? last : viewIndex;
  const attempts = session ? attemptsFrom(session, allJobs, view) : [];
  const focusJob = own.find((j) => j.id === focusId) ?? null;

  // A new image has no pixels until GPT Image draws its first version.
  const creatingNew = mode === "create" && last === 0;
  const activeEngine: EditEngine = creatingNew ? "openai" : engine;
  // Checked once up front, so nothing that needs a key can be started without one.
  const generativeOk = overview?.generative.enabled === true;
  const availability = activeEngine === "openai" ? overview?.generative : overview?.builtin;
  const runningCount = allJobs.filter((j) => j.state === "running" && j.engine === "openai").length;
  const count =
    activeEngine === "openai" ? Math.max(1, Math.min(variants, MAX_RUNNING_GENERATIVE - runningCount)) : 1;
  // Something to work on: the picked image (edit) or a new image (create).
  const hasTarget = mode === "create" || !!selected;
  // A background tile is drawn from its description alone (references would make it a picture).
  const usesRefs = activeEngine === "openai" && generativeOk && hasTarget && !(mode === "create" && tileable);
  const spent = spentUsd(own);
  const params = opParams[opId] ?? defaultParams(opId);

  const versionSrc = (k: number): string | null => {
    if (!session) return k === 0 && mode === "edit" && selected ? assetImageUrl(selected.id) : null;
    if (k === 0) return session.mode === "edit" && session.assetId ? assetImageUrl(session.assetId) : null;
    const job = byId.get(session.versions[k - 1]!);
    return job ? resultUrl(job) : null;
  };
  /** The image the next run works on (the last version). */
  const lastSrc = versionSrc(last);
  const strip: StripVersion[] = session
    ? Array.from({ length: last + 1 }, (_, k) => {
        const job = k === 0 ? undefined : byId.get(session.versions[k - 1]!);
        return {
          index: k,
          src: versionSrc(k),
          ...(job?.kept ? { saved: job.kept.id } : {}),
          title:
            k === 0
              ? (session.assetId ?? session.create?.name ?? "")
              : [job?.instructions.at(-1), job?.kept && `saved as ${job.kept.id}`].filter(Boolean).join("\n"),
        };
      })
    : [];
  const sessionTitle = session
    ? session.mode === "edit"
      ? (session.assetId ?? "")
      : session.create?.name || "new image"
    : "";

  // The image Export saves or shares: the result shown large, else the version on view, else the
  // picked image (docs/adr/0031-stencil-studio.md).
  const exportTarget: { src: string | null; name: string } = focusJob
    ? { src: hasResult(focusJob) ? resultUrl(focusJob) : null, name: `${sessionTitle} result` }
    : session
      ? { src: versionSrc(view), name: view === 0 ? sessionTitle : `${sessionTitle} ${versionName(view)}` }
      : {
          src: mode === "edit" && selected ? assetImageUrl(selected.id) : null,
          name: selected?.id ?? "image",
        };

  const toggleReference = (id: string) =>
    setReferences((r) => (r.includes(id) ? r.filter((x) => x !== id) : r.length < MAX_REFS ? [...r, id] : r));
  const resetView = () => {
    setViewIndex(null);
    setFocusId(null);
    setActionError(null);
  };
  const switchMode = (m: EditMode) => {
    setMode(m);
    resetView();
  };
  const select = (a: AssetInfo) => {
    setSelectedId(a.id);
    resetView();
  };

  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setActionError(null);
    try {
      await fn();
    } catch (e) {
      setActionError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
      refresh();
    }
  };

  /** The session on screen, opened on the first run (there is no separate "Start editing" step). */
  const ensureSession = async (): Promise<EditSession> => {
    if (session) return session;
    const body: SessionRequest =
      mode === "create"
        ? tileable
          ? { mode: "create", name, tileable: true }
          : { mode: "create", name, size, background }
        : { mode: "edit", assetId: selected!.id };
    const s = await call<EditSession>(`${EDITS_ENDPOINT}/sessions`, "POST", body);
    if (s.mode === "create") setCreateSessionId(s.id);
    setFlash(null);
    return s;
  };

  const run = (text = instruction) =>
    act(async () => {
      if (!hasTarget) return;
      const s = await ensureSession();
      // A JPEG or WebP original goes to GPT Image as a PNG copy decoded here, so the server can pad
      // it to the output shape and crop the answer back (src/edits/pad.ts).
      if (s.mode === "edit" && s.assetId && s.versions.length === 0 && activeEngine === "openai") {
        const original = assets.find((a) => a.id === s.assetId);
        if (original && needsPngSource(original.file)) {
          const { pixels } = await loadPixels(assetImageUrl(original.id), PNG_SOURCE_MAX_SIDE);
          const r = await fetch(sessionUrl(s.id, "source"), {
            method: "POST",
            headers: { "Content-Type": "image/png" },
            body: await encodePng(pixels),
          });
          if (!r.ok)
            throw new Error(
              ((await r.json().catch(() => ({}))) as { error?: string }).error ?? `HTTP ${r.status}`,
            );
        }
      }
      const body: EditRequest = {
        session: s.id,
        instruction: text,
        engine: activeEngine,
        ...(usesRefs && references.length > 0 ? { references } : {}),
      };
      // Each generative variant is its own request and its own result.
      await Promise.all(Array.from({ length: count }, () => call<EditJob>(EDITS_ENDPOINT, "POST", body)));
      setViewIndex(null);
      setFocusId(null);
    });

  /** Runs the chosen built-in operation on the last version and adds the result as the next version. */
  const applyOp = () =>
    act(async () => {
      if (!hasTarget || !lastSrc) return;
      const src = lastSrc;
      const s = await ensureSession();
      const base = s.versions.length;
      const { pixels } = await loadPixels(src);
      const png = await encodePng(applyBuiltin(pixels, opId, params));
      const r = await fetch(applyUrl(s.id, { step: describeStep(opId, params), base }), {
        method: "POST",
        headers: { "Content-Type": "image/png" },
        body: png,
      });
      const data = (await r.json().catch(() => ({}))) as { error?: string };
      if (!r.ok) throw new Error(data.error ?? `HTTP ${r.status}`);
      setViewIndex(null);
      setFocusId(null);
    });

  /** Drops the last version (it stays as a result of the version before, until the session closes). */
  const undo = () => {
    if (!session || last === 0) return;
    void act(async () => {
      await call(sessionUrl(session.id, "truncate"), "POST", { length: last - 1 });
      setViewIndex(null);
      setFocusId(null);
    });
  };

  const pick = (job: EditJob) => {
    if (!session) return;
    const k = parentIndex(session.versions, job);
    if (k === null || session.versions[k] === job.id) return;
    const q = dropQuestion(k + 1, last);
    if (q && !window.confirm(q)) return;
    void act(async () => {
      await call(sessionUrl(session.id, "pick"), "POST", { job: job.id });
      setViewIndex(null);
      setFocusId(null);
    });
  };

  const continueFrom = (k: number) => {
    if (!session) return;
    const q = dropQuestion(k + 1, last);
    if (q && !window.confirm(q)) return;
    void act(async () => {
      await call(sessionUrl(session.id, "truncate"), "POST", { length: k });
      setViewIndex(null);
      setFocusId(null);
    });
  };

  const saved = (job: EditJob) => {
    announceManifestChanged();
    reload();
    setFlash(`Saved as ${job.kept?.id ?? "a new image"}`);
  };

  /** Copies dropped or chosen images into uploads/, then opens the first one for editing. */
  const upload = async (files: readonly File[]) => {
    if (uploadBusy || files.length === 0) return;
    setUploadBusy(true);
    setActionError(null);
    setFlash(null);
    const ids: string[] = [];
    const errors: string[] = [];
    for (const f of files) {
      try {
        ids.push((await importFile(f, "reference", null, "uploads")).id);
      } catch (e) {
        errors.push(e instanceof Error ? e.message : String(e));
      }
    }
    setUploadBusy(false);
    if (ids.length > 0) {
      announceManifestChanged();
      // Nothing in the list may hide the new image.
      setListView(cleared);
      setUploadMode(false);
      setMode("edit");
      setSelectedId(ids[0]!);
      resetView();
      setFlash(`Uploaded ${ids.length === 1 ? ids[0] : `${ids.length} images`} to uploads/`);
    }
    if (errors.length > 0) setActionError(`Not uploaded: ${errors.join("; ")}`);
  };

  /** Hides an image from the lists (as the Assets tab's Hide), or shows a hidden one again. */
  const toggleHidden = (a: AssetInfo) =>
    void act(async () => {
      await runBatch({ action: a.hidden ? "unhide" : "hide", ids: [a.id] });
      announceManifestChanged();
      setFlash(
        a.hidden
          ? `${a.id} is shown again`
          : `${a.id} is hidden${listView.showHidden ? "" : " · View → Show hidden images brings it back"}`,
      );
    });

  const saveVersion = (k: number) => {
    if (!session || k < 1) return;
    void act(async () =>
      saved(await call<EditJob>(sessionUrl(session.id, "save"), "POST", { job: session.versions[k - 1] })),
    );
  };

  const saveAndClose = () => {
    if (!session || last === 0) return;
    const work = unsavedWork(session, allJobs);
    if (
      work.running > 0 &&
      !window.confirm(`Stop ${work.running} running edit${work.running === 1 ? "" : "s"} and close?`)
    )
      return;
    void act(async () => {
      const top = byId.get(session.versions.at(-1)!);
      const job = top?.kept ? top : await call<EditJob>(sessionUrl(session.id, "save"), "POST", {});
      await call(sessionUrl(session.id, "close"), "POST");
      saved(job);
      setInstruction("");
      resetView();
      // Next round: the saved image is picked, ready for the next run.
      if (job.kept) {
        setMode("edit");
        setSelectedId(job.kept.id);
      }
      setCreateSessionId(null);
    });
  };

  const closeSession = () => {
    if (!session) return;
    const q = closeQuestion(unsavedWork(session, allJobs));
    if (q && !window.confirm(q)) return;
    void act(async () => {
      await call(sessionUrl(session.id, "close"), "POST");
      setCreateSessionId(null);
      setInstruction("");
      resetView();
    });
  };

  const actionsFor = (job: EditJob) => {
    const i = session ? session.versions.indexOf(job.id) : -1;
    return {
      busy,
      versionIndex: i === -1 ? null : i + 1,
      onPick: () => pick(job),
      onCancel: () => void act(() => call(jobUrl(job.id, "cancel"), "POST")),
    };
  };

  // Focus view: Esc goes back to the grid, ← / → step through the results of this version.
  const focusIds = attempts.filter(hasResult).map((j) => j.id);
  const focusKey = focusIds.join(" ");
  useEffect(() => {
    if (!focusId || !active) return;
    const ids = focusKey.split(" ");
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.closest("input, textarea, select") || t.isContentEditable)) return;
      if (e.key === "Escape") setFocusId(null);
      else if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
        const next = stepId(ids, focusId, e.key === "ArrowRight" ? 1 : -1);
        if (next) setFocusId(next);
      } else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [focusId, focusKey, active]);

  if (!listing)
    return (
      <div className="studio studio-blank">
        <p className="muted">Loading the image list…</p>
      </div>
    );
  // Without a readable data folder there is nothing to pick: one empty state instead of three columns.
  if (listing.status !== "ok")
    return (
      <div className="studio studio-blank">
        <section className="empty">
          <h2>{listing.status === "unset" ? "No images to edit" : "The image list cannot be read"}</h2>
          <p>
            {listing.status === "unset" ? (
              <>
                Images live in the {words.folder}, and none is open yet. Once it is, pick an image here and
                touch it up with the built-in tools, or let GPT Image redraw it.
              </>
            ) : (
              listing.message
            )}
          </p>
          <a className="button primary" href={stencil ? "#settings/library" : "#settings/project"}>
            {stencil ? "Choose the library" : "Open a project"}
          </a>
        </section>
      </div>
    );

  const atLimit = activeEngine === "openai" && runningCount >= MAX_RUNNING_GENERATIVE;
  const canRetry = hasTarget && !busy && availability?.enabled === true && !atLimit;
  const canRun = canRetry && !!instruction.trim();
  const canApply = hasTarget && !busy && overview?.builtin.enabled === true && !!lastSrc;
  const engineLabel =
    activeEngine === "openai" && overview?.generative.enabled ? overview.generative.model : null;
  // Nothing to work on yet: the canvas shows the one empty state; the inspector stays quiet.
  const noImage = mode === "edit" && !selected;
  const keyMissing = generativeBlock(overview?.builtin, overview?.generative) === "key";
  /** Why the run button is off, shown right above it (a read-only sample, a missing key). */
  const runReason =
    activeEngine === "builtin"
      ? overview && !overview.builtin.enabled
        ? overview.builtin.reason
        : null
      : overview && !overview.generative.enabled
        ? keyMissing
          ? "Needs an OpenAI API key (Settings → Image generation)."
          : overview.generative.reason
        : null;
  /** Built-in engine on the last version: the canvas shows the live preview there. */
  const previewing = activeEngine === "builtin" && !!lastSrc && view === last && !focusId;
  const lastAttempt = attempts.at(-1);

  // ── Left: asset browser ──
  let browser: ReactNode;
  if (present.length === 0)
    browser = (
      <div className="studio-assets-empty">
        <p className="muted small">
          No images yet. Upload some, or copy them into the {words.folder}, then click Reload.
        </p>
      </div>
    );
  else
    browser = (
      <StudioBrowser
        assets={present}
        view={listView}
        onView={setListView}
        keep={keep}
        mode={mode}
        selectedId={selectedId}
        references={references}
        maxRefs={MAX_REFS}
        usesRefs={usesRefs}
        editing={editing}
        onPick={select}
        onToggleRef={toggleReference}
        onHide={toggleHidden}
        hint={
          usesRefs && (
            <p className="studio-assets-hint faint">
              {mode === "edit"
                ? "Click to pick · the corner button adds a reference"
                : `Click to add as a reference · up to ${MAX_REFS}`}
            </p>
          )
        }
      />
    );

  // ── Centre: canvas ──
  let canvas: ReactNode;
  let barTitle: ReactNode = null;
  if (!session) {
    // Browse: no session open. The picked image (or the artboard of a new one) and its saved versions.
    if (mode === "edit" && !selected) {
      // No bar: the empty state below is the only thing on the canvas.
      canvas = (
        <div className="studio-center">
          <section className="empty studio-hint">
            <h2>Pick an image to edit</h2>
            <p>
              Choose one on the left. The built-in tools change it right here; GPT Image can redraw it. Each
              step becomes a version, and <strong>Save &amp; close</strong> keeps the result as a new image.
              The original stays as it is.
            </p>
            <div className="studio-hint-actions">
              <button type="button" onClick={() => setUploadMode(true)}>
                Upload images
              </button>
              <button
                type="button"
                className="ghost"
                onClick={() => {
                  setTileable(false);
                  switchMode("create");
                }}
              >
                Create a new image
              </button>
              {!stencil && (
                <button
                  type="button"
                  className="ghost"
                  onClick={() => {
                    setTileable(true);
                    switchMode("create");
                  }}
                >
                  Make a background tile
                </button>
              )}
            </div>
          </section>
        </div>
      );
    } else if (mode === "edit") {
      const family = familyOf(assets, selected!.id);
      barTitle = (
        <>
          <strong>{selected!.id}</strong>
          <span className="faint studio-bar-file">
            {[selected!.file, selected!.derived_from && `edit of ${selected!.derived_from}`]
              .filter(Boolean)
              .join(" · ")}
          </span>
        </>
      );
      canvas = (
        <div className="studio-browse">
          <figure className="studio-hero">
            <div className="checker">
              {previewing ? (
                <BuiltinPreview src={lastSrc!} opId={opId} params={params} />
              ) : (
                <img src={assetImageUrl(selected!.id)} alt={selected!.id} />
              )}
            </div>
          </figure>
          {family.length > 1 && (
            <div className="float studio-family">
              <span className="tile-label">Versions of {family[0]!.id}</span>
              <ul>
                {family.map((a) => (
                  <li key={a.id}>
                    <button
                      type="button"
                      className={`family-item${a.id === selected!.id ? " current" : ""}`}
                      aria-pressed={a.id === selected!.id}
                      title={[a.id, a.notes].filter(Boolean).join("\n")}
                      onClick={() => select(a)}
                    >
                      <span className="checker">
                        <img src={assetImageUrl(a.id)} alt="" loading="lazy" />
                      </span>
                      <span className="family-label">{a.id}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      );
    } else {
      barTitle = (
        <>
          <strong>{name.trim() || (tileable ? "New background" : "New image")}</strong>
          <span className="faint mono">
            {tileable
              ? "1024 × 1024 · seamless tile"
              : `${size === "auto" ? "auto" : size.replace("x", " × ")} · ${background}`}
          </span>
        </>
      );
      canvas = (
        <div className="studio-center">
          <figure
            className="studio-artboard"
            style={{ "--aspect": artboardAspect(tileable ? "1024x1024" : size) } as CSSProperties}
          >
            <div className={`artboard-frame${!tileable && background === "transparent" ? " checker" : ""}`}>
              <span className="mono">
                {tileable ? "1024 × 1024 tile" : size === "auto" ? "auto size" : size.replace("x", " × ")}
              </span>
              <span className="faint">
                {!generativeOk
                  ? keyMissing
                    ? "New images need an OpenAI API key"
                    : "Not available in this project; the note on the right says why"
                  : tileable
                    ? "Describe the background on the right; the result is made seamless and shown tiled 3 × 3"
                    : "Describe it on the right, then create it"}
              </span>
            </div>
          </figure>
        </div>
      );
    }
  } else {
    barTitle = (
      <>
        <strong>
          {session.mode === "edit" ? "Editing" : session.create?.tileable ? "New background" : "New image"}{" "}
          {sessionTitle}
        </strong>
        <span className="faint mono">
          {last === 0 ? "no version yet" : `${last} version${last === 1 ? "" : "s"}`}
        </span>
      </>
    );
    const viewSrc = versionSrc(view);
    const viewTitle = versionTitleFor(view, session.mode === "create");
    const viewJob = view === 0 ? undefined : byId.get(session.versions[view - 1]!);
    const head = (
      <div className="studio-round-head">
        <span className="tile-label">
          {attempts.length === 0 || previewing ? viewTitle : `Results from ${versionName(view)}`}
        </span>
        {view < last ? (
          <>
            <span className="faint small">
              Earlier version · the next run starts from {versionName(last)}
            </span>
            <span className="spacer" />
            <button type="button" className="small-button" disabled={busy} onClick={() => continueFrom(view)}>
              Continue from {versionName(view)}
            </button>
          </>
        ) : (
          <>
            <span className="faint small">
              {previewing
                ? `Preview of ${builtinOp(opId)?.label ?? opId} · the next run starts here`
                : "The next run starts here"}
            </span>
            <span className="spacer" />
            {lastAttempt && !previewing && lastAttempt.engine === "openai" && (
              <button
                type="button"
                className="ghost small-button"
                disabled={!canRetry}
                title={`Run "${lastAttempt.instructions.at(-1) ?? ""}" again on ${versionName(view)}`}
                onClick={() => {
                  const text = lastAttempt.instructions.at(-1) ?? "";
                  setInstruction(text);
                  void run(text);
                }}
              >
                Try again
              </button>
            )}
          </>
        )}
        {viewJob && !viewJob.kept && (
          <button
            type="button"
            className="ghost small-button"
            disabled={busy}
            onClick={() => saveVersion(view)}
          >
            Save {versionName(view)}
          </button>
        )}
        {viewJob?.kept && <span className="chip ok">saved as {viewJob.kept.id}</span>}
      </div>
    );
    let main: ReactNode;
    if (focusJob) {
      main = <FocusView job={focusJob} {...actionsFor(focusJob)} />;
    } else if (previewing) {
      main = (
        <div className="studio-center">
          <figure className="studio-hero">
            <div className="checker">
              <BuiltinPreview src={lastSrc!} opId={opId} params={params} />
            </div>
          </figure>
        </div>
      );
    } else if (attempts.length === 0) {
      main = (
        <div className="studio-center">
          {viewSrc ? (
            <figure className="studio-hero">
              <div className="checker">
                {session.create?.tileable ? (
                  <TiledPreview src={viewSrc} label={`${viewTitle} tiled 3 × 3`} />
                ) : (
                  <img src={viewSrc} alt={viewTitle} />
                )}
              </div>
            </figure>
          ) : (
            <figure
              className="studio-artboard"
              style={{ "--aspect": artboardAspect(session.create?.size ?? "1024x1024") } as CSSProperties}
            >
              <div
                className={`artboard-frame${session.create?.background === "transparent" ? " checker" : ""}`}
              >
                <span className="mono">{session.create?.size.replace("x", " × ")}</span>
                <span className="faint">
                  {references.length > 0
                    ? `${references.length} reference${references.length === 1 ? "" : "s"} attached`
                    : "Describe the new image on the right"}
                </span>
              </div>
            </figure>
          )}
        </div>
      );
    } else {
      main = (
        <ul
          className="studio-grid"
          style={{ "--n": Math.max(1, attempts.length + (viewSrc ? 1 : 0)) } as CSSProperties}
        >
          {viewSrc && (
            <li className="studio-tile source">
              <div className="tile-head">
                <span className="tile-label">{viewTitle}</span>
                <span className="faint small">before</span>
              </div>
              <div className="tile-image checker">
                <img src={viewSrc} alt="Before" />
              </div>
              <p className="tile-text faint">
                {view === 0 ? sessionTitle : (viewJob?.instructions.at(-1) ?? "")}
              </p>
            </li>
          )}
          {attempts.map((job, i) => (
            <JobTile
              key={job.id}
              job={job}
              label={`Result ${i + 1}`}
              onFocus={() => setFocusId(job.id)}
              {...actionsFor(job)}
            />
          ))}
        </ul>
      );
    }
    canvas = (
      <div className="studio-session">
        <VersionStrip
          versions={strip}
          viewing={view}
          onView={(k) => {
            setViewIndex(k);
            setFocusId(null);
          }}
        />
        {head}
        <div className="studio-session-main">{main}</div>
      </div>
    );
  }

  const running = own.filter((j) => j.state === "running").length;
  const ready = own.filter((j) => j.state === "done" && !session?.versions.includes(j.id)).length;

  return (
    <div
      className={`studio backdrop-${backdrop}${dropOver ? " drop-over" : ""}`}
      onDragOver={(e) => {
        if (!dragHasFiles(e)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "copy";
        if (!dropOver) setDropOver(true);
      }}
      onDragLeave={(e) => {
        // Leaving for a child element is not leaving the studio.
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropOver(false);
      }}
      onDrop={(e) => {
        if (!dragHasFiles(e)) return;
        e.preventDefault();
        setDropOver(false);
        void upload(Array.from(e.dataTransfer.files));
      }}
    >
      {dropOver && (
        <div className="studio-drop-overlay" aria-hidden="true">
          <span>Drop to upload into uploads/</span>
        </div>
      )}
      <aside className="studio-assets" aria-label="Images">
        <div className="studio-col-head">
          <h2 className="float-title">{mode === "create" && !tileable ? "References" : "Images"}</h2>
          <span className="mono faint">
            {shownCount === listedCount ? listedCount : `${shownCount}/${listedCount}`}
          </span>
          <span className="spacer" />
          <button
            type="button"
            className="ghost small-button"
            onClick={reload}
            title={`Look for new images in the ${words.folder}, then re-read manifest.yaml`}
          >
            Reload
          </button>
        </div>
        {scanNote && <p className="studio-scan-note faint small">{scanNote}</p>}
        <div className="studio-assets-body">{browser}</div>
      </aside>

      <section className="studio-stage" aria-label="Preview">
        {!uploadMode && (barTitle !== null || focusJob || session) && (
          <div className="float float-bar studio-bar">
            {focusJob ? (
              <>
                <button type="button" className="ghost" onClick={() => setFocusId(null)}>
                  ← All results
                </button>
                <span className="toolbar-sep" />
                <strong className="studio-bar-title">{focusJob.instructions.at(-1)}</strong>
                {focusIds.length > 1 && (
                  <span className="button-pair">
                    <button
                      type="button"
                      className="ghost icon-button"
                      aria-label="Previous result"
                      onClick={() => setFocusId(stepId(focusIds, focusJob.id, -1))}
                    >
                      ‹
                    </button>
                    <button
                      type="button"
                      className="ghost icon-button"
                      aria-label="Next result"
                      onClick={() => setFocusId(stepId(focusIds, focusJob.id, 1))}
                    >
                      ›
                    </button>
                  </span>
                )}
              </>
            ) : (
              <span className="studio-bar-title">{barTitle}</span>
            )}
            <span className="spacer" />
            <span className="segmented" role="group" aria-label="Backdrop">
              {(["dark", "light"] as const).map((b) => (
                <button
                  key={b}
                  type="button"
                  aria-pressed={backdrop === b}
                  title={
                    b === "dark"
                      ? "Dark checkerboard behind the images"
                      : "Light checkerboard: shows black line work on a transparent background"
                  }
                  onClick={() => setBackdrop(b)}
                >
                  {b === "light" ? "Light" : "Dark"}
                </button>
              ))}
            </span>
            {session && (
              <>
                <span className="toolbar-sep" />
                <button type="button" className="ghost" disabled={busy} onClick={closeSession}>
                  Close
                </button>
                <button
                  type="button"
                  disabled={busy || last === 0}
                  title={
                    last === 0
                      ? "Pick a result with “Continue with this” first"
                      : `Keep ${versionName(last)} as a new image and end the session`
                  }
                  onClick={saveAndClose}
                >
                  Save &amp; close
                </button>
              </>
            )}
            {/* Last and primary: exporting is how a stencil job ends (docs/adr/0031). */}
            <span className="toolbar-sep" />
            <ExportMenu src={exportTarget.src} name={exportTarget.name} active={active} />
          </div>
        )}

        {errand && (
          <div className="notice studio-errand small" role="status">
            <span>
              {errand.purpose} Save the result with <strong>Save &amp; close</strong>, then go back: the
              projection picks up the new version.
            </span>
            <a className="button" href={`#${errand.back}`} onClick={() => setErrand(null)}>
              Back to the projection
            </a>
            <button
              type="button"
              className="ghost icon-button"
              aria-label="Dismiss"
              onClick={() => setErrand(null)}
            >
              ×
            </button>
          </div>
        )}
        <div className="studio-canvas">
          {uploadMode ? (
            <UploadArea
              busy={uploadBusy}
              disabled={overview && !overview.builtin.enabled ? overview.builtin.reason : null}
              error={actionError}
              onFiles={(f) => void upload(f)}
            />
          ) : (
            canvas
          )}
        </div>

        {(flash || session || sessions.length > 0) && (
          <div className="float status-bar studio-status">
            <span>
              {flash ? (
                <span className="ok-text">{flash}</span>
              ) : !session ? (
                `Unsaved versions in ${sessions.length} open session${sessions.length === 1 ? "" : "s"}`
              ) : (
                <>
                  <span className="mono">{own.length}</span> result{own.length === 1 ? "" : "s"}
                  {running > 0 && (
                    <>
                      {" "}
                      · <span className="mono">{running}</span> running
                    </>
                  )}
                  {ready > 0 && (
                    <>
                      {" "}
                      · <span className="mono">{ready}</span> to choose from
                    </>
                  )}
                </>
              )}
            </span>
            {spent !== null && (
              <span>
                spent ≈ <span className="mono">{formatUsd(spent)}</span>
              </span>
            )}
            <span className="spacer" />
            <span className="faint">
              {focusJob ? (
                <>
                  <kbd className="kbd">←</kbd> <kbd className="kbd">→</kbd> step ·{" "}
                  <kbd className="kbd">Esc</kbd> back
                </>
              ) : session ? (
                overview?.persistent ? (
                  "Unsaved versions are kept until you close the session"
                ) : (
                  `Unsaved versions are lost when ${words.app} closes`
                )
              ) : (
                ""
              )}
            </span>
          </div>
        )}
      </section>

      <aside className="studio-inspector" aria-label="Image studio">
        <div className="studio-col-head">
          <span className="segmented studio-mode" role="group" aria-label="Mode">
            {(
              [
                ["edit", false, "Edit", "Change an existing image"],
                ["create", false, "Create new", "A new image from a description"],
                // Tiles for the planner's background layers; Stencil Studio has no body to put them on.
                ...(stencil
                  ? []
                  : ([["create", true, "Background", "A seamless tile for background layers"]] as const)),
              ] as const
            ).map(([m, t, label, title]) => {
              const on = !uploadMode && mode === m && (m === "edit" || tileable === t);
              return (
                <button
                  key={label}
                  type="button"
                  className={on ? "active" : ""}
                  aria-pressed={on}
                  title={title}
                  onClick={() => {
                    setUploadMode(false);
                    setTileable(t);
                    switchMode(m);
                  }}
                >
                  {label}
                </button>
              );
            })}
            <button
              type="button"
              className={uploadMode ? "active" : ""}
              aria-pressed={uploadMode}
              title="Add images from this computer; they go to uploads/"
              onClick={() => setUploadMode(true)}
            >
              Upload
            </button>
          </span>
        </div>

        <div className="studio-inspector-body">
          {uploadMode ? (
            <InspectorSection title="Upload">
              <p className="small muted">
                Each image is copied into <code>uploads/</code> in the {words.folder} and catalogued, so it
                appears in every image list. Nothing leaves this computer. You can also drop images onto the
                studio in any mode.
              </p>
            </InspectorSection>
          ) : (
            <>
              {serviceError && (
                <div className="notices">
                  <p className="notice error">{serviceError}</p>
                </div>
              )}

              {mode === "create" && !session && keyMissing && <KeySetup creating />}

              {mode === "create" && !session && tileable && (
                <BackgroundSettings
                  name={name}
                  disabled={!generativeOk}
                  onName={setName}
                  onPreset={(p) => {
                    setName(p.name);
                    setInstruction(p.subject);
                  }}
                />
              )}

              {mode === "create" && !session && !tileable && (
                <NewImageSettings
                  name={name}
                  size={size}
                  background={background}
                  disabled={!generativeOk}
                  onName={setName}
                  onSize={setSize}
                  onBackground={setBackground}
                />
              )}

              {noImage ? null : (
                <>
                  {!creatingNew && (
                    <InspectorSection
                      title="Engine"
                      note={
                        engineLabel ? (
                          <span className="mono" title="Model that runs the edit">
                            {engineLabel}
                          </span>
                        ) : undefined
                      }
                    >
                      <div className="engine-options" role="radiogroup" aria-label="Engine">
                        {(
                          [
                            ["builtin", "Built-in", "Quick edits on this computer. Free, no key."],
                            [
                              "openai",
                              "Generative",
                              keyMissing
                                ? "GPT Image redraws it. Needs an API key."
                                : "GPT Image redraws it.",
                            ],
                          ] as const
                        ).map(([value, title, sub]) => (
                          <button
                            key={value}
                            type="button"
                            role="radio"
                            aria-checked={engine === value}
                            className={`engine-option${engine === value ? " on" : ""}`}
                            onClick={() => setEngine(value)}
                          >
                            <strong>
                              {title}
                              {value === "openai" && keyMissing && <KeyIcon />}
                            </strong>
                            <span>{sub}</span>
                          </button>
                        ))}
                      </div>
                      {keyMissing && engine === "builtin" && (
                        <p className="studio-keyline">
                          Generative edits need an OpenAI API key.{" "}
                          <a href={KEY_HREF}>Set one up in Settings</a>
                        </p>
                      )}
                    </InspectorSection>
                  )}

                  {activeEngine === "openai" && keyMissing && !creatingNew ? (
                    <KeySetup />
                  ) : activeEngine === "builtin" ? (
                    <InspectorSection title="Operation">
                      <BuiltinPanel
                        opId={opId}
                        params={params}
                        disabled={busy}
                        onOp={setOpId}
                        onParams={(p) => setOpParams((all) => ({ ...all, [opId]: p }))}
                      />
                    </InspectorSection>
                  ) : (
                    <>
                      <InspectorSection
                        title={creatingNew ? "Description" : "Prompt"}
                        note={
                          creatingNew && engineLabel ? (
                            <span className="mono" title="Model that draws the image">
                              {engineLabel}
                            </span>
                          ) : undefined
                        }
                      >
                        {!creatingNew && (
                          <div className="edit-presets" role="group" aria-label="Presets">
                            {EDIT_PRESETS.map((p) => (
                              <button
                                key={p.label}
                                type="button"
                                className="chip plain"
                                onClick={() => setInstruction(p.instruction)}
                              >
                                {p.label}
                              </button>
                            ))}
                          </div>
                        )}
                        <label className="sr-only" htmlFor="edit-instruction">
                          {creatingNew ? "What should it show?" : "What should change?"}
                        </label>
                        <textarea
                          id="edit-instruction"
                          rows={6}
                          value={instruction}
                          maxLength={2000}
                          placeholder={
                            creatingNew && tileable
                              ? "What should the tile show? e.g. Wolken im Stil von Tattoo-Flash, locker verteilt. Or pick a preset above."
                              : creatingNew
                                ? "What should it show? e.g. Ein rotes Dreieck als Rahmen, Linien wie im Referenzbild; or a dotwork pattern for the forearm."
                                : "What should change? e.g. Mache ein rotes Dreieck drumherum wie im Referenzbild (German is fine)."
                          }
                          onChange={(e) => setInstruction(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && canRun) void run();
                          }}
                        />
                        {instruction.length > 1500 && (
                          <span className="studio-charcount mono faint">{instruction.length} / 2000</span>
                        )}
                      </InspectorSection>

                      {usesRefs && (
                        <InspectorSection
                          title="References"
                          note={
                            <span className="mono">
                              {references.length}/{MAX_REFS}
                            </span>
                          }
                        >
                          {references.length === 0 ? (
                            <p className="faint small studio-section-hint">
                              {mode === "create"
                                ? "Optional: click images on the left to send them along."
                                : "Optional: the + on an image on the left sends it along."}
                            </p>
                          ) : (
                            <ul className="studio-refs" aria-label="Reference images">
                              {references.map((id, i) => (
                                <li key={id}>
                                  <span className="ref-num mono">{i + 1}</span>
                                  <img src={assetImageUrl(id)} alt="" />
                                  <span className="studio-ref-id">{id}</span>
                                  <button
                                    type="button"
                                    className="ghost icon-button small-button"
                                    aria-label={`Remove reference ${id}`}
                                    onClick={() => toggleReference(id)}
                                  >
                                    ×
                                  </button>
                                </li>
                              ))}
                            </ul>
                          )}
                        </InspectorSection>
                      )}

                      <InspectorSection title="Settings">
                        <div className="props studio-props">
                          <div className="props-row">
                            <span id="variants-label">Variants</span>
                            <span className="segmented" role="group" aria-labelledby="variants-label">
                              {VARIANT_CHOICES.map((n) => (
                                <button
                                  key={n}
                                  type="button"
                                  className="mono"
                                  aria-pressed={variants === n}
                                  onClick={() => setVariants(n)}
                                >
                                  {n}
                                </button>
                              ))}
                            </span>
                          </div>
                        </div>
                      </InspectorSection>
                    </>
                  )}
                </>
              )}

              {!session && sessions.length > 0 && (
                <OpenSessions
                  sessions={sessions}
                  allJobs={allJobs}
                  onResume={(s) => {
                    resetView();
                    if (s.mode === "create") {
                      setMode("create");
                      setTileable(!!s.create?.tileable);
                      setCreateSessionId(s.id);
                    } else {
                      setMode("edit");
                      setSelectedId(s.assetId ?? null);
                    }
                  }}
                />
              )}
            </>
          )}
        </div>

        {!noImage && !uploadMode && (
          <div className="studio-run">
            {activeEngine === "builtin" ? (
              <>
                {runReason ? (
                  <p className="studio-run-reason">{runReason}</p>
                ) : (
                  <p className="studio-estimate faint">
                    <span>{runEstimate("builtin", 1)}</span>
                  </p>
                )}
                <span className="studio-run-row">
                  {session && last > 0 && (
                    <button
                      type="button"
                      className="ghost"
                      disabled={busy}
                      title={`Drop ${versionName(last)} and go back to ${versionName(last - 1)}`}
                      onClick={undo}
                    >
                      Undo
                    </button>
                  )}
                  <button
                    type="button"
                    className="primary studio-run-button"
                    disabled={!canApply}
                    onClick={() => void applyOp()}
                  >
                    {runButtonLabel({
                      creatingNew,
                      version: last,
                      engine: "builtin",
                      count: 1,
                      opLabel: builtinOp(opId)?.label ?? opId,
                    })}
                  </button>
                </span>
              </>
            ) : (
              <>
                {runReason ? (
                  <p className="studio-run-reason">{runReason}</p>
                ) : (
                  <p className="studio-estimate faint">
                    <span>
                      {atLimit
                        ? `${MAX_RUNNING_GENERATIVE} edits are running; wait for one.`
                        : runEstimate("openai", count)}
                    </span>
                    {runningCount > 0 && (
                      <span className="mono">
                        {runningCount}/{MAX_RUNNING_GENERATIVE} running
                      </span>
                    )}
                  </p>
                )}
                <button
                  type="button"
                  className="primary studio-run-button"
                  disabled={!canRun}
                  title={generativeOk && !instruction.trim() ? "Describe it first" : undefined}
                  onClick={() => void run()}
                >
                  {runButtonLabel({ creatingNew, version: last, engine: "openai", count })}
                  <kbd className="kbd">⌘↵</kbd>
                </button>
              </>
            )}
            {actionError && <p className="error-text small studio-run-error">{actionError}</p>}
          </div>
        )}
      </aside>
    </div>
  );
}

/** Name, format and background of a new image, fixed once its session opens. */
/** Background mode: the tile's name and the presets that fill in the description. */
function BackgroundSettings(props: {
  name: string;
  disabled: boolean;
  onName: (v: string) => void;
  onPreset: (p: (typeof BACKGROUND_PRESETS)[number]) => void;
}) {
  return (
    <InspectorSection title="New background">
      <div className="props studio-props">
        <label>
          Name
          <input
            type="text"
            value={props.name}
            maxLength={60}
            placeholder="e.g. night sky"
            disabled={props.disabled}
            onChange={(e) => props.onName(e.target.value)}
          />
        </label>
      </div>
      <div className="studio-presets" role="group" aria-label="Presets">
        {BACKGROUND_PRESETS.map((p) => (
          <button key={p.name} type="button" disabled={props.disabled} onClick={() => props.onPreset(p)}>
            {p.label}
          </button>
        ))}
      </div>
      <p className="faint small">
        Square and opaque, black and grey on white; the seam is fixed after each result. Saved results go to
        backgrounds/ and can be added as a layer (Layout → Layers → +).
      </p>
    </InspectorSection>
  );
}

function NewImageSettings(props: {
  name: string;
  size: CreateSize;
  background: CreateBackground;
  disabled: boolean;
  onName: (v: string) => void;
  onSize: (v: CreateSize) => void;
  onBackground: (v: CreateBackground) => void;
}) {
  return (
    <InspectorSection title="New image">
      <div className="props studio-props">
        <label>
          Name
          <input
            type="text"
            value={props.name}
            maxLength={60}
            placeholder="e.g. red triangle"
            disabled={props.disabled}
            onChange={(e) => props.onName(e.target.value)}
          />
        </label>
        <label>
          Format
          <select
            value={props.size}
            disabled={props.disabled}
            onChange={(e) => props.onSize(e.target.value as CreateSize)}
          >
            {CREATE_SIZES.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          Background
          <select
            value={props.background}
            disabled={props.disabled}
            onChange={(e) => props.onBackground(e.target.value as CreateBackground)}
          >
            {CREATE_BACKGROUNDS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
      </div>
    </InspectorSection>
  );
}

/** Sessions still open on other images (or new images), to pick up again. */
function OpenSessions({
  sessions,
  allJobs,
  onResume,
}: {
  sessions: readonly EditSession[];
  allJobs: readonly EditJob[];
  onResume: (s: EditSession) => void;
}) {
  return (
    <InspectorSection title="Open sessions" note={<span className="mono">{sessions.length}</span>}>
      <ul className="studio-open-sessions">
        {sessions.map((s) => {
          const n = s.versions.length;
          const results = sessionJobs(allJobs, s.id).length;
          return (
            <li key={s.id}>
              <button type="button" className="ghost small-button" onClick={() => onResume(s)}>
                <span>{s.mode === "edit" ? s.assetId : `new: ${s.create?.name || "image"}`}</span>
                <span className="faint mono">
                  {n} version{n === 1 ? "" : "s"} · {results} result{results === 1 ? "" : "s"}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </InspectorSection>
  );
}

/** The way to Settings → Image generation when only the OpenAI key is missing. */
function KeySetup({ creating = false }: { creating?: boolean }) {
  return (
    <section className="studio-keycard" aria-label="Set up GPT Image">
      <span className="studio-keycard-icon" aria-hidden="true">
        <KeyIcon />
      </span>
      <div className="studio-keycard-text">
        <strong>{creating ? "New images need GPT Image" : "Set up GPT Image"}</strong>
        <p>
          Bring your own OpenAI API key and GPT Image redraws your references into your own design. Settings
          explains step by step how to get one; the built-in tools under Edit work without it.
        </p>
        <a className="button" href={KEY_HREF}>
          Open Settings → Image generation
        </a>
      </div>
    </section>
  );
}

function InspectorSection({
  title,
  note,
  children,
}: {
  title: string;
  note?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="studio-section">
      <h3 className="props-head">
        {title}
        {note && <span className="props-head-note">{note}</span>}
      </h3>
      {children}
    </section>
  );
}
