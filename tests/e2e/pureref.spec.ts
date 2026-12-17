import { expect, test, type Page } from "@playwright/test";

// PureRef's Arrange and Normalize keys, and Delete.

type Node = { key: string; path: string; inst?: string; kind: string; w: number; aspect: number; minX: number; minY: number; maxX: number; maxY: number; img: { name: string; width: number }; group: { path: string } };
type Hook = {
  scene: { selection: Set<Node>; select(items: Node[]): void; fitItems(items: Node[]): void };
  session: { board: { items: Map<string, Node>; groups: Map<string, { items: Node[] }>; instances: Map<string, Node[]> }; undo(): Promise<unknown> };
};

async function open(page: Page, n = 120) {
  await page.goto(`/?n=${n}`);
  await expect(page.getByText(`${n.toLocaleString("en-US")} images`)).toBeVisible();
  await page.waitForFunction(() => "__locus" in window);
}

/** Select some images of a folder (in this order) and fit them. */
async function pick(page: Page, folder: string, count: number) {
  return page.evaluate(([f, n]) => {
    const { scene, session } = (window as unknown as { __locus: Hook }).__locus;
    const items = session.board.groups.get(f as string)!.items.filter((it) => !it.inst && it.kind === "image").slice(0, n as number);
    scene.select(items);
    scene.fitItems(items);
    return items.map((it) => it.key);
  }, [folder, count] as const);
}

const state = (page: Page, keys: string[]) =>
  page.evaluate((ks) => {
    const { session } = (window as unknown as { __locus: Hook }).__locus;
    return ks.map((k) => {
      const it = session.board.items.get(k)!;
      return { k, w: it.w, h: it.w / it.aspect, px: it.img.width, box: [it.minX, it.minY, it.maxX, it.maxY], name: it.img.name };
    });
  }, keys);

const overlap = (a: number[], b: number[]) => a[0] < b[2] - 0.01 && b[0] < a[2] - 0.01 && a[1] < b[3] - 0.01 && b[1] < a[3] - 0.01;

test("⌥⌘← normalizes height from the first selected, and Undo puts sizes back", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("locus:normalize-from", JSON.stringify("first")));
  await open(page);
  const keys = await pick(page, "Mood", 6);
  // Give them different sizes first (as one edit), then normalize.
  await page.keyboard.press("ControlOrMeta+Alt+ArrowUp");
  await page.evaluate(() => {
    const { scene } = (window as unknown as { __locus: { scene: { transformSelection(fn: (xs: Node[]) => void): void } } }).__locus;
    scene.transformSelection((xs) => xs.forEach((it, i) => (it.w = 150 + i * 60)));
  });
  const before = await state(page, keys);
  await page.keyboard.press("ControlOrMeta+Alt+ArrowLeft");
  const after = await state(page, keys);
  for (const s of after) expect(s.h).toBeCloseTo(before[0].h, 4);
  expect(after[0].w).toBeCloseTo(before[0].w, 6);
  await page.keyboard.press("ControlOrMeta+z");
  const back = await state(page, keys);
  expect(back.map((s) => Math.round(s.w))).toEqual(before.map((s) => Math.round(s.w)));
});

test("the Normalize menu sets Average, and ⌥⌘↓ makes the scale the same", async ({ page }) => {
  await open(page);
  const keys = await pick(page, "Mood", 5);
  // The empty-canvas menu (what a right-click on empty canvas opens).
  await page.evaluate(() => {
    const { scene } = (window as unknown as { __locus: { scene: { events: { contextMenu(t: null, at: { x: number; y: number }): void } } } }).__locus;
    scene.events.contextMenu(null, { x: 700, y: 300 });
  });
  await expect(page.getByRole("menuitem", { name: /Normalize all images/ })).toBeVisible();
  await page.getByRole("menuitem", { name: /Normalize all images/ }).click();
  await page.getByRole("menuitem", { name: /^Average/ }).click();
  expect(await page.evaluate(() => localStorage.getItem("locus:normalize-from"))).toBe('"average"');
  await pick(page, "Mood", 5);
  await page.keyboard.press("ControlOrMeta+Alt+ArrowDown");
  const s = await state(page, keys);
  const scale = s[0].w / s[0].px;
  for (const x of s) expect(x.w / x.px).toBeCloseTo(scale, 6);
});

for (const [key, mode] of [["ControlOrMeta+p", "optimal"], ["ControlOrMeta+Alt+n", "name"], ["ControlOrMeta+Alt+d", "path"], ["ControlOrMeta+Alt+o", "order"], ["ControlOrMeta+Alt+a", "addition"], ["ControlOrMeta+Alt+r", "random"]] as const) {
  test(`arrange ${mode} (${key}) packs the selection without overlaps or resizing`, async ({ page }) => {
    await open(page);
    const keys = await pick(page, "Props", 12);
    const before = await state(page, keys);
    await page.keyboard.press(key);
    const after = await state(page, keys);
    expect(after.map((s) => s.w)).toEqual(before.map((s) => s.w));
    for (let i = 0; i < after.length; i += 1) for (let j = i + 1; j < after.length; j += 1) expect(overlap(after[i].box, after[j].box)).toBe(false);
    if (mode === "name") {
      const order = [...after].sort((a, b) => Math.round(a.box[1]) - Math.round(b.box[1]) || a.box[0] - b.box[0]).map((s) => s.name);
      const rows = new Set(after.map((s) => Math.round(s.box[1])));
      if (rows.size > 0) expect(order).toEqual([...order].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })));
    }
  });
}

test("arrange with nothing selected tidies every folder without folders overlapping", async ({ page }) => {
  await open(page, 300);
  await page.mouse.click(5, 300);
  await page.evaluate(() => (window as unknown as { __locus: Hook }).__locus.scene.select([]));
  await page.keyboard.press("ControlOrMeta+Alt+n");
  const frames = await page.evaluate(() => {
    const { session } = (window as unknown as { __locus: { session: { board: { drawGroups: { path: string; parent: unknown; wx: number; wy: number; w: number; h: number }[] } } } }).__locus;
    return session.board.drawGroups.filter((g) => !g.parent).map((g) => [g.wx, g.wy, g.wx + g.w, g.wy + g.h]);
  });
  for (let i = 0; i < frames.length; i += 1) for (let j = i + 1; j < frames.length; j += 1) expect(overlap(frames[i], frames[j])).toBe(false);
});

test("Delete moves the selected file to the Trash after asking; a duplicate just leaves the canvas", async ({ page }) => {
  await open(page);
  const [key] = await pick(page, "Props", 1);
  await page.keyboard.press("Delete");
  const dialog = page.getByTestId("confirm");
  await expect(dialog).toContainText(/Move “props_\d+\.jpg” to the Trash\?/);
  await dialog.getByRole("button", { name: "Cancel" }).click();
  expect(await page.evaluate((k) => (window as unknown as { __locus: Hook }).__locus.session.board.items.has(k), key)).toBe(true);
  await page.keyboard.press("Backspace");
  await page.getByTestId("confirm").getByRole("button", { name: "Move to Trash" }).click();
  await expect(page.getByText(/Moved props_\d+\.jpg to the Trash\./)).toBeVisible();
  await expect.poll(() => page.evaluate((k) => (window as unknown as { __locus: Hook }).__locus.session.board.items.has(k), key)).toBe(false);
  await expect(page.getByText("119 images")).toBeVisible();

  // A duplicate on the canvas: Delete removes it without touching the file.
  const [k2] = await pick(page, "Props", 1);
  await page.keyboard.press("ControlOrMeta+d");
  await page.keyboard.press("Delete");
  await expect(page.getByTestId("confirm")).toHaveCount(0);
  await expect(page.getByText(/Removed a duplicate from the canvas/)).toBeVisible();
  expect(await page.evaluate((k) => (window as unknown as { __locus: Hook }).__locus.session.board.items.has(k), k2)).toBe(true);
});
