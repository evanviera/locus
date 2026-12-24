import { expect, test, type Page } from "@playwright/test";

// Which folder is a board: setting one up, finding the real one nearby, recent
// boards by name, and links to a board that isn't here. In the browser build
// only the generated board is set up (src/lib/mockBackend.ts).

const HOME = "/Volumes/Studio/Pre-production";
type Hooks = { __locusMenu(cmd: string): void; __locusLink(to: unknown): void; locusPick?: string[] };

async function welcome(page: Page) {
  await page.goto("/?n=60");
  await expect(page.getByText("60 images")).toBeVisible();
  await page.evaluate(() => (window as unknown as Hooks).__locusMenu("close-board"));
  await expect(page.getByRole("button", { name: "Open folder…" })).toBeVisible();
}

async function pick(page: Page, path: string) {
  await page.evaluate((p) => ((window as unknown as Hooks).locusPick = [p]), path);
  await page.getByRole("button", { name: "Open folder…" }).click();
}

test("a new folder asks first, and becomes a board with a name", async ({ page }) => {
  await welcome(page);
  await pick(page, "/work/refs");
  const sheet = page.getByTestId("setup-sheet");
  await expect(sheet).toContainText("This folder isn't a Locus board yet");
  await page.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);
  await pick(page, "/work/refs");
  await page.getByTestId("folder-name").fill("Creature refs");
  await page.getByTestId("set-up").click();
  await expect(page.locator(".board-name")).toHaveText("Creature refs");
});

test("a folder inside a board opens the whole board", async ({ page }) => {
  await welcome(page);
  await pick(page, `${HOME}/Characters`);
  await expect(page.getByTestId("setup-sheet")).toContainText("This folder is part of a Locus board");
  await page.getByRole("button", { name: "New board here" }).click();
  await expect(page.getByTestId("folder-name")).toHaveValue("Characters");
  await page.keyboard.press("Escape");
  await pick(page, `${HOME}/Characters`);
  await page.getByTestId("open-whole").click();
  await expect(page.locator(".board-name")).toHaveText("Pre-production");
});

test("the folder above a board offers the board", async ({ page }) => {
  await welcome(page);
  await pick(page, "/Volumes/Studio");
  await expect(page.getByTestId("setup-sheet")).toContainText("Were you looking for this?");
  await page.getByTestId("open-found").click();
  await expect(page.locator(".board-name")).toHaveText("Pre-production");
});

test("recent boards go by name, keep old entries, and can be renamed", async ({ page }) => {
  await page.addInitScript(() => localStorage.getItem("locus:recent") ?? localStorage.setItem("locus:recent", JSON.stringify(["/Users/evan/Dropbox/gone/Old refs"])));
  await welcome(page);
  const rows = page.getByTestId("recent-project");
  await expect(rows.first()).toContainText("Pre-production");
  await expect(rows.first()).toContainText("Studio › Pre-production");
  await expect(rows.nth(1)).toContainText("Old refs");
  await expect(rows.nth(1)).toContainText("Can't find this folder");
  await rows.first().click({ button: "right" });
  await page.getByRole("menuitem", { name: "Rename…" }).click();
  await page.keyboard.type("Vis dev");
  await page.keyboard.press("Enter");
  await rows.first().click();
  await expect(page.locator(".board-name")).toHaveText("Vis dev");
});

test("the board's name switches boards and renames this one", async ({ page }) => {
  await welcome(page);
  await pick(page, "/work/refs");
  await page.getByTestId("set-up").click();
  await expect(page.locator(".board-name")).toHaveText("refs");

  await page.getByTestId("board-switch").click();
  const sheet = page.getByTestId("switch-sheet");
  const rows = sheet.getByTestId("recent-project");
  await expect(rows.first()).toContainText("Open now");
  await sheet.getByRole("button", { name: "Rename refs" }).click();
  await page.keyboard.type("Creature refs");
  await page.keyboard.press("Enter");
  await expect(rows.first()).toContainText("Creature refs");
  await expect(rows.first()).toContainText("work › refs");
  await expect(page.locator(".board-name")).toHaveText("Creature refs");

  // Escape leaves a name as it was, then closes the sheet; shortcuts wait meanwhile.
  await sheet.getByRole("button", { name: "Rename Creature refs" }).click();
  await page.keyboard.type("Nope");
  await page.keyboard.press("Escape");
  await expect(rows.first()).toContainText("Creature refs");
  await page.keyboard.press("d");
  await expect(page.getByRole("button", { name: "Draw", exact: true })).toHaveAttribute("aria-pressed", "false");
  await page.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);

  await page.evaluate(() => (window as unknown as Hooks).__locusMenu("boards"));
  await rows.nth(1).click();
  await expect(sheet).toHaveCount(0);
  await expect(page.locator(".board-name")).toHaveText("Pre-production");
});

test("a link to a board that isn't here says which folder to look for", async ({ page }) => {
  await welcome(page);
  await page.evaluate(() => {
    const w = window as unknown as Hooks;
    w.locusPick = ["/work/other", "/Volumes/Studio/Pre-production/Characters"];
    w.__locusLink({ seq: 1, root: null, folder: "", error: null, lost: { id: "board_0123456789abcdef", hint: "name=Pre-production&in=Dropbox%2FStudio" } });
  });
  const dialog = page.getByTestId("confirm");
  await expect(dialog).toContainText("“Pre-production”");
  await expect(dialog).toContainText("Look for its folder in Dropbox › Studio.");
  await page.getByRole("button", { name: "Find the folder…" }).click();
  await expect(dialog).toContainText("isn't the folder this link is for");
  await page.getByRole("button", { name: "Find the folder…" }).click();
  await expect(page.locator(".board-name")).toHaveText("Pre-production");
});
