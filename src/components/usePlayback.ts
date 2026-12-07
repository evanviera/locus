import { useEffect, useRef, useState } from "react";
import { PlayLayer } from "../canvas/playback.js";
import type { Scene } from "../canvas/scene";
import type { Session } from "../lib/session";
import { viewPrefs } from "../lib/prefs.js";

/** GIFs and videos playing in place, and the personal on/off setting. */
export function usePlayback(session: Session, grayAll: () => boolean) {
  const [playing, setPlaying] = useState(viewPrefs.play);
  const layer = useRef<PlayLayer | null>(null);

  const attach = (s: Scene, overlay: HTMLElement) => {
    const l = new PlayLayer(overlay, {
      board: () => s.board,
      grayAll,
      url: (path) => session.backend.mediaUrl(session.root, path)
    });
    l.enabled = viewPrefs.play();
    const follow = (cam: Parameters<PlayLayer["draw"]>[0], view: Parameters<PlayLayer["draw"]>[1]) => l.draw(cam, view);
    s.followers.add(follow);
    layer.current = l;
    s.invalidate();
    return () => {
      s.followers.delete(follow);
      l.dispose();
      layer.current = null;
    };
  };

  useEffect(() => {
    viewPrefs.setPlay(playing);
    layer.current?.setEnabled(playing);
  }, [playing]);

  return { playing, toggle: () => setPlaying((v) => !v), attach, layer };
}
