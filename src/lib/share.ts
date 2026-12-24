// Board links (see src-tauri/src/share.rs). The web form works anywhere a link
// can go (Atrium, Slack, email) and opens Locus; Locus resolves the id against
// the boards it has opened on this computer. The id and the folder's path
// inside the board travel in the link; what the board is called and where it
// lives go in the #fragment (folders.ts hintFragment), which browsers never send.

export const LINK_BASE = "https://forme.md/open/locus/board/";

export function boardLink(boardId: string, folder = "", hint = ""): string {
  const f = folder.replace(/^\/+|\/+$/g, "");
  return `${LINK_BASE}${encodeURIComponent(boardId)}${f ? `?folder=${f.split("/").map(encodeURIComponent).join("/")}` : ""}${hint}`;
}
