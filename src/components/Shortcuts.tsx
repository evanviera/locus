import { useEffect, useState } from "react";
import { COMMANDS, SECTIONS, anyChanged, fixedKeys, isChanged, keysFor, onKeysChanged, resetKeys, showCombo } from "../lib/keymap.js";

// Help › Keyboard Shortcuts (or ?): every command and its keys, and where to
// change them. Click a key to change it, + to add one. Single-letter keys
// can't live in the menu bar (they'd fire while typing in the search box), so
// this is where they're written down.

interface Props {
  mac: boolean;
  onEdit(id: string, replace?: string): void;
  onClose(): void;
}

export function Shortcuts({ mac, onEdit, onClose }: Props) {
  const [, bump] = useState(0);
  const [q, setQ] = useState("");
  useEffect(() => onKeysChanged(() => bump((n) => n + 1)), []);
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const hit = (text: string) => words.every((w) => text.toLowerCase().includes(w));
  const fixed = fixedKeys(mac);

  return (
    <div className="dialog-scrim" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog shortcuts" role="dialog" aria-modal="true" aria-labelledby="shortcuts-title" data-testid="shortcuts">
        <div className="shortcuts-head">
          <h2 id="shortcuts-title">Keyboard shortcuts</h2>
          <input
            className="shortcuts-filter"
            type="search"
            placeholder="Filter"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            aria-label="Filter shortcuts"
          />
          {anyChanged() && (
            <button className="btn ghost" onClick={() => resetKeys()}>
              Reset all
            </button>
          )}
          <button className="btn ghost" onClick={onClose} autoFocus>
            Done
          </button>
        </div>
        <p className="shortcuts-tip">
          Click a key to change it. You can also right-click an item in a right-click menu to give it a key.
        </p>
        <div className="shortcuts-grid">
          {SECTIONS.map((section) => {
            const rows = COMMANDS.filter((d) => d.section === section && (hit(d.label) || keysFor(d.id).some((k) => hit(showCombo(k, mac)))));
            const more = fixed.filter(([s, keys, what]) => s === section && (hit(what) || hit(keys)));
            if (!rows.length && !more.length) return null;
            return (
              <section key={section}>
                <h3>{section}</h3>
                <dl>
                  {rows.map((d) => (
                    <div key={d.id} data-command={d.id}>
                      <dt>
                        {keysFor(d.id).map((k) => (
                          <button key={k} className="key-chip" onClick={() => onEdit(d.id, k)} title="Change this key">
                            {showCombo(k, mac)}
                          </button>
                        ))}
                        <button className="key-chip add" onClick={() => onEdit(d.id)} aria-label={`Add a key for ${d.label}`} title="Add a key">
                          +
                        </button>
                      </dt>
                      <dd>
                        {d.label}
                        {isChanged(d.id) && (
                          <button className="key-reset" onClick={() => resetKeys(d.id)} title="Back to the default key">
                            Reset
                          </button>
                        )}
                      </dd>
                    </div>
                  ))}
                  {more.map(([, keys, what]) => (
                    <div key={what}>
                      <dt>
                        <span className="key-fixed">{keys}</span>
                      </dt>
                      <dd>{what}</dd>
                    </div>
                  ))}
                </dl>
              </section>
            );
          })}
        </div>
      </div>
    </div>
  );
}
