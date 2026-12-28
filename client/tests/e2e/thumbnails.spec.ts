import { expect, type Page, test } from "@playwright/test";
import { memo, upload } from "./pages-helpers";

/** A noisy photo, too detailed to compress below the size shown without a thumbnail. */
async function photo(page: Page, width: number, height: number): Promise<Buffer> {
  await page.goto("/");
  const data = await page.evaluate(([w, h]) => {
    const canvas = Object.assign(document.createElement("canvas"), { width: w, height: h });
    const context = canvas.getContext("2d")!;
    for (let x = 0; x < w; x += 8) {
      for (let y = 0; y < h; y += 8) {
        context.fillStyle = `hsl(${(x * 7 + y * 13 + ((x * y) % 97) * 31) % 360} 60% ${30 + ((x * 3 + y * 5) % 40)}%)`;
        context.fillRect(x, y, 8, 8);
      }
    }
    return canvas.toDataURL("image/jpeg", 0.9).split(",")[1];
  }, [width, height]);
  const buffer = Buffer.from(data, "base64");
  expect(buffer.length).toBeGreaterThan(100 << 10);
  return buffer;
}

const naturalWidth = (img: HTMLImageElement) => img.naturalWidth;

test("a photo uploaded in the browser shows its 1280px thumbnail until it is zoomed", async ({ page }) => {
  const buffer = await photo(page, 2400, 1600);
  await page.locator("[data-composer=create] .memo-editor-root").click();
  const text = `thumb upload ${Date.now()}`;
  await page.keyboard.type(text);
  await page.locator("[data-composer=create] [data-popup=insert-menu]").click();
  const chooser = page.waitForEvent("filechooser");
  await page.locator("[data-insert=attachment]").click();
  await (await chooser).setFiles([{ name: "big.jpg", mimeType: "image/jpeg", buffer }]);
  await expect(page.locator("[data-composer=create] [data-composer-extras] img")).toHaveAttribute("src", /\/thumb\/[^?]+\?s=1280$/);
  await page.locator("[data-composer=create] [data-action=save]").click();

  const card = page.locator("#memo-list article").filter({ hasText: text });
  await expect(card).toBeVisible();
  const originals: string[] = [];
  page.on("request", (r) => /\/file\/.*big\.jpg/.test(r.url()) && originals.push(r.url()));
  await page.reload();
  await expect(card.locator("[data-rethumb]")).toHaveCount(0);
  await expect(card.locator("[data-action=preview] img")).toHaveAttribute("src", /\?s=1280$/);
  await card.locator("[data-action=preview]").click();
  const shown = page.getByRole("dialog").locator("[data-stage] img");
  await expect.poll(() => shown.evaluate(naturalWidth)).toBe(1280);
  expect(originals).toEqual([]);

  const before = await shown.evaluate((img: HTMLImageElement) => [img.offsetWidth, img.offsetHeight]);
  await page.getByRole("dialog").locator("[data-in]").click();
  await expect(shown).toHaveAttribute("src", /\/file\/.+big\.jpg$/);
  await expect.poll(() => shown.evaluate(naturalWidth)).toBe(2400);
  expect(await shown.evaluate((img: HTMLImageElement) => [img.offsetWidth, img.offsetHeight])).toEqual(before);
});

test("photos without a thumbnail get one when they are seen, attached or inline", async ({ page, request }) => {
  const buffer = await photo(page, 2000, 1500);
  const attached = await upload(request, "attached.jpg", "image/jpeg", buffer);
  const inline = await upload(request, "inline.jpg", "image/jpeg", buffer);
  const uid = await memo(request, `backfill\n\n![inline](/file/attachments/${inline})`, { attachments: [attached, inline] });
  await page.route("**/file/**", async (route) => {
    await new Promise((r) => setTimeout(r, 500));
    await route.continue();
  });
  await page.goto(`/memos/${uid}`);
  await expect(page.locator(`main [data-rethumb="${attached}"]`)).toHaveCount(1);
  await expect
    .poll(async () => {
      const html = await (await request.get(`/memos/${uid}`)).text();
      return [attached, inline].map((a) => html.includes(`/thumb/${a}?s=1280`));
    })
    .toEqual([true, true]);
  await page.reload();
  await expect(page.locator("main [data-rethumb]")).toHaveCount(0);
  for (const img of await page.locator("main article :is([data-action=preview], .memo-content-root) img").all()) {
    await expect(img).toHaveAttribute("src", /\/thumb\/[^?]+\?s=1280$/);
    await expect.poll(() => img.evaluate(naturalWidth)).toBe(1280);
  }
  expect((await request.get(`/file/${inline}/inline.jpg`)).headers()["content-type"]).toBe("image/jpeg");
});

test("a browser that cannot encode WebP makes JPEG thumbnails", async ({ page, request }) => {
  await page.addInitScript(() => {
    const toBlob = HTMLCanvasElement.prototype.toBlob;
    HTMLCanvasElement.prototype.toBlob = function (callback, type, quality) {
      toBlob.call(this, callback, type === "image/webp" ? "image/png" : type, quality);
    };
  });
  const uid = await upload(request, "safari.jpg", "image/jpeg", await photo(page, 2000, 1500));
  await page.goto(`/memos/${await memo(request, "jpeg thumb", { attachments: [uid] })}`);
  await expect.poll(async () => (await (await request.get("/attachments?tab=media")).text()).includes(`/thumb/${uid}?s=1280`)).toBe(true);
  expect((await (await request.get(`/thumb/${uid}`)).body()).subarray(0, 3).toString("hex")).toBe("ffd8ff");
});
