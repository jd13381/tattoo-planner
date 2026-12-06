// Stencil Studio's shell (docs/adr/0031-stencil-studio.md): the Image studio and a short Settings tab
// (library, image generation, appearance). No Home, Layout, Compare, Assets, people or projects.
import { useEffect, useState, type KeyboardEvent, type ReactNode } from "react";
import { ImageEditPage } from "../edits/ImageEditPage.tsx";
import { AppearanceSettings } from "../settings/AppearanceSettings.tsx";
import { ImageGenerationSettings } from "../settings/ImageGenerationSettings.tsx";
import { KeyCheckNotice } from "../settings/KeyCheckNotice.tsx";
import { ContrastIcon, FolderIcon, SettingsIcon, SparkleIcon, StudioIcon } from "../ui/icons.tsx";
import { ToastRegion, useToast } from "../ui/Toast.tsx";
import { TooltipLayer } from "../ui/Tooltip.tsx";
import type { LibraryStatus } from "./library.ts";
import { LibraryProblem, LibrarySettings } from "./LibrarySettings.tsx";
import {
  parseStencilRoute,
  stencilRouteHash,
  STENCIL_SECTIONS,
  type StencilRoute,
  type StencilSection,
} from "./routes.ts";

const SECTION_ICONS: Record<StencilSection, ReactNode> = {
  library: <FolderIcon />,
  "image-generation": <SparkleIcon />,
  appearance: <ContrastIcon />,
};

export function StencilApp({
  library,
  loadError,
}: {
  library: LibraryStatus | null;
  loadError: string | null;
}) {
  const [route, setRouteState] = useState<StencilRoute>(() => parseStencilRoute(window.location.hash));
  const toast = useToast();

  const setRoute = (r: StencilRoute) => {
    setRouteState(r);
    const hash = stencilRouteHash(r);
    if (window.location.hash.slice(1) !== hash) window.history.replaceState(null, "", `#${hash}`);
  };
  useEffect(() => {
    const onHash = () => setRouteState(parseStencilRoute(window.location.hash));
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  const tabs = [
    { id: "studio", label: "Studio", icon: <StudioIcon /> },
    { id: "settings", label: "Settings", icon: <SettingsIcon /> },
  ] as const;
  const onTabKey = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    const next = route.tab === "studio" ? "settings" : "studio";
    setRoute(next === "studio" ? { tab: "studio" } : { tab: "settings", section: "library" });
    document.getElementById(`tab-${next}`)?.focus();
  };

  // Without a library there is nothing to show but the way to one.
  const noLibrary = !library?.path;

  return (
    <>
      <header className="app-header">
        <span className="brand-mark" aria-hidden="true" />
        <h1 className="brand">Stencil Studio</h1>
        {!noLibrary && (
          <nav aria-label="Sections">
            <div className="tabs" role="tablist">
              {tabs.map((t) => (
                <button
                  key={t.id}
                  id={`tab-${t.id}`}
                  type="button"
                  role="tab"
                  aria-selected={route.tab === t.id}
                  aria-controls={`panel-${t.id}`}
                  tabIndex={route.tab === t.id ? 0 : -1}
                  onClick={() =>
                    setRoute(t.id === "studio" ? { tab: "studio" } : { tab: "settings", section: "library" })
                  }
                  onKeyDown={onTabKey}
                >
                  {t.icon}
                  <span className="tab-label">{t.label}</span>
                </button>
              ))}
            </div>
          </nav>
        )}
      </header>
      <TooltipLayer />
      <ToastRegion toast={toast} />
      {noLibrary ? (
        <main className="page start-main">
          <LibraryProblem status={library} loadError={loadError} />
        </main>
      ) : (
        <>
          <KeyCheckNotice onOpenSettings={() => setRoute({ tab: "settings", section: "image-generation" })} />
          <main className="page">
            {/* The studio stays mounted, so the picked image and the prompt survive a look at Settings. */}
            <div
              role="tabpanel"
              id="panel-studio"
              aria-labelledby="tab-studio"
              hidden={route.tab !== "studio"}
              className="tab-panel full-bleed"
            >
              <ImageEditPage active={route.tab === "studio"} />
            </div>
            {route.tab === "settings" && (
              <div
                role="tabpanel"
                id="panel-settings"
                aria-labelledby="tab-settings"
                className="tab-panel full-bleed"
              >
                <div className="settings-page">
                  <nav className="settings-nav" aria-label="Settings sections">
                    <p className="settings-nav-title">Settings</p>
                    <ul>
                      {STENCIL_SECTIONS.map((s) => (
                        <li key={s.id}>
                          <a
                            href={`#settings/${s.id}`}
                            aria-current={s.id === route.section ? "page" : undefined}
                            onClick={(e) => {
                              e.preventDefault();
                              setRoute({ tab: "settings", section: s.id });
                            }}
                          >
                            <span className="pg-nav-icon">{SECTION_ICONS[s.id]}</span>
                            {s.label}
                          </a>
                        </li>
                      ))}
                    </ul>
                  </nav>
                  <div className="settings-body">
                    {route.section === "library" && <LibrarySettings initial={library} />}
                    {route.section === "image-generation" && <ImageGenerationSettings />}
                    {route.section === "appearance" && <AppearanceSettings />}
                  </div>
                </div>
              </div>
            )}
          </main>
        </>
      )}
    </>
  );
}
