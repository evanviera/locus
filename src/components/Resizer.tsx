import { useEffect, useRef, useState } from "react";

// Panels the person can make wider or narrower by dragging an edge
// (double-click the edge for the default). Widths are personal: localStorage.

export function useWidth(name: string, def: number, min: number, max: number) {
  const key = `locus:width:${name}`;
  const [w, setW] = useState(() => {
    const v = Number(localStorage.getItem(key));
    return v >= min && v <= max ? v : def;
  });
  useEffect(() => {
    try {
      localStorage.setItem(key, String(Math.round(w)));
    } catch {
      /* ignore */
    }
  }, [key, w]);
  return { width: w, setWidth: (v: number) => setW(Math.max(min, Math.min(max, v))), def, min, max };
}

interface Props {
  /** The edge it sits on: "right" grows to the right (a left sidebar), "left" grows to the left (a panel on the right). */
  edge: "left" | "right";
  size: ReturnType<typeof useWidth>;
  label: string;
}

export function ResizeHandle({ edge, size, label }: Props) {
  const start = useRef<{ x: number; w: number } | null>(null);
  const dir = edge === "right" ? 1 : -1;
  return (
    <div
      className={`resize-handle ${edge}`}
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuenow={Math.round(size.width)}
      aria-valuemin={size.min}
      aria-valuemax={size.max}
      tabIndex={0}
      title="Drag to resize. Double-click for the default width."
      data-testid={`resize-${label.toLowerCase().replace(/\s+/g, "-")}`}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        start.current = { x: e.clientX, w: size.width };
        document.body.classList.add("resizing");
      }}
      onPointerMove={(e) => {
        const s = start.current;
        if (s) size.setWidth(s.w + (e.clientX - s.x) * dir);
      }}
      onPointerUp={() => {
        start.current = null;
        document.body.classList.remove("resizing");
      }}
      onPointerCancel={() => {
        start.current = null;
        document.body.classList.remove("resizing");
      }}
      onDoubleClick={() => size.setWidth(size.def)}
      onKeyDown={(e) => {
        if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
          e.preventDefault();
          e.stopPropagation();
          size.setWidth(size.width + (e.key === "ArrowRight" ? 16 : -16) * dir);
        }
      }}
    />
  );
}
