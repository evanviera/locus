import { useEffect, useRef } from "react";
import { ResizeHandle, useWidth } from "./Resizer.js";
import { ITEM_SORTS, type ItemSort } from "../lib/board.js";
import {
  type ArrangeOptions, type BoardLayout, type GroupSort, DEFAULT_ARRANGE, GROUP_SORTS, GROUP_SORT_NAMES, ITEM_SORT_NAMES, LAYOUTS,
  LAYOUT_NAMES
} from "../lib/arrangeBoard.js";

interface Props {
  /** null for the whole board, or the folder being arranged. */
  folder: { name: string; free: boolean } | null;
  /** Some folders were arranged by hand (image order and gaps don't move them). */
  anyFree: boolean;
  options: ArrangeOptions;
  onChange(o: ArrangeOptions): void;
  onApply(): void;
  onCancel(): void;
}

/** The Arrange panel. Changes preview live on the canvas; Apply keeps them
 *  as one undoable step, Cancel (or Escape) puts everything back. */
export function ArrangePanel({ folder, anyFree, options: o, onChange, onApply, onCancel }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const size = useWidth("arrange", 360, 300, 640);
  const set = <K extends keyof ArrangeOptions>(k: K, v: ArrangeOptions[K]) => onChange({ ...o, [k]: v });

  useEffect(() => {
    ref.current?.querySelector<HTMLElement>("select, button")?.focus();
  }, []);

  const slider = (key: "spacing" | "padding" | "gap", label: string, max: number) => (
    <label className="arrange-row">
      <span className="arrange-label">{label}</span>
      <input
        type="range"
        min={0}
        max={max}
        step={key === "spacing" ? 10 : 2}
        value={o[key]}
        onChange={(e) => set(key, Number(e.target.value))}
        aria-label={label}
      />
      <span className="arrange-value">{o[key]}</span>
    </label>
  );

  return (
    <div
      ref={ref}
      className="arrange-panel"
      style={{ width: `min(${size.width}px, calc(100vw - 32px))` }}
      role="dialog"
      aria-label={folder ? `Arrange ${folder.name}` : "Arrange board"}
      data-testid="arrange"
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Escape") onCancel();
        if (e.key === "Enter" && (e.target as HTMLElement).tagName !== "BUTTON") onApply();
      }}
    >
      <ResizeHandle edge="left" size={size} label="Arrange panel width" />
      <h2>{folder ? `Arrange “${folder.name}”` : "Arrange board"}</h2>
      {!folder && (
        <>
          <label className="arrange-row">
            <span className="arrange-label">Order folders by</span>
            <select className="select" value={o.sort} onChange={(e) => set("sort", e.target.value as GroupSort)}>
              {GROUP_SORTS.map((s) => (
                <option key={s} value={s}>{GROUP_SORT_NAMES[s]}</option>
              ))}
            </select>
          </label>
          <div className="arrange-row">
            <span className="arrange-label">Layout</span>
            <div className="segmented" role="radiogroup" aria-label="Layout">
              {LAYOUTS.map((l) => (
                <button key={l} role="radio" aria-checked={o.layout === l} onClick={() => set("layout", l as BoardLayout)}>
                  {LAYOUT_NAMES[l]}
                </button>
              ))}
            </div>
          </div>
          {slider("spacing", "Space between folders", 400)}
        </>
      )}
      {slider("padding", "Padding inside folders", 80)}
      {slider("gap", "Space between images", 60)}
      <label className="arrange-row">
        <span className="arrange-label">Order images by</span>
        <select className="select" value={o.imageSort} onChange={(e) => set("imageSort", e.target.value as ItemSort)}>
          {ITEM_SORTS.map((s) => (
            <option key={s} value={s}>{ITEM_SORT_NAMES[s]}</option>
          ))}
        </select>
      </label>
      {(folder ? folder.free : anyFree) && (
        <label className="arrange-check">
          <input type="checkbox" checked={o.tidyAll} onChange={(e) => set("tidyAll", e.target.checked)} />
          <span>{folder ? "Put the images back in tidy rows" : "Also tidy folders I arranged by hand"}</span>
        </label>
      )}
      <p className="arrange-hint">
        {(folder ? folder.free : anyFree) && !o.tidyAll
          ? "Image order and space between images only change folders in tidy rows. "
          : ""}
        Changes show on the board as you go.
      </p>
      <div className="dialog-actions">
        <button className="btn ghost" onClick={() => onChange({ ...DEFAULT_ARRANGE, tidyAll: o.tidyAll })}>
          Defaults
        </button>
        <span className="spacer" />
        <button className="btn" onClick={onCancel}>Cancel</button>
        <button className="btn primary" onClick={onApply}>Apply</button>
      </div>
    </div>
  );
}
