import type { DrawMode } from "../canvas/marks";
import { DRAW_TOOLS, MARK_COLORS, MARK_WIDTHS, TOOL_NAMES } from "../lib/drawing.js";

// The bar shown while drawing is on: tool, color, thickness, dashed, and done.

interface Props {
  tool: DrawMode;
  color: string;
  width: number;
  dashed: boolean;
  onChange(p: Partial<{ tool: DrawMode; color: string; width: number; dashed: boolean }>): void;
  onClear(): void;
  onDone(): void;
}

const KEYS: Record<DrawMode, string> = { pen: "P", line: "L", arrow: "A", rect: "R", ellipse: "O", eraser: "E" };

function ToolIcon({ tool }: { tool: DrawMode }) {
  const common = { fill: "none", stroke: "currentColor", strokeWidth: 1.5, strokeLinecap: "round" as const, strokeLinejoin: "round" as const };
  return (
    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
      {tool === "pen" && <path d="M2.5 12.5c2-3 3.5-6 5.5-6s1 4 3 4 2-3 2.5-5" {...common} />}
      {tool === "line" && <path d="M3 13L13 3" {...common} />}
      {tool === "arrow" && <path d="M3 13L13 3M7.5 3H13v5.5" {...common} />}
      {tool === "rect" && <rect x="2.5" y="3.5" width="11" height="9" rx="0.5" {...common} />}
      {tool === "ellipse" && <ellipse cx="8" cy="8" rx="5.5" ry="4.5" {...common} />}
      {tool === "eraser" && <path d="M6 13.5h7.5M3.2 9.8l5.6-5.6a1.2 1.2 0 0 1 1.7 0l2.3 2.3a1.2 1.2 0 0 1 0 1.7L8 13H6.4L3.2 9.8z" {...common} />}
    </svg>
  );
}

export function DrawBar(p: Props) {
  return (
    <div className="draw-bar" role="toolbar" aria-label="Drawing" data-canvas-control>
      <div className="draw-group">
        {[...DRAW_TOOLS, "eraser" as const].map((t) => (
          <button
            key={t}
            className="icon-btn"
            aria-pressed={p.tool === t}
            aria-label={TOOL_NAMES[t]}
            title={`${TOOL_NAMES[t]} (${KEYS[t]})`}
            onClick={() => p.onChange({ tool: t })}
          >
            <ToolIcon tool={t} />
          </button>
        ))}
      </div>
      <div className="draw-group">
        {MARK_COLORS.map((c, i) => (
          <button
            key={c}
            className="swatch-btn"
            aria-pressed={p.color === c}
            aria-label={`Color ${i + 1}`}
            title={`Color (${i + 1})`}
            onClick={() => p.onChange({ color: c, tool: p.tool === "eraser" ? "pen" : p.tool })}
          >
            {/* brand-ignore: annotation colors are user content */}
            <span style={{ background: c }} />
          </button>
        ))}
      </div>
      <div className="draw-group">
        {MARK_WIDTHS.map((w, i) => (
          <button
            key={w}
            className="icon-btn"
            aria-pressed={p.width === w}
            aria-label={["Thin", "Medium", "Thick"][i]}
            title={["Thin", "Medium", "Thick"][i]}
            onClick={() => p.onChange({ width: w })}
          >
            <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
              <path d="M3 8h10" stroke="currentColor" strokeWidth={[1.2, 2.4, 4][i]} strokeLinecap="round" />
            </svg>
          </button>
        ))}
        <button className="icon-btn" aria-pressed={p.dashed} aria-label="Dashed" title="Dashed" onClick={() => p.onChange({ dashed: !p.dashed })}>
          <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
            <path d="M2.5 8h11" stroke="currentColor" strokeWidth="1.8" strokeDasharray="2.6 2" strokeLinecap="round" />
          </svg>
        </button>
      </div>
      <button className="btn ghost" onClick={p.onClear} title="Remove every drawing on this board">
        Clear all
      </button>
      <button className="btn" onClick={p.onDone} title="Stop drawing (D or Esc)">
        Done
      </button>
    </div>
  );
}
