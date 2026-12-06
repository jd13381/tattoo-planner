// Builds the API context from the environment: shared by vite.config.ts, server/standalone.ts and
// the scripts, so every way of starting the planner resolves the project the same way.
import { existsSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseEnv } from "node:util";
import type { ApiContext } from "./api.ts";
import { resolveDataDir } from "./dataDir.ts";
import { defaultLibraryDir, Library, stencilHome } from "./library.ts";
import { SAMPLE_FOLDER } from "./project/sample.ts";
import { ProjectStore } from "./project/store.ts";
import { userConfigFile } from "./project/userConfig.ts";
import { SAVED_KEY_FILE, settingsFromEnv, type Env, type KeyProvider } from "./settings.ts";
import { defaultTrasher, systemTrasher } from "./trash.ts";

/** The checkout's git-ignored .env merged under the shell environment (the shell wins), as Vite does. */
export function readEnv(root: string, shell: Env = process.env): Env {
  const file = path.join(root, ".env");
  const fromFile = existsSync(file) ? parseEnv(readFileSync(file, "utf8")) : {};
  return { ...fromFile, ...shell };
}

/** Which app the server runs for: the planner, or Stencil Studio (docs/adr/0031-stencil-studio.md). */
export type Flavour = "planner" | "stencil";

export type ContextOptions = {
  /** Default "planner". */
  flavour?: Flavour;
  env: Env;
  /** The app folder (the git checkout): relative TATTOO_DATA_DIR values and the legacy config/. */
  root: string;
  /** Defaults: os.homedir() and userConfigFile(env, home); tests pass temp paths. */
  home?: string;
  configFile?: string;
  /** The read-only sample project; default <root>/samples/demo when it exists. */
  sampleDir?: string | null;
  /** The desktop shell's Keychain key; wins over TATTOO_OPENAI_API_KEY when it returns one. */
  openaiKey?: KeyProvider;
  /** The desktop shell's system Trash (Electron shell.trashItem); default: defaultTrasher in server/trash.ts. */
  trashItem?: (file: string) => Promise<void>;
};

export function createContext(opts: ContextOptions): ApiContext {
  return opts.flavour === "stencil" ? stencilContext(opts) : plannerContext(opts);
}

/**
 * Stencil Studio: no TATTOO_DATA_DIR, no sample, no legacy config/; one library in the app's own
 * settings folder, which also holds config.json and, outside the desktop app, the saved key.
 */
function stencilContext({
  env,
  home = os.homedir(),
  configFile,
  openaiKey,
  trashItem,
}: ContextOptions): ApiContext {
  const appHome = stencilHome(env, home);
  const config = configFile ?? path.join(appHome, "config.json");
  const projects = new ProjectStore({
    envDir: null,
    configFile: config,
    home,
    legacyConfigDir: null,
    sampleDir: null,
  });
  const settings = settingsFromEnv(env, openaiKey, {
    file: openaiKey ? null : path.join(path.dirname(config), SAVED_KEY_FILE),
    configFile: config,
  });
  return {
    projects,
    home,
    settings,
    trash: trashItem ? systemTrasher(trashItem) : defaultTrasher(process.platform, home),
    library: new Library({
      store: projects,
      configFile: config,
      defaultDir: defaultLibraryDir(path.dirname(config)),
      home,
    }),
  };
}

function plannerContext({
  env,
  root,
  home = os.homedir(),
  configFile,
  sampleDir,
  openaiKey,
  trashItem,
}: ContextOptions): ApiContext {
  const config = configFile ?? userConfigFile(env, home);
  const legacyConfigDir = path.join(root, "config");
  // Resolved against the app folder, never the working directory: in the desktop app that is app.asar.
  const bundledSample = path.join(root, SAMPLE_FOLDER);
  const projects = new ProjectStore({
    envDir: resolveDataDir(env, root, home),
    configFile: config,
    home,
    legacyConfigDir: existsSync(legacyConfigDir) ? legacyConfigDir : null,
    sampleDir: sampleDir !== undefined ? sampleDir : existsSync(bundledSample) ? bundledSample : null,
  });
  // A key saved in Settings when run from a checkout lives next to the user config; the desktop app
  // keeps its key in the Keychain instead (docs/adr/0016-openai-key-check.md).
  const settings = settingsFromEnv(env, openaiKey, {
    file: openaiKey ? null : path.join(path.dirname(config), SAVED_KEY_FILE),
    configFile: config,
  });
  return {
    projects,
    home,
    settings,
    trash: trashItem ? systemTrasher(trashItem) : defaultTrasher(process.platform, home),
  };
}
