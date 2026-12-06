// Electron main process of the desktop apps (docs/adr/0015-desktop-app.md). It runs the same server as
// `npm run serve` (server/standalone.ts) on 127.0.0.1 with a free port, serving the built page from
// dist/, and shows it in one locked-down window. The OpenAI key stays here: it is stored encrypted
// with safeStorage (desktop/keyStore.ts) and handed to the server through a key provider.
// One module for both apps (docs/adr/0031-stencil-studio.md): desktop/main.ts starts the planner,
// desktop/stencil.ts Stencil Studio; they differ only in the DesktopApp they pass.
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  nativeTheme,
  safeStorage,
  session,
  ShareMenu,
  shell,
  type IpcMainInvokeEvent,
  type MenuItemConstructorOptions,
  type OpenDialogOptions,
  type WebContents,
} from "electron";
import { existsSync } from "node:fs";
import { rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { createContext, readEnv, type Flavour } from "../server/context.ts";
import { startServer, staticFile, STENCIL_PAGE } from "../server/standalone.ts";
import type { PickOptions } from "../src/desktop/bridge.ts";
import { isTheme, type Theme } from "../src/ui/theme.ts";
import { CHANNELS } from "./channels.ts";
import { checkExportImage, writeShareFile } from "./exportFiles.ts";
import { KeyStore, type SafeStorageLike } from "./keyStore.ts";
import {
  ALLOWED_PERMISSIONS,
  CONTENT_SECURITY_POLICY,
  isAllowedRequest,
  isAppUrl,
  isExternalUrl,
} from "./navigation.ts";
import { loadTheme, saveTheme, THEME_ARG, windowBackground } from "./themeFile.ts";

/** What makes one desktop app: its name (also its settings folder), the server flavour and its page. */
export type DesktopApp = { name: string; flavour: Flavour; page: string };

export const PLANNER_APP: DesktopApp = { name: "Tattoo Planner", flavour: "planner", page: "index.html" };
export const STENCIL_APP: DesktopApp = { name: "Stencil Studio", flavour: "stencil", page: STENCIL_PAGE };

let APP_NAME = PLANNER_APP.name;
/** dist-desktop/desktop/ → the app folder (the checkout, or app.asar in the packaged app). */
const APP_ROOT = path.resolve(import.meta.dirname, "..", "..");
const PRELOAD = path.join(import.meta.dirname, "preload.cjs");

let mainWindow: BrowserWindow | null = null;
let server: { url: string; close: () => Promise<void> } | null = null;
let origin = "";
let theme: Theme = "system";
let themeFile = "";

/** Follows the page's theme: native controls and menus via nativeTheme, and the window background. */
function applyNativeTheme(next: Theme) {
  theme = next;
  // Electron's themeSource uses the same names ("system" | "light" | "dark").
  nativeTheme.themeSource = next;
  mainWindow?.setBackgroundColor(windowBackground(next, nativeTheme.shouldUseDarkColors));
}

function backendName(): string {
  if (process.platform === "darwin") return "macOS Keychain";
  if (process.platform === "win32") return "Windows Data Protection";
  return `system keyring (${safeStorage.getSelectedStorageBackend()})`;
}

/** safeStorage, except that Linux's "basic_text" fallback (a fixed password) does not count as encryption. */
function systemSafeStorage(): SafeStorageLike {
  const weak = () =>
    process.platform === "linux" &&
    ["basic_text", "unknown"].includes(safeStorage.getSelectedStorageBackend());
  return {
    isAsyncEncryptionAvailable: async () => !weak() && (await safeStorage.isAsyncEncryptionAvailable()),
    encryptStringAsync: (plain) => safeStorage.encryptStringAsync(plain),
    decryptStringAsync: (encrypted) => safeStorage.decryptStringAsync(encrypted),
  };
}

/** Where a shared image waits for the share menu; emptied on the next share and on quit. */
function shareFolder(): string {
  return path.join(app.getPath("temp"), `${APP_NAME} share`);
}

/** Every IPC call: only from the planner's own page, answered as `{ ok, value }` / `{ ok: false, message }`. */
function handle(channel: string, fn: (...args: unknown[]) => unknown) {
  ipcMain.handle(channel, async (event: IpcMainInvokeEvent, ...args: unknown[]) => {
    if (!isAppUrl(event.senderFrame?.url ?? "", origin)) return { ok: false, message: "not allowed" };
    try {
      return { ok: true, value: (await fn(...args)) ?? null };
    } catch (e) {
      return { ok: false, message: e instanceof Error ? e.message : "failed" };
    }
  });
}

function registerIpc(keys: KeyStore) {
  handle(CHANNELS.pickFolder, async (raw) => {
    const opts = (raw ?? {}) as Partial<PickOptions>;
    const options: OpenDialogOptions = {
      title: typeof opts.title === "string" ? opts.title.slice(0, 200) : "Choose a folder",
      buttonLabel: opts.purpose === "create" ? "Choose location" : "Open",
      properties: ["openDirectory", "createDirectory"],
    };
    const result = mainWindow
      ? await dialog.showOpenDialog(mainWindow, options)
      : await dialog.showOpenDialog(options);
    return result.canceled ? null : (result.filePaths[0] ?? null);
  });
  handle(CHANNELS.revealInFinder, (p) => {
    if (typeof p !== "string" || !path.isAbsolute(p) || !existsSync(p))
      throw new Error("no such file or folder");
    shell.showItemInFolder(p);
  });
  handle(CHANNELS.openExternal, async (url) => {
    if (typeof url !== "string" || !isExternalUrl(url))
      throw new Error("only https links open outside the app");
    await shell.openExternal(url);
  });
  handle(CHANNELS.getKeyStatus, () => keys.status());
  handle(CHANNELS.setOpenAIKey, (key) => keys.set(key));
  handle(CHANNELS.clearOpenAIKey, () => keys.clear());
  // Export and share of a PNG the page made (docs/adr/0031-stencil-studio.md).
  handle(CHANNELS.saveImage, async (raw) => {
    const image = checkExportImage(raw);
    const options = {
      title: "Export image",
      defaultPath: path.join(app.getPath("downloads"), image.name),
      buttonLabel: "Export",
      filters: [{ name: "PNG image", extensions: ["png"] }],
    };
    const result = mainWindow
      ? await dialog.showSaveDialog(mainWindow, options)
      : await dialog.showSaveDialog(options);
    if (result.canceled || !result.filePath) return null;
    const file = /\.png$/i.test(result.filePath) ? result.filePath : `${result.filePath}.png`;
    await writeFile(file, image.data);
    return file;
  });
  handle(CHANNELS.shareImage, async (raw) => {
    if (process.platform !== "darwin") throw new Error("Sharing needs macOS.");
    const image = checkExportImage(raw);
    const file = await writeShareFile(shareFolder(), image);
    new ShareMenu({ filePaths: [file] }).popup(mainWindow ? { window: mainWindow } : {});
  });
  handle(CHANNELS.setTheme, async (next) => {
    if (!isTheme(next)) throw new Error("unknown theme");
    applyNativeTheme(next);
    await saveTheme(themeFile, next);
  });
}

/** Navigation rules for every window and frame: stay on the local server, https links go to the browser. */
function guard(contents: WebContents) {
  const leave = (event: { preventDefault: () => void }, url: string) => {
    if (isAppUrl(url, origin)) return;
    event.preventDefault();
    if (isExternalUrl(url)) void shell.openExternal(url);
  };
  contents.on("will-navigate", leave);
  contents.on("will-redirect", leave);
  contents.on("will-attach-webview", (event) => event.preventDefault());
  contents.setWindowOpenHandler(({ url }) => {
    if (isExternalUrl(url)) void shell.openExternal(url);
    return { action: "deny" };
  });
}

function lockDownSession() {
  const ses = session.defaultSession;
  ses.setPermissionRequestHandler((_wc, permission, callback) =>
    callback(ALLOWED_PERMISSIONS.has(permission)),
  );
  ses.setPermissionCheckHandler((_wc, permission) => ALLOWED_PERMISSIONS.has(permission));
  // No remote content: the page may load only from its own server (OpenAI is called by the server).
  ses.webRequest.onBeforeRequest({ urls: ["<all_urls>"] }, (details, callback) =>
    callback({ cancel: !isAllowedRequest(details.url, origin) }),
  );
  ses.webRequest.onHeadersReceived({ urls: [`${origin}/*`] }, (details, callback) =>
    callback({
      responseHeaders: { ...details.responseHeaders, "Content-Security-Policy": [CONTENT_SECURITY_POLICY] },
    }),
  );
}

function buildMenu() {
  const isMac = process.platform === "darwin";
  const template: MenuItemConstructorOptions[] = [
    ...(isMac ? [{ role: "appMenu" } as const] : []),
    { role: "fileMenu" },
    // Standard roles, so copy, paste, undo and select all work in text fields.
    { role: "editMenu" },
    { role: "viewMenu" },
    { role: "windowMenu" },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function createWindow() {
  if (!server) return;
  const win = new BrowserWindow({
    title: APP_NAME,
    width: 1440,
    height: 900,
    minWidth: 960,
    minHeight: 600,
    show: false,
    // The page's --bg, so neither theme flashes before the first paint.
    backgroundColor: windowBackground(theme, nativeTheme.shouldUseDarkColors),
    webPreferences: {
      preload: PRELOAD,
      // The stored theme for public/theme-init.js, via the preload (window.tattooDesktop.initialTheme).
      additionalArguments: [`${THEME_ARG}${theme}`],
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      webviewTag: false,
      navigateOnDragDrop: false,
      spellcheck: false,
    },
  });
  win.once("ready-to-show", () => win.show());
  win.on("closed", () => {
    if (mainWindow === win) mainWindow = null;
  });
  mainWindow = win;
  void win.loadURL(server.url);
}

async function main(desktopApp: DesktopApp) {
  // The same settings folder for `npm run desktop` and the installed app:
  // ~/Library/Application Support/<name> on macOS.
  app.setName(APP_NAME);
  app.setPath("userData", path.join(app.getPath("appData"), APP_NAME));
  // Every renderer sandboxed, also DevTools. `--no-sandbox` (needed to run as root, e.g. in a Linux
  // container smoke test) turns the OS sandbox off, which enableSandbox() would refuse.
  if (!app.commandLine.hasSwitch("no-sandbox")) app.enableSandbox();
  if (!app.requestSingleInstanceLock()) {
    app.quit();
    return;
  }
  app.on("second-instance", () => {
    if (!mainWindow) return createWindow();
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });
  app.on("web-contents-created", (_event, contents) => guard(contents));

  await app.whenReady();
  const userData = app.getPath("userData");
  themeFile = path.join(userData, "theme.json");
  applyNativeTheme(await loadTheme(themeFile));
  // "system" and the OS switches: repaint the window behind the page too.
  nativeTheme.on("updated", () =>
    mainWindow?.setBackgroundColor(windowBackground(theme, nativeTheme.shouldUseDarkColors)),
  );
  const keys = new KeyStore({
    file: path.join(userData, "openai-key.bin"),
    safeStorage: systemSafeStorage(),
    backend: backendName(),
  });
  await keys.load();
  // A checkout (`npm run desktop`) reads its .env like `npm run serve`; the installed app only the
  // environment it was started with.
  const env = app.isPackaged ? { ...process.env } : readEnv(APP_ROOT);
  const context = createContext({
    flavour: desktopApp.flavour,
    env,
    root: APP_ROOT,
    configFile: path.join(userData, "config.json"),
    openaiKey: () => keys.get(),
    // "Move to Trash" in the Assets tab: the system Trash, with Put Back.
    trashItem: (file) => shell.trashItem(file),
  });
  const dist = path.join(APP_ROOT, "dist");
  if (!(await staticFile(dist, "/", desktopApp.page))) {
    dialog.showErrorBox(
      APP_NAME,
      `The app's page is missing (dist/${desktopApp.page}). Run \`npm run build\` first.`,
    );
    app.exit(1);
    return;
  }
  try {
    server = await startServer({ context, dist, port: 0, index: desktopApp.page });
  } catch (e) {
    dialog.showErrorBox(
      APP_NAME,
      `${APP_NAME} could not start: ${e instanceof Error ? e.message : String(e)}`,
    );
    app.exit(1);
    return;
  }
  origin = new URL(server.url).origin;
  lockDownSession();
  registerIpc(keys);
  buildMenu();
  createWindow();

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });
  let closing = false;
  app.on("before-quit", (event) => {
    if (closing || !server) return;
    // Stop running edits and remove their working folders before the process ends.
    event.preventDefault();
    closing = true;
    void Promise.allSettled([server.close(), rm(shareFolder(), { recursive: true, force: true })]).finally(
      () => app.quit(),
    );
  });
}

/** Starts the desktop app; called once by its entry module. */
export function runDesktopApp(desktopApp: DesktopApp): void {
  APP_NAME = desktopApp.name;
  void main(desktopApp);
}
