// Loaded on demand so it stays out of the first page's script budget.

import { $, $$, adoptStyles, go, post, reload, request, strings } from "./dom";
import { copyText } from "./copy";
import { type Anchor, openTemplate, restoreTo } from "./popup";
import { confirmDelete } from "./confirm";
import { formatTimes } from "./time";
import { toast, toastError } from "./toast";
import { layoutGrid } from "./list";
import { articleOf, cardOf, placeParam, refreshCard } from "./cards";

declare const REACTION_CSS: string;

adoptStyles(REACTION_CSS);

async function cardAction(card: HTMLElement, path: string, body: unknown) {
  const uid = card.dataset.card!;
  try {
    const res = await post(`/memos/${uid}/${path}${placeParam(card)}`, body);
    return await refreshCard(card, res);
  } catch (e) {
    toastError(e);
  }
}

export function removeCards(cards: HTMLElement[]) {
  for (const card of cards) card.remove();
  layoutGrid();
  void refreshChrome();
}

/** Brings the sidebar, the comment count and the list's empty state up to date with the server after a write. */
export async function refreshChrome() {
  const res = await fetch(location.href, { cache: "no-store" }).catch(() => null);
  if (!res?.ok) return;
  const doc = new DOMParser().parseFromString(await res.text(), "text/html");
  const aside = $("[data-sidebar-header]")?.parentElement;
  const nextAside = doc.querySelector("#sidebar aside");
  if (aside && nextAside) {
    const controls = () => $$("a[href], button, [tabindex]", aside);
    const focused = controls().indexOf(document.activeElement as HTMLElement);
    aside.replaceChildren(...nextAside.childNodes);
    formatTimes(aside);
    if (focused >= 0) controls()[focused]?.focus({ preventScroll: true });
    document.dispatchEvent(new CustomEvent("memos:sidebar"));
  }
  const grid = doc.querySelector("[data-cells]");
  const cells = $("[data-cells]");
  if (grid && cells) {
    cells.replaceChildren(...grid.childNodes);
    document.dispatchEvent(new CustomEvent("memos:calendar"));
  }
  const head = doc.querySelector("[data-comments-head]");
  if (head) $("[data-comments-head]")?.replaceWith(head);
  const empty = doc.querySelector("#memo-list [data-empty]");
  if (empty && !$("#memo-list [data-card], #memo-list [data-empty]")) $("#memo-list [data-leading]")?.append(empty);
}

export async function pin(card: HTMLElement, on: boolean) {
  const inList = card.closest("#memo-list");
  await cardAction(card, "pin", { on });
  if (inList) reload();
}

export async function archive(card: HTMLElement, on: boolean) {
  const uid = card.dataset.card!;
  try {
    await post(`/memos/${uid}/archive`, { on });
    const done = on ? strings.archived : strings.restored;
    if (card.closest("#memo-list, [data-day-cards]")) {
      removeCards([card]);
      toast(done);
    } else {
      sessionStorage.setItem("toast", done);
      go(`${document.body.dataset.base}/${on ? "archived" : ""}`);
    }
  } catch (e) {
    toastError(e);
  }
}

export function deleteMemo(card: HTMLElement) {
  confirmDelete(strings.deleteConfirm, strings.deleteDescription, async () => {
    await post(`/memos/${card.dataset.card}/delete`);
    toast(strings.deleted);
    if (card.closest("#memo-list, [data-comments], [data-day-cards]")) removeCards([card]);
    else go(`${document.body.dataset.base}/`);
  });
}

export async function react(card: HTMLElement, emoji: string) {
  const chip = `[data-action=react][data-emoji="${CSS.escape(emoji)}"]`;
  const added = !$(chip, card);
  const next = await cardAction(card, "react", { emoji });
  const glyph = added && next && $(`${chip} .mu-body`, next);
  if (!glyph || document.activeElement?.matches(":focus-visible")) return;
  glyph.classList.add("reaction-pop");
  glyph.addEventListener("animationend", (e) => e.animationName === "reaction-sparks" && glyph.classList.remove("reaction-pop"));
}

export async function setAllTasks(card: HTMLElement, checked: boolean) {
  if (await cardAction(card, "tasks", { checked })) toast(strings.tasksUpdated);
}

/** A tick in a read-only card: the server flips that task in the Markdown and the HTML. */
export async function toggleTask(input: HTMLInputElement) {
  const card = cardOf(input);
  if (!card) return;
  const root = input.closest(".memo-content-root")!;
  const index = $$<HTMLInputElement>("input.mbe-checkbox", root).indexOf(input);
  const label = input.getAttribute("aria-label") ?? input.closest(".mbe-block")?.textContent ?? "";
  const rev = Number(articleOf(card).dataset.rev);
  try {
    const res = await post(`/memos/${card.dataset.card}/task${placeParam(card)}`, { i: index, label, rev });
    await refreshCard(card, res);
  } catch (e) {
    input.checked = !input.checked;
    toastError(e);
  }
}

/** The card's ⋯ menu, with the items that apply to this memo; `at` is where a secondary click asked for it. */
export function openMemoMenu(trigger: HTMLElement, at?: Anchor) {
  const card = cardOf(trigger);
  if (!card) return;
  const article = articleOf(card);
  const comment = !!card.closest("[data-comments]");
  const flags: Record<string, boolean> = { comment, list: !!card.closest("#memo-list"), detail: !comment && !!$("[data-memo-comments-section]") };
  const state = (key: string) => flags[key] ?? article.hasAttribute(`data-${key}`);
  openTemplate(trigger, "tpl-memo-menu", "bottom", at ? "start" : "end", (popup) => {
    popup.dataset.for = card.dataset.card;
    for (const item of $$("[data-if]", popup)) {
      const ok = item.dataset.if!.split(" ").every((c) => (c.startsWith("!") ? !state(c.slice(1)) : state(c)));
      if (!ok) item.remove();
    }
    const open = $<HTMLAnchorElement>("[data-href]", popup);
    if (open) open.href = `${document.body.dataset.base}/memos/${card.dataset.card}`;
  }, at);
  if (at) restoreTo(article);
}

export async function copyLink(card: HTMLElement) {
  const parent = card.closest("[data-comments]") && location.pathname.split("/").pop();
  const path = parent ? `${parent}#${card.dataset.card}` : card.dataset.card;
  await copyText(`${location.origin}${document.body.dataset.base}/memos/${path}`);
  toast(strings.linkCopied);
}

export async function copyContent(card: HTMLElement) {
  const text = request(`/f/memos/${card.dataset.card}/source`)
    .then((res) => res.json())
    .then((memo): string => memo.content);
  if (navigator.clipboard) await navigator.clipboard.write([new ClipboardItem({ "text/plain": text.then((content) => new Blob([content], { type: "text/plain" })) })]);
  else await copyText(await text);
  toast(strings.contentCopied);
}
