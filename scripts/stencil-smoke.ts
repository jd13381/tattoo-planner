#!/usr/bin/env node
// End-to-end smoke test of Stencil Studio (docs/adr/0031-stencil-studio.md): `npm run smoke:stencil`.
//
// Starts Stencil Studio's dev server with a throwaway settings folder (TATTOO_STENCIL_HOME), then in
// a real Chromium: uploads a drawn test image, applies "Line art", exports the version mirrored and
// checks the download, restarts the server and checks that the editing session is still there.
// Nothing is sent to OpenAI (no key), nothing is written outside the temp folder.
//
// Needs a Chromium for Playwright once: `npx playwright install chromium` (or SCREENSHOTS_CHROMIUM).
import react from "@vitejs/plugin-react";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, type Page } from "playwright";
import { createServer, type ViteDevServer } from "vite";
import { createApi, type Api } from "../server/api.ts";
import { createContext } from "../server/context.ts";
import { decodePng, encodePng } from "../server/png.ts";
import { STENCIL_PAGE } from "../server/standalone.ts";

const root = join(import.meta.dirname, "..");

function check(ok: unknown, what: string): asserts ok {
  if (!ok) throw new Error(`stencil smoke: ${what}`);
  console.log(`ok: ${what}`);
}

/** A 60 × 40 test image: a black bar on the left, white elsewhere. Mirrored, the bar is on the right. */
function testImage(): Buffer {
  const w = 60;
  const h = 40;
  const rgba = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const v = x < 10 ? 0 : 255;
      rgba.set([v, v, v, 255], i);
    }
  return encodePng(w, h, rgba);
}

async function start(home: string): Promise<{ url: string; server: ViteDevServer; api: Api }> {
  const context = createContext({
    flavour: "stencil",
    env: { TATTOO_STENCIL_HOME: home, HOME: home },
    root,
    home,
  });
  const api = createApi(context);
  const server = await createServer({
    configFile: false,
    root,
    logLevel: "warn",
    plugins: [
      react(),
      {
        name: "stencil-smoke",
        configureServer: (s) => {
          s.middlewares.use((req, _res, next) => {
            if (req.url === "/" || req.url === "/index.html") req.url = `/${STENCIL_PAGE}`;
            next();
          });
          s.middlewares.use(api);
        },
      },
    ],
    server: { host: "127.0.0.1", port: 0 },
  });
  await server.listen();
  const url = server.resolvedUrls?.local[0];
  if (!url) throw new Error("the dev server did not report its address");
  return { url, server, api };
}

async function stop(s: { server: ViteDevServer; api: Api }) {
  await s.server.close();
  await s.api.close();
}

async function main() {
  const temp = await mkdtemp(join(tmpdir(), "stencil-smoke-"));
  const home = join(temp, "app");
  const image = join(temp, "bar.png");
  await writeFile(image, testImage());
  const browser = await chromium.launch({ executablePath: process.env.SCREENSHOTS_CHROMIUM || undefined });
  let running = await start(home);
  try {
    const page: Page = await browser.newPage({
      viewport: { width: 1400, height: 860 },
      acceptDownloads: true,
    });
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    await page.goto(running.url);
    await page.getByRole("heading", { name: "Stencil Studio" }).waitFor();
    check((await page.title()) === "Stencil Studio", "Stencil Studio's page at /");

    await page.getByRole("button", { name: "Upload", exact: true }).click();
    await page.locator("input[type=file]").first().setInputFiles(image);
    await page.getByText("Uploaded", { exact: false }).first().waitFor();
    check(true, "upload into the library");

    await page.getByText("Line art", { exact: true }).click();
    await page.getByRole("button", { name: /^Apply Line art/ }).click();
    await page
      .getByText(/^Editing /)
      .first()
      .waitFor();
    check(true, "a built-in operation starts a session with version 1");

    await page.getByRole("button", { name: "Export", exact: true }).click();
    await page.getByLabel("Mirror left to right").check();
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("button", { name: "Download PNG" }).click(),
    ]);
    const saved = join(temp, "export.png");
    await download.saveAs(saved);
    const png = decodePng(await readFile(saved));
    const at = (x: number) => png.rgba[(20 * png.width + x) * 4]!;
    check(/-mirrored\.png$/.test(download.suggestedFilename()), "the export is named …-mirrored.png");
    check(png.width === 60 && at(55) < 128 && at(5) > 128, "the export is the mirrored image");

    // A restart keeps the session (sessions on disk).
    await stop(running);
    running = await start(home);
    await page.goto(running.url);
    await page.getByText("bar", { exact: false }).first().click();
    await page
      .getByText(/^Editing /)
      .first()
      .waitFor();
    check(
      await page.getByText("Unsaved versions are kept until you close the session").isVisible(),
      "the session survives a restart",
    );
    check(errors.length === 0, `no page errors${errors.length ? `: ${errors.join("; ")}` : ""}`);
  } finally {
    await browser.close();
    await stop(running);
    await rm(temp, { recursive: true, force: true });
  }
}

await main();
