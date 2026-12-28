// memos' SpoilerOverlay: drifting particles over a blurred memo's words and pictures. Unlike in memos,
// the cards on screen share one animated texture.

const GALLERY = '[data-slot="attachment-gallery"]';
const MEDIA = `${GALLERY} > *, [data-memo-content] :is(img, video, iframe, canvas)`;

const FRAME_MS = 32;

// Measure rendered runs, including wraps and inline formatting, without changing the editor DOM.
function measure(content: HTMLElement, bounds: DOMRect) {
  const text = new Path2D();
  const media = new Path2D();
  const range = document.createRange();
  const walker = document.createTreeWalker(content, NodeFilter.SHOW_TEXT);
  let hasText = false;
  let hasMedia = false;

  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!node.textContent?.trim() || node.parentElement?.closest(`${GALLERY}, svg, [aria-hidden="true"]`)) continue;
    range.selectNodeContents(node);
    for (const rect of range.getClientRects()) {
      if (!rect.width || !rect.height || rect.top >= bounds.bottom || rect.bottom <= bounds.top) continue;
      const height = Math.min(15, rect.height);
      text.roundRect(rect.left - bounds.left, rect.top - bounds.top + (rect.height - height) / 2, rect.width, height, 4);
      hasText = true;
    }
  }

  for (const element of content.querySelectorAll(MEDIA)) {
    const rect = element.getBoundingClientRect();
    if (!rect.width || !rect.height || rect.top >= bounds.bottom || rect.bottom <= bounds.top) continue;
    media.roundRect(rect.left - bounds.left, rect.top - bounds.top, rect.width, rect.height, 6);
    hasMedia = true;
  }
  return { text: hasText ? text : null, media: hasMedia ? media : null };
}

// Animate a small repeating texture so the particle count stays bounded even on a long memo.
function createTexture(media: boolean, color: string) {
  const width = media ? 192 : 96;
  const height = media ? 192 : 40;
  const tile = document.createElement("canvas");
  tile.width = width * 2;
  tile.height = height * 2;
  const brush = tile.getContext("2d");
  if (!brush) return null;
  brush.scale(2, 2);
  brush.fillStyle = color;

  const particles: { x: number; y: number; radius: number; drift: number; phase: number; speed: number; opacity: number }[] = [];
  for (let i = 0; i < width * height * (media ? 0.076 : 0.4); i++) {
    const x = Math.random() * width;
    const y = Math.random() * height;
    const density = media ? 0.36 + 0.17 * Math.sin(x * 0.072 + Math.cos(y * 0.078) * 1.7) + 0.14 * Math.cos(y * 0.12) : 0.88;
    if (Math.random() > density) continue;
    particles.push({
      x,
      y,
      radius: 0.28 + 0.67 * Math.random() ** 2,
      drift: (media ? 4.2 : 0.85) * (0.32 + Math.random() * 0.7),
      phase: Math.random() * Math.PI * 2,
      speed: (1.15 + Math.random() * 2.1) * 1.5,
      opacity: (0.42 + Math.random() * 0.58) * (media ? 1.15 : 0.92),
    });
  }

  let drawn = -Infinity;
  let pattern: CanvasPattern | null = null;
  const draw = (seconds: number) => {
    brush.clearRect(0, 0, width, height);
    for (const p of particles) {
      const angle = seconds * p.speed + p.phase;
      const x = (p.x + Math.sin(angle * 0.63 + p.phase) * p.drift + width) % width;
      const y = (p.y + Math.cos(angle * 0.47) * p.drift + height) % height;
      brush.globalAlpha = Math.min(1, p.opacity * (0.67 + 0.33 * Math.sin(angle)));
      brush.beginPath();
      brush.arc(x, y, p.radius, 0, Math.PI * 2);
      brush.fill();
    }
    pattern = brush.createPattern(tile, "repeat");
  };

  return (ctx: CanvasRenderingContext2D, path: Path2D, placement: DOMMatrix, now: number) => {
    if (now - drawn >= FRAME_MS) {
      drawn = now;
      draw(now / 1000);
    }
    if (!pattern) return;
    pattern.setTransform(placement);
    ctx.fillStyle = pattern;
    ctx.fill(path);
  };
}

const textures = new Map<string, ReturnType<typeof createTexture>>();

function textureFor(media: boolean, color: string) {
  const key = `${media} ${color}`;
  if (!textures.has(key)) textures.set(key, createTexture(media, color));
  return textures.get(key);
}

/** Paints `canvas` over the memo it covers for as long as it is on the page. */
export function animate(canvas: HTMLCanvasElement) {
  const content = canvas.parentElement!;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const stop = new AbortController();
  const { signal } = stop;
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
  const opaque = window.matchMedia("(forced-colors: active), (prefers-reduced-transparency: reduce)");
  // Measuring the canvas itself would lay out cards that `content-visibility` skips.
  const initial = (canvas.closest("[data-card]") ?? canvas).getBoundingClientRect();
  let visible = initial.top < window.innerHeight && initial.bottom > 0;
  let frame = 0;
  // A slight rotation keeps the repeated texture from lining up with rows of text, and the offset
  // keeps cards from showing the same specks.
  const placement = new DOMMatrix().translate(Math.random() * 192, Math.random() * 192).rotate(17).scale(0.5);

  const refresh = () => {
    cancelAnimationFrame(frame);
    if (!canvas.isConnected) return stop.abort();
    if (document.hidden) return;
    const bounds = visible && !opaque.matches ? canvas.getBoundingClientRect() : null;
    // Leave exceptionally tall expanded memos on the CSS fallback instead of allocating a huge bitmap.
    if (!bounds?.width || !bounds.height || bounds.height > 4096) {
      delete canvas.dataset.ready;
      canvas.width = 0;
      return;
    }
    const ratio = Math.min(window.devicePixelRatio, 2, 4096 / bounds.height);
    canvas.width = Math.round(bounds.width * ratio);
    canvas.height = Math.round(bounds.height * ratio);
    ctx.scale(ratio, ratio);
    const { text, media } = measure(content, bounds);
    const ink = text && textureFor(false, getComputedStyle(canvas).color);
    const snow = media && textureFor(true, "white");
    if (!ink && !snow) {
      delete canvas.dataset.ready;
      return;
    }

    let last = -Infinity;
    const paint = (now: number) => {
      if (!canvas.isConnected) return stop.abort();
      if (now - last >= FRAME_MS) {
        last = now;
        ctx.clearRect(0, 0, bounds.width, bounds.height);
        if (ink && text) ink(ctx, text, placement, now);
        if (snow && media) snow(ctx, media, placement, now);
      }
      if (!reduced.matches) frame = requestAnimationFrame(paint);
    };
    paint(performance.now());
    canvas.dataset.ready = "";
  };

  const intersection = new IntersectionObserver(([entry]) => {
    if (visible === entry.isIntersecting) return;
    visible = entry.isIntersecting;
    refresh();
  });
  intersection.observe(canvas);
  // ResizeObserver fires before the first paint, including on an instant re-blur.
  const resize = new ResizeObserver(refresh);
  resize.observe(canvas);
  resize.observe(content);
  // Markdown and link previews can change without changing the card height.
  const changes = new MutationObserver(refresh);
  changes.observe(content, { childList: true, characterData: true, subtree: true });
  changes.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  document.addEventListener("visibilitychange", refresh, { signal });
  reduced.addEventListener("change", refresh, { signal });
  opaque.addEventListener("change", refresh, { signal });
  signal.addEventListener("abort", () => {
    for (const observer of [intersection, resize, changes]) observer.disconnect();
  });
}
