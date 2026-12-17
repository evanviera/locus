import { expect, test, type Page } from "@playwright/test";

// Keyboard shortcuts the person sets (sheet and right-click), Move to (M),
// Shift+R, double-click a folder, Spacing, and resizing the sidebar.

type Node = { path: string; fx: boolean; wx: number; wy: number; ww: number; wh: number; group: { path: string } };
type Group = { path: string; wx: number; wy: number; w: number };
type Hook = {
  scene: { cam: { x: number; y: number; zoom: number }; select(items: unknown[]): void; selection: Set<Node>; invalidate(): void };
  session: { board: { items: Map<string, Node>; groups: Map<string, Group> } };
};

async function open(page: Page, n = 300) {
  await page.goto(`/?n=${n}`);
  await expect(page.getByText(`${n.toLocaleString("en-US")} images`)).toBeVisible();
  await page.waitForFunction(() => "__locus" in window);
  await page.getByTestId("canvas").click({ position: { x: 5, y: 5 } });
}

const pick = (page: Page, ...paths: string[]) => page.evaluate((ps) => {
  const { scene, session } = (window as unknown as { __locus: Hook }).__locus;
  scene.select(ps.map((p) => session.board.items.get(p)!));
}, paths);
const fx = (page: Page, path: string) => page.evaluate((p) => (window as unknown as { __locus: Hook }).__locus.session.board.items.get(p)!.fx, path);
const has = (page: Page, path: string) => page.evaluate((p) => (window as unknown as { __locus: Hook }).__locus.session.board.items.has(p), path);
const selected = (page: Page) => page.evaluate(() => [...(window as unknown as { __locus: Hook }).__locus.scene.selection].map((it) => it.path).sort());

test("change a key in the Keyboard Shortcuts sheet; the old key stops, Reset brings it back", async ({ page }) => {
  await open(page);
  await page.keyboard.press("?");
  const sheet = page.getByTestId("shortcuts");
  await sheet.locator('[data-command="flip-h"] .key-chip', { hasText: /^H$/ }).click();
  const rec = page.getByTestId("key-recorder");
  await expect(rec).toContainText("Shortcut for “Flip horizontal”");
  await page.keyboard.press("j");
  await expect(rec).toHaveCount(0);
  await expect(sheet.locator('[data-command="flip-h"] dt')).toContainText("J");
  await page.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);

  await pick(page, "Mood/mood_003.jpg");
  await page.keyboard.press("h");
  expect(await fx(page, "Mood/mood_003.jpg")).toBe(false);
  await page.keyboard.press("j");
  await expect.poll(() => fx(page, "Mood/mood_003.jpg")).toBe(true);
  // Kept for next time (this computer).
  expect(await page.evaluate(() => localStorage.getItem("locus:keys"))).toContain("flip-h");

  await page.keyboard.press("?");
  await sheet.locator('[data-command="flip-h"]').getByRole("button", { name: "Reset" }).click();
  await expect(sheet.locator('[data-command="flip-h"] dt')).toContainText("H");
  await page.keyboard.press("Escape");
  await page.keyboard.press("h");
  await expect.poll(() => fx(page, "Mood/mood_003.jpg")).toBe(false);
});

test("right-click an item in a right-click menu to give it a key, as in Blender", async ({ page }) => {
  await open(page);
  await pick(page, "Mood/mood_005.jpg");
  const c = await page.evaluate(() => {
    const { scene, session } = (window as unknown as { __locus: Hook }).__locus;
    const it = session.board.items.get("Mood/mood_005.jpg")!;
    const host = document.querySelector("[data-testid=canvas]")!.getBoundingClientRect();
    return { x: host.left + (it.wx + it.ww / 2 - scene.cam.x) * scene.cam.zoom, y: host.top + (it.wy + it.wh / 2 - scene.cam.y) * scene.cam.zoom };
  });
  await page.mouse.click(c.x, c.y, { button: "right" });
  await page.getByRole("menuitem", { name: /^Rotate and flip/ }).hover();
  await page.getByRole("menuitem", { name: /^Flip vertical/ }).click({ button: "right" });
  await expect(page.getByTestId("key-recorder")).toContainText("Flip vertical");
  await page.keyboard.press("Shift+U");
  await expect(page.getByTestId("key-recorder")).toHaveCount(0);
  // The menu shows the new key.
  await page.mouse.click(c.x, c.y, { button: "right" });
  await page.getByRole("menuitem", { name: /^Rotate and flip/ }).hover();
  await expect(page.getByRole("menuitem", { name: /^Flip vertical/ })).toContainText(/Shift\+U|⇧U/);
  await page.keyboard.press("Escape");
});

test("M opens Move to: type part of a folder name, Enter, confirm; Shift+R moves the next file there too", async ({ page }) => {
  await open(page);
  await pick(page, "Mood/mood_006.jpg");
  await page.keyboard.press("m");
  const picker = page.getByTestId("folder-picker");
  await expect(picker).toBeVisible();
  await page.keyboard.type("prop");
  await expect(picker.locator(".picker-row").first()).toContainText("Props");
  await page.keyboard.press("Enter");
  const dialog = page.getByTestId("confirm");
  await expect(dialog).toContainText("Move “mood_006.jpg” to “Props”?");
  await dialog.getByRole("button", { name: "Move", exact: true }).click();
  await expect.poll(() => has(page, "Props/mood_006.jpg")).toBe(true);

  await pick(page, "Mood/mood_007.jpg");
  await page.keyboard.press("Shift+R");
  await expect(dialog).toContainText("Move “mood_007.jpg” to “Props”?");
  await dialog.getByRole("button", { name: "Move", exact: true }).click();
  await expect.poll(() => has(page, "Props/mood_007.jpg")).toBe(true);
});

test("Shift+R repeats a flip on a new selection", async ({ page }) => {
  await open(page);
  await pick(page, "Mood/mood_010.jpg");
  await page.keyboard.press("h");
  await expect.poll(() => fx(page, "Mood/mood_010.jpg")).toBe(true);
  await pick(page, "Mood/mood_011.jpg");
  await page.keyboard.press("Shift+R");
  await expect.poll(() => fx(page, "Mood/mood_011.jpg")).toBe(true);
});

test("double-click a folder's name selects everything in it, subfolders too", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: /^Characters\s*\d/ }).click();
  await page.waitForTimeout(500);
  await page.locator(".group-label:not([hidden])", { hasText: /^Characters/ }).first().dblclick();
  const sel = await selected(page);
  const expected = await page.evaluate(() =>
    [...(window as unknown as { __locus: Hook }).__locus.session.board.items.values()]
      .filter((it) => it.group.path.startsWith("Characters"))
      .map((it) => it.path)
      .sort()
  );
  expect(expected.some((p) => p.startsWith("Characters/Heroes/Boy/"))).toBe(true);
  expect(sel).toEqual(expected);
});

test("Spacing sets the gap Push leaves between images", async ({ page }) => {
  await open(page);
  await page.evaluate(() => (globalThis as unknown as { __locusMenu(c: string): void }).__locusMenu("spacing"));
  const panel = page.getByTestId("spacing");
  await expect(panel).toBeVisible();
  await panel.getByLabel("Scale with image size").uncheck();
  await panel.getByLabel("Gap between images (number)").fill("40");
  await panel.getByRole("button", { name: "Done" }).click();
  const paths = ["Mood/mood_002.jpg", "Mood/mood_009.jpg"];
  // Side by side on one row, then push left.
  await page.evaluate((ps) => {
    const { scene, session } = (window as unknown as { __locus: Hook }).__locus;
    const [a, b] = ps.map((p) => session.board.items.get(p)!);
    scene.select([a, b]);
  }, paths);
  await page.evaluate(() => (globalThis as unknown as { __locusMenu(c: string): void }).__locusMenu("align-top"));
  await page.keyboard.press("Control+ArrowLeft");
  const gap = await page.evaluate((ps) => {
    const { session } = (window as unknown as { __locus: Hook }).__locus;
    const [a, b] = ps.map((p) => session.board.items.get(p)!).sort((x, y) => x.wx - y.wx);
    return b.wx - (a.wx + a.ww);
  }, paths);
  expect(gap).toBeCloseTo(40, 1);
});

test("drag the sidebar's edge to make it wider; it stays that wide", async ({ page }) => {
  await open(page);
  const side = page.locator(".sidebar");
  const before = (await side.boundingBox())!;
  const handle = (await page.getByTestId("resize-sidebar-width").boundingBox())!;
  await page.mouse.move(handle.x + handle.width / 2, handle.y + 200);
  await page.mouse.down();
  await page.mouse.move(handle.x + 120, handle.y + 200, { steps: 5 });
  await page.mouse.up();
  const after = (await side.boundingBox())!;
  expect(after.width).toBeGreaterThan(before.width + 100);
  await page.reload();
  await expect(page.locator(".sidebar")).toBeVisible();
  expect(Math.abs((await page.locator(".sidebar").boundingBox())!.width - after.width)).toBeLessThan(1);
});
