// Editing sessions that survive a restart (docs/adr/0031-stencil-studio.md, option A of the plan):
// Stencil Studio keeps the open sessions, their versions and results in `<library>/.sessions/`, so
// closing the app no longer throws unsaved versions away. The planner keeps them in memory as before
// (ADR 0010). The dot folder is skipped by the scan, so nothing in it is ever catalogued.
//
//   .sessions/state.json       the sessions and the jobs (paths relative to work/)
//   .sessions/work/<folder>/   each job's working folder (input, references, output), as in os.tmpdir()
import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Asset } from "../src/assets/manifest.ts";
import type { PromptReference } from "../src/edits/openai.ts";
import type { CreateBackground, CreateSize, EditJob, EditSession } from "../src/edits/types.ts";

export const SESSIONS_FOLDER = ".sessions";
const STATE_FILE = "state.json";
const WORK_FOLDER = "work";
const VERSION = 1;

/** A job as it is written: its working folder by name, its files by name inside it. */
export type StoredJob = {
  info: EditJob;
  asset: Asset;
  folder: string;
  /** Empty for a new image without an input. */
  input: string;
  output?: string;
  refs: { fileName: string; mimeType: string; prompt: PromptReference }[];
  create?: { size: CreateSize; background: CreateBackground };
};

export type Snapshot = {
  version: number;
  sessions: EditSession[];
  jobs: StoredJob[];
  /** Per session: the PNG copy of a non-PNG original (folder and file name). */
  sources: Record<string, { folder: string; file: string }>;
};

export function sessionsDir(project: string): string {
  return path.join(project, SESSIONS_FOLDER);
}

export function workDir(project: string): string {
  return path.join(project, SESSIONS_FOLDER, WORK_FOLDER);
}

/** A plain folder or file name (no separators, no dot-dot): anything else in a state file is ignored. */
function plainName(x: unknown): x is string {
  return typeof x === "string" && x !== "" && x !== "." && x !== ".." && !/[/\\\0]/.test(x);
}

/**
 * Reads the state file; null when there is none or it cannot be used (a newer version, broken JSON).
 * Entries with unsafe names are dropped, so a hand-edited file can never point outside work/.
 */
export async function readSnapshot(project: string): Promise<Snapshot | null> {
  let raw: unknown;
  try {
    raw = JSON.parse(await readFile(path.join(sessionsDir(project), STATE_FILE), "utf8"));
  } catch {
    return null;
  }
  if (typeof raw !== "object" || raw === null) return null;
  const s = raw as Partial<Snapshot>;
  if (s.version !== VERSION || !Array.isArray(s.sessions) || !Array.isArray(s.jobs)) return null;
  const jobs = s.jobs.filter(
    (j): j is StoredJob =>
      typeof j === "object" &&
      j !== null &&
      typeof j.info?.id === "string" &&
      typeof j.asset?.id === "string" &&
      plainName(j.folder) &&
      (j.input === "" || plainName(j.input)) &&
      (j.output === undefined || plainName(j.output)) &&
      Array.isArray(j.refs) &&
      j.refs.every((r) => plainName(r?.fileName)),
  );
  const sources: Snapshot["sources"] = {};
  for (const [id, v] of Object.entries(s.sources ?? {}))
    if (plainName(v?.folder) && plainName(v?.file)) sources[id] = v;
  const sessions = s.sessions.filter(
    (x): x is EditSession => typeof x?.id === "string" && Array.isArray(x.versions),
  );
  return { version: VERSION, sessions, jobs, sources };
}

export async function writeSnapshot(project: string, snapshot: Omit<Snapshot, "version">): Promise<void> {
  const dir = sessionsDir(project);
  await mkdir(dir, { recursive: true });
  const file = path.join(dir, STATE_FILE);
  const tmp = `${file}.tmp-${process.pid}`;
  await writeFile(tmp, `${JSON.stringify({ version: VERSION, ...snapshot })}\n`, "utf8");
  await rename(tmp, file);
}

/**
 * What a snapshot restores: running jobs did not survive the restart and become failed; sessions
 * keep only versions whose job is still there; jobs of sessions that are gone are dropped.
 */
export function restore(snapshot: Snapshot): Snapshot {
  const sessionIds = new Set(snapshot.sessions.map((s) => s.id));
  const jobs = snapshot.jobs
    .filter(
      (j) => j.info.state !== "discarded" && j.info.session !== undefined && sessionIds.has(j.info.session),
    )
    .map((j) =>
      j.info.state === "running"
        ? {
            ...j,
            info: {
              ...j.info,
              state: "failed" as const,
              error: "Stopped when the app closed. Run it again.",
              finishedAt: j.info.finishedAt ?? new Date().toISOString(),
            },
          }
        : j,
    );
  const ready = new Set(
    jobs
      .filter((j) => (j.info.state === "done" || j.info.state === "kept") && j.output)
      .map((j) => j.info.id),
  );
  // A version whose job is gone ends the stack there (later versions were made from it).
  const sessions = snapshot.sessions.map((s) => {
    const missing = s.versions.findIndex((v) => !ready.has(v));
    return missing === -1 ? s : { ...s, versions: s.versions.slice(0, missing) };
  });
  const sources = Object.fromEntries(Object.entries(snapshot.sources).filter(([id]) => sessionIds.has(id)));
  return { version: VERSION, sessions, jobs, sources };
}

/** Removes working folders that no job or source names any more (left by a crash or an old version). */
export async function removeOrphans(project: string, keep: ReadonlySet<string>): Promise<void> {
  let entries: string[];
  try {
    entries = await readdir(workDir(project));
  } catch {
    return;
  }
  await Promise.all(
    entries
      .filter((e) => !keep.has(e))
      .map((e) => rm(path.join(workDir(project), e), { recursive: true, force: true })),
  );
}
