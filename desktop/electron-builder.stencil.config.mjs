// electron-builder configuration of Stencil Studio (docs/adr/0031-stencil-studio.md): the planner's
// configuration (desktop/electron-builder.config.mjs) with its own name, app id, icon, entry and DMG
// names. `npm run dist:mac:stencil` builds one DMG per architecture into release/stencil/ (never committed).
// Both apps ship the same files; the entry decides which one starts.
import planner from "./electron-builder.config.mjs";

const NAME = "Stencil Studio";
const ARTIFACT = "Stencil-Studio-${version}-${arch}.${ext}";

/** @type {import("electron-builder").Configuration} */
const config = {
  ...planner,
  appId: "dev.tattooplanner.stencil",
  productName: NAME,
  copyright: "Copyright © 2026 the Tattoo Planner authors",
  // The planner's package.json, with Stencil Studio's entry and name.
  extraMetadata: { main: "dist-desktop/desktop/stencil.js", productName: NAME },
  directories: {
    ...planner.directories,
    // Its own folder: electron-builder replaces release/mac*/ on every run.
    output: "release/stencil",
    // Drawn by `node scripts/desktop-icon.mjs --stencil`; no binary image is committed.
    buildResources: "dist-desktop/build-stencil",
  },
  // No sample project: Stencil Studio has none.
  files: planner.files.filter((f) => !f.startsWith("samples/")),
  mac: {
    ...planner.mac,
    icon: "dist-desktop/build-stencil/icon.png",
    artifactName: ARTIFACT,
  },
  dmg: { ...planner.dmg, artifactName: ARTIFACT },
  linux: { ...planner.linux, icon: "dist-desktop/build-stencil/icon.png", executableName: "stencil-studio" },
};

export default config;
