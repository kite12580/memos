import { expect, type Page, test } from "@playwright/test";
import { auth, memo } from "./pages-helpers";

const composer = (page: Page) => page.locator("[data-composer=create]");
const insert = async (page: Page, action: string, scope = composer(page)) => {
  await scope.locator("[data-popup=insert-menu]").click();
  await page.locator(`[data-insert=${action}]`).click();
};
const edit = async (page: Page, uid: string) => {
  await page.locator(`article#m-${uid} [data-popup=memo-menu]`).click();
  await page.locator("[role=menu] [data-action=edit]").click();
  await expect(page.locator(`article#m-${uid} .memo-editor-root[contenteditable=true]`)).toBeVisible();
};

test("focus mode is a dialog that Escape and the backdrop leave", async ({ page }) => {
  await page.goto("/");
  await composer(page).locator(".memo-editor-root").click();
  await page.keyboard.type("focused");
  await insert(page, "focus");
  const dialog = page.getByRole("dialog", { name: "Focus mode" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Now" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(composer(page).locator(".memo-editor-root")).toHaveText("focused");
  await insert(page, "focus");
  await page.mouse.click(5, 5);
  await expect(dialog).toHaveCount(0);
  await expect(page.locator("body")).not.toHaveCSS("overflow", "hidden");
});

test("the page scrolls again after going back from focus mode", async ({ page }) => {
  await page.goto("/views");
  await page.locator("#sidebar a[href='/']").first().click();
  await composer(page).locator(".memo-editor-root").click();
  await insert(page, "focus");
  await expect(page.locator("body")).toHaveCSS("overflow", "hidden");
  await page.goBack();
  await expect(page.locator("[data-page=views]")).toBeVisible();
  await expect(page.locator("body")).not.toHaveCSS("overflow", "hidden");
});

test("the page scrolls again after the new-memo dialog closes", async ({ page }) => {
  await page.goto("/");
  await page.locator("[data-action=new-memo]").first().click();
  await expect(page.locator("[data-composer=global][data-focus-mode]")).toBeVisible();
  await page.locator("[data-focus-exit] button").click();
  await expect(page.locator("[data-composer=global]")).toHaveCount(0);
  await expect(page.locator("body")).not.toHaveCSS("overflow", "hidden");
});

test("a new memo is saved at the time picked for it", async ({ page, request }) => {
  await page.goto("/");
  await composer(page).locator(".memo-editor-root").click();
  await page.keyboard.type("written last month");
  await insert(page, "focus");
  await page.getByRole("button", { name: "Now" }).click();
  const popup = page.getByRole("dialog", { name: "Set time" });
  await expect(popup.getByRole("button", { name: "Set time" })).toBeDisabled();
  await popup.getByRole("button", { name: "Previous month" }).click();
  await popup.locator("[data-day$='-10']").click();
  await page.keyboard.press("ArrowRight");
  await expect(popup.locator("[data-day$='-11']")).toBeFocused();
  await popup.locator("input[type=time]").fill("08:30");
  await popup.getByRole("button", { name: "Set time" }).click();
  await page.locator("[data-composer=create] [data-action=save]").click();
  await expect(page.locator(".mu-toast").first()).toContainText("Memo saved");
  const { memos } = await (await request.get("/api/memos?q=written", { headers: auth })).json();
  const at = new Date(memos[0].createdTs * 1000);
  expect([at.getDate(), at.getHours(), at.getMinutes()]).toEqual([11, 8, 30]);
});

test("whitespace the editor writes as entities cannot be saved", async ({ page }) => {
  await page.goto("/");
  await composer(page).locator(".memo-editor-root").click();
  await page.keyboard.type("   ");
  await expect(composer(page).locator("[data-action=save]")).toHaveAttribute("aria-disabled", "true");
});

test("edits open in focus mode and on double-click when set", async ({ page, request }) => {
  const uid = await memo(request, "double click here");
  await page.goto("/settings#preference");
  await page.getByRole("switch", { name: /double-click/i }).click();
  await page.getByRole("switch", { name: /focus mode/i }).click();
  await page.goto("/");
  await page.locator(`article#m-${uid} .memo-content-root`).dblclick();
  const dialog = page.getByRole("dialog", { name: "Focus mode" });
  await expect(dialog).toBeVisible();
  const frame = (await dialog.boundingBox())!;
  expect(frame.width).toBeGreaterThan(600);
  await dialog.getByRole("button", { name: "Exit focus mode" }).click();
  await page.locator(`article#m-${uid} [data-cancel]`).click();
  await page.locator(`article#m-${uid} .memo-content-root`).dblclick();
  await expect(page.locator(`article#m-${uid} .memo-editor-root[contenteditable=true]`)).toBeVisible();
  await expect(dialog).toHaveCount(0);
});

test("no archived memo opens for editing on double-click", async ({ page, request }) => {
  const uids = [await memo(request, "archived first"), await memo(request, "archived second")];
  for (const uid of uids) await request.patch(`/api/memos/${uid}`, { headers: auth, data: { archived: true } });
  await page.context().addCookies([{ name: "dblclick", value: "1", url: test.info().project.use.baseURL! }]);
  await page.goto("/archived");
  for (const uid of uids) await page.locator(`article#m-${uid} .memo-content-root`).dblclick();
  await page.waitForTimeout(500);
  await expect(page.locator("[data-composer=edit]")).toHaveCount(0);
});

test("the text stays in place when a card becomes its editor", async ({ page, request }) => {
  const uid = await memo(request, "steady text");
  await page.goto("/");
  const top = (selector: string) => page.locator(`article#m-${uid} ${selector}`).evaluate((el) => el.getBoundingClientRect().top);
  await expect(page.locator(`article#m-${uid} .memo-content-root .mbe-block`)).toHaveText("steady text");
  await expect.poll(() => top(".memo-content-root .mbe-block")).toBeGreaterThan(0);
  const before = await top(".memo-content-root .mbe-block");
  await edit(page, uid);
  expect(Math.abs((await top(".memo-editor-root .mbe-block")) - before)).toBeLessThanOrEqual(1);
});

test("an unsaved edit survives a reload and asks when the memo changed meanwhile", async ({ page, request }) => {
  const uid = await memo(request, "original");
  await page.goto("/");
  await edit(page, uid);
  await page.keyboard.press("End");
  await page.keyboard.type(" unsaved");
  await page.reload();
  await edit(page, uid);
  const editor = page.locator(`article#m-${uid} .memo-editor-root`);
  await expect(editor).toHaveText("original unsaved");
  await expect(page.locator("[data-draft=keep]")).toHaveCount(0);
  await request.patch(`/api/memos/${uid}`, { headers: auth, data: { content: "changed elsewhere" } });
  await page.reload();
  await edit(page, uid);
  await expect(editor).toHaveText("original unsaved");
  await page.locator("[data-draft=current]").click();
  await expect(editor).toHaveText("changed elsewhere");
  await page.locator(`article#m-${uid} [data-cancel]`).click();
  await page.reload();
  await edit(page, uid);
  await expect(editor).toHaveText("changed elsewhere");
});
