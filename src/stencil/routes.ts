// Hash routes of Stencil Studio (#studio, #settings/library, …), pure so they are testable.

export const STENCIL_SECTIONS = [
  { id: "library", label: "Library" },
  { id: "image-generation", label: "Image generation" },
  { id: "appearance", label: "Appearance" },
] as const;

export type StencilSection = (typeof STENCIL_SECTIONS)[number]["id"];

export type StencilRoute = { tab: "studio" } | { tab: "settings"; section: StencilSection };

function isSection(s: string): s is StencilSection {
  return STENCIL_SECTIONS.some((x) => x.id === s);
}

/** The route for a location hash; anything unknown opens the studio. */
export function parseStencilRoute(hash: string): StencilRoute {
  const [tab, section] = hash.replace(/^#/, "").split("/");
  if (tab === "settings")
    return { tab: "settings", section: section && isSection(section) ? section : "library" };
  return { tab: "studio" };
}

export function stencilRouteHash(r: StencilRoute): string {
  return r.tab === "settings" ? `settings/${r.section}` : "studio";
}
