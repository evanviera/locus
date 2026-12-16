// Board links (see src-tauri/src/share.rs). The web form works anywhere a link
// can go (Atrium, Slack, email) and opens Locus; Locus resolves the id against
// the boards it has opened on this computer. Only the id and the folder's path
// inside the board travel in the link.

export const LINK_BASE = "https://forme.md/open/locus/board/";

export function boardLink(boardId: string, folder = ""): string {
  const f = folder.replace(/^\/+|\/+$/g, "");
  return `${LINK_BASE}${encodeURIComponent(boardId)}${f ? `?folder=${f.split("/").map(encodeURIComponent).join("/")}` : ""}`;
}
