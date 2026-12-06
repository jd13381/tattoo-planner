// Entry of the Stencil Studio desktop app (docs/adr/0031-stencil-studio.md); its electron-builder
// configuration points "main" here. Everything else is shared with the planner in desktop/app.ts.
import { runDesktopApp, STENCIL_APP } from "./app.ts";

runDesktopApp(STENCIL_APP);
