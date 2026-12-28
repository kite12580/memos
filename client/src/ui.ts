// Loaded on demand so it stays out of the first page's script budget.

import { copyText } from "./lib/copy";
import { $, $$, adoptStyles, base, fromHTML, go, post, reload as softReload, request, strings } from "./lib/dom";
import { formatTimes } from "./lib/time";
import { type Anchor, closeAll, enter, openDialog, openPopup, openTemplate, restore, snapshot } from "./lib/popup";
import { toast, toastError } from "./lib/toast";
import { icon } from "./lib/icon";
import { confirmDelete } from "./lib/confirm";
import { articleOf, cardOf, wireCards } from "./lib/cards";

declare const DRAWER_CSS: string;

adoptStyles(DRAWER_CSS);

export async function setPref(key: string, value: string, reload = true) {
  try {
    await post("/prefs", { key, value });
    if (!reload) return;
    if (key === "lang") return location.reload();
    const state = snapshot();
    await softReload();
    await restore(state);
  } catch (e) {
    toastError(e);
  }
}

export function openSelect(trigger: HTMLElement) {
  const options = trigger.parentElement?.querySelector<HTMLTemplateElement>("template[data-options]");
  if (!options) return;
  const popup = document.createElement("div");
  popup.className = "mu-select-popup mu-popup mu-popup-motion mu-base mu-s-md";
  popup.style.minWidth = `${trigger.offsetWidth}px`;
  const listbox = document.createElement("div");
  listbox.className = "mu-select-list";
  listbox.setAttribute("role", "listbox");
  for (const opt of options.content.children as HTMLCollectionOf<HTMLElement>) {
    const selected = opt.hasAttribute("data-selected");
    const item = document.createElement("div");
    item.className = "mu-select-item";
    item.setAttribute("role", "option");
    item.tabIndex = -1;
    item.setAttribute("aria-selected", String(selected));
    if (selected) item.setAttribute("data-selected", "");
    Object.assign(item.dataset, opt.dataset);
    item.innerHTML = `${opt.dataset.icon ? `<span class="mu-option-icon" aria-hidden="true">${icon(opt.dataset.icon, "mu-icon")}</span>` : ""}<div class="mu-select-item-text"></div><span class="mu-select-indicator">${selected ? icon("check", "") : ""}</span>`;
    item.querySelector(".mu-select-item-text")!.textContent = opt.textContent;
    listbox.append(item);
  }
  popup.append(listbox);
  openPopup(trigger, popup, "bottom", "start");
}

/** Slides a segmented control's key under its pressed button, as the package's toggle group does. */
export function keySegmented(group: HTMLElement) {
  const pressed = $<HTMLElement>("[data-pressed]", group);
  if (!pressed) return;
  group.style.setProperty("--key-left", `${pressed.offsetLeft}px`);
  group.style.setProperty("--key-width", `${pressed.offsetWidth}px`);
}

const TERMS = /-?"[^"]*"|\S+/g;
const FILTER = /^-?(#|is:|has:|before:|after:|on:)/;

/** memos' search dialog: Text searches the words, Expression reads the search syntax. */
export function openSearch() {
  const root = openDialog("tpl-search", (root) => {
    const input = $<HTMLInputElement>("input[name=q]", root)!;
    const group = $("[data-segmented]", root)!;
    const hints = $("[data-search-hints]", root)!;
    const split = (q: string) => {
      const terms = q.match(TERMS) ?? [];
      return {
        filters: terms.filter((t) => FILTER.test(t)),
        words: terms.filter((t) => !FILTER.test(t)).map((t) => t.replace(/^(-?)"(.*)"$/, "$1$2")),
      };
    };
    const quote = (words: string) => (words.match(TERMS) ?? []).map((w) => (w.startsWith('"') ? w : `"${w.replaceAll('"', "")}"`));
    let { filters } = split(new URLSearchParams(location.search).get("q") ?? "");
    let mode = localStorage.getItem("memos-lite-search") ?? "text";
    const setMode = (m: string) => {
      if (m === "text" && mode !== "text") {
        const parts = split(input.value);
        filters = parts.filters;
        input.value = parts.words.join(" ");
      } else if (m === "expression" && mode === "text") {
        input.value = [...filters, ...quote(input.value)].join(" ");
      }
      mode = m;
      localStorage.setItem("memos-lite-search", m);
      for (const b of $$<HTMLElement>("[data-mode]", group)) {
        b.toggleAttribute("data-pressed", b.dataset.mode === m);
        b.setAttribute("aria-pressed", String(b.dataset.mode === m));
      }
      hints.hidden = m !== "expression";
      requestAnimationFrame(() => keySegmented(group));
    };
    if (mode === "text") input.value = split(input.value).words.join(" ");
    setMode(mode);
    root.addEventListener("click", (e) => {
      const target = e.target as HTMLElement;
      const m = target.closest<HTMLElement>("[data-mode]");
      if (m) return setMode(m.dataset.mode!);
      const hint = target.closest<HTMLElement>("[data-action=search-hint]");
      if (!hint) return;
      input.value = `${input.value.trimEnd()}${input.value.trim() ? " " : ""}${hint.dataset.value}`;
      input.focus();
    });
    $("form", root)!.addEventListener("submit", () => {
      if (mode === "text") input.value = [...filters, ...quote(input.value)].join(" ");
    });
  });
  const input = root && $<HTMLInputElement>("input[name=q]", root);
  input?.setSelectionRange(input.value.length, input.value.length);
}

/** On phones the sidebar opens in memos' left drawer. */
export function openDrawer() {
  const sidebar = $("#sidebar")!;
  const aside = $("aside", sidebar)!;
  const root = document.createElement("div");
  root.innerHTML =
    '<div class="mu-drawer-backdrop" role="presentation"></div><div class="mu-drawer-viewport mu-drawer-left" role="presentation"><div role="dialog" class="mu-drawer-popup mu-drawer-bare mu-base mu-s-md w-72 max-w-[calc(100%-2rem)]"><div class="mu-drawer-content"></div></div></div>';
  const backdrop = root.firstElementChild as HTMLElement;
  const viewport = root.lastElementChild as HTMLElement;
  const popup = viewport.firstElementChild as HTMLElement;
  popup.firstElementChild!.append(aside);
  document.body.append(root);
  document.body.style.overflow = "hidden";
  enter(backdrop);
  enter(popup);
  const opener = document.activeElement as HTMLElement | null;
  popup.tabIndex = -1;
  popup.focus();
  const close = () => {
    sidebar.prepend(aside);
    root.remove();
    document.body.style.overflow = "";
    removeEventListener("keydown", onKey);
    const back = $<HTMLElement>("[data-action=drawer]");
    (opener?.isConnected ? opener : back)?.focus({ preventScroll: true });
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape") return close();
    if (e.key !== "Tab") return;
    const all = $$<HTMLElement>("a[href], button:not([disabled]), [tabindex]:not([tabindex='-1'])", popup).filter((el) => el.getClientRects().length);
    const at = all.indexOf(document.activeElement as HTMLElement);
    const next = e.shiftKey ? (at <= 0 ? all.at(-1) : undefined) : at === -1 || at === all.length - 1 ? all[0] : undefined;
    if (next) {
      e.preventDefault();
      next.focus();
    }
  };
  addEventListener("keydown", onKey);
  viewport.addEventListener("click", (e) => {
    if (e.target === viewport || (e.target as HTMLElement).closest("a[href]")) close();
  });
}

let wantedMonth = "";
let monthRequest = 0;

const addMonth = (key: string, step: number) => {
  const [y, m] = key.split("-").map(Number);
  const d = new Date(y, m - 1 + step, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
};

export async function showMonth(button: HTMLElement) {
  const section = $("#sidebar-stats");
  if (!section) return;
  const shown = $("time[data-fmt=month]", section)?.getAttribute("datetime") ?? button.dataset.month!;
  const month = addMonth(wantedMonth || shown, button.dataset.month! < shown ? -1 : 1);
  wantedMonth = month;
  const current = ++monthRequest;
  const focused = $$("[data-action=month]", section).indexOf(document.activeElement as HTMLElement);
  const params = new URLSearchParams(location.search);
  const query = new URLSearchParams({ m: month });
  for (const key of ["q", "view"]) if (params.get(key)) query.set(key, params.get(key)!);
  if (location.pathname.endsWith("/archived")) query.set("scope", "archived");
  try {
    const res = await request(`/f/month?${query}`);
    const html = await res.text();
    if (current !== monthRequest) return;
    wantedMonth = "";
    section.replaceChildren(fromHTML(html));
    formatTimes(section);
    if (focused >= 0) $$("[data-action=month]", section)[focused]?.focus();
  } catch (e) {
    if (current === monthRequest) wantedMonth = "";
    toastError(e);
  }
}

export const preview = (el: HTMLElement) => import("./preview").then((m) => m.openPreview(el));

const COPIED_ICON =
  '<svg class="mbe-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M20 6 9 17l-5-5"></path></svg>';

export async function copyCode(button: HTMLElement) {
  const text = button.closest(".mbe-code")?.querySelector("code")?.textContent;
  if (text == null) return;
  try {
    await copyText(text);
  } catch (e) {
    return toastError(e);
  }
  const label = button.getAttribute("aria-label") ?? "";
  const original = button.innerHTML;
  button.innerHTML = COPIED_ICON;
  button.setAttribute("aria-label", strings.copied);
  button.title = strings.copied;
  button.classList.add("mbe-copied");
  setTimeout(() => {
    button.innerHTML = original;
    button.setAttribute("aria-label", label);
    button.title = label;
    button.classList.remove("mbe-copied");
  }, 1500);
}

export function footnote(el: HTMLElement) {
  const root = el.closest(".memo-content-root")!;
  const label = el.dataset.label;
  const inList = (n: Element) => n.closest(".mbe-footnotes") !== null;
  let target: Element | undefined;
  if (el.matches(".mbe-footnote-ref")) {
    const notes = $$(".mbe-footnote", root).filter((n) => n.dataset.label === label);
    target = notes.find(inList) ?? notes[0];
  } else {
    target = $$(".mbe-footnote-ref", root).filter((n) => n.dataset.label === label && !inList(n))[Number(el.dataset.ref) - 1];
  }
  target?.scrollIntoView({ block: "center", behavior: "smooth" });
}

export function tagHref(tag: string) {
  const base = document.body.dataset.base ?? "";
  const inList = location.pathname === `${base}/` || location.pathname === `${base}/archived`;
  if (!inList) return `${base}/?q=${encodeURIComponent(`#${tag}`)}`;
  const params = new URLSearchParams(location.search);
  const terms: string[] = (params.get("q") ?? "").match(/-?"[^"]*"|\S+/g) ?? [];
  const on = terms.includes(`#${tag}`);
  const rest = terms.filter((t) => !t.startsWith("#"));
  const q = (on ? rest : [...rest, `#${tag}`]).join(" ");
  if (q) params.set("q", q);
  else params.delete("q");
  params.delete("cursor");
  const search = params.toString();
  return `${location.pathname}${search ? `?${search}` : ""}`;
}

export function playAudio(button: HTMLElement) {
  const row = button.closest<HTMLElement>("[data-audio]")!;
  let audio = row.querySelector("audio");
  if (!audio) {
    audio = document.createElement("audio");
    audio.src = row.dataset.audio!;
    audio.preload = "none";
    audio.hidden = true;
    row.append(audio);
    const player = audio;
    const play = button.ariaLabel!;
    const pause = button.dataset.pause!;
    const show = () => {
      button.querySelector("use")?.setAttribute("href", `${document.body.dataset.sprite}#i-${player.paused ? "play" : "pause"}`);
      button.ariaLabel = player.paused ? play : pause;
    };
    audio.addEventListener("play", show);
    audio.addEventListener("pause", show);
    audio.addEventListener("ended", () => (player.currentTime = 0));
  }
  if (audio.paused) void audio.play().catch(toastError);
  else audio.pause();
}

/** Covers a blurred memo again or shows it, along with what its card and page repeat of it. */
export function toggleBlur(button: HTMLElement | null) {
  const card = button && cardOf(button);
  if (!card) return;
  const body = $("[data-slot=memo-body]", articleOf(card))!;
  const hidden = !body.inert;
  const page = card.parentElement!;
  for (const el of [body, ...$$("[data-thread]", $(":scope > [data-memo-comments-section]", page) ? page : card)]) {
    el.inert = hidden;
    if (!el.matches("[data-slot=memo-body]")) el.classList.toggle("blur-sm", hidden);
    else if (!hidden) $("[data-slot=spoiler]", el)?.remove();
    else {
      $("[data-slot=clamped-content]", el)!.insertAdjacentHTML("beforeend", '<canvas data-slot="spoiler" aria-hidden="true" class="absolute inset-0 size-full pointer-events-none text-mu-text"></canvas>');
      wireCards(el);
    }
  }
  flipEye(button, hidden);
}

function flipEye(button: HTMLElement, hidden: boolean) {
  const label = button.ariaLabel!;
  button.ariaLabel = button.dataset.other!;
  button.dataset.other = label;
  button.innerHTML = icon(hidden ? "eye" : "eye-off", "");
}

/** Covers or shows one attachment in the library whose memo is blurred. */
export function toggleItemBlur(button: HTMLElement) {
  const item = button.closest("article")!;
  const covers = $$("[data-cover]", item);
  const hidden = !covers[0].inert;
  for (const el of covers) {
    el.inert = hidden;
    el.classList.toggle(el.dataset.cover!, hidden);
  }
  for (const el of $$("[data-shown]", item)) el.hidden = hidden;
  for (const el of $$("[data-covered]", item)) el.hidden = !hidden;
  for (const el of $$("[data-uncover]", item)) for (const name of el.dataset.uncover!.split(" ")) el.classList.toggle(name, !hidden);
  flipEye(button, hidden);
}

const NATIVE_TARGETS = 'a, button, input, textarea, select, label, summary, img, audio, video, iframe, [role="button"], [role="link"], [role="checkbox"], [data-composer]';

function overSelection({ clientX: x, clientY: y }: PointerEvent) {
  const selection = getSelection();
  if (!selection || selection.isCollapsed) return false;
  return [...selection.getRangeAt(0).getClientRects()].some((r) => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom);
}

/** A secondary click on a card opens its menu there, as memos' useMemoContextMenu does. */
export function initContextMenu(open: (trigger: HTMLElement, at: Anchor) => void) {
  // Some browsers select the word under the pointer before they fire contextmenu, so what was selected is read here.
  let eligible = false;
  document.addEventListener("pointerdown", (e) => (eligible = e.pointerType !== "touch" && (e.button === 2 || (e.button === 0 && e.ctrlKey)) && !overSelection(e)), true);
  document.addEventListener("contextmenu", (e) => {
    const target = e.target as HTMLElement;
    const trigger = eligible && !target.closest(NATIVE_TARGETS) && target.closest("[data-slot=memo-card]")?.querySelector<HTMLElement>("[data-popup=memo-menu]");
    eligible = false;
    if (!trigger) return;
    e.preventDefault();
    const at = new DOMRect(e.clientX, e.clientY, 0, 0);
    open(trigger, { getBoundingClientRect: () => at });
  });
}

const RESERVED_BESIDE_PANEL = 48 + 2 + 7 * 100 - 12;

const sidebarWidth = () => parseFloat(getComputedStyle(document.documentElement.querySelector("[style*=--app-sidebar-width]") ?? document.body).getPropertyValue("--app-sidebar-width")) || 0;

/** The panel's width capped to what the window leaves beside the calendar, as memos does. */
export function fitPanel() {
  const root = $<HTMLElement>("[style*=--memo-panel-width]");
  const handle = $("[data-resize=panel]");
  if (!root || !handle) return;
  const max = Math.max(320, Math.min(640, innerWidth - sidebarWidth() - 24 - RESERVED_BESIDE_PANEL));
  const width = Math.min(Number(handle.getAttribute("aria-valuenow")), max);
  root.style.setProperty("--memo-panel-width", `${width}px`);
  handle.setAttribute("aria-valuenow", String(width));
  handle.setAttribute("aria-valuemax", String(max));
}

const RAILS = {
  sidebar: { variable: "--app-sidebar-width", pref: "sw", min: 224, max: () => 400, initial: 272, grow: 1 },
  panel: { variable: "--memo-panel-width", pref: "pw", min: 320, max: () => Math.max(320, Math.min(640, innerWidth - sidebarWidth() - 24 - RESERVED_BESIDE_PANEL)), initial: 400, grow: -1 },
};

const GRIP_REST = ["bg-mu-text-secondary/50", "opacity-0", "group-hover:opacity-100", "group-focus-visible:bg-mu-primary/70", "group-focus-visible:opacity-100"];
const GRIP_DRAG = ["bg-mu-primary/70", "opacity-100"];
const LINE_REST = ["bg-transparent", "group-hover:bg-mu-line", "group-focus-visible:bg-mu-primary/70"];
const LINE_DRAG = ["bg-mu-primary/70"];

/** memos' SidebarResizeHandle: drag by delta, arrows step 16px, Home and End, double-click resets. */
export function initResize() {
  for (const handle of $$("[data-resize]")) {
    if (handle.dataset.ready) continue;
    handle.dataset.ready = "1";
    const rail = RAILS[handle.dataset.resize as keyof typeof RAILS];
    const target = handle.closest<HTMLElement>(`[style*="${rail.variable}"]`) ?? $<HTMLElement>(`[style*="${rail.variable}"]`)!;
    const bar = handle.firstElementChild as HTMLElement;
    const [rest, drag] = rail.grow < 0 ? [GRIP_REST, GRIP_DRAG] : [LINE_REST, LINE_DRAG];
    const sign = () => rail.grow * (getComputedStyle(handle).direction === "rtl" ? -1 : 1);
    const current = () => Number(handle.getAttribute("aria-valuenow"));
    const clamp = (w: number) => Math.min(Math.max(Math.round(w), rail.min), rail.max());
    const preview = (w: number) => target.style.setProperty(rail.variable, `${w}px`);
    const commit = (w: number) => {
      w = clamp(w);
      preview(w);
      handle.setAttribute("aria-valuenow", String(w));
      handle.setAttribute("aria-valuemax", String(rail.max()));
      void setPref(rail.pref, String(w), false);
    };
    handle.addEventListener("pointerdown", (e) => {
      if (e.button) return;
      e.preventDefault();
      handle.setPointerCapture(e.pointerId);
      const x = e.clientX;
      const from = current();
      let width = from;
      bar.classList.remove(...rest);
      bar.classList.add(...drag);
      document.body.style.cursor = "col-resize";
      document.body.style.userSelect = "none";
      const move = (ev: PointerEvent) => preview((width = clamp(from + sign() * (ev.clientX - x))));
      const end = () => {
        handle.removeEventListener("pointermove", move);
        handle.removeEventListener("pointerup", end);
        handle.removeEventListener("pointercancel", end);
        bar.classList.remove(...drag);
        bar.classList.add(...rest);
        document.body.style.cursor = "";
        document.body.style.userSelect = "";
        if (width !== from) commit(width);
      };
      handle.addEventListener("pointermove", move);
      handle.addEventListener("pointerup", end);
      handle.addEventListener("pointercancel", end);
    });
    handle.addEventListener("dblclick", () => commit(rail.initial));
    handle.addEventListener("keydown", (e) => {
      const step = sign() * 16;
      const next = { ArrowLeft: current() - step, ArrowRight: current() + step, Home: rail.min, End: rail.max() }[e.key];
      if (next === undefined) return;
      e.preventDefault();
      commit(next);
    });
  }
}

export function openViewMenu(trigger: HTMLElement) {
  const { viewId: view, name } = trigger.dataset as { viewId: string; name: string };
  openTemplate(trigger, "tpl-view-row-menu", "bottom", "end", (menu) =>
    menu.addEventListener("click", (e) => {
      const action = (e.target as HTMLElement).closest<HTMLElement>("[data-view-action]")?.dataset.viewAction;
      if (!action) return;
      closeAll();
      if (action === "edit") return go(`${base}/views#edit-${view}`);
      confirmDelete(strings.viewDeleteConfirm.replace("{{title}}", name), "", async () => {
        await post(`/views/${view}/delete`);
        toast(strings.viewDeleted.replace("{{title}}", name));
        const url = new URL(location.href);
        if (url.searchParams.get("view") !== view) return softReload();
        url.searchParams.delete("view");
        go(url.href);
      });
    }),
  );
}

const fold = (text: string) => {
  let folded = "";
  const offsets: number[] = [];
  let at = 0;
  for (const ch of text) {
    const f = ch.toUpperCase().toLowerCase();
    for (let i = 0; i < f.length; i++) offsets.push(at);
    folded += f;
    at += ch.length;
  }
  offsets.push(at);
  return { folded, offsets };
};

function matches(text: string, terms: string[]) {
  const { folded, offsets } = fold(text);
  const hits: [number, number][] = [];
  for (const term of terms) {
    for (let from = folded.indexOf(term); from !== -1; from = folded.indexOf(term, from + 1)) {
      let end = from + term.length;
      while (end < folded.length && offsets[end] === offsets[end - 1]) end++;
      hits.push([offsets[from], offsets[end]]);
    }
  }
  hits.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const merged: [number, number][] = [];
  for (const hit of hits) {
    const last = merged[merged.length - 1];
    if (last && hit[0] <= last[1]) last[1] = Math.max(last[1], hit[1]);
    else merged.push(hit);
  }
  return merged;
}

/** Paints the search's words in memo bodies with the CSS Custom Highlight API, as memos does. */
export function highlight(signal: AbortSignal) {
  const list = $("[data-highlight]");
  if (!list || typeof Highlight !== "function") return;
  const terms = [...new Set((JSON.parse(list.dataset.highlight!) as string[]).map((w) => fold(w.trim()).folded).filter(Boolean))];
  const paint = new Highlight();
  CSS.highlights.set("memo-search-match", paint);
  let frame = 0;
  const apply = () => {
    frame = 0;
    paint.clear();
    for (const body of $$(".memo-content-root", list)) {
      const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
        for (const [start, end] of matches(node.data, terms)) {
          const range = document.createRange();
          range.setStart(node, start);
          range.setEnd(node, end);
          paint.add(range);
        }
      }
    }
  };
  apply();
  const watch = new MutationObserver(() => (frame ||= requestAnimationFrame(apply)));
  watch.observe(list, { childList: true, characterData: true, subtree: true });
  signal.addEventListener("abort", () => {
    watch.disconnect();
    cancelAnimationFrame(frame);
    CSS.highlights.delete("memo-search-match");
  });
}
