import { copyText } from "./lib/copy";
import { $, adoptStyles, fromHTML, request } from "./lib/dom";
import { icon } from "./lib/icon";
import { closeLayer, openDialog } from "./lib/popup";
import { isFullThumb } from "./lib/thumbs";
import { formatTimes } from "./lib/time";
import { ready, t } from "./editor/strings";
import { toggleItemBlur } from "./ui";

declare const PREVIEW_CSS: string;

adoptStyles(PREVIEW_CSS);

interface Item {
  uid: string;
  src: string;
  thumb: string;
  name: string;
  video: boolean;
  motion?: string;
  pts?: string;
  zoom: boolean;
  /** In the library, the button that covers or shows an item of a blurred memo. */
  cover: HTMLElement | null;
}

const MIN = 1;
const MAX = 4;
const STEP = 0.2;
const SWIPE = 60;
const MEDIA = "max-h-[calc(100dvh-8rem)] max-w-[calc(100vw-1.5rem)] rounded-mu-md object-contain sm:max-h-[calc(100dvh-7rem)] sm:max-w-[calc(100vw-8rem)]";

const button = (label: string, name: string, attrs = "") =>
  `<button type="button" aria-label="${label}" ${attrs} class="mu-button mu-button-neutral mu-button-icon mu-base mu-s-md mu-focus">${icon(name, "")}</button>`;

export async function openPreview(from: HTMLElement) {
  await ready;
  const scope = from.closest("[data-composer-extras], [data-card], main") ?? document;
  const sources = [...scope.querySelectorAll<HTMLElement>("[data-action=preview]")];
  const items: Item[] = sources.map((el) => {
    const d = el.dataset;
    return { uid: d.uid ?? "", src: d.src!, thumb: $("img", el)?.getAttribute("src") ?? d.src!, name: d.name ?? "", video: "video" in d, motion: d.motion, pts: d.pts, zoom: !("video" in d || d.motion), cover: "blurred" in d ? $("[data-action=blur-item]", el.closest("article")!) : null };
  });
  let index = Math.max(0, sources.indexOf(from));
  let scale = MIN;
  let pan = { x: 0, y: 0 };
  let details = false;
  let covered = false;
  let copied: ReturnType<typeof setTimeout> | undefined;
  const panels = new Map<string, Promise<string>>();
  const closed = new AbortController();
  const many = items.length > 1;
  const wide = matchMedia("(min-width: 640px)").matches;

  const frag = document.createRange().createContextualFragment(
    `<div class="mu-dialog-backdrop" role="presentation"></div><div role="presentation" class="mu-dialog-viewport mu-dialog-full"><div role="dialog" aria-modal="true" aria-labelledby="preview-title" class="mu-dialog-popup mu-dialog-bare mu-popup mu-base mu-s-md"><div class="absolute inset-0 bg-black/92">
<div class="mu-visually-hidden"><h2 id="preview-title" class="mu-dialog-title mu-title" data-title=""></h2><p class="mu-dialog-description mu-body">${t("attachment-preview.description")}</p></div>
<div data-bar="" class="absolute inset-x-0 top-0 z-50 bg-linear-to-b from-black/70 via-black/35 to-transparent px-3 pb-6 pt-3 sm:px-5 sm:pt-4"><div class="flex items-start justify-between gap-3"><div class="min-w-0 text-mu-text" data-theme="dark"><div class="truncate mu-label" data-name=""></div>${many ? '<div class="mt-1 mu-caption text-mu-text-secondary" data-count=""></div>' : ""}</div><div class="flex shrink-0 items-center gap-1.5" data-theme="dark"><button type="button" data-cover-toggle="" class="mu-button mu-button-ghost mu-button-icon mu-base mu-s-sm mu-focus"></button>${button(t("attachment-details.actions.show"), "info", 'aria-expanded="false" aria-controls="attachment-media-details" data-info')}${button(t("attachment-preview.close"), "x", "data-close")}</div></div></div>
<div class="flex h-full w-full items-center justify-center px-3 pb-20 pt-16 sm:px-16 sm:pb-8 sm:pt-20" data-surface=""><div class="flex max-h-full max-w-full items-center justify-center" data-stage=""></div></div>
<div class="absolute inset-x-0 bottom-0 z-30 px-3 pb-3 pt-6" data-zoombar=""><div data-theme="dark" class="mx-auto flex w-fit items-center gap-1 rounded-full bg-black/60 px-2 py-2 backdrop-blur-sm">${
      many && !wide
        ? `${button(t("attachment-preview.previous"), "chevron-left", "data-prev")}<div class="min-w-9 px-1 text-center mu-label-sm tabular-nums text-mu-text-secondary" data-short=""></div>${button(t("attachment-preview.next"), "chevron-right", "data-next")}<div class="mx-1 h-5 w-px bg-mu-line"></div>`
        : ""
    }${button(t("map.zoom-out"), "zoom-out", "data-out")}<div class="min-w-12 px-2 text-center mu-label-sm tabular-nums text-mu-text-secondary" data-percent=""></div>${button(t("map.zoom-in"), "zoom-in", "data-in")}<div class="mx-1 h-5 w-px bg-mu-line"></div>${button(t("attachment-preview.reset-zoom"), "rotate-ccw", "data-reset")}</div></div>
${many && wide ? `<div data-theme="dark" class="absolute top-1/2 z-20 -translate-y-1/2 left-4">${button(t("attachment-preview.previous"), "chevron-left", "data-prev")}</div><div data-theme="dark" class="absolute top-1/2 z-20 -translate-y-1/2 right-4" data-right="">${button(t("attachment-preview.next"), "chevron-right", "data-next")}</div>` : ""}
</div></div></div>`,
  );
  const root = openDialog(frag, (root) => {
    const popup = $("[role=dialog]", root)!;
    const surface = $("[data-surface]", root)!;
    const stage = $("[data-stage]", root)!;
    const zoombar = $("[data-zoombar]", root)!;
    const info = $("[data-info]", root)!;
    const eye = $("[data-cover-toggle]", root)!;
    let media: HTMLElement;
    let dragging: { id: number; x: number; y: number; px: number; py: number; swipe: boolean } | null = null;

    const zoomable = () => items[index].zoom && !covered;
    const setDisabled = (sel: string, off: boolean) => {
      for (const b of root.querySelectorAll<HTMLButtonElement>(sel)) {
        b.disabled = off;
        b.toggleAttribute("data-disabled", off);
      }
    };
    const transform = (dx = 0, animate = true) => {
      media.style.transform = `translate3d(${pan.x + dx}px, ${pan.y}px, 0) scale(${scale})`;
      media.style.transition = animate ? "transform 120ms ease-out" : "none";
      $("[data-percent]", root)!.textContent = `${Math.round(scale * 100)}%`;
      setDisabled("[data-out]", scale === MIN);
      setDisabled("[data-in]", scale === MAX);
      setDisabled("[data-reset]", scale === MIN);
      surface.classList.toggle("cursor-zoom-in", zoomable() && scale === MIN);
      media.classList.toggle("cursor-grab", scale > MIN || many);
    };
    const clampPan = () => {
      const style = getComputedStyle(surface);
      const w = surface.clientWidth - Number.parseFloat(style.paddingLeft) - Number.parseFloat(style.paddingRight);
      const h = surface.clientHeight - Number.parseFloat(style.paddingTop) - Number.parseFloat(style.paddingBottom);
      const mx = Math.max(0, (media.offsetWidth * scale - w) / 2);
      const my = Math.max(0, (media.offsetHeight * scale - h) / 2);
      pan = { x: Math.min(mx, Math.max(-mx, pan.x)), y: Math.min(my, Math.max(-my, pan.y)) };
    };
    const loadOriginal = () => {
      const img = media as HTMLImageElement;
      const { src, thumb } = items[index];
      if (img.dataset.original !== undefined || src === thumb) return;
      img.dataset.original = "";
      const original = new Image();
      original.src = src;
      original.decode().then(
        () => {
          if (isFullThumb(thumb) && img.naturalWidth) Object.assign(img.style, { width: `${img.offsetWidth}px`, height: `${img.offsetHeight}px` });
          img.src = src;
        },
        () => delete img.dataset.original,
      );
    };
    const zoom = (next: number) => {
      scale = Math.min(MAX, Math.max(MIN, Math.round(next * 100) / 100));
      if (scale > MIN) loadOriginal();
      if (scale === MIN) pan = { x: 0, y: 0 };
      else clampPan();
      transform();
    };
    const show = () => {
      const item = items[index];
      scale = MIN;
      pan = { x: 0, y: 0 };
      const alt = (text: string) => text.replace("{{index}}", String(index + 1)).replace("{{count}}", String(items.length));
      covered = !!item.cover && !!$("[inert]", item.cover.closest("article")!);
      if (covered) {
        media = Object.assign(document.createElement("img"), { className: `${MEDIA} select-none blur-2xl`, src: item.thumb, alt: "", draggable: false, inert: true });
      } else if (item.motion) {
        media = fromHTML(
          `<div class="relative max-w-full max-h-full"><div class="relative overflow-hidden max-w-full max-h-full"><img class="block select-none ${MEDIA}" draggable="false" loading="lazy" decoding="async"><video class="pointer-events-none absolute inset-0 h-full w-full transition-opacity duration-200 opacity-0 ${MEDIA}" playsinline="" preload="none" disableremoteplayback=""></video></div><div role="button" tabindex="0" class="absolute select-none rounded-full border border-mu-line/45 bg-mu-canvas/65 px-2.5 py-1 mu-label-sm uppercase tracking-wide text-mu-text backdrop-blur-sm transition-colors hover:bg-mu-canvas/80 mu-focus focus-visible:border-mu-focus left-3 top-3 sm:left-4 sm:top-4" data-live=""></div></div>`,
        ).firstElementChild as HTMLElement;
        media.dataset.motion = item.motion;
        if (item.pts) media.dataset.pts = item.pts;
        const [img, video, badge] = media.querySelectorAll<HTMLElement>("img, video, [data-live]");
        const still = isFullThumb(item.thumb) ? item.thumb : item.src;
        Object.assign(img, { src: still, alt: alt(t("attachment-preview.live-photo-alt")) });
        (video as HTMLVideoElement).poster = still;
        badge.setAttribute("aria-label", t("attachment-preview.play-live-photo"));
        badge.textContent = t("attachment-library.labels.live");
      } else if (item.video) {
        media = Object.assign(document.createElement("video"), { className: MEDIA, src: item.src, controls: true, autoplay: true, playsInline: true });
      } else {
        media = Object.assign(document.createElement("img"), { className: `${MEDIA} select-none`, src: item.thumb, alt: alt(t("attachment-preview.image-alt")), draggable: false });
        media.style.touchAction = "none";
        media.style.transformOrigin = "center center";
        if (!isFullThumb(item.thumb)) loadOriginal();
      }
      stage.replaceChildren(media);
      zoombar.hidden = !zoomable();
      const name = (!covered && item.name) || t("attachment-preview.title");
      $("[data-name]", root)!.textContent = name;
      $("[data-title]", root)!.textContent = name;
      const count = $("[data-count]", root);
      if (count) count.textContent = `${index + 1} / ${items.length}`;
      const short = $("[data-short]", root);
      if (short) short.textContent = `${index + 1}/${items.length}`;
      setDisabled("[data-prev]", index === 0);
      setDisabled("[data-next]", index === items.length - 1);
      info.hidden = covered;
      eye.hidden = !item.cover;
      if (item.cover) {
        eye.ariaLabel = eye.title = item.cover.ariaLabel!;
        eye.innerHTML = item.cover.innerHTML;
      }
      if (zoomable()) transform(0, false);
      else surface.classList.remove("cursor-zoom-in");
      void showDetails();
    };
    const showDetails = async () => {
      info.setAttribute("aria-label", details ? t("attachment-details.actions.hide") : t("attachment-details.actions.show"));
      info.setAttribute("aria-expanded", String(details));
      $("[data-bar]", root)!.classList.toggle("lg:pr-[23rem]", details);
      surface.classList.toggle("lg:pr-[26rem]", details);
      for (const m of stage.querySelectorAll("img, video")) m.classList.toggle("lg:max-w-[calc(100vw-30rem)]", details);
      for (const c of ["hidden", "lg:block", "lg:pr-[22rem]"]) zoombar.classList.toggle(c, details);
      $("[data-right]", root)?.classList.toggle("lg:right-[23rem]", details);
      const { uid } = items[index];
      if (!details || !uid) return $("#attachment-media-details", root)?.remove();
      if (!panels.has(uid)) panels.set(uid, request(`/f/attachments/${uid}`).then((r) => r.text()).catch(() => ""));
      const html = await panels.get(uid)!;
      if (!details || items[index].uid !== uid) return;
      clearTimeout(copied);
      $("#attachment-media-details", root)?.remove();
      const panel = fromHTML(html);
      formatTimes(panel);
      popup.firstElementChild!.append(panel);
    };
    const hideDetails = () => {
      const inside = $("#attachment-media-details", root)?.contains(document.activeElement);
      details = false;
      void showDetails();
      if (inside) info.focus();
    };
    const copy = async (button: HTMLElement) => {
      try {
        await copyText(button.dataset.copy!);
      } catch {
        return;
      }
      const label = (done: boolean) => {
        const text = done ? t("attachment-details.actions.copied") : t("attachment-details.actions.copy-coordinates");
        button.title = text;
        button.setAttribute("aria-label", text);
        button.innerHTML = icon(done ? "check" : "copy", "mu-icon-sm");
      };
      label(true);
      clearTimeout(copied);
      copied = setTimeout(() => label(false), 1600);
    };
    const go = (step: number) => {
      const next = Math.min(items.length - 1, Math.max(0, index + step));
      if (next === index) return;
      index = next;
      show();
    };

    document.addEventListener(
      "keydown",
      (e) => {
        if (e.key !== "Escape" || !details) return;
        e.preventDefault();
        e.stopPropagation();
        hideDetails();
      },
      { capture: true, signal: closed.signal },
    );
    popup.addEventListener("keydown", (e) => {
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
        e.preventDefault();
        go(e.key === "ArrowLeft" ? -1 : 1);
      }
    });
    popup.addEventListener("click", (e) => {
      const target = e.target as HTMLElement;
      const copyButton = target.closest<HTMLElement>("[data-copy]");
      if (target.closest("[data-close]")) closeLayer(popup);
      else if (target.closest("[data-info]")) {
        details = !details;
        void showDetails();
      } else if (target.closest("[data-cover-toggle]")) {
        toggleItemBlur(items[index].cover!);
        details = false;
        show();
      } else if (target.closest("[data-details-close]")) hideDetails();
      else if (copyButton) void copy(copyButton);
      else if (target.closest("[data-prev]")) go(-1);
      else if (target.closest("[data-next]")) go(1);
      else if (target.closest("[data-out]")) zoom(scale - STEP);
      else if (target.closest("[data-in]")) zoom(scale + STEP);
      else if (target.closest("[data-reset]")) zoom(MIN);
      else if (target === surface && scale === MIN) {
        if (details) hideDetails();
        else closeLayer(popup);
      }
    });
    surface.addEventListener(
      "wheel",
      (e) => {
        if (!zoomable()) return;
        e.preventDefault();
        zoom(scale + (e.deltaY < 0 ? STEP : -STEP));
      },
      { passive: false },
    );
    stage.addEventListener("dblclick", () => zoomable() && zoom(scale === MIN ? 2 : MIN));
    stage.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 || !zoomable()) return;
      e.preventDefault();
      media.setPointerCapture(e.pointerId);
      dragging = { id: e.pointerId, x: e.clientX, y: e.clientY, px: pan.x, py: pan.y, swipe: scale === MIN };
    });
    stage.addEventListener("pointermove", (e) => {
      if (!dragging || dragging.id !== e.pointerId) return;
      const dx = e.clientX - dragging.x;
      if (dragging.swipe) {
        if (many) transform(dx, false);
        return;
      }
      pan = { x: dragging.px + dx, y: dragging.py + e.clientY - dragging.y };
      clampPan();
      transform(0, false);
    });
    const end = (e: PointerEvent) => {
      if (!dragging || dragging.id !== e.pointerId) return;
      const dx = e.clientX - dragging.x;
      const dy = e.clientY - dragging.y;
      const swipe = dragging.swipe;
      dragging = null;
      if (swipe && many && Math.abs(dx) > SWIPE && Math.abs(dx) > Math.abs(dy) * 1.5) go(dx < 0 ? 1 : -1);
      else transform();
    };
    stage.addEventListener("pointerup", end);
    stage.addEventListener("pointercancel", end);
    show();
  }, () => closed.abort());
  root && $<HTMLElement>("[data-close]", root)?.focus();
}
