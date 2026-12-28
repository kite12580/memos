// memos' MemoSelection: picking several memos of the list to archive, restore or delete at once.

import { $, $$, adoptStyles, base, fromHTML, post, reload, strings } from "./lib/dom";
import { icon } from "./lib/icon";
import { articleOf } from "./lib/cards";
import { closeAll, openPopup } from "./lib/popup";
import { confirmDelete } from "./lib/confirm";
import { removeCards } from "./lib/actions";
import { toast, toastError } from "./lib/toast";
import { ready, t } from "./editor/strings";

declare const SELECT_CSS: string;

adoptStyles(SELECT_CSS);

const SEPARATOR = '<div data-orientation="vertical" role="separator" aria-orientation="vertical" class="mu-separator mx-1 h-5 self-center"></div>';
const CHECK = "absolute end-[19px] top-[11px] flex size-[18px] items-center justify-center rounded-full border";

const fill = (text: string, count: number) => text.replace("{{count}}", String(count));

const iconButton = (action: string, name: string, label: string) =>
  `<button type="button" data-batch="${action}" aria-label="${label}" class="mu-button mu-button-ghost mu-button-icon mu-base mu-s-md mu-focus">${icon(name, "")}</button>`;

let running = false;

/** Starts selecting with `card` picked; ends on Escape, on Close, or with the page. */
export async function startSelecting(card: HTMLElement) {
  if (running) return;
  running = true;
  const list = card.closest<HTMLElement>("#memo-list")!;
  await ready;
  const archived = location.pathname === `${base}/archived`;
  const picked = new Set([card.dataset.card!]);
  const stop = new AbortController();
  const { signal } = stop;
  let busy = false;

  const action = archived ? "restore" : "archive";
  const label = archived ? t("common.restore") : t("common.archive");
  const frame = fromHTML(
    `<div class="h-20"></div><div data-select-bar="" class="pointer-events-none fixed inset-x-0 bottom-[calc(1rem+env(safe-area-inset-bottom))] z-20 flex justify-center px-2 md:start-(--app-sidebar-width)"><div class="pointer-events-auto flex max-w-full items-center gap-1 rounded-mu-xl border border-mu-edge bg-mu-surface p-2 shadow-(--mu-menu-depth) max-[360px]:gap-0 max-[360px]:p-1.5"><button type="button" aria-haspopup="menu" aria-expanded="false" data-batch="menu" class="mu-button mu-button-ghost mu-base mu-s-md mu-focus mu-menu-trigger min-w-0 shrink"><span class="mu-button-label"><span class="truncate tabular-nums max-[360px]:hidden" data-count=""></span><span class="hidden tabular-nums max-[360px]:inline" data-count=""></span></span>${icon("chevron-down", "")}</button>${SEPARATOR}<button type="button" data-batch="${action}" class="mu-button mu-button-primary mu-base mu-s-md mu-focus">${archived ? icon("archive-restore", "max-[360px]:hidden") : icon("archive", "max-[400px]:hidden")}<span class="mu-button-label">${label}</span></button>${iconButton("delete", "trash-2", t("common.delete"))}${SEPARATOR}${iconButton("close", "x", t("common.close"))}</div></div>`,
  );
  const added = [...frame.children] as HTMLElement[];
  const bar = added[1];
  list.after(frame);

  const cards = () => $$("[data-card]", list);
  const eligible = () => cards().filter((c) => !$("[data-composer]", c));

  const draw = () => {
    for (const c of cards()) {
      let button = $<HTMLButtonElement>(":scope > [data-pick]", c);
      if (!button) {
        for (const child of c.children) (child as HTMLElement).inert = true;
        $("[data-slot=memo-header-actions]", c)?.classList.add("invisible");
        if ($("[data-composer]", c)) {
          c.classList.add("opacity-60");
          continue;
        }
        c.classList.add("relative");
        button = document.createElement("button");
        button.type = "button";
        button.dataset.pick = c.dataset.card;
        const body = $("[data-slot=memo-body]", c);
        const name = body?.inert ? "" : (body?.textContent ?? "").trim().slice(0, 80);
        button.ariaLabel = `${t("memo.batch.select")} · ${name || c.dataset.card}`;
        c.append(button);
      }
      const on = picked.has(c.dataset.card!);
      if (button.ariaPressed === String(on)) continue;
      button.ariaPressed = String(on);
      button.className = `mu-focus absolute ${c === articleOf(c) ? "-inset-px" : "inset-0"} cursor-pointer rounded-mu-lg border transition-colors ${on ? "border-mu-primary/30 bg-mu-primary/5" : "border-transparent hover:border-mu-primary/15"}`;
      button.innerHTML = `<span class="${CHECK} ${on ? "border-mu-primary bg-mu-primary text-mu-on-primary" : "border-mu-control-edge bg-mu-surface"}">${on ? icon("check", "mu-icon-sm") : ""}</span>`;
    }
    const selected = fill(t("memo.batch.selected"), picked.size);
    const menu = $("[data-batch=menu]", bar)!;
    menu.ariaLabel = selected;
    menu.querySelectorAll("[data-count]").forEach((el, i) => (el.textContent = i ? String(picked.size) : selected));
    for (const b of $$<HTMLButtonElement>("[data-batch]", bar)) b.disabled = busy || (!picked.size && !["menu", "close"].includes(b.dataset.batch!));
  };

  signal.addEventListener("abort", () => {
    running = false;
    watch.disconnect();
    for (const el of added) el.remove();
    for (const c of cards()) {
      for (const child of c.children) (child as HTMLElement).inert = false;
      $("[data-slot=memo-header-actions]", c)?.classList.remove("invisible");
      c.classList.remove("opacity-60");
      $(":scope > [data-pick]", c)?.remove();
    }
    if (document.activeElement === document.body && card.isConnected) articleOf(card).focus({ preventScroll: true });
  });

  const run = async (batch: string) => {
    const uids = [...picked];
    busy = true;
    draw();
    try {
      await post("/memos/batch", { action: batch, uids });
    } finally {
      busy = false;
      if (!signal.aborted) draw();
    }
    const gone = cards().filter((c) => picked.has(c.dataset.card!));
    stop.abort();
    removeCards(gone);
    if (batch === "delete") return toast(uids.length === 1 ? strings.deleted : t("memo.batch.deleted"));
    toast(archived ? strings.restored : strings.archived, "success", {
      label: t("memo.batch.undo"),
      run: () => post("/memos/batch", { action: archived ? "archive" : "restore", uids }).then(reload, toastError),
    });
  };

  const openMenu = (trigger: HTMLElement) => {
    const item = (pick: string, name: string, text: string, disabled = false) =>
      `<div role="menuitem" tabindex="-1"${disabled ? ' data-disabled="" aria-disabled="true"' : ""} class="mu-menu-item mu-s-sm mu-caption" data-item="${pick}"><span class="mu-option-icon" aria-hidden="true">${icon(name, "")}</span><span class="mu-menu-label">${text}</span></div>`;
    const popup = document.createElement("div");
    popup.className = "mu-menu-popup mu-popup mu-popup-motion mu-base mu-s-sm";
    popup.setAttribute("role", "menu");
    popup.innerHTML = item("all", "square-check-big", `${t("memo.batch.select-loaded")} (${eligible().length})`) + item("none", "square", t("memo.batch.clear"), !picked.size);
    popup.addEventListener("click", (e) => {
      const chosen = (e.target as HTMLElement).closest<HTMLElement>("[data-item]:not([data-disabled])")?.dataset.item;
      if (!chosen) return;
      closeAll();
      picked.clear();
      if (chosen === "all") for (const c of eligible()) picked.add(c.dataset.card!);
      draw();
    });
    openPopup(trigger, popup, "top", "start");
  };

  bar.addEventListener("click", (e) => {
    const button = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-batch]");
    if (!button) return;
    const batch = button.dataset.batch!;
    if (batch === "menu") return openMenu(button);
    if (batch === "close") return stop.abort();
    if (batch !== "delete") return void run(batch).catch(toastError);
    const one = picked.size === 1;
    confirmDelete(one ? strings.deleteConfirm : fill(t("memo.batch.delete"), picked.size), one ? strings.deleteDescription : t("memo.batch.delete-description"), () => run(batch));
  });
  list.addEventListener(
    "click",
    (e) => {
      const uid = (e.target as HTMLElement).closest<HTMLElement>("[data-pick]")?.dataset.pick;
      if (!uid || busy) return;
      if (!picked.delete(uid)) picked.add(uid);
      draw();
    },
    { signal },
  );
  addEventListener(
    "keydown",
    (e) => {
      if (e.key !== "Escape" || e.defaultPrevented || e.isComposing || busy) return;
      if ((e.target as HTMLElement).closest?.("[role=menu], [role=dialog], [role=alertdialog], input, textarea, [contenteditable=true]")) return;
      stop.abort();
    },
    { signal },
  );
  document.addEventListener("memos:page", () => stop.abort(), { signal });
  const watch = new MutationObserver(draw);
  watch.observe(list, { childList: true, subtree: true });
  draw();
  $("[data-pick]", card)!.focus({ preventScroll: true });
}
