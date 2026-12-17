import { expect, test, type Page } from "@playwright/test";

// Arranging a selection that spans folders keeps each image in its folder,
// and the Preferences window (⌘,) with its folder name settings.

type Node = { path: string; wx: number; wy: number; ww: number; wh: number; group: Group };
type Group = { path: string; wx: number; wy: number; w: number; h: number };
type Hook = {
  scene: { select(items: unknown[]): void };
  session: { board: { items: Map<string, Node>; groups: Map<string, Group> } };
};

async function open(page: Page, n = 300) {
  await page.goto(`/?n=${n}`);
  await expect(page.getByText(`${n.toLocaleString("en-US")} images`)).toBeVisible();
  await page.waitForFunction(() => "__locus" in window);
  await page.getByTestId("canvas").click({ position: { x: 5, y: 5 } });
}

const FOLDERS = ["Mood", "Characters/Sidekick", "Characters/Villain"];

/** Select every image in these folders. */
const pickFolders = (page: Page, folders: string[]) =>
  page.evaluate((fs) => {
    const { scene, session } = (window as unknown as { __locus: Hook }).__locus;
    scene.select([...session.board.items.values()].filter((it) => fs.includes(it.group.path)));
  }, folders);

/** Per folder: is every image inside the folder's frame, and where is its leftmost image? */
const report = (page: Page, folders: string[]) =>
  page.evaluate((fs) => {
    const { session } = (window as unknown as { __locus: Hook }).__locus;
    const items = [...session.board.items.values()];
    return fs.map((f) => {
      const g = session.board.groups.get(f)!;
      const mine = items.filter((it) => it.group.path === f);
      const inside = mine.every((it) => it.wx >= g.wx - 0.5 && it.wy >= g.wy - 0.5 && it.wx + it.ww <= g.wx + g.w + 0.5 && it.wy + it.wh <= g.wy + g.h + 0.5);
      return { inside, left: Math.min(...mine.map((it) => it.wx)) };
    });
  }, folders);

/** Do any two of these folders' frames overlap? */
const overlapping = (page: Page, folders: string[]) =>
  page.evaluate((fs) => {
    const { session } = (window as unknown as { __locus: Hook }).__locus;
    const gs = fs.map((f) => session.board.groups.get(f)!);
    return gs.some((a, i) => gs.some((b, j) => j > i && a.wx < b.wx + b.w && b.wx < a.wx + a.w && a.wy < b.wy + b.h && b.wy < a.wy + a.h));
  }, folders);

test("Arrange optimally on a selection across folders arranges each folder on its own", async ({ page }) => {
  await open(page);
  await pickFolders(page, FOLDERS);
  await page.keyboard.press("Control+p");
  for (const r of await report(page, FOLDERS)) expect(r.inside).toBe(true);
  expect(await overlapping(page, FOLDERS)).toBe(false);
});

test("Push left across folders pushes within each folder", async ({ page }) => {
  await open(page);
  await pickFolders(page, FOLDERS);
  const before = await report(page, FOLDERS);
  await page.keyboard.press("Control+ArrowLeft");
  const after = await report(page, FOLDERS);
  after.forEach((r, i) => {
    expect(r.inside).toBe(true);
    // Each folder's images line up against that folder's own left edge, not the leftmost folder's.
    expect(Math.abs(r.left - before[i].left)).toBeLessThan(1);
  });
});

test("Preferences: ⌘, opens it; folder name size and bar height change the canvas and stay", async ({ page }) => {
  await open(page);
  await page.keyboard.press("Control+,");
  const prefs = page.getByTestId("preferences");
  await expect(prefs).toBeVisible();
  await prefs.getByRole("button", { name: "Folders" }).click();
  const h0 = await page.evaluate(() => (window as unknown as { __locus: Hook }).__locus.session.board.groups.get("Mood")!.h);
  await prefs.getByLabel("Folder name size", { exact: true }).fill("20");
  await prefs.getByLabel("Name bar height").fill("100");
  await expect(page.locator(".group-label:not(.sub)").first()).toHaveCSS("font-size", "20px");
  const h1 = await page.evaluate(() => (window as unknown as { __locus: Hook }).__locus.session.board.groups.get("Mood")!.h);
  expect(h1 - h0).toBeCloseTo(40, 0);
  await prefs.getByLabel("Show how many files each folder has").uncheck();
  await expect(page.locator(".group-label .count").first()).toBeHidden();
  await prefs.getByRole("button", { name: "Done" }).click();
  await expect(prefs).toHaveCount(0);

  await page.reload();
  await expect(page.getByText("300 images")).toBeVisible();
  await expect(page.locator(".group-label:not(.sub)").first()).toHaveCSS("font-size", "20px");

  // Reset to defaults puts them back.
  await page.getByRole("button", { name: "Preferences" }).click();
  await prefs.getByRole("button", { name: "Reset to defaults" }).click();
  await expect(page.locator(".group-label:not(.sub)").first()).toHaveCSS("font-size", "13px");
});

test("Preferences: scrolling set to Zooms makes the wheel zoom", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: "Preferences" }).click();
  const prefs = page.getByTestId("preferences");
  await prefs.getByRole("button", { name: "Canvas" }).click();
  await prefs.getByRole("radio", { name: "Zooms" }).click();
  await prefs.getByRole("button", { name: "Done" }).click();
  const zoom = () => page.evaluate(() => (window as unknown as { __locus: { scene: { cam: { zoom: number } } } }).__locus.scene.cam.zoom);
  const z0 = await zoom();
  const box = (await page.getByTestId("canvas").boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  // A small, trackpad-like scroll would pan in Automatic; here it zooms.
  await page.mouse.wheel(0, -8);
  await expect.poll(zoom).toBeGreaterThan(z0);
});
