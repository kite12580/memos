import { expect, test } from "@playwright/test";
import { memo, png, upload } from "./pages-helpers";

test.use({ timezoneId: "UTC" });

test("groups the library into media, documents and audio, with counts in the sidebar", async ({ page, request }) => {
  const image = await upload(request, "lib-photo.png", "image/png", png([40, 120, 200]));
  const doc = await upload(request, "lib-notes.txt", "text/plain", Buffer.from("notes"));
  const audio = await upload(request, "lib-voice.mp3", "audio/mpeg", Buffer.from("ID3...."));
  await memo(request, "Library memo", { attachments: [image, doc, audio] });
  await page.goto("/attachments");
  const main = page.locator("[data-page=attachments]");
  await expect(main.locator('[data-part=media] article[class*="rounded-[20px]"]').filter({ hasText: "lib-photo.png" })).toBeVisible();
  await expect(main.locator("[data-part=documents]")).toContainText("lib-notes.txt");
  await expect(main.locator("[data-part=documents]")).toContainText("TXT");
  await expect(main.locator("[data-part=audio]")).toContainText("lib-voice.mp3");
  const sidebar = page.locator("#sidebar");
  await expect(sidebar.getByRole("link", { name: /^Media/ })).toContainText(/\d/);
  await sidebar.getByRole("link", { name: /^Documents/ }).click();
  await expect(page).toHaveURL(/tab=documents/);
  await expect(sidebar.getByRole("link", { name: /^Documents/ })).toHaveAttribute("aria-current", "page");
  await expect(main.locator("[data-part=media]")).toHaveCount(0);
  await expect(main.locator("[data-part=documents]")).toContainText("lib-notes.txt");
  await main.getByRole("link", { name: "Memo" }).first().click();
  await expect(page).toHaveURL(/\/memos\//);
});

test("loads more of a section as it scrolls", async ({ page, request }) => {
  const uids: string[] = [];
  for (let i = 0; i < 55; i++) uids.push(await upload(request, `many-${i}.png`, "image/png", png([i * 4, 100, 100])));
  await memo(request, "Many photos", { attachments: uids });
  await page.goto("/attachments?tab=media");
  const cards = page.locator('[data-part=media] article[class*="rounded-[20px]"]');
  await expect(cards).toHaveCount(50);
  await page.locator("[data-next]").scrollIntoViewIfNeeded();
  await expect(cards).not.toHaveCount(50);
  expect(await cards.count()).toBeGreaterThanOrEqual(55);
  await expect(page.locator('[data-part=media] > [data-month]')).toHaveCount(1);
});

test("deletes every unused upload", async ({ page, request }) => {
  await upload(request, "orphan-a.png", "image/png", png());
  await upload(request, "orphan-b.txt", "text/plain", Buffer.from("x"));
  await page.goto("/attachments?tab=unused");
  const rows = page.locator("[data-unused]");
  await expect(rows.filter({ hasText: "orphan-a.png" })).toBeVisible();
  await expect(rows.filter({ hasText: "orphan-b.txt" })).toContainText("Not linked");
  await page.getByRole("button", { name: "Delete unused attachments" }).click();
  await page.locator("[data-action=dialog-ok]").click();
  await expect(page.getByText("No data found.")).toBeVisible();
  await expect(rows).toHaveCount(0);
});

test("covers attachments of a blurred memo until each is shown", async ({ page, request }) => {
  await request.post("/tags", { headers: { "sec-fetch-site": "same-origin" }, data: { tag: "covered", blur: true } });
  const photo = await upload(request, "covered-photo.png", "image/png", png([200, 30, 30]));
  const song = await upload(request, "covered-song.mp3", "audio/mpeg", Buffer.from("song"));
  await memo(request, "Private #covered", { attachments: [photo, song] });
  await page.goto("/attachments");
  const tile = page.locator("article", { has: page.locator(`[data-uid="${photo}"]`) });
  await expect(tile.getByRole("button", { name: "Attachment preview" })).toBeVisible();
  await expect(tile.getByRole("link", { name: "Open" })).toBeHidden();

  await tile.getByRole("button", { name: "Attachment preview" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.locator("[data-name]")).toHaveText("Attachment preview");
  await expect(dialog.getByRole("button", { name: "Show attachment details" })).toBeHidden();
  await dialog.getByRole("button", { name: "Show content" }).click();
  await expect(dialog.locator("[data-name]")).toHaveText("covered-photo.png");
  await expect(dialog.getByRole("button", { name: "Show attachment details" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(tile.getByRole("link", { name: "Open" })).toBeVisible();

  const audio = page.locator("article", { has: page.locator(`[data-audio*="${song}"]`) });
  await expect(audio.getByRole("button", { name: "Play covered-song.mp3" })).toBeHidden();
  await audio.getByRole("button", { name: "Show content" }).click();
  await expect(audio.getByRole("button", { name: "Play covered-song.mp3" })).toBeVisible();
});

test("covers attachments of every reply under a blurred memo", async ({ page, request }) => {
  const headers = { "sec-fetch-site": "same-origin" };
  await request.post("/tags", { headers, data: { tag: "covered", blur: true } });
  let parent = await memo(request, "Private #covered");
  for (const name of ["reply.png", "nested.png"]) {
    const photo = await upload(request, name, "image/png", png([30, 30, 200]));
    const res = await request.post("/memos", { headers, data: { content: name, html: `<p>${name}</p>`, attachments: [photo], parent } });
    parent = /data-card="([^"]+)"/.exec(await res.text())![1];
    await page.goto("/attachments");
    const tile = page.locator("article", { has: page.locator(`[data-uid="${photo}"]`) });
    await expect(tile.getByRole("button", { name: "Attachment preview" })).toBeVisible();
    await expect(tile.getByRole("link", { name: "Open" })).toBeHidden();
  }
});

test("a PDF opens in a new tab and has its own download; other files download", async ({ page, request }) => {
  const pdf = await upload(request, "paper.pdf", "application/pdf", Buffer.from("%PDF-1.4"));
  const psd = await upload(request, "design.psd", "image/vnd.adobe.photoshop", Buffer.from("8BPS"));
  const uid = await memo(request, "Two files", { attachments: [pdf, psd] });
  await page.goto("/");
  const card = page.locator(`article#m-${uid}`);
  await expect(card.getByTitle("Open paper.pdf")).toHaveAttribute("target", "_blank");
  await card.getByTitle("Open paper.pdf").hover();
  await expect(card.getByRole("link", { name: "Download paper.pdf" })).toHaveAttribute("download", "");
  await expect(card.getByTitle("Download design.psd")).toHaveAttribute("download", "");
});

test("a photo zoomed back to 100% closes on a click beside it", async ({ page, request }) => {
  const photo = await upload(request, "zoomed.png", "image/png", png([10, 90, 90]));
  const uid = await memo(request, "Zoom me", { attachments: [photo] });
  await page.goto("/");
  await page.locator(`article#m-${uid} [data-action=preview]`).click();
  const dialog = page.getByRole("dialog");
  await dialog.locator("[data-stage] img").dblclick();
  await expect(dialog.locator("[data-percent]")).toHaveText("200%");
  for (let i = 0; i < 5; i++) await dialog.locator("[data-out]").click();
  await expect(dialog.locator("[data-percent]")).toHaveText("100%");
  await page.mouse.click(200, 450);
  await expect(dialog).toHaveCount(0);
});
