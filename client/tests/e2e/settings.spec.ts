import { expect, test } from "@playwright/test";
import { memo, png } from "./pages-helpers";

test("switches sections from the sidebar", async ({ page }) => {
  await page.goto("/settings");
  await expect(page.locator("[data-section=my-account]")).toBeVisible();
  await expect(page.locator("[data-section=preference]")).toBeHidden();
  await page.locator("#sidebar").getByRole("link", { name: "Preferences" }).click();
  await expect(page.locator("[data-section=preference]")).toBeVisible();
  await expect(page.locator("[data-section=tags]")).toBeHidden();
  await page.locator("#sidebar").getByRole("link", { name: "Tags" }).click();
  await expect(page.locator("[data-section=tags]")).toBeVisible();
  await expect(page.locator("[data-section=preference]")).toBeHidden();
  await expect(page.locator("#sidebar").getByRole("link", { name: "Tags" })).toHaveAttribute("aria-current", "page");
  await page.goto("/settings#resource-stats");
  await expect(page.locator("[data-section=resource-stats]")).toContainText("sqlite");
});

test("changes theme, language and display preferences", async ({ page }) => {
  await page.goto("/settings#preference");
  await page.locator("[data-select=theme]").click();
  await page.getByRole("option", { name: "Dark" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.locator("#language").click();
  await page.locator("#language").fill("deut");
  await page.getByRole("option", { name: /Deutsch/ }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "de");
  await page.locator("#language").click();
  await page.locator("#language").fill("English");
  await page.keyboard.press("ArrowDown");
  await page.getByRole("option", { name: "English en", exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await page.getByRole("switch", { name: "Compact mode" }).click();
  await expect(page.getByRole("switch", { name: "Compact mode" })).toHaveAttribute("aria-checked", "true");
});

test("sets the account's nickname and avatar, and the server's name and icon", async ({ page, request }) => {
  await page.goto("/settings");
  await page.locator("[data-edit-account]").click();
  const account = page.getByRole("dialog", { name: "Update information" });
  await account.locator("input[type=file]").setInputFiles({ name: "me.png", mimeType: "image/png", buffer: png([20, 120, 220]) });
  await expect(account.locator("label img")).toHaveAttribute("src", /^data:image\/png;base64,/);
  await account.locator("#nickname").fill("Sam");
  await account.getByRole("button", { name: "Save" }).click();
  await expect(page.locator("[data-section=my-account]")).toContainText("Sam");
  const avatar = page.locator("[data-section=my-account] img");
  await expect(avatar).toHaveAttribute("src", /\/avatar\?v=/);
  expect(await avatar.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(4);
  await expect(page.locator("#sidebar footer")).toContainText("Sam");

  await page.goto(`/memos/${await memo(request, "by Sam")}`);
  const creator = page.locator("[data-slot=memo-header-meta]").first();
  await expect(creator).toContainText("Sam");
  await expect(creator.locator("img")).toHaveAttribute("src", /\/avatar\?v=/);

  await page.goto("/settings#system");
  await page.locator("[data-edit-profile]").click();
  const server = page.getByRole("dialog", { name: "Customize instance" });
  await server.locator("#server-name").fill("");
  await server.getByRole("button", { name: "Save" }).click();
  await expect(server).toContainText("Title cannot be empty.");
  await server.locator("#server-name").fill("Field Notes");
  await server.locator("#icon-url").fill("/favicon.svg");
  await server.getByRole("button", { name: "Save" }).click();
  await expect(page).toHaveTitle("Settings · Field Notes");
  await expect(page.locator("#sidebar .memos-brand-trigger")).toContainText("Field Notes");
  await expect(page.locator("#sidebar .memos-brand-trigger img")).toHaveAttribute("src", "/favicon.svg");
  await expect(page.locator("link[rel=icon]")).toHaveAttribute("href", "/favicon.svg");

  await page.locator("[data-edit-profile]").click();
  await page.getByRole("button", { name: "Restore" }).click();
  await page.getByRole("dialog", { name: "Customize instance" }).getByRole("button", { name: "Save" }).click();
  await expect(page.locator("#sidebar .memos-brand-trigger")).toContainText("Memos");
  await expect(page.locator("#sidebar .memos-brand-trigger .memos-mark")).toBeVisible();
});

test("tag rules color tags and blur their memos and those of child tags", async ({ page, request }) => {
  const uid = await memo(request, "Secret stuff #hush/deep and #paint");
  await page.goto("/settings#tags");
  const section = page.locator("[data-section=tags]");
  const dialog = page.getByRole("dialog");
  await section.locator("[data-add-rule=blur]").click();
  const name = dialog.getByRole("combobox", { name: "Tag name" });
  await name.fill("hush");
  await expect(page.getByRole("option", { name: "#hush/deep" })).toBeVisible();
  await name.press("Enter");
  await expect(section.locator("[data-blur-rule=hush]")).toContainText("Includes child tags");

  await section.locator("[data-add-rule=blur]").click();
  await name.fill("hush/deep");
  await expect(dialog).toContainText("Already blurred by #hush");
  await expect(dialog.getByRole("button", { name: "Add tag" })).toBeDisabled();
  await page.keyboard.press("Escape");
  await dialog.getByRole("button", { name: "Cancel" }).click();

  await section.locator("[data-add-rule=color]").click();
  await name.fill("pai");
  await page.getByRole("option", { name: "#paint" }).click();
  await expect(name).toHaveValue("paint");
  await expect(dialog.getByRole("button", { name: "Add tag" })).toBeDisabled();
  await dialog.getByRole("button", { name: "Green" }).click();
  await dialog.getByRole("button", { name: "Add tag" }).click();
  await expect(section.locator("[data-color-rule=paint]")).toHaveAttribute("data-color", "#50a453");

  await page.goto(`/memos/${uid}`);
  const card = page.locator(`article#m-${uid}`);
  await expect(card.locator('.mbe-tag[data-tag="paint"]')).toHaveCSS("background-color", /0\.18\)$/);
  const body = card.locator("[data-slot=memo-body]");
  await expect(body).toHaveAttribute("inert", "");
  await expect(card.locator("canvas[data-ready]")).toHaveCount(1);
  await card.getByRole("button", { name: "Show content" }).click();
  await expect(body).not.toHaveAttribute("inert", "");
  await card.locator("[data-popup=reactions]").first().click();
  await page.locator("[data-emoji]").first().click();
  await expect(card.locator("[data-action=react]")).toBeVisible();
  await expect(body).not.toHaveAttribute("inert", "");
  await card.getByRole("button", { name: "Blur content" }).click();
  await expect(body).toHaveAttribute("inert", "");

  await page.goto("/settings#tags");
  await section.locator("[data-edit-color]").click();
  await dialog.getByRole("button", { name: "Default" }).click();
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(section.locator("[data-color-rule]")).toHaveCount(0);
  await section.locator("[data-rule-menu]").click();
  await page.getByRole("menuitem", { name: "Remove blur" }).click();
  await expect(section.locator("[data-blur-rule]")).toHaveCount(0);
});
