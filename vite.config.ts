import path from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv, type Plugin } from "vite";
import { createApi, type ApiContext } from "./server/api.ts";
import { createContext } from "./server/context.ts";
import { STENCIL_PAGE } from "./server/standalone.ts";

/** Mounts the planner's API (server/api.ts) in the dev server and in `vite preview`. */
function apiPlugin(context: ApiContext): Plugin {
  return {
    name: "tattoo-planner-api",
    configureServer(server) {
      const api = createApi(context);
      server.httpServer?.on("close", () => void api.close());
      server.middlewares.use(api);
    },
    configurePreviewServer(server) {
      const api = createApi(context);
      server.httpServer.on("close", () => void api.close());
      server.middlewares.use(api);
    },
  };
}

/**
 * Stencil Studio (`vite --mode stencil`, docs/adr/0031-stencil-studio.md): its own page at `/`.
 * The build always holds both pages; each server picks its own.
 */
function stencilPagePlugin(): Plugin {
  const rewrite = (req: { url?: string }) => {
    const [p, q] = (req.url ?? "/").split("?");
    if (p === "/" || p === "/index.html") req.url = `/${STENCIL_PAGE}${q ? `?${q}` : ""}`;
  };
  return {
    name: "stencil-studio-page",
    configureServer(server) {
      server.middlewares.use((req, _res, next) => {
        rewrite(req);
        next();
      });
    },
    configurePreviewServer(server) {
      server.middlewares.use((req, _res, next) => {
        rewrite(req);
        next();
      });
    },
  };
}

export default defineConfig(({ mode }) => {
  const root = import.meta.dirname;
  const stencil = mode === "stencil";
  // Prefix "TATTOO_" keeps the variable server-side: Vite only exposes VITE_* to the browser.
  // Variables already set in the shell win over .env.
  const env = { ...loadEnv(mode, root, "TATTOO_"), ...process.env };
  const context = createContext({ env, root, flavour: stencil ? "stencil" : "planner" });
  return {
    plugins: [react(), ...(stencil ? [stencilPagePlugin()] : []), apiPlugin(context)],
    build: {
      rollupOptions: {
        input: { main: path.join(root, "index.html"), stencil: path.join(root, STENCIL_PAGE) },
      },
    },
    server: {
      // Local only (docs/history/project-brief.md §10.2): never listen on the network.
      host: "127.0.0.1",
      port: stencil ? 4330 : 4320,
      cors: false,
    },
    preview: { host: "127.0.0.1", port: stencil ? 4331 : 4321 },
  };
});
