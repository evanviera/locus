// Help › Keyboard Shortcuts (or ?): every key on the canvas in one sheet.
// Single-letter keys can't live in the menu bar (they'd fire while typing in
// the search box), so this is where they're written down.

type Row = [keys: string, what: string];

function sections(mac: boolean): [string, Row[]][] {
  const m = mac ? "⌘" : "Ctrl+";
  const am = mac ? "⌥⌘" : "Ctrl+Alt+";
  const sm = mac ? "⇧⌘" : "Ctrl+Shift+";
  return [
    ["Moving around", [
      ["Space + drag", "Pan"],
      [mac ? "Scroll, pinch, ⌘ + scroll" : "Scroll, Ctrl + scroll", "Pan and zoom"],
      ["= and −", "Zoom in and out"],
      ["F", "Fit the selection (or the board)"],
      [`${m}0`, "Fit the board"],
      ["Double-click", "Zoom to an image (again to go back)"],
      ["Esc", "Back out: zoom, search, selection"],
      [`/ or ${m}F`, "Find by name"],
      [`${m}1 – ${m}9`, "Saved views"]
    ]],
    ["Images", [
      ["Enter", "View full size, or open a file"],
      ["C", "Crop"],
      ["G", "Grayscale"],
      ["H and V", "Flip horizontal and vertical"],
      ["R", "Reset rotation and flip"],
      ["] and [", "Bring to front, send to back"],
      ["L", "Lock in place"],
      ["I", "Pick a color"],
      [`${m}D`, "Duplicate on the canvas"],
      [`${m}C`, "Copy the image"],
      [mac ? "⌫" : "Delete", "Remove a duplicate, or move files to the Trash"]
    ]],
    ["Arrange", [
      [`${m}P`, "Arrange optimally"],
      [`${am}N, D, O, A, R`, "Arrange by name, path, order, addition, randomly"],
      [`${am}← → ↑ ↓`, "Normalize height, width, size, scale"],
      [`${m}← → ↑ ↓`, "Push the selection against that side"],
      ["A", "Tidy the selection into rows"],
      [`${m}G and ${sm}G`, "Group and ungroup"]
    ]],
    ["Board", [
      ["D", "Draw"],
      ["N", "Add a note"],
      ["K", "Play or pause GIFs and videos"],
      ["⇧G", "Grayscale the whole canvas"],
      ["⇧L", "Lock the canvas"],
      [`${m}Z and ${sm}Z`, "Undo and redo"],
      [`${sm}N`, "New folder"],
      [`${m}R`, "Rescan the folder"],
      [`${m}\\`, "Show or hide the sidebar"],
      ["Double-click or F2", "Rename a folder in the sidebar"],
      ["Drag onto a folder", "Move a folder in the sidebar"]
    ]],
    ["Window", [
      [`${m}N`, "New window"],
      [`${m}O`, "Open a folder"],
      [`${sm}T`, "Keep on top of other apps"],
      [`${sm}M`, "Compact reference mode"],
      [`${sm}F`, "Fit the window to the selection"],
      ["?", "This list"]
    ]]
  ];
}

export function Shortcuts({ mac, onClose }: { mac: boolean; onClose(): void }) {
  return (
    <div className="dialog-scrim" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog shortcuts" role="dialog" aria-modal="true" aria-labelledby="shortcuts-title" data-testid="shortcuts">
        <div className="shortcuts-head">
          <h2 id="shortcuts-title">Keyboard shortcuts</h2>
          <button className="btn ghost" onClick={onClose} autoFocus>
            Done
          </button>
        </div>
        <div className="shortcuts-grid">
          {sections(mac).map(([title, rows]) => (
            <section key={title}>
              <h3>{title}</h3>
              <dl>
                {rows.map(([keys, what]) => (
                  <div key={what}>
                    <dt>{keys}</dt>
                    <dd>{what}</dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}
