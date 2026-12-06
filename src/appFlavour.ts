// Which app the page belongs to: the planner (index.html) or Stencil Studio (stencil.html, marked
// with <html data-app="stencil">; docs/adr/0031-stencil-studio.md). Both share the Image studio and
// the settings pages; a few words and controls differ.

export type AppFlavour = "planner" | "stencil";

export function appFlavour(): AppFlavour {
  return typeof document !== "undefined" && document.documentElement.dataset.app === "stencil"
    ? "stencil"
    : "planner";
}

export type AppWords = {
  /** The product name: "Tattoo Planner" | "Stencil Studio". */
  name: string;
  /** The app inside a sentence: "the planner" | "Stencil Studio". */
  app: string;
  /** The app at the start of a sentence. */
  App: string;
  /** Where its images live: "project folder" | "library". */
  folder: string;
};

export function appWords(flavour: AppFlavour = appFlavour()): AppWords {
  return flavour === "stencil"
    ? { name: "Stencil Studio", app: "Stencil Studio", App: "Stencil Studio", folder: "library" }
    : { name: "Tattoo Planner", app: "the planner", App: "The planner", folder: "project folder" };
}
