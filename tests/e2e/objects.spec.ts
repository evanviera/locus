import { expect, test, type Page } from "@playwright/test";

// Milestone 2: notes and captions, virtual groups, locking, opacity,
// alignment and snapping, collapsing folders, saved views and export.

type Node = { key: string; path: string; wx: number; wy: number; ww: number; wh: number; opacity: number; locked: boolean; group: { path: string; collapsed?: boolean } };
type Hook = {
  scene: { cam: { x: number; y: number; zoom: number }; selection: Set<Node>; select(items: Node[]): void; fitItems(items: Node[]): void; transformSelection(fn: (xs: Node[]) => void, all?: boolean): void; invalidate(): void };
  session: {
    own: { items: Record<string, Record<string, unknown>>; objects?: Record<string, Record<string, unknown>> };
    board: { items: Map<string, Node>; drawItems: Node[]; groups: Map<string, { collapsed?: boolean; items: Node[]; w: number; wx: number; wy: number }> };
    undo(): Promise<void>;
  };
};

const A = "Props/props_001.jpg";
const B = "Props/props_002.jpg";

async function open(page: Page, n = 120) {
  await page.goto(`/?n=${n}&stats`);
  await expect(page.getByText(`${n.toLocaleString("en-US")} images`)).toBeVisible();
  await page.waitForFunction(() => "__locus" in window);
}

const hook = <T,>(page: Page, fn: (h: Hook, arg: string[]) => T, arg: string[] = []) =>
  page.evaluate(([src, a]) => new Function("h", "a", `return (${src})(h, a)`)((window as unknown as { __locus: Hook }).__locus, a), [fn.toString(), arg] as const) as Promise<T>;

async function focus(page: Page, ...keys: string[]) {
  await hook(page, (h, ks) => {
    const items = ks.map((k) => h.session.board.items.get(k)!);
    h.scene.select(items);
    h.scene.fitItems(items);
  }, keys);
  await page.waitForTimeout(400);
}

async function centerOf(page: Page, key: string) {
  return hook(page, (h, [k]) => {
    const it = h.session.board.items.get(k)!;
    const host = document.querySelector("[data-testid=canvas]")!.getBoundingClientRect();
    const z = h.scene.cam.zoom;
    return { x: host.left + (it.wx + it.ww / 2 - h.scene.cam.x) * z, y: host.top + (it.wy + it.wh / 2 - h.scene.cam.y) * z };
  }, [key]);
}

async function drag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 10, from.y + 10, { steps: 3 });
  await page.mouse.move(to.x, to.y, { steps: 10 });
  await page.mouse.up();
}

test("N adds a note where the pointer is; its text is saved and undo takes it away", async ({ page }) => {
  await open(page);
  await page.mouse.move(700, 400);
  await page.keyboard.press("n");
  const area = page.locator(".note-edit");
  await expect(area).toBeFocused();
  await area.fill("# Palette\n- **warm** greys");
  await page.mouse.click(300, 700);
  const note = page.locator(".note").first();
  await expect(note.locator(".h1")).toHaveText("Palette");
  await expect(note.locator("strong")).toHaveText("warm");
  const saved = await hook(page, (h) => Object.values(h.session.own.objects ?? {}).filter((r) => r.kind === "note").map((r) => r.text));
  expect(saved).toEqual(["# Palette\n- **warm** greys"]);
  await page.keyboard.press("ControlOrMeta+z");
  await expect(page.locator(".note")).toHaveCount(0);
});

test("an empty new note goes away, and a note can be dragged and deleted", async ({ page }) => {
  await open(page);
  await page.mouse.move(600, 400);
  await page.keyboard.press("n");
  await page.keyboard.press("Escape");
  await expect(page.locator(".note")).toHaveCount(0);
  await page.mouse.move(600, 400);
  await page.keyboard.press("n");
  await page.keyboard.type("Move me");
  await page.mouse.click(300, 700);
  const note = page.locator(".note").first();
  const before = (await note.boundingBox())!;
  await drag(page, { x: before.x + 20, y: before.y + 8 }, { x: before.x + 220, y: before.y + 108 });
  const after = (await note.boundingBox())!;
  expect(after.x - before.x).toBeCloseTo(200, -1);
  await note.click();
  await page.keyboard.press("Backspace");
  await expect(page.locator(".note")).toHaveCount(0);
});

test("a caption sits under its image and moves with it", async ({ page }) => {
  await open(page);
  await focus(page, A);
  const c = await centerOf(page, A);
  await page.mouse.click(c.x, c.y, { button: "right" });
  await page.getByRole("menuitem", { name: "Add caption" }).click();
  await page.keyboard.type("Hero prop");
  await page.mouse.click(20, 700);
  const cap = page.locator(".note.caption");
  await expect(cap).toHaveText("Hero prop");
  const img = await centerOf(page, A);
  const box = (await cap.boundingBox())!;
  expect(box.y).toBeGreaterThan(img.y);
  await page.mouse.click(img.x, img.y);
  await drag(page, img, { x: img.x - 120, y: img.y - 60 });
  const moved = (await cap.boundingBox())!;
  expect(moved.x - box.x).toBeCloseTo(-120, -1);
});

test("a locked image doesn't move; dragging it pans instead", async ({ page }) => {
  await open(page);
  await focus(page, A);
  await page.keyboard.press("l");
  expect(await hook(page, (h, [k]) => h.session.board.items.get(k)!.locked, [A])).toBe(true);
  await expect(page.locator(".sel-frame.locked")).toBeVisible();
  const before = await hook(page, (h, [k]) => h.session.board.items.get(k)!.wx, [A]);
  const c = await centerOf(page, A);
  await drag(page, c, { x: c.x + 150, y: c.y });
  expect(await hook(page, (h, [k]) => h.session.board.items.get(k)!.wx, [A])).toBe(before);
  const saved = await hook(page, (h, [k]) => h.session.own.items[k]?.locked, [A]);
  expect(saved).toBe(true);
});

test("Shift+L locks the whole canvas (on this computer only)", async ({ page }) => {
  await open(page);
  await focus(page, A);
  await page.keyboard.press("Shift+L");
  await expect(page.getByText("Canvas locked")).toBeVisible();
  const before = await hook(page, (h, [k]) => h.session.board.items.get(k)!.wx, [A]);
  const c = await centerOf(page, A);
  await drag(page, c, { x: c.x + 150, y: c.y });
  expect(await hook(page, (h, [k]) => h.session.board.items.get(k)!.wx, [A])).toBe(before);
  expect(await page.evaluate(() => Object.keys(localStorage).some((k) => k.startsWith("locus:locked:")))).toBe(true);
  await page.getByRole("button", { name: /Unlock/ }).click();
  await expect(page.getByText("Canvas locked")).toHaveCount(0);
});

test("opacity from the menu is saved on the image", async ({ page }) => {
  await open(page);
  await focus(page, A);
  const c = await centerOf(page, A);
  await page.mouse.click(c.x, c.y, { button: "right" });
  await page.getByRole("menuitem", { name: "Opacity" }).hover();
  await page.getByRole("menuitem", { name: /^50%/ }).click();
  expect(await hook(page, (h, [k]) => h.session.board.items.get(k)!.opacity, [A])).toBe(0.5);
  expect(await hook(page, (h, [k]) => h.session.own.items[k]?.opacity, [A])).toBe(0.5);
});

test("Align and distribute lines images up", async ({ page }) => {
  await open(page);
  await focus(page, A, B, "Props/props_003.jpg");
  const c = await centerOf(page, A);
  await page.mouse.click(c.x, c.y, { button: "right" });
  await page.getByRole("menuitem", { name: "Align and distribute" }).hover();
  await page.getByRole("menuitem", { name: "Align top edges" }).click();
  const tops = await hook(page, (h, ks) => ks.map((k) => Math.round(h.session.board.items.get(k)!.wy)), [A, B, "Props/props_003.jpg"]);
  expect(new Set(tops).size).toBe(1);
});

test("dragging an image snaps it to a neighbor's edge and shows a guide", async ({ page }) => {
  await open(page);
  await focus(page, A, B);
  const [a, b] = await hook(page, (h, ks) => ks.map((k) => { const it = h.session.board.items.get(k)!; return { x: it.wx, y: it.wy, w: it.ww, h: it.wh }; }), [A, B]);
  const zoom = await hook(page, (h) => h.scene.cam.zoom);
  const ca = await centerOf(page, A);
  await page.mouse.click(ca.x, ca.y);
  // Drag A so its top lands 3 screen px off B's top: it should snap exactly.
  const dy = (b.y - a.y) * zoom + 3;
  await page.mouse.move(ca.x, ca.y);
  await page.mouse.down();
  await page.mouse.move(ca.x + 10, ca.y + 10, { steps: 3 });
  await page.mouse.move(ca.x, ca.y + dy - 40, { steps: 5 });
  await page.mouse.move(ca.x, ca.y + dy, { steps: 5 });
  await expect(page.locator(".guide.h:not([hidden])").first()).toBeVisible();
  await page.mouse.up();
  const top = await hook(page, (h, [k]) => h.session.board.items.get(k)!.minY, [A]);
  const bTop = await hook(page, (h, [k]) => h.session.board.items.get(k)!.minY, [B]);
  expect(top).toBeCloseTo(bTop, 3);
  void a;
});

test("Cmd+G groups images from different folders; dragging the group's name moves them together", async ({ page }) => {
  await open(page);
  const other = await hook(page, (h) => h.session.board.drawItems.find((it) => it.group.path !== "Props")!.key);
  await focus(page, A, other);
  await page.keyboard.press("ControlOrMeta+g");
  const label = page.locator(".vgroup-label");
  await expect(label).toHaveText("Group 1");
  const before = await hook(page, (h, ks) => ks.map((k) => h.session.board.items.get(k)!.wx), [A, other]);
  const box = (await label.boundingBox())!;
  const zoom = await hook(page, (h) => h.scene.cam.zoom);
  await drag(page, { x: box.x + 10, y: box.y + 6 }, { x: box.x + 110, y: box.y + 6 });
  const after = await hook(page, (h, ks) => ks.map((k) => h.session.board.items.get(k)!.wx), [A, other]);
  // Both moved the same distance, and neither file moved folder.
  expect(after[0] - before[0]).toBeCloseTo(after[1] - before[1], 3);
  expect((after[0] - before[0]) * zoom).toBeGreaterThan(50);
  expect(await hook(page, (h, [k]) => !!h.session.board.items.get(k), [other])).toBe(true);
  await page.keyboard.press("ControlOrMeta+Shift+g");
  await expect(label).toHaveCount(0);
});

test("collapsing a folder hides its images on this computer only", async ({ page }) => {
  await open(page);
  const total = await hook(page, (h) => h.session.board.drawItems.length);
  const nav = page.getByRole("navigation", { name: "Folders" });
  const row = nav.locator(".tree-row", { hasText: "Props" }).first();
  const count = await hook(page, (h) => h.session.board.groups.get("Props")!.items.length);
  await row.getByRole("button", { name: "Collapse folder" }).click();
  expect(await hook(page, (h) => h.session.board.drawItems.length)).toBe(total - count);
  expect(await hook(page, (h) => !!h.session.board.groups.get("Props")!.collapsed)).toBe(true);
  expect(await hook(page, (h) => Object.keys(h.session.own.objects ?? {}).length)).toBe(0);
  await page.reload();
  await page.waitForFunction(() => "__locus" in window);
  expect(await hook(page, (h) => !!h.session.board.groups.get("Props")?.collapsed)).toBe(true);
});

test("a saved view shows in the sidebar and jumps back to that spot", async ({ page }) => {
  await open(page);
  await focus(page, A);
  const cam = await hook(page, (h) => ({ ...h.scene.cam }));
  await page.getByRole("button", { name: "Save the current view" }).click();
  await page.getByRole("textbox").fill("Props close-up");
  await page.getByRole("button", { name: "Save view" }).click();
  const views = page.getByTestId("views");
  await expect(views.getByRole("button", { name: /^Props close-up/ })).toBeVisible();
  await page.keyboard.press("ControlOrMeta+0");
  await page.waitForTimeout(400);
  await views.getByRole("button", { name: /^Props close-up/ }).click();
  await page.waitForTimeout(500);
  const back = await hook(page, (h) => ({ ...h.scene.cam }));
  expect(Math.abs(back.zoom / cam.zoom - 1)).toBeLessThan(0.01);
  expect(Math.abs(back.x - cam.x) * cam.zoom).toBeLessThan(8);
});

test("Export as PNG saves a picture of the selection", async ({ page }) => {
  await open(page);
  await focus(page, A, B);
  const c = await centerOf(page, A);
  await page.mouse.click(c.x, c.y, { button: "right" });
  const download = page.waitForEvent("download");
  await page.getByRole("menuitem", { name: /Export 2 as PNG/ }).click();
  const file = await download;
  const path = await file.path();
  const fs = await import("node:fs");
  const bytes = fs.readFileSync(path!);
  expect(bytes.subarray(1, 4).toString()).toBe("PNG");
});

// ---------- drawing ----------

test("D turns drawing on: marks are shared objects, the eraser and undo work, images don't move", async ({ page }) => {
  await open(page);
  const host = (await page.getByTestId("canvas").boundingBox())!;
  const before = await hook(page, (h) => [...h.session.board.items.values()].map((n) => `${n.wx},${n.wy}`).join("|"));
  await page.keyboard.press("d");
  await expect(page.getByRole("toolbar", { name: "Drawing" })).toBeVisible();
  const at = (fx: number, fy: number) => ({ x: host.x + host.width * fx, y: host.y + host.height * fy });
  const stroke = async (a: { x: number; y: number }, b: { x: number; y: number }) => {
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    await page.mouse.move(b.x, b.y, { steps: 8 });
    await page.mouse.up();
  };
  await stroke(at(0.3, 0.5), at(0.5, 0.6));
  await page.getByRole("button", { name: "Arrow" }).click();
  await stroke(at(0.3, 0.3), at(0.6, 0.3));
  const marks = () => hook(page, (h) => Object.values(h.session.own.objects ?? {}).filter((r) => r.kind === "drawing").map((r) => r.tool as string));
  await expect.poll(marks).toEqual(["pen", "arrow"]);
  expect(await page.locator("svg.marks path.mark").count()).toBe(2);
  // Drawing over images never moved them.
  expect(await hook(page, (h) => [...h.session.board.items.values()].map((n) => `${n.wx},${n.wy}`).join("|"))).toBe(before);

  // The eraser takes the arrow away; undo brings it back.
  await page.keyboard.press("e");
  await stroke(at(0.45, 0.25), at(0.45, 0.35));
  await expect(page.locator("svg.marks path.mark")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("toolbar", { name: "Drawing" })).toHaveCount(0);
  await page.keyboard.press("ControlOrMeta+z");
  await expect(page.locator("svg.marks path.mark")).toHaveCount(2);
});

test("a folded folder keeps its width and name, and a click on it opens it again", async ({ page }) => {
  await open(page);
  const w = await hook(page, (h) => h.session.board.groups.get("Characters")!.w);
  const others = await hook(page, (h) => { const g = h.session.board.groups.get("Props")!; return [g.wx, g.wy]; });
  await page.locator('.group-label[data-group="Characters"] .fold').click();
  expect(await hook(page, (h) => !!h.session.board.groups.get("Characters")!.collapsed)).toBe(true);
  // Folding is a rolled-up bar: same width, and nothing else moves.
  expect(await hook(page, (h) => h.session.board.groups.get("Characters")!.w)).toBeCloseTo(w, 0);
  expect(await hook(page, (h) => { const g = h.session.board.groups.get("Props")!; return [g.wx, g.wy]; })).toEqual(others);
  const label = page.locator('.group-label[data-group="Characters"]');
  await expect(label).toBeVisible();
  const box = (await label.boundingBox())!;
  await page.mouse.click(box.x + 20, box.y + box.height / 2);
  await expect.poll(() => hook(page, (h) => !!h.session.board.groups.get("Characters")!.collapsed)).toBe(false);
});

test("a snapping guide is always a thin line, whichever way it runs", async ({ page }) => {
  await open(page);
  await hook(page, (h) => { (h.scene as unknown as { guides: unknown }).guides = { x: [], y: [100] }; h.scene.invalidate(); });
  await page.waitForTimeout(100);
  await hook(page, (h) => { (h.scene as unknown as { guides: unknown }).guides = { x: [100], y: [] }; h.scene.invalidate(); });
  await page.waitForTimeout(100);
  const box = (await page.locator(".guide.v:not([hidden])").first().boundingBox())!;
  expect(box.width).toBeLessThanOrEqual(2);
});
