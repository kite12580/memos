// Thumbnails are made in the browser, so the server never decodes images.

import { base } from "./dom";

const THUMB_SIDE = 1280;
/** The side of an animated image's still, which stands in for it only in galleries. */
const STILL_SIDE = 640;
const SMALL = 100 << 10;

export const isFullThumb = (src: string) => src.endsWith(`?s=${THUMB_SIDE}`) && src.includes("/thumb/");

export interface Thumb {
  blob: Blob | null;
  side: number;
  width: number;
  height: number;
}

async function isAnimated(file: Blob): Promise<boolean> {
  if (file.type === "image/gif") return true;
  const head = new Uint8Array(await file.slice(0, 21).arrayBuffer());
  return String.fromCharCode(...head.subarray(8, 16)) === "WEBPVP8X" && (head[20] & 2) !== 0;
}

const encode = (canvas: HTMLCanvasElement, type: string) => new Promise<Blob | null>((r) => canvas.toBlob(r, type, 0.8));

export async function makeThumb(file: Blob): Promise<Thumb> {
  const side = (await isAnimated(file)) ? STILL_SIDE : THUMB_SIDE;
  const bitmap = await createImageBitmap(file);
  const { width, height } = bitmap;
  const scale = Math.min(1, side / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const context = canvas.getContext("2d")!;
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  let blob = await encode(canvas, "image/webp");
  if (blob?.type !== "image/webp") {
    context.globalCompositeOperation = "destination-over";
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    blob = await encode(canvas, "image/jpeg");
  }
  return { blob, side, width, height };
}

export const needsThumb = (file: Blob) => file.size > SMALL || file.type.startsWith("video/");

export async function uploadThumb(uid: string, { blob, side }: Thumb): Promise<string | undefined> {
  const res = await fetch(`${base}/attachments/${uid}/thumb?side=${side}`, { method: "POST", body: blob });
  return res.ok ? `${base}/thumb/${uid}?s=${side}` : undefined;
}

const tried = new Set<string>();
let queue = Promise.resolve();
let visit = 0;
document.addEventListener("memos:page", () => visit++);

async function remake(el: HTMLElement, seen: number) {
  const uid = el.dataset.rethumb!;
  if (seen !== visit || tried.has(uid)) return;
  tried.add(uid);
  try {
    const res = await fetch(el.dataset.src ?? (el as HTMLImageElement).src, { priority: "low" });
    if (!res.ok) return;
    const thumb = await makeThumb(await res.blob());
    if (thumb.blob && thumb.side === THUMB_SIDE) await uploadThumb(uid, thumb);
  } catch {}
}

const observer = new IntersectionObserver((entries) => {
  for (const { isIntersecting, target } of entries) {
    if (!isIntersecting) continue;
    observer.unobserve(target);
    const seen = visit;
    queue = queue.then(() => remake(target as HTMLElement, seen));
  }
});

/** Makes the thumbnails these images lack as they scroll into view, one at a time. */
export const remakeThumbs = (images: HTMLElement[]) => images.forEach((el) => observer.observe(el));
