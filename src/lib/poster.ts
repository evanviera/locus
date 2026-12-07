import type { LoadedThumb, Tier } from "../types";

// A still frame for a video, taken by the webview itself. Used where the
// system can't make a preview (Windows has no Quick Look), so videos still
// show a picture on the canvas.

const EDGE: Record<Tier, number> = { "256": 256, "1024": 1024, full: 2048 };

export function videoFrame(src: string, tier: Tier): Promise<LoadedThumb> {
  return new Promise((resolve, reject) => {
    const v = document.createElement("video");
    v.muted = true;
    v.preload = "auto";
    v.crossOrigin = "anonymous";
    const done = (err?: unknown) => {
      clearTimeout(timer);
      v.removeAttribute("src");
      v.load();
      if (err) reject(err instanceof Error ? err : new Error(String(err)));
    };
    const timer = setTimeout(() => done(new Error("video frame timed out")), 15_000);
    v.addEventListener("error", () => done(new Error("video can't be read")), { once: true });
    v.addEventListener("loadedmetadata", () => {
      // A little way in: the very first frame is often black.
      v.currentTime = Math.min(1, (v.duration || 0) * 0.1);
    }, { once: true });
    v.addEventListener("seeked", () => {
      const w = v.videoWidth;
      const h = v.videoHeight;
      if (!w || !h) return done(new Error("video has no picture"));
      const scale = Math.min(1, EDGE[tier] / Math.max(w, h));
      const c = document.createElement("canvas");
      c.width = Math.max(1, Math.round(w * scale));
      c.height = Math.max(1, Math.round(h * scale));
      c.getContext("2d")!.drawImage(v, 0, 0, c.width, c.height);
      c.toBlob((blob) => {
        if (!blob) return done(new Error("video frame failed"));
        done();
        resolve({ blob, size: [w, h] });
      }, "image/jpeg", 0.85);
    }, { once: true });
    v.src = src;
  });
}
