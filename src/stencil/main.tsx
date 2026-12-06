// Stencil Studio's page (stencil.html, docs/adr/0031-stencil-studio.md): the planner's Image studio
// on its own, with the library instead of projects.
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/inter/wght.css";
import "@fontsource/jetbrains-mono/400.css";
import "@fontsource/jetbrains-mono/500.css";
import "../styles.css";
import "../styles/shell.css";
import "../styles/start.css";
import "../styles/layout.css";
import "../styles/viewer.css";
import "../styles/library.css";
import "../styles/pages.css";
import { themeStore } from "../ui/useTheme.ts";
import { libraryStatus, type LibraryStatus } from "./library.ts";
import { StencilApp } from "./StencilApp.tsx";

const root = document.getElementById("root");
if (!root) throw new Error("missing #root element");
themeStore();

// The first request creates the library on a first start (server/library.ts).
void libraryStatus().then(
  (status) => render(status, null),
  (e: unknown) => render(null, String(e)),
);

function render(status: LibraryStatus | null, error: string | null) {
  createRoot(root!).render(
    <StrictMode>
      <StencilApp library={status} loadError={error} />
    </StrictMode>,
  );
}
