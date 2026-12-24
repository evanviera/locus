import { useEffect, useRef, type ReactNode } from "react";

interface Props {
  /** "Boards", "Workspaces". */
  title: string;
  /** The app's class for its one blue button. */
  primary: string;
  /** "Open folder…" */
  openLabel: string;
  problem?: string | null;
  onPick(): void;
  onClose(): void;
  /** The app's RecentList. */
  children: ReactNode;
}

/** Switch to another project, or rename one: what a click on the project's
 *  name at the top left opens. The same in the Limn and Locus repos (Cerno
 *  has it as its Projects dialog); the pattern is in forme-brand's README. */
export function SwitchSheet({ title, primary, openLabel, problem, onPick, onClose, children }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  // Keys stay in the sheet: Escape closes it, Tab goes around, the app's shortcuts wait.
  useEffect(() => {
    const stops = () => [...(ref.current?.querySelectorAll<HTMLElement>("button:not(:disabled), input") ?? [])];
    (ref.current?.querySelector<HTMLElement>(".recent-project") ?? stops()[0])?.focus();
    const onKey = (e: KeyboardEvent) => {
      const inside = ref.current?.contains(e.target as Node);
      if (e.key === "Tab") {
        const list = stops();
        const at = list.indexOf(document.activeElement as HTMLElement);
        const next = e.shiftKey ? (at <= 0 ? list.length - 1 : -1) : at < 0 || at === list.length - 1 ? 0 : -1;
        if (next >= 0) {
          e.preventDefault();
          list[next]?.focus();
        }
      }
      // Nothing in the sheet has the focus (after a click on blank space).
      if (!inside) {
        e.stopPropagation();
        if (e.key === "Escape") closeRef.current();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  return (
    <div className="folder-scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        ref={ref}
        className="folder-sheet"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        data-testid="switch-sheet"
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Escape") onClose();
        }}
      >
        <header className="folder-switch-head">
          <h2>{title}</h2>
          <button type="button" className="folder-close" title="Close" aria-label="Close" onClick={onClose}>
            <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
              <path d="M4 4l8 8M12 4l-8 8" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
            </svg>
          </button>
        </header>
        {problem && <p className="folder-error" role="alert">{problem}</p>}
        <button type="button" className={`${primary} folder-switch-open`} data-testid="switch-open" onClick={onPick}>
          {openLabel}
        </button>
        {children}
      </div>
    </div>
  );
}
