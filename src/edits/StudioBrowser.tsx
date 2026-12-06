// The Image studio's left column (src/edits/studioList.ts has the rules): search, section chips,
// folder and tag filters, a view menu (sort, size, hidden images), collapsible section groups, and a
// hide / show button on every thumbnail. Also the Upload mode's drop area.
import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type Dispatch,
  type DragEvent,
  type ReactNode,
  type SetStateAction,
} from "react";
import { appWords } from "../appFlavour.ts";
import { assetImageUrl, type AssetInfo } from "../assets/types.ts";
import type { StudioFacet } from "./edit.ts";
import {
  browse,
  cleared,
  DEFAULT_VIEW,
  folderChoices,
  groupBySection,
  isFiltered,
  parseView,
  sectionChoices,
  SORT_LABELS,
  SORTS,
  tagChoices,
  THUMB_MIN_PX,
  THUMB_SIZES,
  toggle,
  type StudioSort,
  type StudioView,
  type ThumbSize,
} from "./studioList.ts";

const VIEW_KEY = "tattoo-planner:studio-view";

/** The list's view, remembered per browser (sections, order, size, hidden, folded groups). */
export function useStudioView(): [StudioView, Dispatch<SetStateAction<StudioView>>] {
  const [view, setView] = useState<StudioView>(() => {
    try {
      const raw = localStorage.getItem(VIEW_KEY);
      return raw ? parseView(JSON.parse(raw)) : DEFAULT_VIEW;
    } catch {
      return DEFAULT_VIEW;
    }
  });
  const { sections, showHidden, sort, size, collapsed } = view;
  useEffect(() => {
    try {
      localStorage.setItem(VIEW_KEY, JSON.stringify({ sections, showHidden, sort, size, collapsed }));
    } catch {
      // per-viewer convenience only
    }
  }, [sections, showHidden, sort, size, collapsed]);
  return [view, setView];
}

const SIZE_LABELS: Record<ThumbSize, string> = { s: "S", m: "M", l: "L" };

/** Image types the planner shows; the server says why it refuses anything else. */
export const UPLOAD_ACCEPT =
  "image/png,image/jpeg,image/webp,image/gif,image/avif,.png,.jpg,.jpeg,.webp,.gif,.avif";

/** Files in a drag (not text or a link dragged from the page). */
export function dragHasFiles(e: DragEvent): boolean {
  return Array.from(e.dataTransfer?.types ?? []).includes("Files");
}

export type ThumbProps = {
  mode: "edit" | "create";
  selectedId: string | null;
  references: readonly string[];
  maxRefs: number;
  /** References can be picked (generative engine with a key). */
  usesRefs: boolean;
  editing: ReadonlySet<string>;
  onPick: (a: AssetInfo) => void;
  onToggleRef: (id: string) => void;
  onHide: (a: AssetInfo) => void;
};

export function StudioBrowser(
  props: ThumbProps & {
    assets: readonly AssetInfo[];
    view: StudioView;
    onView: (v: StudioView) => void;
    /** Listed even when hidden: the image being edited, one sent here on purpose. */
    keep: readonly string[];
    hint: ReactNode;
  },
) {
  const { assets, view, onView, keep } = props;
  const [menu, setMenu] = useState(false);
  const shown = browse(assets, view, keep);
  const sections = sectionChoices(assets, view, keep);
  const folders = folderChoices(assets, view, keep);
  const tags = tagChoices(assets, view, keep);
  const hiddenCount = assets.filter((a) => a.hidden).length;
  const set = (patch: Partial<StudioView>) => onView({ ...view, ...patch });
  // One section (or none at all) needs no group headers.
  const groups = view.sections.length === 1 ? null : groupBySection(shown);

  return (
    <>
      <div className="studio-filters">
        <div className="studio-search-row">
          <input
            type="search"
            placeholder="Search name, folder, notes"
            value={view.text}
            onChange={(e) => set({ text: e.target.value })}
            aria-label="Search images"
          />
          <button
            type="button"
            className={`ghost small-button${menu ? " active" : ""}`}
            aria-expanded={menu}
            aria-controls="studio-view-menu"
            title="Order, thumbnail size and hidden images"
            onClick={() => setMenu(!menu)}
          >
            View
          </button>
        </div>
        {menu && (
          <div id="studio-view-menu" className="studio-view-menu">
            <label>
              <span className="faint">Order</span>
              <select value={view.sort} onChange={(e) => set({ sort: e.target.value as StudioSort })}>
                {SORTS.map((s) => (
                  <option key={s} value={s}>
                    {SORT_LABELS[s]}
                  </option>
                ))}
              </select>
            </label>
            <span className="studio-view-size">
              <span className="faint">Size</span>
              <span className="segmented" role="group" aria-label="Thumbnail size">
                {THUMB_SIZES.map((s) => (
                  <button
                    key={s}
                    type="button"
                    aria-pressed={view.size === s}
                    className={view.size === s ? "active" : ""}
                    onClick={() => set({ size: s })}
                  >
                    {SIZE_LABELS[s]}
                  </button>
                ))}
              </span>
            </span>
            <label className="studio-view-check">
              <input
                type="checkbox"
                checked={view.showHidden}
                onChange={(e) => set({ showHidden: e.target.checked })}
              />
              Show hidden images{hiddenCount > 0 && <span className="mono faint"> ({hiddenCount})</span>}
            </label>
            {groups && (
              <span className="studio-view-groups">
                <button type="button" className="ghost small-button" onClick={() => set({ collapsed: [] })}>
                  Expand all
                </button>
                <button
                  type="button"
                  className="ghost small-button"
                  onClick={() => set({ collapsed: groups.map((g) => g.facet) })}
                >
                  Collapse all
                </button>
              </span>
            )}
          </div>
        )}
        <div className="studio-chips" role="group" aria-label="Sections">
          <button
            type="button"
            className={`chip plain${view.sections.length === 0 ? " on" : ""}`}
            aria-pressed={view.sections.length === 0}
            onClick={() => set({ sections: [] })}
          >
            All
          </button>
          {sections.map((c) => {
            const on = view.sections.includes(c.value as StudioFacet);
            return (
              <button
                key={c.value}
                type="button"
                className={`chip plain${on ? " on" : ""}`}
                aria-pressed={on}
                title={on ? `Hide ${c.label}` : `Show ${c.label} (with the other picked sections)`}
                onClick={() => set({ sections: toggle(view.sections, c.value as StudioFacet) })}
              >
                {c.label} <span className="mono faint">{c.count}</span>
              </button>
            );
          })}
        </div>
        <div className="studio-selects">
          <select value={view.folder} onChange={(e) => set({ folder: e.target.value })} aria-label="Folder">
            <option value="">All folders</option>
            {folders.map((f) => (
              <option key={f.value || "(root)"} value={f.value}>
                {f.label} ({f.count})
              </option>
            ))}
          </select>
          <select value={view.tag} onChange={(e) => set({ tag: e.target.value })} aria-label="Tag">
            <option value="">All tags</option>
            {tags.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label} ({t.count})
              </option>
            ))}
          </select>
        </div>
        {isFiltered(view) && (
          <button type="button" className="link studio-clear" onClick={() => onView(cleared(view))}>
            Clear filters · {shown.length} of {assets.filter((a) => view.showHidden || !a.hidden).length}{" "}
            shown
          </button>
        )}
      </div>
      {props.hint}
      <div
        className="studio-thumbs"
        style={{ "--thumb-min": `${THUMB_MIN_PX[view.size]}px` } as CSSProperties}
      >
        {shown.length === 0 ? (
          <p className="muted small studio-assets-none">No image matches the filter.</p>
        ) : groups ? (
          groups.map((g) => {
            const folded = view.collapsed.includes(g.facet);
            return (
              <section key={g.facet} className="studio-group">
                <button
                  type="button"
                  className="studio-group-head"
                  aria-expanded={!folded}
                  onClick={() => set({ collapsed: toggle(view.collapsed, g.facet) })}
                >
                  <span className="studio-group-caret" aria-hidden="true">
                    {folded ? "▸" : "▾"}
                  </span>
                  {g.label}
                  <span className="mono faint">{g.assets.length}</span>
                </button>
                {!folded && <ThumbGrid {...props} assets={g.assets} />}
              </section>
            );
          })
        ) : (
          <ThumbGrid {...props} assets={shown} />
        )}
      </div>
    </>
  );
}

function ThumbGrid(props: ThumbProps & { assets: readonly AssetInfo[] }) {
  const { mode, selectedId, references, maxRefs, usesRefs, editing } = props;
  return (
    <ul className="studio-thumb-grid">
      {props.assets.map((a) => {
        const refIndex = references.indexOf(a.id);
        const isRef = refIndex !== -1;
        const current = mode === "edit" ? a.id === selectedId : isRef;
        const classes = [isRef && "is-ref", a.hidden && "is-hidden"].filter(Boolean).join(" ");
        return (
          <li key={a.id} className={classes || undefined}>
            <button
              type="button"
              className={`studio-thumb${current ? " current" : ""}`}
              aria-pressed={current}
              title={[
                a.id,
                a.file,
                a.notes,
                a.hidden && "hidden",
                editing.has(a.id) && "editing session open",
              ]
                .filter(Boolean)
                .join("\n")}
              onClick={() => (mode === "edit" ? props.onPick(a) : props.onToggleRef(a.id))}
            >
              <img src={assetImageUrl(a.id)} alt="" loading="lazy" decoding="async" />
              <span className="studio-thumb-id">{a.id}</span>
              {editing.has(a.id) && (
                <span className="thumb-session" aria-label="Editing session open">
                  editing
                </span>
              )}
            </button>
            <button
              type="button"
              className={`hide-badge${a.hidden ? " on" : ""}`}
              aria-label={a.hidden ? `Show ${a.id} again` : `Hide ${a.id}`}
              title={a.hidden ? "Hidden: click to show it again" : "Hide this image (Assets tab → Hidden)"}
              onClick={() => props.onHide(a)}
            >
              {a.hidden ? "Show" : "Hide"}
            </button>
            {usesRefs && mode === "edit" && (
              <button
                type="button"
                className={`ref-badge${isRef ? " on" : ""}`}
                aria-pressed={isRef}
                aria-label={isRef ? `Remove reference ${a.id}` : `Add ${a.id} as a reference`}
                disabled={!isRef && references.length >= maxRefs}
                title="Send this image to GPT Image as a reference"
                onClick={() => props.onToggleRef(a.id)}
              >
                {isRef ? refIndex + 1 : "+"}
              </button>
            )}
            {mode === "create" && isRef && (
              <span className="ref-badge on" aria-hidden="true">
                {refIndex + 1}
              </span>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** Upload mode's canvas: drop images here or pick them in the Finder; they go to uploads/. */
export function UploadArea(props: {
  busy: boolean;
  /** Why uploading is off (the read-only sample); null when it works. */
  disabled: string | null;
  error: string | null;
  onFiles: (files: File[]) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="studio-center">
      <section className="empty studio-hint studio-upload">
        <h2>Upload images</h2>
        <p>
          Drag images from the Finder onto this window, or choose them. They are copied into{" "}
          <code>uploads/</code> in the {appWords().folder} and listed under Ideas; the first one opens for
          editing. PNG, JPEG, WebP, GIF and AVIF; export HEIC photos as JPEG first.
        </p>
        <div className="studio-hint-actions">
          <button
            type="button"
            className="primary"
            disabled={props.busy || !!props.disabled}
            title={props.disabled ?? undefined}
            onClick={() => input.current?.click()}
          >
            {props.busy ? "Uploading…" : "Choose images…"}
          </button>
        </div>
        {props.disabled && <p className="faint small">{props.disabled}</p>}
        {props.error && <p className="error-text small">{props.error}</p>}
        <input
          ref={input}
          type="file"
          accept={UPLOAD_ACCEPT}
          multiple
          hidden
          onChange={(e) => {
            const files = Array.from(e.target.files ?? []);
            e.target.value = "";
            if (files.length > 0) props.onFiles(files);
          }}
        />
      </section>
    </div>
  );
}
