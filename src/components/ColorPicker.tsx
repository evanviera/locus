import type { RGB } from "../lib/color";
import { hex, hsvText, rgbText } from "../lib/color.js";

// The color picker: while it is on, a chip follows the pointer with the
// color under it; a click copies the HEX value. The last picked color stays
// in a small panel where RGB and HSV can be copied too.

interface Props {
  hover: { rgb: RGB; x: number; y: number } | null;
  picked: RGB | null;
  onCopy(text: string, what: string): void;
  onClose(): void;
}

export function ColorPicker({ hover, picked, onCopy, onClose }: Props) {
  return (
    <>
      {hover && (
        <div className="picker-chip" style={{ transform: `translate(${hover.x + 16}px, ${hover.y + 16}px)` }} aria-hidden="true">
          {/* brand-ignore: the swatch shows the sampled image color */}
          <span className="swatch" style={{ background: hex(hover.rgb) }} />
          <span>{hex(hover.rgb)}</span>
        </div>
      )}
      <div className="picker-panel" data-canvas-control role="dialog" aria-label="Color picker">
        <div className="picker-head">
          <span>{picked ? "Picked color" : "Click a picture to pick a color"}</span>
          <button className="icon-btn small" onClick={onClose} title="Close the picker (Esc)" aria-label="Close the picker">
            <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true">
              <path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="1.5" />
            </svg>
          </button>
        </div>
        {picked && (
          <div className="picker-values">
            {/* brand-ignore: the swatch shows the sampled image color */}
            <span className="swatch big" style={{ background: hex(picked) }} />
            {[
              ["HEX", hex(picked)],
              ["RGB", rgbText(picked)],
              ["HSV", hsvText(picked)]
            ].map(([what, text]) => (
              <button key={what} className="picker-value" onClick={() => onCopy(text, `${what} ${text}`)} title={`Copy ${what}`}>
                <span className="label">{what}</span>
                <span>{text}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    </>
  );
}
