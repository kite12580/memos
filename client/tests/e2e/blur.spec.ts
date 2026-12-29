import { expect, test, type Locator } from "@playwright/test";
import { memo } from "./pages-helpers";

const sameOrigin = { "sec-fetch-site": "same-origin" };

test("comments follow the blurred memo they are under when they change", async ({ page, request }) => {
  await request.post("/tags", { headers: sameOrigin, data: { tag: "hush", blur: true } });
  const parent = await memo(request, "Private #hush");
  await request.post("/memos", { headers: sameOrigin, data: { content: "first reply", html: "<p>first reply</p>", parent } });
  await page.goto(`/memos/${parent}`);

  const card = page.locator(`article#m-${parent}`);
  const comments = page.locator("[data-comments] article");
  const covered = (el: Locator) => expect(el.locator("[data-slot=memo-body][inert]").filter({ has: page.locator("canvas") })).toHaveCount(1);
  const shown = async (el: Locator) => {
    await expect(el.locator("[data-slot=memo-body]:not([inert])")).toHaveCount(1);
    await expect(el.locator("canvas")).toHaveCount(0);
  };
  const react = async (el: Locator, emoji: string) => {
    await el.hover();
    await el.locator("[data-popup=reactions]").first().click();
    await page.locator(`[role=gridcell][data-emoji="${emoji}"]`).click();
    await expect(el.locator(`[data-action=react][data-emoji="${emoji}"]`)).toHaveCount(1);
  };
  const comment = async (text: string) => {
    await page.locator("main [data-action=write-comment]").click();
    await page.locator("[data-composer=comment] .memo-editor-root").click();
    await page.keyboard.type(text);
    await page.locator("[data-composer=comment] [data-action=save]").click();
    await expect(comments.first().locator(".memo-content-root")).toHaveText(text);
  };
  const edit = async (el: Locator, text: string) => {
    await el.hover();
    await el.locator("[data-popup=memo-menu]").click();
    await page.locator("[role=menu] [data-action=edit]").click();
    await el.locator(".memo-editor-root").click();
    await page.keyboard.press("ControlOrMeta+End");
    await page.keyboard.type(text);
    await el.locator("[data-action=save]").click();
    await expect(el.locator("[data-composer]")).toHaveCount(0);
  };

  await covered(comments.first());
  await react(comments.first(), "👍");
  await covered(comments.first());
  await edit(comments.first(), " edited");
  await expect(comments.first().locator(".memo-content-root")).toHaveText("first reply edited");
  await covered(comments.first());
  await comment("second reply");
  await covered(comments.first());

  await card.getByRole("button", { name: "Show content" }).click();
  await shown(comments.first());
  await react(comments.first(), "👍");
  await shown(comments.first());
  await comment("third reply");
  await shown(comments.first());
  await edit(card, " more");
  await expect(card.locator(".memo-content-root")).toContainText("more");
  await shown(card);
  await shown(comments.first());
  await card.getByRole("button", { name: "Blur content" }).click();
  for (const el of [card, ...(await comments.all())]) await covered(el);

  const reply = (await comments.first().getAttribute("data-card"))!;
  await page.goto(`/memos/${reply}`);
  const own = page.locator(`article#m-${reply}`);
  await covered(own);
  await react(own, "👍");
  await covered(own);
  await own.getByRole("button", { name: "Show content" }).click();
  await shown(own);

  await page.goto(`/memos/${parent}`);
  await card.locator("[data-popup=memo-menu]").click();
  await page.locator("[role=menu] [data-action=edit]").click();
  await card.locator(".memo-editor-root").click();
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.type("Public now");
  await card.locator("[data-action=save]").click();
  await expect(card.locator("[data-composer]")).toHaveCount(0);
  await shown(card);
  for (const el of await comments.all()) await shown(el);

  await request.post("/tags", { headers: sameOrigin, data: { tag: "hush", blur: false } });
});

test("links do not show the text of a blurred memo or of a comment under one", async ({ page, request }) => {
  await request.post("/tags", { headers: sameOrigin, data: { tag: "hush", blur: true } });
  const target = await memo(request, "Linked from private memos");
  const write = async (content: string, html: string, parent?: string) => {
    const res = await request.post("/memos", { headers: sameOrigin, data: { content, html, parent, relations: [target] } });
    return /data-card="([^"]+)"/.exec(await res.text())![1];
  };
  const parent = await write("Private link #hush", '<p>Private link <span class="mbe-tag" data-tag="hush">#hush</span></p>');
  await write("private reply", "<p>private reply</p>", parent);
  await page.goto(`/memos/${target}`);
  for (const rows of [page.locator("main article a[title='Referenced by']"), page.locator("#sidebar").getByRole("link", { name: "Referenced by", exact: true })]) {
    await expect(rows).toHaveCount(2);
    await expect(rows.locator("span[inert].blur-sm")).toHaveCount(2);
  }
  await page.goto(`/memos/${parent}`);
  await expect(page.locator("#sidebar").getByRole("link", { name: "Linked from private memos" })).toHaveCount(0);
  await request.post("/tags", { headers: sameOrigin, data: { tag: "hush", blur: false } });
});
