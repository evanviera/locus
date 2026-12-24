import type { ReactNode } from "react";

interface Props {
  onOpen(): void;
  error: string | null;
  /** Recent boards. */
  children: ReactNode;
}

export function Welcome({ onOpen, error, children }: Props) {
  return (
    <main className="welcome">
      <div className="welcome-inner">
        <h1>Locus</h1>
        <p className="welcome-lede">Open a folder to see every image in it, and in every folder below it, on one board.</p>
        <button className="btn primary" onClick={onOpen}>
          Open folder…
        </button>
        {error && <p className="welcome-error" role="alert">{error}</p>}
        {children}
      </div>
    </main>
  );
}
