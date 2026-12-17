import { useEffect, useRef, useState } from "react";
import { GAP, GROUP_GAP, PAD, ROW_H } from "../lib/board.js";
import { DEFAULT_SPACING, type Spacing, setSpacing, spacing } from "../lib/spacing.js";
import { ResizeHandle, useWidth } from "./Resizer.js";

interface Props {
  mac: boolean;
  onArrangeBoard(): void;
  onClose(): void;
}

/** Arrange › Spacing…: the numbers behind Push, Tidy, Arrange and snapping,
 *  in one place. Personal; changes apply to the next arrange. */
export function SpacingPanel({ mac, onArrangeBoard, onClose }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const [s, setS] = useState<Spacing>(spacing);
  const size = useWidth("spacing", 360, 300, 640);
  const set = (p: Partial<Spacing>) => {
    const next = { ...s, ...p };
    setS(next);
    setSpacing(next);
  };
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>("input")?.focus();
  }, []);
  const m = mac ? "⌘" : "Ctrl+";
  const half = Math.max(Math.min(2, s.gap), s.gap / 2);
  return (
    <div
      ref={ref}
      className="arrange-panel spacing-panel"
      style={{ width: `min(${size.width}px, calc(100vw - 32px))` }}
      role="dialog"
      aria-label="Spacing"
      data-testid="spacing"
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Escape" || e.key === "Enter") onClose();
      }}
    >
      <ResizeHandle edge="left" size={size} label="Spacing panel width" />
      <h2>Spacing</h2>
      <label className="arrange-row">
        <span className="arrange-label">Gap between images</span>
        <input type="range" min={0} max={60} step={1} value={s.gap} onChange={(e) => set({ gap: Number(e.target.value) })} aria-label="Gap between images" />
        <input className="arrange-number" type="number" min={0} max={400} value={s.gap} onChange={(e) => set({ gap: Math.max(0, Number(e.target.value) || 0) })} aria-label="Gap between images (number)" />
      </label>
      <label className="arrange-check">
        <input type="checkbox" checked={s.scale} onChange={(e) => set({ scale: e.target.checked })} />
        <span>Scale with image size</span>
      </label>
      <p className="arrange-hint">
        Used by Push ({m}← → ↑ ↓), Tidy into rows (A) and Arrange ({m}P and the rest).{" "}
        {s.scale
          ? `Images ${ROW_H} tall get ${s.gap}; images half that height get ${+half.toFixed(1)}.`
          : `Always ${s.gap}, whatever the size of the images.`}{" "}
        Canvas units: pixels at 100% zoom.
      </p>
      <label className="arrange-check">
        <input type="checkbox" checked={s.snap} onChange={(e) => set({ snap: e.target.checked })} />
        <span>Snap to other images while dragging</span>
      </label>
      {s.snap && (
        <label className="arrange-row">
          <span className="arrange-label">Snap distance (on screen)</span>
          <input type="range" min={1} max={30} step={1} value={s.snapDistance} onChange={(e) => set({ snapDistance: Number(e.target.value) })} aria-label="Snap distance" />
          <span className="arrange-value">{s.snapDistance} px</span>
        </label>
      )}
      <p className="arrange-hint">Hold {mac ? "⌘" : "Ctrl"} while dragging to skip snapping.</p>
      <div className="spacing-folders">
        <span className="arrange-label">Folders</span>
        <p className="arrange-hint">
          Padding inside folders, the gap in their rows and the space between folders (at first {PAD}, {GAP} and {GROUP_GAP}) are part of
          the board, the same for everyone. Change them for the whole board or one folder in Arrange board.
        </p>
        <button className="btn small" onClick={onArrangeBoard}>Arrange board…</button>
      </div>
      <div className="dialog-actions">
        <button className="btn ghost" onClick={() => set(DEFAULT_SPACING)}>Defaults</button>
        <span className="spacer" />
        <button className="btn primary" onClick={onClose}>Done</button>
      </div>
    </div>
  );
}
