import { expect, test, type Page } from "@playwright/test";

// Milestone 1 reference tools: duplicates on the canvas, crop, grayscale,
// the color picker, collecting by paste and drop, compact mode.

type Node = { key: string; path: string; inst?: string; wx: number; wy: number; ww: number; wh: number; crop: number[] | null; gray: boolean; group: { path: string } };
type Hook = {
  scene: { cam: { x: number; y: number; zoom: number }; selection: Set<Node>; select(items: Node[]): void; fitItems(items: Node[]): void; renderer: { grayAll: boolean } };
  session: { own: { items: Record<string, Record<string, unknown>>; instances?: Record<string, Record<string, unknown>> }; board: { items: Map<string, Node>; instances: Map<string, Node[]>; groups: Map<string, { wx: number; wy: number; w: number; h: number }> } };
};

const IMG = "Props/props_001.jpg";

async function open(page: Page, n = 120) {
  await page.goto(`/?n=${n}`);
  await expect(page.getByText(`${n.toLocaleString("en-US")} images`)).toBeVisible();
  await page.waitForFunction(() => "__locus" in window);
}

/** Select an image and zoom to it, so it fills most of the view. */
async function focus(page: Page, key: string) {
  await page.evaluate((k) => {
    const { scene, session } = (window as unknown as { __locus: Hook }).__locus;
    const it = session.board.items.get(k)!;
    scene.select([it]);
    scene.fitItems([it]);
  }, key);
  await page.waitForTimeout(400);
}

async function screenRect(page: Page, key: string) {
  return page.evaluate((k) => {
    const { scene, session } = (window as unknown as { __locus: Hook }).__locus;
    const it = session.board.items.get(k)!;
    const host = document.querySelector("[data-testid=canvas]")!.getBoundingClientRect();
    const z = scene.cam.zoom;
    return { x: host.left + (it.wx - scene.cam.x) * z, y: host.top + (it.wy - scene.cam.y) * z, w: it.ww * z, h: it.wh * z };
  }, key);
}

const node = (page: Page, key: string) =>
  page.evaluate((k) => {
    const it = (window as unknown as { __locus: Hook }).__locus.session.board.items.get(k);
    return it ? { crop: it.crop, gray: it.gray, inst: it.inst, path: it.path, ww: it.ww, wh: it.wh } : null;
  }, key);

test("Duplicate on canvas makes an instance of the same file, and removing it leaves the file", async ({ page }) => {
  await open(page);
  await focus(page, IMG);
  await page.keyboard.press("ControlOrMeta+d");
  await expect(page.getByText(/Duplicated props_001\.jpg on the canvas/)).toBeVisible();
  const made = await page.evaluate((p) => {
    const { session, scene } = (window as unknown as { __locus: Hook }).__locus;
    const list = session.board.instances.get(p) ?? [];
    return { n: list.length, id: list[0]?.key, selected: [...scene.selection].map((s) => s.key), saved: Object.keys(session.own.instances ?? {}) };
  }, IMG);
  expect(made.n).toBe(1);
  expect(made.selected).toEqual([made.id]);
  expect(made.saved).toContain(made.id);
  // The image count is about files, so it doesn't change.
  await expect(page.getByText("120 images")).toBeVisible();

  await page.keyboard.press("Backspace");
  await expect(page.getByText("Removed a duplicate from the canvas.")).toBeVisible();
  expect(await node(page, made.id!)).toBeNull();
  expect(await node(page, IMG)).not.toBeNull();
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => node(page, made.id!).then((n) => n?.inst)).toBe(made.id);
});

test("crop: drag an edge, Enter keeps it; the file's record holds the crop", async ({ page }) => {
  await open(page);
  await focus(page, IMG);
  const before = await node(page, IMG);
  await page.keyboard.press("c");
  await expect(page.locator(".crop-hint")).toBeVisible();
  const handle = page.locator('.crop-handle[data-crop="e"]');
  const box = (await handle.boundingBox())!;
  const r = await screenRect(page, IMG);
  await page.mouse.move(box.x + 6, box.y + 6);
  await page.mouse.down();
  await page.mouse.move(box.x + 6 - r.w * 0.5, box.y + 6, { steps: 8 });
  await page.mouse.up();
  await page.keyboard.press("Enter");
  await expect(page.locator(".crop-hint")).toHaveCount(0);
  const after = (await node(page, IMG))!;
  expect(after.crop).not.toBeNull();
  expect(after.crop![2]).toBeGreaterThan(0.4);
  expect(after.crop![2]).toBeLessThan(0.6);
  expect(after.ww).toBeLessThan(before!.ww * 0.6);
  expect(after.wh).toBeCloseTo(before!.wh, 3);
  const saved = await page.evaluate((p) => (window as unknown as { __locus: Hook }).__locus.session.own.items[p].crop as number[], IMG);
  expect(saved[2]).toBeCloseTo(after.crop![2], 4);

  // Undo brings the whole picture back.
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => node(page, IMG).then((n) => n?.crop)).toBeNull();
});

test("Esc cancels a crop and nothing changes", async ({ page }) => {
  await open(page);
  await focus(page, IMG);
  await page.keyboard.press("c");
  const box = (await page.locator('.crop-handle[data-crop="sw"]').boundingBox())!;
  await page.mouse.move(box.x + 6, box.y + 6);
  await page.mouse.down();
  await page.mouse.move(box.x + 120, box.y - 80, { steps: 5 });
  await page.mouse.up();
  await page.keyboard.press("Escape");
  expect((await node(page, IMG))!.crop).toBeNull();
});

test("G grays the selected image; with nothing selected it grays the whole canvas for this computer only", async ({ page }) => {
  await open(page);
  await focus(page, IMG);
  await page.keyboard.press("g");
  expect((await node(page, IMG))!.gray).toBe(true);
  expect(await page.evaluate((p) => (window as unknown as { __locus: Hook }).__locus.session.own.items[p].gray, IMG)).toBe(true);
  await page.keyboard.press("Escape");
  await page.keyboard.press("g");
  expect(await page.evaluate(() => (window as unknown as { __locus: Hook }).__locus.scene.renderer.grayAll)).toBe(true);
  expect(await page.evaluate(() => localStorage.getItem("locus:gray-all"))).toBe("true");
});

test("the color picker shows the color under the pointer and a click copies its HEX", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await open(page);
  await focus(page, IMG);
  await page.waitForTimeout(800); // thumbnails
  await page.keyboard.press("i");
  await expect(page.getByRole("dialog", { name: "Color picker" })).toBeVisible();
  const r = await screenRect(page, IMG);
  await page.mouse.move(r.x + r.w * 0.3, r.y + r.h * 0.4);
  await page.mouse.move(r.x + r.w * 0.31, r.y + r.h * 0.41);
  await expect(page.locator(".picker-chip")).toContainText(/#[0-9A-F]{6}/);
  await page.mouse.down();
  await page.mouse.up();
  await expect(page.getByText(/^Copied #[0-9A-F]{6}\.$/)).toBeVisible();
  await expect(page.locator(".picker-value").first()).toContainText(/HEX#[0-9A-F]{6}/);
  const clip = await page.evaluate(() => navigator.clipboard.readText());
  expect(clip).toMatch(/^#[0-9A-F]{6}$/);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Color picker" })).toHaveCount(0);
});

/** A small PNG as base64, made in the page. */
async function pngInPage(page: Page) {
  return page.evaluate(async () => {
    const c = new OffscreenCanvas(300, 200);
    const g = c.getContext("2d")!;
    g.fillStyle = "#808080";
    g.fillRect(0, 0, 300, 200);
    const b = await c.convertToBlob({ type: "image/png" });
    const bytes = new Uint8Array(await b.arrayBuffer());
    return btoa(String.fromCharCode(...bytes));
  });
}

test("pasting a screenshot saves it into the folder under the pointer, without asking", async ({ page }) => {
  await open(page);
  const g = await page.evaluate(() => {
    const { scene, session } = (window as unknown as { __locus: Hook }).__locus;
    const grp = session.board.groups.get("Props")!;
    const host = document.querySelector("[data-testid=canvas]")!.getBoundingClientRect();
    return { x: host.left + (grp.wx + grp.w / 2 - scene.cam.x) * scene.cam.zoom, y: host.top + (grp.wy + grp.h * 0.6 - scene.cam.y) * scene.cam.zoom };
  });
  await page.mouse.move(g.x, g.y);
  const b64 = await pngInPage(page);
  await page.evaluate((data) => {
    const bytes = Uint8Array.from(atob(data), (ch) => ch.charCodeAt(0));
    const dt = new DataTransfer();
    dt.items.add(new File([bytes], "image.png", { type: "image/png" }));
    document.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true }));
  }, b64);
  await expect(page.getByText(/^Added Pasted image .* to Props\.$/)).toBeVisible();
  await expect(page.locator(".confirm, [role=alertdialog]")).toHaveCount(0);
  await expect(page.getByText("121 images")).toBeVisible();
  const added = await page.evaluate(() => {
    const { session, scene } = (window as unknown as { __locus: Hook }).__locus;
    const it = [...session.board.items.values()].find((n) => n.path.startsWith("Props/Pasted image"))!;
    return { path: it.path, selected: scene.selection.has(it), ww: it.ww, wh: it.wh };
  });
  expect(added.selected).toBe(true);
  expect(added.ww / added.wh).toBeCloseTo(1.5, 2);

  // Undo asks before removing the new file, then it's gone.
  await page.keyboard.press("ControlOrMeta+z");
  await page.getByRole("button", { name: "Remove" }).click();
  await expect(page.getByText("120 images")).toBeVisible();
});

test("dropping an image from a browser saves it and keeps where it came from", async ({ page }) => {
  await open(page);
  const b64 = await pngInPage(page);
  await page.evaluate((data) => {
    const bytes = Uint8Array.from(atob(data), (ch) => ch.charCodeAt(0));
    const dt = new DataTransfer();
    dt.items.add(new File([bytes], "tower.png", { type: "image/png" }));
    dt.setData("text/uri-list", "https://example.com/art/tower.png");
    dt.setData("text/html", '<img src="https://example.com/art/tower.png">');
    const host = document.querySelector("[data-testid=canvas]")!;
    const r = host.getBoundingClientRect();
    const at = { clientX: r.left + 40, clientY: r.top + 40, bubbles: true, dataTransfer: dt };
    host.dispatchEvent(new DragEvent("dragover", at));
    host.dispatchEvent(new DragEvent("drop", at));
  }, b64);
  await expect(page.getByText(/^Added tower\.png to /)).toBeVisible();
  const source = await page.evaluate(() => {
    const { session } = (window as unknown as { __locus: Hook }).__locus;
    const key = Object.keys(session.own.items).find((k) => k.endsWith("tower.png"))!;
    return session.own.items[key].source;
  });
  expect(source).toBe("https://example.com/art/tower.png");
});

test("compact reference mode hides the toolbar and sidebar, and comes back", async ({ page }) => {
  await open(page);
  await expect(page.locator(".toolbar")).toBeVisible();
  await page.keyboard.press("ControlOrMeta+Shift+m");
  await expect(page.locator(".toolbar")).toHaveCount(0);
  await expect(page.getByRole("navigation", { name: "Folders" })).toHaveCount(0);
  await expect(page.locator(".compact-bar")).toBeAttached();
  await page.locator(".compact-bar").hover();
  await page.getByTitle(/Leave compact mode/).click();
  await expect(page.locator(".toolbar")).toBeVisible();
});

test("importing a PureRef board makes a folder per group and keeps the layout", async ({ page }) => {
  await open(page);
  const host = (await page.getByTestId("canvas").boundingBox())!;
  await page.mouse.click(host.x + 6, host.y + host.height - 6, { button: "right" });
  await page.getByRole("menuitem", { name: "Import PureRef board…" }).click();
  await expect(page.getByText(/^Imported 9 images into “Forest study”, in 3 folders\. 1 note and 1 drawn stroke came along\./)).toBeVisible();
  await expect(page.getByText("129 images")).toBeVisible();
  const r = await page.evaluate(() => {
    const { session } = (window as unknown as { __locus: Hook }).__locus;
    const at = (k: string) => session.board.items.get(k)!;
    const birch = session.board.instances.get("Forest study/Trees/birch.jpg") ?? [];
    const own = session.own.items["Forest study/Trees/birch.jpg"];
    const oak = at("Forest study/Trees/oak.jpg");
    const pine = at("Forest study/Trees/pine.jpg");
    const clearing = at("Forest study/clearing.jpg");
    const groups = [...session.board.groups.keys()].filter((p) => p.startsWith("Forest study"));
    return {
      groups: groups.sort(),
      instances: birch.length,
      instCrop: birch[0]?.crop,
      ownGray: own?.gray,
      // Same row in PureRef: the two trees' centres line up within a few units.
      dy: Math.abs(oak.wy + oak.wh / 2 - (pine.wy + pine.wh / 2)),
      dx: pine.wx + pine.ww / 2 - (oak.wx + oak.ww / 2),
      clearingW: clearing.ww,
      // To the right of what was already on the board.
      right: Math.max(...[...session.board.groups.entries()].filter(([p]) => !p.startsWith("Forest study")).map(([, g]) => g.wx + g.w)),
      left: Math.min(...[...session.board.items.values()].filter((n) => n.path.startsWith("Forest study")).map((n) => n.wx))
    };
  });
  expect(r.groups).toEqual(["Forest study", "Forest study/Light", "Forest study/Trees", "Forest study/Trees/Bark"]);
  expect(r.instances).toBe(1);
  expect(r.instCrop).toEqual([0.3, 0.2, 0.7, 0.8]);
  expect(r.ownGray).toBe(true);
  expect(r.dy).toBeLessThan(25);
  expect(r.dx).toBeCloseTo(320, 0);
  expect(r.clearingW).toBeCloseTo(640, 0);
  expect(r.left).toBeGreaterThan(r.right);
  await expect(page.locator(".note", { hasText: "Forest study" }).first()).toBeAttached();
  await expect(page.locator(".marks path.mark")).toHaveCount(1);

  // Undo asks, then removes the files and folders it made.
  await page.keyboard.press("ControlOrMeta+z");
  await page.getByRole("button", { name: "Remove" }).click();
  await expect(page.getByText("120 images")).toBeVisible();
  const left = await page.evaluate(() => [...(window as unknown as { __locus: Hook }).__locus.session.board.groups.keys()].filter((p) => p.startsWith("Forest study")).length);
  expect(left).toBe(0);
  await expect(page.locator(".marks path.mark")).toHaveCount(0);
});

test("GIFs and videos play in place, and K pauses them", async ({ page }) => {
  await page.goto("/?n=120&media=1");
  await expect(page.getByText("122 images")).toBeVisible();
  await page.waitForFunction(() => "__locus" in window);
  const show = (key: string) =>
    page.evaluate((k) => {
      const { scene, session } = (window as unknown as { __locus: Hook }).__locus;
      scene.fitItems([session.board.items.get(k)!]);
    }, key);
  await show("Mood/loop.gif");
  const gif = page.locator('.player[data-play="Mood/loop.gif"] img.ready');
  await expect(gif).toBeVisible();
  // Same place and size as the picture on the canvas.
  await page.waitForTimeout(500);
  const box = (await gif.locator("..").boundingBox())!;
  const want = await screenRect(page, "Mood/loop.gif");
  expect(box.width).toBeGreaterThan(200);
  for (const k of ["x", "y", "width", "height"] as const) expect(Math.abs(box[k] - want[k === "width" ? "w" : k === "height" ? "h" : k])).toBeLessThan(2);

  await show("Storyboards/Seq 010/animatic_v3.mp4");
  await expect(page.locator('.player[data-play="Storyboards/Seq 010/animatic_v3.mp4"] video.ready')).toBeAttached({ timeout: 10_000 });
  const t0 = await page.locator(".player video").evaluate((v: HTMLVideoElement) => v.currentTime);
  await page.waitForTimeout(400);
  const t1 = await page.locator(".player video").evaluate((v: HTMLVideoElement) => v.currentTime);
  expect(t1).not.toBe(t0);

  await page.keyboard.press("k");
  await expect(page.locator(".player")).toHaveCount(0);
  await page.keyboard.press("k");
  await expect(page.locator(".player")).not.toHaveCount(0);
});
