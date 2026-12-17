import type { GroupNode, ItemNode } from "./board";
import { sourcesOf } from "./board.js";
import type { Session } from "./session";

// Move to Trash: files (Delete key, menus) and whole folders (folder menus).
// Locus can't take anything back out of the system Trash, so neither has
// undo; the confirm dialog says where to find them.

/** Move the files behind these images to the system Trash, after asking.
 *  Locus can't take a file back out of the Trash, so this has no undo; the
 *  dialog says where to find them. Returns how many went. */
export async function trashFiles(session: Session, picked: ItemNode[]): Promise<number> {
  const items = sourcesOf(session.board, picked);
  if (!items.length) return 0;
  const one = items.length === 1;
  const sure = await session.ask({
    title: one ? `Move “${items[0].img.name}” to the Trash?` : `Move ${items.length.toLocaleString()} files to the Trash?`,
    body: `This deletes ${one ? "the file" : "the files"} from the board folder on disk, for everyone who shares it. You can get ${one ? "it" : "them"} back from the Trash, but not with Undo.`,
    confirm: "Move to Trash"
  });
  if (!sure) return 0;
  let gone: string[] = [];
  try {
    gone = await session.backend.trashFiles(items.map((it) => it.path));
  } catch (e) {
    session.onNotice(`Couldn't move ${one ? items[0].img.name : "the files"} to the Trash. ${String(e)}`);
    return 0;
  }
  session.forgetFiles(gone);
  await session.flush();
  await session.reload(true);
  if (gone.length < items.length) session.onNotice(`Moved ${gone.length} of ${items.length} files to the Trash. The rest were no longer on disk.`);
  else session.onNotice(`Moved ${one ? items[0].img.name : `${gone.length.toLocaleString()} files`} to the Trash.`);
  return gone.length;
}

/** Move a folder and everything in it to the system Trash (asks first; no undo). */
export async function trashFolder(session: Session, g: GroupNode): Promise<boolean> {
  if (!g.path) return false;
  const inside = [...session.board.items.values()].filter((it) => !it.inst && it.path.startsWith(`${g.path}/`));
  const n = inside.length;
  const sure = await session.ask({
    title: `Move the folder “${g.name}” to the Trash?`,
    body: `This deletes the folder${n ? ` and the ${n === 1 ? "file" : `${n.toLocaleString()} files`} in it` : ""} from the board folder on disk, for everyone who shares it. You can get it back from the Trash, but not with Undo.`,
    confirm: "Move to Trash"
  });
  if (!sure) return false;
  try {
    await session.backend.trashFolder(g.path);
  } catch (e) {
    session.onNotice(`Couldn't move ${g.name} to the Trash. ${String(e)}`);
    return false;
  }
  session.forgetFiles(inside.map((it) => it.path));
  await session.flush();
  await session.reload(true);
  session.onNotice(`Moved ${g.name} to the Trash.`);
  return true;
}
