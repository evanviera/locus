import { useEffect, useState } from "react";
import { layoutBoard } from "../lib/board.js";
import { onDisplayChanged } from "../lib/display.js";
import type { Session } from "../lib/session";
import { Preferences, type PreferencesProps } from "./Preferences.js";
import { SpacingPanel } from "./SpacingPanel.js";

type ViewProps = Omit<PreferencesProps, "onClose">;

/** Preferences… (⌘,) and the quick Spacing panel (Arrange › Spacing…).
 *  Display settings that change frame geometry (the folder name bar) lay
 *  the board out again on this screen; nothing shared moves. */
export function usePreferences(session: Session) {
  const [open, setOpen] = useState(false);
  const [spacingOpen, setSpacingOpen] = useState(false);

  useEffect(
    () =>
      onDisplayChanged(() => {
        layoutBoard(session.board);
        session.onBoard(session.board, true);
      }),
    [session]
  );

  return {
    /** A dialog is up: the canvas's keys wait. */
    open,
    /** Handles "preferences" and "spacing". Uses only state setters, so a stale copy still works. */
    command(cmd: string) {
      if (cmd === "preferences") {
        setSpacingOpen(false);
        setOpen((v) => !v);
      } else if (cmd === "spacing") setSpacingOpen((v) => !v);
      else return false;
      return true;
    },
    view(p: ViewProps) {
      return (
        <>
          {open && (
            <Preferences
              {...p}
              onShortcuts={() => {
                setOpen(false);
                p.onShortcuts();
              }}
              onClose={() => setOpen(false)}
            />
          )}
          {spacingOpen && (
            <SpacingPanel
              mac={p.a.isMac}
              onArrangeBoard={() => {
                setSpacingOpen(false);
                p.a.arrangeBoard();
              }}
              onClose={() => setSpacingOpen(false)}
            />
          )}
        </>
      );
    }
  };
}
