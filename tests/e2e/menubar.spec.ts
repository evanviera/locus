import { expect, test, type Page } from "@playwright/test";

// The menu bar's commands (sent as the native menu sends them), the folder
// menu's Move to Trash, and the Keyboard Shortcuts sheet.

type Node = { path: string; rot: number; fx: boolean; opacity: number; wx: number; wy: number; ww: number; wh: number };
type Hook = {
  scene: { cam: { x: number; y: number; zoom: number }; select(items: unknown[]): void; selection: Set<Node> };
  session: { board: { items: Map<string, Node>; groups: Map<string, unknown> } };
};

async function open(page: Page, n = 300) {
  await page.goto(`/?n=${n}`);
  await expect(page.getByText(`${n.toLocaleString("en-US")} images`)).toBeVisible();
  await page.waitForFunction(() => "__locus" in window);
}

const menu = (page: Page, cmd: string) => page.evaluate((c) => (globalThis as unknown as { __locusMenu(c: string): void }).__locusMenu(c), cmd);
const pick = (page: Page, ...paths: string[]) => page.evaluate((ps) => {
  const { scene, session } = (window as unknown as { __locus: Hook }).__locus;
  scene.select(ps.map((p) => session.board.items.get(p)!));
}, paths);
const node = (page: Page, path: string) => page.evaluate((p) => {
  const it = (window as unknown as { __locus: Hook }).__locus.session.board.items.get(p);
  return it ? { rot: it.rot, fx: it.fx, opacity: it.opacity } : null;
}, path);

test("Image and Arrange menu commands act on the selection, and undo", async ({ page }) => {
  await open(page);
  await pick(page, "Mood/mood_003.jpg");
  await menu(page, "rotate-right");
  await expect.poll(async () => (await node(page, "Mood/mood_003.jpg"))!.rot).toBe(90);
  await menu(page, "flip-h");
  await expect.poll(async () => (await node(page, "Mood/mood_003.jpg"))!.fx).toBe(true);
  await menu(page, "opacity-50");
  await expect.poll(async () => (await node(page, "Mood/mood_003.jpg"))!.opacity).toBe(0.5);
  await page.keyboard.press("Control+z");
  await expect.poll(async () => (await node(page, "Mood/mood_003.jpg"))!.opacity).toBe(1);
  await menu(page, "reset-transform");
  await expect.poll(async () => (await node(page, "Mood/mood_003.jpg"))!.rot).toBe(0);
  // Nothing selected: a note says so instead of nothing happening.
  await pick(page);
  await menu(page, "align-left");
  await expect(page.getByText("Select at least 2 images first.")).toBeVisible();
});

test("View menu zooms, and Folder Style matches the toolbar", async ({ page }) => {
  await open(page);
  const zoom = () => page.evaluate(() => (window as unknown as { __locus: Hook }).__locus.scene.cam.zoom);
  const before = await zoom();
  await menu(page, "zoom-in");
  await expect.poll(zoom).toBeGreaterThan(before);
  await page.keyboard.press("Control+-");
  await page.keyboard.press("Control+-");
  await expect.poll(zoom).toBeLessThan(before);
  await menu(page, "folder-style-bars");
  await expect(page.getByLabel("Folder style")).toHaveValue("bars");
});

test("File › Rename asks for the selected file's new name", async ({ page }) => {
  await open(page);
  await pick(page, "Mood/mood_004.jpg");
  await menu(page, "rename");
  const dialog = page.getByTestId("confirm");
  await expect(dialog).toContainText("Rename “mood_004.jpg”");
  // The field takes focus (name selected, extension kept) a frame after it shows.
  await expect(dialog.getByRole("textbox")).toBeFocused();
  await page.keyboard.type("calm");
  await page.keyboard.press("Enter");
  await expect.poll(() => node(page, "Mood/calm.jpg")).not.toBeNull();
});

test("Move folder to Trash asks, then the folder leaves the board", async ({ page }) => {
  await open(page);
  const row = page.locator('[data-testid=folder-tree] .tree-row[data-path="Props"]');
  await row.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Move folder to Trash…" }).click();
  const dialog = page.getByTestId("confirm");
  await expect(dialog).toContainText("Move the folder “Props” to the Trash?");
  await dialog.getByRole("button", { name: "Move to Trash" }).click();
  await expect(page.getByText("Moved Props to the Trash.")).toBeVisible();
  await expect.poll(() => node(page, "Props/props_002.jpg")).toBeNull();
  await expect(row).toHaveCount(0);
});

test("the board folder's menu has no rename, move or trash", async ({ page }) => {
  await open(page);
  await page.locator('[data-testid=folder-tree] .tree-row[data-path=""]').click({ button: "right" });
  await expect(page.getByRole("menuitem", { name: "Copy board link" })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Rename folder…" })).toHaveCount(0);
  await expect(page.getByRole("menuitem", { name: "Move folder to Trash…" })).toHaveCount(0);
});

test("? opens the keyboard shortcuts and Escape closes them", async ({ page }) => {
  await open(page);
  await page.getByTestId("canvas").click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("?");
  const sheet = page.getByTestId("shortcuts");
  await expect(sheet).toContainText("Normalize height");
  await page.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);
  await menu(page, "shortcuts");
  await expect(sheet).toBeVisible();
  await sheet.getByRole("button", { name: "Done" }).click();
  await expect(sheet).toHaveCount(0);
});
