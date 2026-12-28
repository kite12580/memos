import { expect, test } from "@playwright/test";
import { memo } from "./pages-helpers";

const auth = { headers: { authorization: "Bearer e2e-token" } };

test("writes a memo with the editor and shows it as memos renders it", async ({ page }) => {
  await page.goto("/");
  const composer = page.locator("[data-composer=create] .memo-editor-root");
  await composer.click();
  await expect(page.locator("[data-composer=create][data-ready]")).toHaveCount(1);
  await page.keyboard.type("Hello **world** #e2e/one");
  await page.keyboard.press("Enter");
  await page.keyboard.type("- [ ] first task");
  await page.locator("[data-composer=create] [data-action=save]").click();
  const card = page.locator("#memo-list article").first();
  await expect(card.locator(".memo-content-root strong")).toHaveText("world");
  await expect(card.locator('.mbe-tag[data-tag="e2e/one"]')).toBeVisible();
  await expect(card.locator("input.mbe-checkbox")).toHaveCount(1);
  await page.reload();
  await expect(page.locator('#sidebar a[aria-label^="#e2e/one"]')).toBeVisible();
  await expect(page.locator("#memo-list article").first().locator(".memo-content-root strong")).toHaveText("world");
});

test("ticks a task from the card", async ({ page, request }) => {
  const res = await request.post("/api/memos", { ...auth, data: { content: "- [ ] tick me\n- [ ] not me" } });
  expect(res.ok()).toBeTruthy();
  const { uid } = await res.json();
  await page.goto(`/memos/${uid}`);
  const ticked = page.waitForResponse((r) => r.url().includes("/task"));
  await page.locator('input.mbe-checkbox').first().click();
  await ticked;
  await expect(page.locator("input.mbe-checkbox").first()).toBeChecked();
  const memo = await (await request.get(`/api/memos/${uid}`, auth)).json();
  expect(memo.content).toBe("- [x] tick me\n- [ ] not me");
});

test("pins, archives and deletes from the menu", async ({ page, request }) => {
  const { uid } = await (await request.post("/api/memos", { ...auth, data: { content: "menu target" } })).json();
  await page.goto("/");
  const card = page.locator(`article#m-${uid}`);
  await card.hover();
  await card.locator("[data-popup=memo-menu]").click();
  await page.locator("[role=menu] [data-action=pin]").click();
  await expect(page.locator(`article#m-${uid}[data-pinned]`)).toBeVisible();
  await page.locator(`article#m-${uid} [data-popup=memo-menu]`).click();
  await page.locator("[role=menu] [data-action=archive]").click();
  await expect(page.locator(`article#m-${uid}`)).toHaveCount(0);
  await page.goto("/archived");
  await page.locator(`article#m-${uid} [data-popup=memo-menu]`).click();
  await page.locator("[role=menu] [data-action=delete]").click();
  await page.locator("[data-action=dialog-ok]").click();
  await expect(page.locator(`article#m-${uid}`)).toHaveCount(0);
  expect((await request.get(`/api/memos/${uid}`, auth)).status()).toBe(404);
});

test("refuses writes from other sites", async ({ request }) => {
  const res = await request.post("/memos", { headers: { "sec-fetch-site": "cross-site" }, data: { content: "x" } });
  expect(res.status()).toBe(403);
});

test("shows the pointer over menu items and emoji", async ({ page, request }) => {
  await memo(request, "Pointer memo");
  await page.goto("/");
  const card = page.locator("article", { hasText: "Pointer memo" });
  await card.locator("[data-popup=memo-menu]").click();
  await expect(page.getByRole("menuitem").first()).toHaveCSS("cursor", "pointer");
  await page.keyboard.press("Escape");
  await card.hover();
  await card.locator("[data-popup=reactions]").first().click();
  await expect(page.locator(".mu-combobox-item").first()).toHaveCSS("cursor", "pointer");
});

test("highlights the menu item under the pointer", async ({ page, request }) => {
  await memo(request, "Hover memo");
  await page.goto("/");
  await page.locator("article", { hasText: "Hover memo" }).locator("[data-popup=memo-menu]").click();
  const [first, second] = [page.getByRole("menuitem").nth(0), page.getByRole("menuitem").nth(1)];
  await second.hover();
  await expect(second).toHaveAttribute("data-highlighted", "");
  await expect(second).not.toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await first.hover();
  await expect(first).toHaveAttribute("data-highlighted", "");
  await expect(second).not.toHaveAttribute("data-highlighted");
});

test("closes a hovered submenu when the pointer moves to another item", async ({ page, request }) => {
  await memo(request, "Submenu memo");
  await page.goto("/");
  await page.locator("article", { hasText: "Submenu memo" }).locator("[data-popup=memo-menu]").click();
  await page.locator("[data-submenu=tpl-copy-menu]").hover();
  const copy = page.locator("[data-action=copy-link]");
  await expect(copy).toBeVisible();
  await copy.hover();
  await page.waitForTimeout(200);
  await expect(copy).toBeVisible();
  await page.locator("[data-action=delete]").hover();
  await expect(copy).toBeHidden();
});

test("clears the highlight when the pointer leaves the menu", async ({ page, request }) => {
  await memo(request, "Leave memo");
  await page.goto("/");
  await page.locator("article", { hasText: "Leave memo" }).locator("[data-popup=memo-menu]").click();
  const pin = page.locator(".mu-menu-popup [data-action=pin]").first();
  await pin.hover();
  await expect(pin).toHaveAttribute("data-highlighted", "");
  await page.mouse.move(700, 700);
  await expect(pin).not.toHaveAttribute("data-highlighted");
});

test("opens and closes a submenu with the arrow keys", async ({ page, request }) => {
  await memo(request, "Arrow memo");
  await page.goto("/");
  await page.locator("article", { hasText: "Arrow memo" }).locator("[data-popup=memo-menu]").click();
  const trigger = page.locator("[data-submenu=tpl-copy-menu]");
  await trigger.focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.locator("[data-action=copy-link]")).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await expect(page.locator("[data-action=copy-link]")).toBeHidden();
  await expect(trigger).toBeFocused();
});

test("a submenu opened by hover leaves focus on its trigger", async ({ page }) => {
  await page.goto("/");
  await page.locator("[data-popup=account]").first().click();
  const theme = page.locator("[data-submenu=tpl-theme-menu]");
  await theme.hover();
  await expect(page.locator("[data-key=theme]").first()).toBeVisible();
  await expect(theme).toBeFocused();
});

test("a secondary click on a card opens its menu there and Escape returns to the card", async ({ page, request }) => {
  const uid = await memo(request, "right click here, or [on a link](https://example.com)");
  await page.goto("/");
  const card = page.locator(`#m-${uid}`);
  const text = (await card.locator(".memo-content-root").boundingBox())!;
  const at = { x: text.x + text.width - 40, y: text.y + 10 };
  const menu = page.locator("[role=menu]");
  await expect(async () => {
    await page.mouse.click(at.x, at.y, { button: "right" });
    await expect(menu).toBeVisible({ timeout: 500 });
  }).toPass();
  const box = (await menu.boundingBox())!;
  expect(Math.abs(box.y - at.y)).toBeLessThan(12);
  await page.keyboard.press("Escape");
  await expect(card).toBeFocused();
  await card.locator("a.mbe-link, .memo-content-root a").first().click({ button: "right" });
  await expect(menu).toHaveCount(0);
});

test("archives several memos at once, brings them back and deletes them", async ({ page, request }) => {
  const uids = [await memo(request, "batch one #batch"), await memo(request, "batch two #batch"), await memo(request, "batch three #batch")];
  await page.goto("/?q=%23batch");
  const card = (i: number) => page.locator(`[data-card="${uids[i]}"]`);
  const pick = (i: number) => card(i).locator("[data-pick]");
  const bar = page.locator("[data-select-bar]");
  await card(0).locator("[data-popup=memo-menu]").click();
  await page.getByRole("menuitem", { name: "Select" }).click();
  await expect(pick(0)).toBeFocused();
  await expect(pick(0)).toHaveAttribute("aria-pressed", "true");
  await pick(1).click();
  await expect(bar).toContainText("2 selected");
  await bar.getByRole("button", { name: "Archive" }).click();
  await expect(page.locator("#memo-list [data-card]")).toHaveCount(1);
  await expect(bar).toHaveCount(0);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.locator("#memo-list [data-card]")).toHaveCount(3);

  await card(0).locator("[data-popup=memo-menu]").click();
  await page.getByRole("menuitem", { name: "Select" }).click();
  await expect(pick(0)).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(bar).toHaveCount(0);
  await expect(card(0)).toBeFocused();

  await card(0).locator("[data-popup=memo-menu]").click();
  await page.getByRole("menuitem", { name: "Select" }).click();
  await bar.getByRole("button", { name: "1 selected" }).click();
  await page.getByRole("menuitem", { name: "Select all loaded (3)" }).click();
  await bar.getByRole("button", { name: "Delete" }).click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toContainText("Delete selected memos (3)?");
  await dialog.getByRole("button", { name: "Delete" }).click();
  await expect(page.locator("#memo-list [data-card]")).toHaveCount(0);
  await expect(page.locator("#memo-list")).toContainText("No matching memos");
});

test("copies a memo's link and text over plain HTTP, without the Clipboard API", async ({ page, request }) => {
  const uid = await memo(request, "plain **copy**");
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", { value: undefined });
    document.addEventListener("copy", () => ((window as unknown as { copied: string }).copied = (document.activeElement as HTMLTextAreaElement).value));
  });
  await page.goto("/");
  for (const [action, text] of [["copy-link", `/memos/${uid}`], ["copy-content", "plain **copy**"]]) {
    await page.locator(`article#m-${uid} [data-popup=memo-menu]`).click();
    await page.locator("[role=menu] [data-submenu=tpl-copy-menu]").click();
    await page.locator(`[data-action=${action}]`).click();
    await expect.poll(() => page.evaluate(() => (window as unknown as { copied: string }).copied)).toContain(text);
  }
});

test("a day filter names its day in the reader's language", async ({ page }) => {
  await page.goto("/?q=on:2026-08-07");
  await expect(page.locator('main time[datetime="2026-08-07"]')).toHaveText("Aug 7, 2026");
});

test("blurred cards on screen share one animated texture", async ({ page, request }) => {
  const rule = (blur: boolean) => request.post("/tags", { headers: { "sec-fetch-site": "same-origin" }, data: { tag: "drift", blur } });
  await rule(true);
  for (const n of [1, 2, 3]) await memo(request, `hidden words ${n} #drift`);
  await page.addInitScript(() => {
    const cleared = { cards: 0, textures: 0 };
    const { clearRect } = CanvasRenderingContext2D.prototype;
    CanvasRenderingContext2D.prototype.clearRect = function (...rect) {
      cleared[this.canvas.isConnected ? "cards" : "textures"]++;
      clearRect.apply(this, rect);
    };
    Object.assign(window, { cleared });
  });
  await page.goto("/?q=%23drift");
  await expect(page.locator("canvas[data-slot=spoiler][data-ready]")).toHaveCount(3);
  const cleared = () => page.evaluate(() => ({ ...(window as unknown as { cleared: { cards: number; textures: number } }).cleared }));
  const before = await cleared();
  await expect.poll(async () => (await cleared()).cards - before.cards).toBeGreaterThan(60);
  const after = await cleared();
  expect(after.textures - before.textures).toBeLessThan((after.cards - before.cards) / 2);
  await rule(false);
});
