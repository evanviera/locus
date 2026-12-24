import { expect, test, type Page } from "@playwright/test";

type Hook = {
  scene: { cam: { x: number; y: number; zoom: number }; selection: Set<{ path: string; group: { path: string; mode: string } }>; toWorld(x: number, y: number): { x: number; y: number } };
  session: { own: { items: Record<string, unknown>; groups: Record<string, { mode: string }> }; board: { items: Map<string, { path: string; wx: number; wy: number; ww: number; wh: number; group: { path: string; mode: string } }>; groups: Map<string, { wx: number; wy: number; w: number; h: number }> } };
};

async function open(page: Page, n = 300) {
  await page.goto(`/?n=${n}&stats`);
  await expect(page.getByText(`${n.toLocaleString("en-US")} images`)).toBeVisible();
  await page.waitForFunction(() => "__locus" in window);
}

/** Screen position (page coords) of an image's center. */
async function centerOf(page: Page, path: string) {
  return page.evaluate((p) => {
    const { scene, session } = (window as unknown as { __locus: Hook }).__locus;
    const it = session.board.items.get(p)!;
    const host = document.querySelector("[data-testid=canvas]")!.getBoundingClientRect();
    return { x: host.left + (it.wx + it.ww / 2 - scene.cam.x) * scene.cam.zoom, y: host.top + (it.wy + it.wh / 2 - scene.cam.y) * scene.cam.zoom };
  }, path);
}

async function groupCenter(page: Page, path: string) {
  return page.evaluate((p) => {
    const { scene, session } = (window as unknown as { __locus: Hook }).__locus;
    const g = session.board.groups.get(p)!;
    const host = document.querySelector("[data-testid=canvas]")!.getBoundingClientRect();
    return { x: host.left + (g.wx + g.w * 0.5 - scene.cam.x) * scene.cam.zoom, y: host.top + (g.wy + g.h * 0.6 - scene.cam.y) * scene.cam.zoom };
  }, path);
}

async function drag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }, alt = false, hold = 0) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  if (alt) await page.keyboard.down("Alt");
  await page.mouse.move(from.x + 10, from.y + 10, { steps: 3 });
  await page.mouse.move(to.x, to.y, { steps: 10 });
  // A folder only takes a drop once the pointer has rested on it.
  if (hold) await page.waitForTimeout(hold);
  await page.mouse.up();
  if (alt) await page.keyboard.up("Alt");
}

test("shows each folder with files as a group, and skips empty folders", async ({ page }) => {
  await open(page);
  await expect(page.locator(".group-label:not([hidden])").first()).toBeVisible();
  const nav = page.getByRole("navigation", { name: "Folders" });
  await expect(nav.getByRole("button", { name: /Seq 020/ })).toBeVisible();
  await expect(nav.getByRole("button", { name: /Exports/ })).toHaveCount(0);
  // "Characters" only holds other folders; it still gets a frame around them.
  await expect(nav.getByRole("button", { name: /^Characters\s*\d/ })).toHaveCount(1);
  const inside = await page.evaluate(() => {
    const groups = (window as unknown as { __locus: { session: { board: { groups: Map<string, { wx: number; wy: number; w: number; h: number }> } } } }).__locus.session.board.groups;
    const p = groups.get("Characters")!;
    const c = groups.get("Characters/Heroes/Boy")!;
    return c.wx >= p.wx && c.wy >= p.wy && c.wx + c.w <= p.wx + p.w && c.wy + c.h <= p.wy + p.h;
  });
  expect(inside).toBe(true);
  await expect(page.getByText("4 other files")).toBeVisible();
  await expect(page.getByTestId("stats")).toContainText("304 visible");
});

test("a file that isn't a picture is a tile whose name opens it", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: /^Props/ }).click();
  await page.waitForTimeout(500);
  const link = page.getByRole("button", { name: "props list.xlsx" });
  await expect(link).toBeVisible();
  await expect(page.locator(".file-tile .file-ext").first()).toHaveText("XLSX");
  await link.click();
  expect(await page.evaluate(() => (globalThis as unknown as { __opened?: string[] }).__opened)).toEqual(["Props/props list.xlsx"]);
});

test("double-clicking an image zooms to it, and again zooms back", async ({ page }) => {
  await open(page);
  const cam = () => page.evaluate(() => ({ ...(window as unknown as { __locus: Hook }).__locus.scene.cam }));
  const start = await cam();
  const c = await centerOf(page, "Mood/mood_003.jpg");
  await page.mouse.dblclick(c.x, c.y);
  await page.waitForTimeout(500);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const zoomed = await cam();
  expect(zoomed.zoom).toBeGreaterThan(start.zoom * 4);
  await page.mouse.dblclick(720, 450);
  await page.waitForTimeout(500);
  expect((await cam()).zoom).toBeCloseTo(start.zoom, 5);
});

test("a folder's name drags the whole group, and the spot is saved", async ({ page }) => {
  await open(page);
  const label = page.locator(".group-label:not([hidden])", { hasText: /^Mood/ });
  const box = (await label.boundingBox())!;
  const before = await centerOf(page, "Mood/mood_001.jpg");
  await drag(page, { x: box.x + 10, y: box.y + 8 }, { x: box.x + 160, y: box.y + 90 });
  const after = await centerOf(page, "Mood/mood_001.jpg");
  expect(after.x - before.x).toBeCloseTo(150, 0);
  expect(after.y - before.y).toBeCloseTo(82, 0);
  const saved = await page.evaluate(() => (window as unknown as { __locus: Hook }).__locus.session.own.groups["Mood"]);
  expect(saved).toBeTruthy();
});

test("a corner handle scales the selected image", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: /^Mood/ }).click();
  await page.waitForTimeout(500);
  const c = await centerOf(page, "Mood/mood_002.jpg");
  await page.mouse.click(c.x, c.y);
  const width = () => page.evaluate(() => (window as unknown as { __locus: Hook }).__locus.session.board.items.get("Mood/mood_002.jpg")!.ww);
  const w0 = await width();
  const h = (await page.locator('.sel-frame .sel-handle[data-corner="se"]').boundingBox())!;
  await drag(page, { x: h.x + 5, y: h.y + 5 }, { x: h.x + 120, y: h.y + 80 });
  expect(await width()).toBeGreaterThan(w0 * 1.2);
});

type SearchHook = {
  scene: {
    cam: { x: number; y: number; zoom: number };
    searching: boolean;
    found: { path: string }[];
    search: { board: { drawItems: { path: string; wx: number; wy: number; ww: number; wh: number }[]; drawGroups: unknown[] } } | null;
    selection: Set<{ path: string }>;
  };
  session: { own: { items: Record<string, unknown>; groups: Record<string, unknown> }; board: { drawItems: { path: string; wx: number; wy: number; ww: number }[] } };
};
const hook = (page: Page) => page.evaluate(() => {
  const { scene, session } = (window as unknown as { __locus: SearchHook }).__locus;
  return {
    cam: { ...scene.cam },
    searching: scene.searching,
    found: scene.found.length,
    shown: scene.search?.board.drawItems.length ?? null,
    folders: scene.search?.board.drawGroups.length ?? null,
    real: session.board.drawItems.map((it) => [it.path, it.wx, it.wy, it.ww]),
    saved: JSON.stringify(session.own)
  };
});

test("search gathers the matches, hides the rest, and Enter flies to each", async ({ page }) => {
  await open(page);
  await page.keyboard.press("Control+f");
  await page.keyboard.type("seq_020");
  const count = Number(await page.locator(".search-count").textContent());
  expect(count).toBeGreaterThan(0);
  const s = await hook(page);
  expect(s.searching).toBe(true);
  expect(s.shown).toBe(count);
  // Gathered: every result is on screen at once.
  const onScreen = await page.evaluate(() => {
    const { scene } = (window as unknown as { __locus: SearchHook }).__locus;
    const host = document.querySelector("[data-testid=canvas]")!.getBoundingClientRect();
    return scene.search!.board.drawItems.every((it) => {
      const x = (it.wx - scene.cam.x) * scene.cam.zoom, y = (it.wy - scene.cam.y) * scene.cam.zoom;
      return x >= -1 && y >= -1 && x + it.ww * scene.cam.zoom <= host.width + 1;
    });
  });
  expect(onScreen).toBe(true);
  await page.keyboard.press("Enter");
  const selected = await page.evaluate(() => [...(window as unknown as { __locus: Hook }).__locus.scene.selection].map((i) => i.path));
  expect(selected).toHaveLength(1);
  expect(selected[0]).toContain("Seq 020");
});

test("Escape leaves the search and puts back the exact view; nothing is saved or moved", async ({ page }) => {
  await open(page, 2000);
  await page.mouse.move(700, 450);
  await page.mouse.wheel(0, -300);
  await page.waitForTimeout(200);
  const before = await hook(page);
  await page.keyboard.press("Control+f");
  await page.keyboard.type("mood");
  const during = await hook(page);
  expect(during.searching).toBe(true);
  expect(during.found).toBeGreaterThan(0);
  expect(during.cam).not.toEqual(before.cam);
  // Clicking a result and dragging pans; it never moves the image.
  const box = (await page.locator("[data-testid=canvas]").boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 120, box.y + box.height / 2 + 60, { steps: 5 });
  await page.mouse.up();
  await page.keyboard.press("Escape");
  const after = await hook(page);
  expect(after.searching).toBe(false);
  expect(after.cam).toEqual(before.cam);
  expect(after.real).toEqual(before.real);
  expect(after.saved).toBe(before.saved);
  await expect(page.locator(".search-count")).toHaveCount(0);
  await expect(page.locator('input[type="search"]')).toHaveValue("");
});

test("clearing the search box also returns to the board", async ({ page }) => {
  await open(page);
  const before = await hook(page);
  await page.keyboard.press("Control+f");
  await page.keyboard.type("mood");
  expect((await hook(page)).searching).toBe(true);
  await page.locator('input[type="search"]').fill("");
  const after = await hook(page);
  expect(after.searching).toBe(false);
  expect(after.cam).toEqual(before.cam);
});

test("search stays fast on a big board", async ({ page }) => {
  await open(page, 20000);
  await page.keyboard.press("Control+f");
  // Time each keystroke from input to the next painted frame.
  const times = await page.evaluate(async () => {
    const input = document.querySelector('input[type="search"]') as HTMLInputElement;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    const out: number[] = [];
    for (const q of ["s", "se", "seq", "seq_", "seq_0", "seq_01", "", "m", "mo", ""]) {
      const t = performance.now();
      setter.call(input, q);
      input.dispatchEvent(new Event("input", { bubbles: true }));
      await new Promise((r) => requestAnimationFrame(() => r(null)));
      out.push(performance.now() - t);
    }
    return out;
  });
  console.log("search keystroke ms (20,000 images):", times.map((t) => t.toFixed(1)).join(" "));
  // Software GL in CI is slow; on a real GPU this is a few milliseconds.
  expect(Math.max(...times)).toBeLessThan(400);
});

test("dragging an image makes its group hold images where they're put, and saves the spot", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: /^Mood/ }).click();
  await page.waitForTimeout(300);
  const path = "Mood/mood_001.jpg";
  const c = await centerOf(page, path);
  await drag(page, c, { x: c.x + 40, y: c.y + 260 });
  const state = await page.evaluate((p) => {
    const { session } = (window as unknown as { __locus: Hook }).__locus;
    return { mode: session.board.items.get(p)!.group.mode, saved: p in session.own.items, groupSaved: session.own.groups["Mood"]?.mode };
  }, path);
  expect(state).toEqual({ mode: "free", saved: true, groupSaved: "free" });
});

test("dropping an image on another folder asks first, moves the file, and Undo moves it back", async ({ page }) => {
  await open(page);
  const path = "Mood/mood_002.jpg";
  const has = (p: string) => page.evaluate((x) => (window as unknown as { __locus: Hook }).__locus.session.board.items.has(x), p);
  const from = await centerOf(page, path);
  const to = await groupCenter(page, "Props");

  // Cancel leaves the file where it was.
  await drag(page, from, to, false, 700);
  const dialog = page.getByTestId("confirm");
  await expect(dialog).toContainText("Move “mood_002.jpg” to “Props”?");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();
  expect(await has(path)).toBe(true);

  await drag(page, from, to, false, 700);
  await dialog.getByRole("button", { name: "Move", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Moved mood_002.jpg to Props");
  await expect.poll(() => has("Props/mood_002.jpg")).toBe(true);

  // Undo moves the file on disk too, so it asks again.
  await page.keyboard.press("Control+z");
  await expect(dialog).toContainText("back?");
  await page.keyboard.press("Enter");
  await expect.poll(() => has(path)).toBe(true);
});

test("a board of 3,000 images opens and stays interactive", async ({ page }) => {
  const started = Date.now();
  await open(page, 3000);
  await expect(page.getByTestId("stats")).toContainText("3,004 visible");
  const opened = Date.now() - started;
  console.log(`3,000 images on screen in ${opened} ms (software rendering)`);
  const box = (await page.getByTestId("canvas").boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  for (let i = 0; i < 10; i += 1) await page.mouse.wheel(0, -120);
  await expect(page.getByTestId("stats")).not.toContainText("3,004 visible");
});

test("online-only images download by themselves and take their real shape", async ({ page }) => {
  await page.goto(`/?n=400&cloud=0.7&stats`);
  await page.waitForFunction(() => "__locus" in window);
  const status = page.getByTestId("cloud-status");
  await expect(status).toBeVisible();
  await expect(status).toContainText("left");

  // Pausing stops the background downloads (images big on screen still
  // load, so zoom out first); resuming finishes them.
  const box = (await page.getByTestId("canvas").boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  for (let i = 0; i < 4; i += 1) await page.mouse.wheel(0, 120);
  await status.getByRole("button", { name: "Pause" }).click();
  await expect(status).toContainText("Downloads paused");
  await page.waitForTimeout(600); // downloads already running finish
  const pausedAt = await status.textContent();
  await page.waitForTimeout(1000);
  await expect(status).toHaveText(pausedAt!);
  await status.getByRole("button", { name: "Resume" }).click();
  await expect(status).toBeHidden({ timeout: 30_000 });

  // Every image now has its real size and a non-square shape where it should.
  const shapes = await page.evaluate(() => {
    const { session } = (window as unknown as { __locus: { session: { board: { items: Map<string, { aspect: number; img: { width: number; height: number; onlineOnly: boolean } }> } } } }).__locus;
    const all = [...session.board.items.values()].filter((it) => (it as { kind?: string }).kind !== "file");
    return {
      unknown: all.filter((it) => !it.img.width).length,
      wrong: all.filter((it) => Math.abs(it.aspect - it.img.width / it.img.height) > 0.02).length,
      square: all.filter((it) => Math.abs(it.aspect - 1) < 0.01).length
    };
  });
  expect(shapes.unknown).toBe(0);
  expect(shapes.wrong).toBe(0);
  expect(shapes.square).toBeLessThan(120);
});

test("the board holds still while zooming during downloads", async ({ page }) => {
  await page.goto(`/?n=600&cloud=0.8&stats`);
  await page.waitForFunction(() => "__locus" in window);
  await expect(page.getByTestId("cloud-status")).toBeVisible();
  const where = () =>
    page.evaluate(() => {
      const { session } = (window as unknown as { __locus: { session: { board: { drawItems: { path: string; wx: number; wy: number }[] } } } }).__locus;
      return session.board.drawItems.map((it) => `${it.path}:${Math.round(it.wx)},${Math.round(it.wy)}`).join("|");
    });
  const box = (await page.getByTestId("canvas").boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.wheel(0, -200);
  const before = await where();
  for (let i = 0; i < 12; i += 1) {
    await page.mouse.wheel(0, i % 2 ? 120 : -120);
    await page.waitForTimeout(150);
  }
  expect(await where()).toBe(before);
});

// ---------- right-click menus ----------

async function rightClick(page: Page, at: { x: number; y: number }) {
  await page.mouse.click(at.x, at.y, { button: "right" });
  await expect(page.getByRole("menu").first()).toBeVisible();
}

const item = (page: Page, name: string | RegExp) => page.getByRole("menuitem", { name });

test("right-click on an image: Move to › folder asks, then moves the file", async ({ page }) => {
  await open(page);
  const path = "Mood/mood_004.jpg";
  await rightClick(page, await centerOf(page, path));
  for (const label of ["Zoom to image", "View full size", "Copy image", "Copy path", "Rename…", "Bring to front", "Send to back", "Rotate and flip", "Reset size"]) {
    await expect(page.getByRole("menuitem", { name: new RegExp(`^${label}`) })).toBeVisible();
  }
  await page.getByRole("menuitem", { name: /^Move to( M)?$/ }).hover();
  await item(page, "Props").click();
  const dialog = page.getByTestId("confirm");
  await expect(dialog).toContainText("Move “mood_004.jpg” to “Props”?");
  await dialog.getByRole("button", { name: "Move", exact: true }).click();
  const has = (p: string) => page.evaluate((x) => (window as unknown as { __locus: Hook }).__locus.session.board.items.has(x), p);
  await expect.poll(() => has("Props/mood_004.jpg")).toBe(true);
});

test("Rename… renames the file and it stays where it was", async ({ page }) => {
  await open(page);
  const before = await centerOf(page, "Mood/mood_005.jpg");
  await rightClick(page, before);
  await item(page, "Rename…").click();
  const dialog = page.getByTestId("confirm");
  await expect(dialog.locator("input")).toHaveValue("mood_005.jpg");
  // Only the name is selected, not the extension. (A tidy folder is in name
  // order, so this name keeps the same place in it.)
  await page.keyboard.type("mood_005b");
  await page.keyboard.press("Enter");
  const has = (p: string) => page.evaluate((x) => (window as unknown as { __locus: Hook }).__locus.session.board.items.has(x), p);
  await expect.poll(() => has("Mood/mood_005b.jpg")).toBe(true);
  const after = await centerOf(page, "Mood/mood_005b.jpg");
  expect(after.x).toBeCloseTo(before.x, 0);
  expect(after.y).toBeCloseTo(before.y, 0);
  // Undo asks, then renames it back.
  await page.keyboard.press("Control+z");
  await expect(dialog).toContainText("back to “mood_005.jpg”");
  await page.keyboard.press("Enter");
  await expect.poll(() => has("Mood/mood_005.jpg")).toBe(true);
});

test("renaming a folder keeps its group in place", async ({ page }) => {
  await open(page);
  const before = await centerOf(page, "Props/props_002.jpg");
  const label = page.locator(".group-label:not([hidden])", { hasText: /^Props/ });
  const box = (await label.boundingBox())!;
  await rightClick(page, { x: box.x + 10, y: box.y + 8 });
  await item(page, "Rename folder…").click();
  await page.keyboard.type("Prop refs");
  await page.keyboard.press("Enter");
  const has = (p: string) => page.evaluate((x) => (window as unknown as { __locus: Hook }).__locus.session.board.items.has(x), p);
  await expect.poll(() => has("Prop refs/props_002.jpg")).toBe(true);
  const after = await centerOf(page, "Prop refs/props_002.jpg");
  expect(after.x).toBeCloseTo(before.x, 0);
  expect(after.y).toBeCloseTo(before.y, 0);
});

test("Put in a new folder makes the folder where the selection is", async ({ page }) => {
  await open(page);
  const a = await centerOf(page, "Mood/mood_006.jpg");
  const b = await centerOf(page, "Mood/mood_007.jpg");
  await page.mouse.click(a.x, a.y);
  await page.keyboard.down("Shift");
  await page.mouse.click(b.x, b.y);
  await page.keyboard.up("Shift");
  await rightClick(page, b);
  await item(page, "Put 2 files in a new folder…").click();
  await page.keyboard.type("Keepers");
  await page.keyboard.press("Enter");
  const has = (p: string) => page.evaluate((x) => (window as unknown as { __locus: Hook }).__locus.session.board.items.has(x), p);
  await expect.poll(() => has("Mood/Keepers/mood_006.jpg")).toBe(true);
  await expect.poll(() => has("Mood/Keepers/mood_007.jpg")).toBe(true);
  const moved = await centerOf(page, "Mood/Keepers/mood_006.jpg");
  expect(Math.abs(moved.x - a.x)).toBeLessThan(4);
  expect(Math.abs(moved.y - a.y)).toBeLessThan(4);
});

test("right-click on empty canvas and on a folder offer their own menus", async ({ page }) => {
  await open(page);
  const host = (await page.getByTestId("canvas").boundingBox())!;
  await rightClick(page, { x: host.x + 6, y: host.y + host.height - 6 });
  await expect(item(page, "Fit board")).toBeVisible();
  await expect(item(page, "New folder…")).toBeVisible();
  await page.keyboard.press("Escape");
  const label = page.locator(".group-label:not([hidden])", { hasText: /^Mood/ });
  const box = (await label.boundingBox())!;
  await rightClick(page, { x: box.x + 10, y: box.y + 8 });
  await expect(item(page, "Rename folder…")).toBeVisible();
  await expect(item(page, "Select everything in it")).toBeVisible();
});

test("Copy link on a folder and on the board copies a board link", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await open(page);
  const label = page.locator(".group-label:not([hidden])", { hasText: /^Mood/ });
  const box = (await label.boundingBox())!;
  await rightClick(page, { x: box.x + 10, y: box.y + 8 });
  await item(page, "Copy link").click();
  await expect(page.getByText(/Link copied/)).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("https://forme.md/open/locus/board/board_0123456789abcdef?folder=Mood#name=Pre-production");
  const host = (await page.getByTestId("canvas").boundingBox())!;
  await rightClick(page, { x: host.x + 6, y: host.y + host.height - 6 });
  await item(page, "Copy board link").click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe("https://forme.md/open/locus/board/board_0123456789abcdef#name=Pre-production");
});

test("Bring to front and Send to back change the stacking order", async ({ page }) => {
  await open(page);
  const path = "Mood/mood_008.jpg";
  const order = () => page.evaluate((p) => {
    const { session } = (window as unknown as { __locus: { session: { board: { items: Map<string, { order: number }>; drawItems: unknown[] } } } }).__locus;
    return { order: session.board.items.get(p)!.order, last: session.board.drawItems.length - 1 };
  }, path);
  await rightClick(page, await centerOf(page, path));
  await item(page, "Bring to front").click();
  let o = await order();
  expect(o.order).toBe(o.last);
  await page.keyboard.press("[");
  o = await order();
  expect(o.order).toBe(0);
});

type G = { path: string; parent: unknown; top?: boolean; total: number; wx: number; wy: number; w: number; h: number; x: number; y: number; pad: number; gap: number; sort: string; mode: string };
const groupsOf = (page: Page) =>
  page.evaluate(() => {
    const { session } = (window as unknown as { __locus: { session: { board: { drawGroups: G[] } } } }).__locus;
    return session.board.drawGroups.map((g) => ({ path: g.path, top: !g.parent, total: g.total, wx: g.wx, wy: g.wy, w: g.w, h: g.h, x: g.x, y: g.y, pad: g.pad, gap: g.gap, sort: g.sort, mode: g.mode }));
  });

test("folder names sit above their frame", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: /^Mood/ }).click();
  await page.waitForTimeout(500);
  const label = (await page.locator(".group-label:not([hidden])", { hasText: /^Mood/ }).boundingBox())!;
  const top = await page.evaluate(() => {
    const { scene, session } = (window as unknown as { __locus: Hook }).__locus;
    const g = session.board.groups.get("Mood")!;
    // The frame starts below the name strip; its first image below the padding.
    const host = document.querySelector("[data-testid=canvas]")!.getBoundingClientRect();
    const first = Math.min(...[...session.board.items.values()].filter((it) => it.group.path === "Mood").map((it) => it.wy));
    return { frame: host.top + (g.wy + 60 - scene.cam.y) * scene.cam.zoom, image: host.top + (first - scene.cam.y) * scene.cam.zoom };
  });
  expect(label.y + label.height).toBeLessThanOrEqual(top.frame + 1);
  expect(label.y + label.height).toBeLessThan(top.image);
});

test("zoomed out, folder names shrink with the board and never cover pictures", async ({ page }) => {
  await open(page);
  for (const zoom of [0.3, 0.2]) {
    await page.evaluate((z) => {
      const { scene, session } = (window as unknown as { __locus: Hook & { scene: { invalidate(): void } } }).__locus;
      const g = session.board.groups.get("Characters")!;
      scene.cam.zoom = z;
      scene.cam.x = g.wx - 30 / z;
      scene.cam.y = g.wy - 30 / z;
      scene.invalidate();
    }, zoom);
    await page.waitForTimeout(300);
    const clash = await page.evaluate(() => {
      const { scene, session } = (window as unknown as { __locus: Hook }).__locus;
      const host = document.querySelector("[data-testid=canvas]")!.getBoundingClientRect();
      const pics = [...session.board.items.values()].map((it) => ({
        x0: host.left + (it.wx - scene.cam.x) * scene.cam.zoom, y0: host.top + (it.wy - scene.cam.y) * scene.cam.zoom,
        x1: host.left + (it.wx + it.ww - scene.cam.x) * scene.cam.zoom, y1: host.top + (it.wy + it.wh - scene.cam.y) * scene.cam.zoom
      }));
      const out: string[] = [];
      for (const el of document.querySelectorAll<HTMLElement>(".group-label:not([hidden])")) {
        const r = el.getBoundingClientRect();
        if (pics.some((p) => r.left < p.x1 && p.x0 < r.right && r.top < p.y1 - 0.5 && p.y0 + 0.5 < r.bottom)) out.push(el.dataset.group!);
      }
      return out;
    });
    expect(clash).toEqual([]);
  }
  // Close enough, subfolder names are back at full size.
  await page.getByRole("navigation", { name: "Folders" }).getByRole("button", { name: /^Boy/ }).click();
  await expect(page.locator('.group-label[data-group="Characters/Heroes/Boy"]')).toBeVisible();
});

test("Arrange board previews live, applies as one undo step, and Cancel puts things back", async ({ page }) => {
  await open(page);
  const start = await groupsOf(page);
  await page.getByRole("button", { name: "Arrange", exact: true }).click();
  const panel = page.getByTestId("arrange");
  await expect(panel).toBeVisible();
  // One column, in order of most files first, with roomy padding.
  await panel.getByRole("radio", { name: "One column" }).click();
  await panel.getByRole("combobox").first().selectOption("count");
  await panel.locator('input[aria-label="Padding inside folders"]').fill("40");
  await panel.locator('input[aria-label="Space between folders"]').fill("100");
  let now = await groupsOf(page);
  // The outermost folders: most files first (counting their subfolders').
  const byTop = now.filter((g) => g.top).sort((a, b) => a.wy - b.wy);
  for (let i = 1; i < byTop.length; i += 1) expect(byTop[i].total).toBeLessThanOrEqual(byTop[i - 1].total);
  // Every outer frame starts at the same x, and each sits 100 below the one above.
  for (const g of byTop) expect(g.wx).toBeCloseTo(byTop[0].wx, 3);
  for (let i = 1; i < byTop.length; i += 1) expect(byTop[i].wy - (byTop[i - 1].wy + byTop[i - 1].h)).toBeCloseTo(100, 3);
  expect(now.every((g) => g.pad === 40)).toBe(true);

  // Cancel restores everything.
  await panel.getByRole("button", { name: "Cancel" }).click();
  await expect(panel).toBeHidden();
  now = await groupsOf(page);
  for (const g of start) {
    const n = now.find((x) => x.path === g.path)!;
    expect(n.wx).toBeCloseTo(g.wx, 3);
    expect(n.wy).toBeCloseTo(g.wy, 3);
    expect(n.pad).toBe(g.pad);
  }

  // Apply keeps it and saves it; one undo goes back.
  await page.getByRole("button", { name: "Arrange", exact: true }).click();
  await panel.getByRole("radio", { name: "One row" }).click();
  await panel.locator('input[aria-label="Space between images"]').fill("30");
  await panel.getByRole("button", { name: "Apply" }).click();
  await expect(panel).toBeHidden();
  now = await groupsOf(page);
  const ys = new Set(now.filter((g) => g.top).map((g) => Math.round(g.wy)));
  expect(ys.size).toBe(1);
  expect(now.every((g) => g.gap === 30)).toBe(true);
  const saved = await page.evaluate(() => (window as unknown as { __locus: { session: { own: { groups: Record<string, { gap?: number }> } } } }).__locus.session.own.groups["Mood"]?.gap);
  expect(saved).toBe(30);
  await page.keyboard.press("Control+z");
  now = await groupsOf(page);
  expect(now.find((g) => g.path === "Mood")!.gap).toBe(10);
  expect(new Set(now.map((g) => Math.round(g.wy))).size).toBeGreaterThan(1);
});

test("Arrange folder changes one folder's padding and image order", async ({ page }) => {
  await open(page);
  const label = page.locator(".group-label:not([hidden])", { hasText: /^Mood/ });
  const box = (await label.boundingBox())!;
  await rightClick(page, { x: box.x + 10, y: box.y + 8 });
  await item(page, "Arrange folder…").click();
  const panel = page.getByTestId("arrange");
  await expect(panel).toContainText("Arrange “Mood”");
  await expect(panel.getByRole("radio", { name: "Rows" })).toHaveCount(0);
  await panel.locator('input[aria-label="Padding inside folders"]').fill("60");
  await panel.getByRole("combobox").selectOption("size");
  await page.keyboard.press("Enter");
  await expect(panel).toBeHidden();
  const state = await page.evaluate(() => {
    const { session } = (window as unknown as { __locus: { session: { board: { groups: Map<string, { pad: number; sort: string; items: { img: { size: number } }[] }> } } } }).__locus;
    const m = session.board.groups.get("Mood")!;
    const p = session.board.groups.get("Props")!;
    return { pad: m.pad, sort: m.sort, sizes: m.items.map((it) => it.img.size), other: p.pad };
  });
  expect(state.pad).toBe(60);
  expect(state.sort).toBe("size");
  expect(state.other).toBe(16);
  for (let i = 1; i < state.sizes.length; i += 1) expect(state.sizes[i]).toBeLessThanOrEqual(state.sizes[i - 1]);
});

test("Escape during a drag puts the image back", async ({ page }) => {
  await open(page);
  const path = "Mood/mood_003.jpg";
  const from = await centerOf(page, path);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 60, from.y + 60, { steps: 5 });
  await page.keyboard.press("Escape");
  await page.mouse.up();
  const after = await centerOf(page, path);
  expect(after.x).toBeCloseTo(from.x, 0);
  expect(after.y).toBeCloseTo(from.y, 0);
  const mode = await page.evaluate(() => (window as unknown as { __locus: Hook }).__locus.session.board.groups.get("Mood") as unknown as { mode: string });
  expect(mode.mode).toBe("auto");
});

// ---------- folders inside folders ----------

const hasItem = (page: Page, p: string) => page.evaluate((x) => (window as unknown as { __locus: Hook }).__locus.session.board.items.has(x), p);

test("Move out of “parent” moves a subfolder up a level on disk, and Undo puts it back", async ({ page }) => {
  await open(page, 120);
  // Subfolder names show once you're close enough to read them.
  await page.getByRole("navigation", { name: "Folders" }).getByRole("button", { name: /^Characters\s*\d/ }).click();
  const label = page.locator('.group-label[data-group="Characters/Heroes"]');
  const box = (await label.boundingBox())!;
  await rightClick(page, { x: box.x + 10, y: box.y + 8 });
  await item(page, "Move out of “Characters”").click();
  const dialog = page.getByTestId("confirm");
  await expect(dialog).toContainText("Move the folder “Heroes” into the board folder?");
  await dialog.getByRole("button", { name: "Move", exact: true }).click();
  await expect.poll(() => hasItem(page, "Heroes/Boy/boy_001.jpg")).toBe(true);
  expect(await hasItem(page, "Characters/Heroes/Boy/boy_001.jpg")).toBe(false);
  await expect(page.locator('.group-label[data-group="Heroes"]')).toHaveCount(1);
  await page.keyboard.press("Control+z");
  await expect(dialog).toContainText("Move “Heroes” back?");
  await page.keyboard.press("Enter");
  await expect.poll(() => hasItem(page, "Characters/Heroes/Boy/boy_001.jpg")).toBe(true);
});

test("dragging a subfolder's name outside its parent and resting there moves the folder out", async ({ page }) => {
  await open(page, 120);
  await page.getByRole("button", { name: /^Characters/ }).click();
  await page.waitForTimeout(500);
  const box = (await page.locator('.group-label[data-group="Characters/Crowd"]').boundingBox())!;
  const parent = await page.evaluate(() => {
    const { scene, session } = (window as unknown as { __locus: Hook }).__locus;
    const g = session.board.groups.get("Characters")!;
    const host = document.querySelector("[data-testid=canvas]")!.getBoundingClientRect();
    return { top: host.top + (g.wy - scene.cam.y) * scene.cam.zoom };
  });
  // Up and out over the top edge of "Characters", into empty canvas.
  await drag(page, { x: box.x + 10, y: box.y + 8 }, { x: box.x + 10, y: Math.max(60, parent.top - 60) }, false, 700);
  const dialog = page.getByTestId("confirm");
  await expect(dialog).toContainText("Move the folder “Crowd” into the board folder?");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  // Cancel leaves it inside, back where it was.
  expect(await hasItem(page, "Characters/Crowd/crowd_001.jpg")).toBe(true);
});

test("⌘/Ctrl + arrow keys push the selection to one side, and Undo puts it back", async ({ page }) => {
  await open(page);
  const paths = ["Mood/mood_002.jpg", "Mood/mood_009.jpg", "Mood/mood_015.jpg"];
  const boxes = () => page.evaluate((ps) => {
    const { session } = (window as unknown as { __locus: Hook }).__locus;
    return ps.map((p) => { const it = session.board.items.get(p)!; return { x: it.wx, y: it.wy, w: it.ww, h: it.wh }; });
  }, paths);
  await page.evaluate((ps) => {
    const { scene, session } = (window as unknown as { __locus: { scene: { select(xs: unknown[]): void }; session: Hook["session"] } }).__locus;
    scene.select(ps.map((p) => session.board.items.get(p)!));
  }, paths);
  const before = await boxes();
  const left = Math.min(...before.map((b) => b.x));
  await page.keyboard.press("Control+ArrowLeft");
  const after = await boxes();
  expect(after).not.toEqual(before);
  // Something touches the selection's left edge, nothing overlaps, nothing moved up or down.
  expect(Math.min(...after.map((b) => b.x))).toBeCloseTo(left, 3);
  after.forEach((b, i) => expect(b.y).toBeCloseTo(before[i].y, 3));
  for (const a of after) for (const b of after) {
    if (a !== b) expect(a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h).toBe(false);
  }
  await page.keyboard.press("Control+z");
  (await boxes()).forEach((b, i) => { expect(b.x).toBeCloseTo(before[i].x, 3); expect(b.y).toBeCloseTo(before[i].y, 3); });
});
