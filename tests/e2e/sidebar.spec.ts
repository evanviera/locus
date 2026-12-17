import { expect, test, type Page } from "@playwright/test";

// Renaming and moving folders right in the sidebar.

type Hook = { session: { board: { items: Map<string, { wx: number; wy: number }>; groups: Map<string, unknown> } } };

async function open(page: Page, n = 300) {
  await page.goto(`/?n=${n}`);
  await expect(page.getByText(`${n.toLocaleString("en-US")} images`)).toBeVisible();
  await page.waitForFunction(() => "__locus" in window);
}

const row = (page: Page, path: string) => page.locator(`[data-testid=folder-tree] .tree-row[data-path="${path}"]`);
const has = (page: Page, p: string) => page.evaluate((x) => (window as unknown as { __locus: Hook }).__locus.session.board.items.has(x), p);
const spot = (page: Page, p: string) => page.evaluate((x) => {
  const it = (window as unknown as { __locus: Hook }).__locus.session.board.items.get(x)!;
  return { x: it.wx, y: it.wy };
}, p);

test("double-click a folder in the sidebar to rename it in place", async ({ page }) => {
  await open(page);
  const before = await spot(page, "Props/props_002.jpg");
  await row(page, "Props").locator(".tree-name").dblclick();
  const field = row(page, "Props").locator(".tree-edit");
  await expect(field).toBeFocused();
  await page.keyboard.type("Prop refs");
  await page.keyboard.press("Enter");
  await expect.poll(() => has(page, "Prop refs/props_002.jpg")).toBe(true);
  await expect(row(page, "Prop refs")).toContainText("Prop refs");
  // The layout follows the new name: nothing moves on the canvas.
  const after = await spot(page, "Prop refs/props_002.jpg");
  expect(after.x).toBeCloseTo(before.x, 0);
  expect(after.y).toBeCloseTo(before.y, 0);
  // Undo asks, then renames it back.
  await page.keyboard.press("Control+z");
  await page.getByTestId("confirm").getByRole("button", { name: "Rename back" }).click();
  await expect.poll(() => has(page, "Props/props_002.jpg")).toBe(true);
});

test("Escape leaves the name as it was; the folder menu's Rename edits in place", async ({ page }) => {
  await open(page);
  await row(page, "Mood").locator(".tree-name").dblclick();
  await page.keyboard.type("Nope");
  await page.keyboard.press("Escape");
  await expect(row(page, "Mood").locator(".tree-edit")).toHaveCount(0);
  expect(await has(page, "Mood/mood_002.jpg")).toBe(true);
  await row(page, "Mood").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Rename folder…" }).click();
  await expect(row(page, "Mood").locator(".tree-edit")).toBeFocused();
  await page.keyboard.type("Mood board");
  await page.keyboard.press("Enter");
  await expect.poll(() => has(page, "Mood board/mood_002.jpg")).toBe(true);
});

test("drag a folder onto another in the sidebar to move it there", async ({ page }) => {
  await open(page);
  await row(page, "Props").dragTo(row(page, "Mood"));
  const dialog = page.getByTestId("confirm");
  await expect(dialog).toContainText("Move the folder “Props” into “Mood”?");
  await dialog.getByRole("button", { name: "Move", exact: true }).click();
  await expect.poll(() => has(page, "Mood/Props/props_002.jpg")).toBe(true);
  await expect(row(page, "Mood/Props")).toBeVisible();
  // And back out to the board folder, by dropping it on the top row.
  await row(page, "Mood/Props").dragTo(row(page, ""));
  await dialog.getByRole("button", { name: "Move", exact: true }).click();
  await expect.poll(() => has(page, "Props/props_002.jpg")).toBe(true);
});

test("a folder can't be dropped into itself or a folder inside it", async ({ page }) => {
  await open(page);
  await row(page, "Characters").dragTo(row(page, "Characters/Heroes/Boy"));
  await row(page, "Characters/Heroes").dragTo(row(page, "Characters"));
  await expect(page.getByTestId("confirm")).toHaveCount(0);
  const groups = await page.evaluate(() => [...(window as unknown as { __locus: Hook }).__locus.session.board.groups.keys()]);
  expect(groups).toContain("Characters/Heroes/Boy");
  expect(groups).toContain("Characters/Heroes");
});
