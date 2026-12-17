import { type ReactNode, useEffect, useState } from "react";
import { FOLDER_STYLES, FOLDER_STYLE_NAMES, THEMES, THEME_NAMES, type FolderStyle, type Theme } from "../lib/prefs.js";
import { DEFAULT_DISPLAY, type Display, type FarNames, type WheelMode, display, setDisplay } from "../lib/display.js";
import { DEFAULT_SPACING, type Spacing, setSpacing, spacing } from "../lib/spacing.js";
import { GAP, GROUP_GAP, PAD, ROW_H } from "../lib/board.js";
import { anyChanged, onKeysChanged } from "../lib/keymap.js";
import type { NormalizeFrom } from "../lib/normalize";
import type { MenuActions } from "./menus";

// Locus › Preferences… (⌘,): every setting in one place. All of them are
// for this computer only; nothing here changes the shared board.

export interface PreferencesProps {
  /** The board's menu actions (play, grayscale, on top, normalize, arrange board). */
  a: MenuActions;
  theme: Theme;
  onTheme(t: Theme): void;
  folderStyle: FolderStyle;
  onFolderStyle(s: FolderStyle): void;
  sidebar: boolean;
  onSidebar(v: boolean): void;
  onShortcuts(): void;
  onClose(): void;
}

const PAGES = ["General", "Canvas", "Folders", "Arranging", "Keyboard"] as const;
type Page = (typeof PAGES)[number];

function Row({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <div className="pref-row">
      <div className="pref-label">
        <span>{label}</span>
        {hint && <small>{hint}</small>}
      </div>
      <div className="pref-control">{children}</div>
    </div>
  );
}

function Toggle({ label, on, onChange, hint }: { label: string; on: boolean; onChange(v: boolean): void; hint?: ReactNode }) {
  return (
    <Row label={label} hint={hint}>
      <input type="checkbox" className="pref-check" checked={on} onChange={(e) => onChange(e.target.checked)} aria-label={label} />
    </Row>
  );
}

function Choice<T extends string>({ label, value, options, onChange, hint }: { label: string; value: T; options: [T, string][]; onChange(v: T): void; hint?: ReactNode }) {
  return (
    <Row label={label} hint={hint}>
      <div className="segmented" role="radiogroup" aria-label={label} style={{ gridTemplateColumns: `repeat(${options.length}, 1fr)` }}>
        {options.map(([v, name]) => (
          <button key={v} role="radio" aria-checked={value === v} onClick={() => onChange(v)}>
            {name}
          </button>
        ))}
      </div>
    </Row>
  );
}

function Slider({ label, value, min, max, step = 1, unit = "", onChange, hint }: { label: string; value: number; min: number; max: number; step?: number; unit?: string; onChange(v: number): void; hint?: ReactNode }) {
  return (
    <Row label={label} hint={hint}>
      <div className="pref-slider">
        <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} aria-label={label} />
        <span className="arrange-value">{+value.toFixed(2)}{unit}</span>
      </div>
    </Row>
  );
}

export function Preferences(p: PreferencesProps) {
  const { a } = p;
  const mac = a.isMac;
  const [page, setPage] = useState<Page>("General");
  const [d, setD] = useState<Display>(display);
  const [sp, setSp] = useState<Spacing>(spacing);
  const [, bump] = useState(0);
  useEffect(() => onKeysChanged(() => bump((n) => n + 1)), []);
  const set = (x: Partial<Display>) => {
    const next = { ...d, ...x };
    setD(next);
    setDisplay(next);
  };
  const setS = (x: Partial<Spacing>) => {
    const next = { ...sp, ...x };
    setSp(next);
    setSpacing(next);
  };
  const m = mac ? "⌘" : "Ctrl+";

  const pages: Record<Page, ReactNode> = {
    General: (
      <>
        <Row label="Theme">
          <select className="select" value={p.theme} onChange={(e) => p.onTheme(e.target.value as Theme)} aria-label="Theme">
            {THEMES.map((t) => <option key={t} value={t}>{THEME_NAMES[t]}</option>)}
          </select>
        </Row>
        <Toggle label="Show the sidebar" on={p.sidebar} onChange={p.onSidebar} hint={`${m}\\ shows and hides it. Drag its edge to resize.`} />
        <Toggle label="Keep the window on top of other apps" on={a.onTop} onChange={() => a.windowCommand("on-top")} />
      </>
    ),
    Canvas: (
      <>
        <Choice<WheelMode>
          label="Scrolling"
          value={d.wheel}
          options={[["auto", "Automatic"], ["zoom", "Zooms"], ["pan", "Pans"]]}
          onChange={(wheel) => set({ wheel })}
          hint={`Automatic: a mouse wheel zooms, a trackpad pans. ${mac ? "⌘" : "Ctrl"} + scroll and pinch always zoom.`}
        />
        <Slider label="Zoom speed" value={d.zoomSpeed} min={0.25} max={3} step={0.25} unit="×" onChange={(zoomSpeed) => set({ zoomSpeed })} />
        <Choice<"zoom" | "view">
          label="Double-click an image"
          value={d.doubleClick}
          options={[["zoom", "Zoom to it"], ["view", "View full size"]]}
          onChange={(doubleClick) => set({ doubleClick })}
        />
        <Toggle label="Snap to other images while dragging" on={sp.snap} onChange={(snap) => setS({ snap })} hint={`Hold ${mac ? "⌘" : "Ctrl"} while dragging to skip it.`} />
        {sp.snap && <Slider label="Snap distance" value={sp.snapDistance} min={1} max={30} unit=" px" onChange={(snapDistance) => setS({ snapDistance })} />}
        <Toggle label="Play GIFs and videos" on={a.playing} onChange={a.togglePlay} />
        <Toggle label="Show the whole canvas in grayscale" on={a.grayAll} onChange={a.toggleGrayAll} />
      </>
    ),
    Folders: (
      <>
        <Row label="Folder style">
          <select className="select" value={p.folderStyle} onChange={(e) => p.onFolderStyle(e.target.value as FolderStyle)} aria-label="Folder style">
            {FOLDER_STYLES.map((s) => <option key={s} value={s}>{FOLDER_STYLE_NAMES[s]}</option>)}
          </select>
        </Row>
        <Slider
          label="Name bar height"
          value={d.barHeight}
          min={30}
          max={160}
          step={2}
          onChange={(barHeight) => set({ barHeight })}
          hint="The strip above each frame that holds its name. Taller bars can make folders run into each other; Arrange board spaces them out again."
        />
        <Slider label="Folder name size" value={d.nameSize} min={11} max={40} unit=" px" onChange={(nameSize) => set({ nameSize })} />
        <Slider label="Subfolder name size" value={d.subNameSize} min={11} max={40} unit=" px" onChange={(subNameSize) => set({ subNameSize })} />
        <Slider
          label="Smallest name when zoomed out"
          value={Math.round(d.minNameScale * 100)}
          min={20}
          max={100}
          step={5}
          unit="%"
          onChange={(v) => set({ minNameScale: v / 100 })}
          hint="Past this, names stop shrinking with the board."
        />
        <Choice<FarNames>
          label="Zoomed far out, show names of"
          value={d.farNames}
          options={[["top", "Top folders"], ["all", "All folders"], ["none", "No folders"]]}
          onChange={(farNames) => set({ farNames })}
        />
        <Toggle label="Show how many files each folder has" on={d.showCounts} onChange={(showCounts) => set({ showCounts })} />
      </>
    ),
    Arranging: (
      <>
        <Slider label="Gap between images" value={sp.gap} min={0} max={80} onChange={(gap) => setS({ gap })} hint={`Push (${m}← → ↑ ↓), Tidy into rows (A) and Arrange (${m}P and the rest). Canvas units: pixels at 100% zoom.`} />
        <Toggle
          label="Scale the gap with image size"
          on={sp.scale}
          onChange={(scale) => setS({ scale })}
          hint={sp.scale ? `Images ${ROW_H} tall get ${sp.gap}; smaller images get less, never under 2.` : `Always ${sp.gap}.`}
        />
        <Choice<NormalizeFrom>
          label="Normalize from"
          value={a.normalizeFrom}
          options={[["first", "First selected"], ["average", "Average"]]}
          onChange={a.setNormalizeFrom}
        />
        <Row
          label="Folder padding and spacing"
          hint={`Padding inside folders, the gap in their rows and the space between folders (at first ${PAD}, ${GAP} and ${GROUP_GAP}) belong to the board, the same for everyone.`}
        >
          <button className="btn small" onClick={() => { p.onClose(); a.arrangeBoard(); }}>Arrange board…</button>
        </Row>
        <p className="pref-note">Arranging a selection that spans folders arranges each folder's images within that folder.</p>
      </>
    ),
    Keyboard: (
      <>
        <Row label="Keyboard shortcuts" hint={anyChanged() ? "You've changed some keys." : "All keys are the defaults."}>
          <button className="btn small" onClick={p.onShortcuts}>Edit shortcuts…</button>
        </Row>
        <p className="pref-note">You can also right-click an item in any right-click menu to give it a key.</p>
      </>
    )
  };

  const reset = () => {
    setD(DEFAULT_DISPLAY);
    setDisplay(DEFAULT_DISPLAY);
    setSp(DEFAULT_SPACING);
    setSpacing(DEFAULT_SPACING);
  };

  return (
    <div className="dialog-scrim" onPointerDown={(e) => e.target === e.currentTarget && p.onClose()}>
      <div
        className="dialog preferences"
        role="dialog"
        aria-modal="true"
        aria-labelledby="prefs-title"
        data-testid="preferences"
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Escape") p.onClose();
        }}
      >
        <nav className="pref-nav" aria-label="Preferences sections">
          <h2 id="prefs-title">Preferences</h2>
          {PAGES.map((x) => (
            <button key={x} className={x === page ? "pref-tab active" : "pref-tab"} aria-current={x === page ? "page" : undefined} onClick={() => setPage(x)}>
              {x}
            </button>
          ))}
          <span className="spacer" />
          <button className="btn ghost small" onClick={reset} title="Canvas, folder and arranging settings back to how they came">
            Reset to defaults
          </button>
        </nav>
        <section className="pref-page" aria-label={page}>
          <h3>{page}</h3>
          {pages[page]}
          <p className="pref-note">These settings are for this computer only.</p>
        </section>
        <button className="btn primary pref-done" onClick={p.onClose} autoFocus>
          Done
        </button>
      </div>
    </div>
  );
}
