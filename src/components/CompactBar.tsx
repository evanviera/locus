import { startWindowDrag } from "../lib/windowMode.js";

// Compact reference mode has no title bar, toolbar or sidebar. This thin
// strip appears along the top edge on hover: drag it to move the window,
// and use its buttons to pin, fit or leave compact mode.

interface Props {
  onTop: boolean;
  onToggleTop(): void;
  onFitWindow(): void;
  onExit(): void;
}

export function CompactBar({ onTop, onToggleTop, onFitWindow, onExit }: Props) {
  return (
    <div
      className="compact-bar"
      data-canvas-control
      onPointerDown={(e) => {
        if ((e.target as HTMLElement).closest("button") || e.button !== 0) return;
        void startWindowDrag();
      }}
    >
      <button className="icon-btn small" aria-pressed={onTop} onClick={onToggleTop} title={onTop ? "Stop keeping on top (⇧⌘T)" : "Keep on top of other apps (⇧⌘T)"}>
        <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true">
          <path d="M8 1.5v6M5 4.5l3-3 3 3M3 10.5h10M3 14h10" fill="none" stroke="currentColor" strokeWidth="1.5" />
        </svg>
      </button>
      <button className="icon-btn small" onClick={onFitWindow} title="Fit window to the selection (⇧⌘F)">
        <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true">
          <path d="M1.5 5V1.5H5M11 1.5h3.5V5M14.5 11v3.5H11M5 14.5H1.5V11" fill="none" stroke="currentColor" strokeWidth="1.5" />
        </svg>
      </button>
      <span className="compact-grip" />
      <button className="icon-btn small" onClick={onExit} title="Leave compact mode (⇧⌘M)">
        <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true">
          <path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="1.5" />
        </svg>
      </button>
    </div>
  );
}
