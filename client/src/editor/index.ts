// The composer and in-place editing: memos' editor, loaded when the user
// starts writing. Saving renders the card HTML here, so the server only stores it.

import { Editor, fileHandler, matchToken, type Position, scanTags, suggestion } from "@usememos/editor";
import { emoji } from "@usememos/editor/emoji";
import { $, $$, adoptStyles, fromHTML, post, pref, reload, request } from "../lib/dom";
import { icon } from "../lib/icon";
import { closeAll, closeLayer, openDialog, openPopup } from "../lib/popup";
import { formats, formatTimes } from "../lib/time";
import { toast, toastError } from "../lib/toast";
import { articleOf, fresh, wireCards, markFresh, placeParam, replaceCard } from "../lib/cards";
import { refreshChrome } from "../lib/actions";
import { layoutGrid } from "../lib/list";
import { MEMO_EDITOR_THEME, memoEditorLabels, memoExtensions, memoResolveUrl, memoSanitizeHtml, memoTagOptions } from "../memos/memo-markdown";
import { MEMO_MARKDOWN } from "../memos/memo-ast";
import { extractManagedAttachmentUIDs } from "../memos/managed-attachment";
import { renderHTML } from "./render";
import { ready, t } from "./strings";
import { type LivePart, type Uploaded, pairLivePhotos, uploadFile } from "./upload";
import { wireExtras } from "./extras";
import { insertLocalImages, splitInline } from "./inline";
import { draftTimeLabel, openDraftTime, stamp } from "./draft-time";

declare const RENDER_VERSION: string;
declare const EDITOR_CSS: string;

adoptStyles(EDITOR_CSS);

interface Saved {
  content: string;
  attachments: string[];
  relations: string[];
}

export interface Relation {
  uid: string;
  snippet: string;
}

/** Tags the sidebar lists, for `#` autocomplete. */
function knownTags(): string[] {
  return $$<HTMLAnchorElement>('#sidebar a[href*="q=%23"]').map((a) => decodeURIComponent(a.href.split("q=%23")[1] ?? "").split("&")[0]);
}

const rankTags = (tags: readonly string[], query: string) => {
  const typed = query.toLowerCase();
  return tags
    .map((tag) => {
      const i = tag.toLowerCase().indexOf(typed);
      return { tag, rank: i < 0 ? -1 : i === 0 ? 0 : tag[i - 1] === "/" ? 1 : 2 };
    })
    .filter((c) => c.rank >= 0)
    .sort((a, b) => a.rank - b.rank)
    .map((c) => c.tag);
};

const SOURCE_KEY = "memos-lite-source-mode";

const draftKey = (composer: HTMLElement) => {
  const mode = composer.dataset.composer;
  if (mode === "create") return "memos-lite-draft";
  if (mode === "global") return "memos-lite-draft:global";
  return mode === "comment" ? `memos-lite-draft:${composer.dataset.parent}` : null;
};

/** One open editor: the composer, a comment composer, or a card being edited. */
export class Session {
  editor!: Editor;
  attachments: Uploaded[] = [];
  relations: Relation[] = [];
  createdTs?: number;
  updatedTs?: number;
  uid?: string;
  rev?: number;
  saving = false;
  uploads = new Set<object>();
  inline = "";
  renders = 0;
  hosted?: () => void;
  onChange?: (markdown: string) => void;
  private endFocus?: AbortController;

  constructor(readonly el: HTMLElement, readonly onDone: (html: string, saved: Saved) => void, readonly onCancel?: () => void) {}

  get extras() {
    return $("[data-composer-extras]", this.el)!;
  }

  mount(markdown: string, focus = true) {
    const holder = $(".memo-editor-root", this.el)!;
    const element = document.createElement("div");
    holder.replaceWith(element);
    this.editor = new Editor({
      element,
      content: markdown,
      editable: true,
      markdown: MEMO_MARKDOWN,
      placeholder: holder.getAttribute("aria-placeholder") ?? "",
      extensions: [
        ...memoExtensions({ tags: memoTagOptions(false) }),
        suggestion({
          name: "tags",
          trigger: ["#", "＃"],
          match: matchToken(scanTags),
          allow: ({ excluded, explicit, query, textBefore }) => !excluded && (explicit || !(query === "" && /(^|\n)[ \t]*$/.test(textBefore))),
          items: ({ query }) => rankTags(knownTags(), query).map((tag) => ({ id: tag, label: `#${tag}`, value: tag })),
        }),
        emoji({ label: t("editor.blocks.emoji") }),
        {
          name: "focusModeEscape",
          keymap: {
            Escape: () => {
              if (!this.focused) return false;
              this.leaveFocus();
              return true;
            },
          },
        },
        fileHandler({
          onPaste: ({ files }) => this.handleFiles(files),
          onDrop: ({ files, position }) => this.handleFiles(files, { position }),
        }),
      ],
      theme: MEMO_EDITOR_THEME,
      labels: memoEditorLabels(t),
      resolveUrl: memoResolveUrl(() => this.attachments),
      referrerPolicy: "no-referrer",
      sanitizeHtml: memoSanitizeHtml,
      attributes: { autocorrect: "on", autocapitalize: "on", spellcheck: "true" },
      onChange: () => this.changed(),
      onSubmit: () => void this.save(),
      autofocus: focus && "end",
      mode: localStorage.getItem(SOURCE_KEY) ? "source" : "rich",
    });
    element.classList.add("memo-editor-root");
    this.el.dataset.ready = "1";
    this.inline = [...extractManagedAttachmentUIDs(markdown)].join(",");
    wireExtras(this);
    void this.renderExtras();
    this.changed();
    this.drawTime();
  }

  get empty() {
    return !this.attachments.length && isBlank(this.editor.getMarkdown());
  }

  get focused() {
    return this.el.hasAttribute("data-focus-mode");
  }

  /** Shows when a new memo will be dated: in focus mode, in a calendar day and once a time is picked. */
  drawTime() {
    if (this.uid) return;
    const row = $("[data-time-row]", this.el);
    if (!this.focused && this.createdTs === undefined && this.dayTs() === undefined) return row?.remove();
    if (!row) {
      this.el.insertAdjacentHTML(
        "afterbegin",
        `<div data-time-row="" class="flex w-full items-center gap-1.5 h-6"><button type="button" title="${t("editor.set-time")}" class="${TIME_CONTROL} -mx-1.5 px-1.5 h-7 hover:bg-mu-hover data-popup-open:bg-mu-hover"></button></div>`,
      );
      const button = $("[data-time-row] button", this.el)!;
      button.addEventListener("click", () => openDraftTime(button, this));
    }
    $("[data-time-row] button", this.el)!.textContent = draftTimeLabel(this);
  }

  changed() {
    const markdown = this.editor.getMarkdown();
    const empty = !this.attachments.length && isBlank(markdown);
    const save = $<HTMLButtonElement>("[data-action=save]", this.el);
    if (save) {
      const blocked = empty || this.saving || this.uploads.size > 0;
      save.toggleAttribute("data-disabled", blocked);
      save.setAttribute("aria-disabled", String(blocked));
      const reason = save.nextElementSibling;
      const required = reason?.classList.contains("mu-visually-hidden") ? reason : null;
      required?.toggleAttribute("hidden", !empty);
      if (this.saving) delete save.dataset.tip;
      else save.dataset.tip = (empty && required?.textContent) || save.textContent || "";
      if (empty) delete save.dataset.tipShortcut;
      else save.dataset.tipShortcut = `${/Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl"} Enter`;
    }
    const inline = [...extractManagedAttachmentUIDs(markdown)].join(",");
    if (inline !== this.inline) {
      this.inline = inline;
      void this.renderExtras();
    }
    const key = draftKey(this.el);
    if (key) localStorage.setItem(key, markdown);
    this.onChange?.(markdown);
  }

  /** memos' handleFiles: with `inline`, images go into the text there; everything else is attached. */
  handleFiles(files: File[], inline?: { position?: Position | null }) {
    if (this.saving) return;
    const live = pairLivePhotos(files);
    const split = inline ? splitInline(files, live) : { inline: [], representatives: [], attachments: files };
    void this.addFiles(split.attachments, live);
    if (inline) insertLocalImages(this, split.inline, split.representatives, inline.position);
  }

  async addFiles(files: File[], live: Map<File, LivePart> = pairLivePhotos(files)) {
    for (const file of files) {
      try {
        this.attachments.push(await uploadFile(file, undefined, live.get(file)));
        this.renderExtras();
        this.changed();
      } catch (e) {
        toastError(e);
      }
    }
  }

  async renderExtras() {
    const id = ++this.renders;
    const ids = (list: { uid: string }[]) => list.map((x) => x.uid).join(",");
    const query = new URLSearchParams({ memo: this.uid ?? "", a: ids(this.attachments), r: ids(this.relations), i: this.inline });
    const res = await request(`/f/extras?${query}`).catch(toastError);
    if (!res) return;
    const html = await res.text();
    if (id !== this.renders) return;
    this.extras.innerHTML = html;
    formatTimes(this.extras);
  }

  async save() {
    if (this.saving || this.empty || this.uploads.size) return;
    this.saving = true;
    this.changed();
    const button = $<HTMLButtonElement>("[data-action=save]", this.el);
    button?.setAttribute("aria-busy", "true");
    button?.setAttribute("data-loading", "");
    const spinner = setTimeout(() => {
      button?.setAttribute("data-loading-visible", "");
      button?.insertAdjacentHTML("afterbegin", '<span class="mu-spinner" aria-hidden="true"></span>');
    }, 300);
    try {
      const content = this.editor.getMarkdown();
      const html = await renderHTML(content, this.attachments);
      const body = {
        content,
        html,
        ver: RENDER_VERSION,
        attachments: this.attachments.map((a) => a.uid),
        relations: this.relations.map((r) => r.uid),
        createdTs: this.createdTs ?? this.dayTs(),
        updatedTs: this.updatedTs,
        rev: this.rev,
        parent: this.el.dataset.parent,
      };
      const place = this.el.dataset.composer === "create" ? "?list=1" : placeParam(this.el);
      const res = this.uid ? await post(`/memos/${this.uid}${place}`, body) : await post(`/memos${place}`, body);
      const card = await res.text();
      const key = draftKey(this.el);
      if (key) localStorage.removeItem(key);
      this.onDone(card, body);
    } catch (e) {
      toastError(e);
    } finally {
      clearTimeout(spinner);
      for (const name of ["aria-busy", "data-loading", "data-loading-visible"]) button?.removeAttribute(name);
      button?.querySelector(".mu-spinner")?.remove();
      this.saving = false;
      this.changed();
    }
  }

  /** For a memo composed in a calendar day's panel: that day, at the current time of day. */
  dayTs() {
    const day = this.el.closest<HTMLElement>("[data-day-panel]")?.dataset.dayPanel;
    if (!day) return undefined;
    const [y, m, d] = day.split("-").map(Number);
    const at = new Date();
    at.setFullYear(y, m - 1, d);
    return Math.floor(at.getTime() / 1000);
  }

  /** Clears what was just saved, keeping anything written or attached while the save was in flight. */
  reset(saved: Saved) {
    const now = this.editor.getMarkdown();
    const done = saved.content.trimEnd();
    if (now.trimEnd() === done) this.editor.setMarkdown("");
    else if (now.startsWith(done)) {
      this.editor.setMarkdown(now.slice(done.length).trimStart());
      this.editor.focus();
    }
    this.attachments = this.attachments.filter((a) => !saved.attachments.includes(a.uid));
    this.relations = this.relations.filter((r) => !saved.relations.includes(r.uid));
    this.createdTs = undefined;
    this.drawTime();
    this.renderExtras();
    this.changed();
  }

  toggleSource() {
    const source = this.editor.mode !== "source";
    if (source) localStorage.setItem(SOURCE_KEY, "1");
    else localStorage.removeItem(SOURCE_KEY);
    this.editor.setOptions({ mode: source ? "source" : "rich" });
  }

  /** The menu's Focus mode and the minimize button, which for a memo also decide how its next edit opens. */
  chooseFocus() {
    const next = this.focused ? "0" : "1";
    if (this.uid && !this.el.closest("[data-comments]")) void import("../ui").then((ui) => ui.setPref("focus", next, false));
    this.toggleFocus();
  }

  leaveFocus() {
    if (this.hosted) this.hosted();
    else this.toggleFocus();
  }

  toggleFocus() {
    const { el } = this;
    const on = !this.focused;
    const { height } = el.getBoundingClientRect();
    el.toggleAttribute("data-focus-mode", on);
    for (const part of $$(".memo-editor-content, .memo-editor-scroller", el)) {
      part.toggleAttribute("data-focus-mode", on);
      part.classList.toggle("min-h-0", on);
      part.classList.toggle("flex-auto", on);
    }
    this.extras.classList.toggle("memo-focus-metadata", on);
    const body = $("[data-inline-body]", el);
    if (body) {
      body.dataset.slot = on ? "" : "inline-editor-body";
      body.classList.toggle("contents", on);
    }
    document.body.style.overflow = on ? "hidden" : "";
    if (on) this.enterFocus(height);
    else {
      this.endFocus?.abort();
      el.className = el.dataset.frame!;
      for (const name of ["role", "aria-modal", "aria-label"]) el.removeAttribute(name);
      for (const part of $$("[data-focus-backdrop], [data-focus-placeholder]")) part.remove();
      $("[data-focus-exit]", el)?.remove();
      $("[data-time-row]", el)?.classList.replace("h-7", "h-6");
      this.drawTime();
    }
    this.editor.focus();
    requestAnimationFrame(() => this.editor.isDestroyed || this.editor.commands.scrollIntoView());
  }

  private enterFocus(height: number) {
    const { el } = this;
    this.endFocus = new AbortController();
    const { signal } = this.endFocus;
    el.dataset.frame = el.className;
    el.className = `${FOCUS_FRAME}${pref("wide") ? "" : " md:max-w-2xl"}`;
    if (!this.hosted) {
      el.setAttribute("role", "dialog");
      el.setAttribute("aria-modal", "true");
      el.setAttribute("aria-label", t("editor.focus-mode"));
      el.insertAdjacentHTML("beforebegin", `<div class="w-full mb-2" aria-hidden="true" data-focus-placeholder="" style="height:${height}px"></div>`);
    }
    el.insertAdjacentHTML("beforebegin", '<div class="fixed inset-0 z-(--mu-layer-overlay) bg-mu-overlay backdrop-blur-sm" role="presentation" data-focus-backdrop=""></div>');
    el.previousElementSibling!.addEventListener("click", () => this.leaveFocus());
    this.drawTime();
    const row = $("[data-time-row]", el)!;
    row.classList.replace("h-6", "h-7");
    row.insertAdjacentHTML(
      "beforeend",
      `<div class="mu-compact ms-auto -me-1" data-focus-exit=""><button type="button" aria-label="${this.hosted ? t("common.close") : t("editor.exit-focus-mode")}" class="mu-button mu-button-ghost mu-button-icon mu-base mu-s-md mu-focus">${this.hosted ? icon("x", "") : icon("minimize-2", "")}</button></div>`,
    );
    $("[data-focus-exit] button", el)!.addEventListener("click", () => (this.hosted ? this.hosted() : this.chooseFocus()));
    if (!this.hosted) {
      document.addEventListener("keydown", (e) => e.key === "Escape" && !e.defaultPrevented && el.contains(e.target as Node) && this.leaveFocus(), { signal });
      document.addEventListener("memos:page", () => el.isConnected || this.destroy(), { signal });
    }
    // Phone keyboards shrink the visual viewport without changing dvh.
    const viewport = window.visualViewport;
    if (!viewport) return;
    const resize = () => {
      el.style.setProperty("--memo-viewport", `${viewport.height}px`);
      el.style.setProperty("--memo-offset", `${viewport.offsetTop}px`);
    };
    resize();
    viewport.addEventListener("resize", resize, { signal });
    viewport.addEventListener("scroll", resize, { signal });
  }

  destroy() {
    if (this.focused) this.toggleFocus();
    this.editor.destroy();
  }
}

const FOCUS_FRAME =
  "memo-focus-frame group fixed z-(--mu-layer-overlay) flex flex-col justify-between items-start gap-3 bg-mu-surface px-4 pt-3 pb-4 rounded-mu-2xl border border-mu-edge";

const TIME_CONTROL =
  "shrink-0 whitespace-nowrap rounded-mu-sm text-start mu-caption text-mu-text-secondary transition-colors select-none hover:text-mu-text border border-transparent mu-focus focus-visible:border-mu-focus";

/** Whether a draft holds nothing but whitespace, which the editor may write as entities and hard breaks. */
function isBlank(markdown: string) {
  if (!markdown.trim()) return true;
  if (!/^\s*[&\\]/.test(markdown) || markdown.includes("<")) return false;
  return !new DOMParser().parseFromString(markdown, "text/html").body.textContent!.replaceAll("\\\n", "").trim();
}

const sessions = new WeakMap<HTMLElement, Session>();
export const sessionOf = (el: Element) => {
  const composer = el.closest<HTMLElement>("[data-composer]");
  return composer ? sessions.get(composer) : undefined;
};

function insertCard(html: string, composer: HTMLElement) {
  const card = fromHTML(html).firstElementChild as HTMLElement;
  if (composer.dataset.composer === "comment") {
    const list = $("[data-comments]");
    const wrap = document.createElement("div");
    wrap.className = "w-full";
    wrap.id = card.dataset.card ?? "";
    wrap.append(card);
    list?.prepend(wrap);
  } else if (composer.dataset.composer === "day") {
    const holder = composer.closest<HTMLElement>("[data-day-composer]")!;
    const compose = holder.previousElementSibling as HTMLElement;
    compose.before(card);
    holder.hidden = true;
    compose.hidden = false;
  } else if (composer.dataset.composer === "create" || $("[data-composer=create]")) {
    $("#memo-list [data-empty]")?.remove();
    card.dataset.i = "0.5";
    $("#memo-list [data-leading]")?.after(card);
    fresh.add(card.dataset.card!);
    layoutGrid();
  }
  formatTimes(card);
  wireCards(card);
  markFresh();
}

const activating = new WeakMap<HTMLElement, Promise<Session>>();

/** Turns a server-rendered composer into a live editor, keeping what was typed before it loaded. */
export function activate(composer: HTMLElement, focus = true): Promise<Session> {
  const live = sessions.get(composer);
  if (live) return Promise.resolve(live);
  let session = activating.get(composer);
  if (!session) {
    session = start(composer, focus);
    activating.set(composer, session);
  }
  return session;
}

async function start(composer: HTMLElement, focus: boolean) {
  await ready;
  const typed = $(".memo-editor-root", composer)?.innerText.trim() ?? "";
  const key = draftKey(composer);
  const draft = key ? (localStorage.getItem(key) ?? "") : "";
  const session = new Session(composer, (html, saved) => {
    const moved = session.createdTs;
    if (moved === undefined) insertCard(html, composer);
    session.reset(saved);
    if (composer.dataset.composer === "comment") showCommentComposer(false);
    session.hosted?.();
    if (moved === undefined) return void refreshChrome();
    toast(`${t("editor.saved")} · ${formats.datetime.format(new Date(moved * 1000))}`);
    void reload();
  });
  session.hosted = hosts.get(composer);
  sessions.set(composer, session);
  const focused = focus || composer.contains(document.activeElement);
  session.mount([draft.trim(), typed].filter(Boolean).join("\n\n"), focused);
  const [, before = "", query = ""] = /(?:^|\n)([^\n]*?)[#＃]([^\s#＃]*)$/.exec(typed) ?? [];
  const tagging = /(^|[ \t])$/.test(before) && (query || before.trim());
  if (focused && tagging) session.editor.suggestion.open("tags");
  composer.addEventListener("click", (e) => {
    const target = e.target as HTMLElement;
    if (target.closest("[data-action=save]")) void session.save();
    else if (target.closest("[data-cancel]")) (session.hosted ?? (() => showCommentComposer(false)))();
  });
  return session;
}

function showCommentComposer(on: boolean) {
  const holder = $("[data-comment-composer]");
  if (!holder) return;
  holder.hidden = !on;
  for (const b of $$<HTMLElement>("[data-comments-head] [data-action=write-comment]")) b.hidden = on;
}

export async function openComment() {
  const holder = $("[data-comment-composer]");
  const composer = holder && $("[data-composer]", holder);
  if (!composer) return;
  showCommentComposer(true);
  holder.scrollIntoView({ behavior: "smooth", block: "center" });
  (await activate(composer)).editor.focus();
}

const hosts = new WeakMap<HTMLElement, () => void>();

export async function openGlobal() {
  const [res] = await Promise.all([request("/f/composer").catch(toastError), ready]);
  if (!res) return;
  const frag = fromHTML(
    `<div class="fixed inset-0 z-(--mu-layer-overlay) bg-transparent" role="presentation"></div><div role="dialog" aria-modal="true" aria-labelledby="new-memo-title" class="fixed inset-0 z-(--mu-layer-overlay) outline-none"><h2 id="new-memo-title" class="mu-visually-hidden">${t("editor.new-memo")}</h2>${await res.text()}</div>`,
  );
  const composer = frag.querySelector<HTMLElement>("[data-composer]")!;
  let session: Session | undefined;
  const root = openDialog(frag, undefined, () => session?.destroy());
  if (!root) return;
  hosts.set(composer, () => closeLayer(root));
  session = await activate(composer);
  session.toggleFocus();
}

/** Edits a card in place, as memos does: the card's body becomes the editor until saved or cancelled. */
export async function editCard(card: HTMLElement) {
  await ready;
  const uid = card.dataset.card!;
  const res = await request(`/f/memos/${uid}/source`).catch(toastError);
  if (!res) return;
  const src = await res.json();
  const article = articleOf(card);
  const saved = [...article.childNodes];
  const composer = document.createElement("div");
  composer.className = "group w-full flex flex-col justify-between items-start gap-2";
  const lead = [...$("[data-slot=memo-header-meta]", article)!.children].slice(0, 2).map((el) => el.outerHTML).join("");
  composer.dataset.composer = "edit";
  composer.innerHTML = `<div data-inline-body="" data-slot="inline-editor-body"><div data-time-row="" class="flex w-full items-center gap-1.5 h-6">${lead}<button type="button" data-timestamp="" class="${TIME_CONTROL} mu-popover-trigger"></button></div><div class="relative w-full flex flex-col min-h-0 flex-auto"><div class="relative flex w-full flex-col items-start justify-start bg-inherit memo-editor-content"><div class="memo-editor-scroller w-full text-base leading-6"><div class="memo-editor-root"></div></div></div></div></div><div class="w-full flex flex-col gap-2" data-composer-extras=""></div><div class="mu-compact flex w-full shrink-0 min-w-0 flex-row items-center justify-between gap-1"><div class="flex min-w-0 flex-1 flex-row items-center justify-start gap-1"><button type="button" aria-label="${t("common.add")}" aria-haspopup="menu" data-popup="insert-menu" class="mu-button mu-button-neutral mu-button-icon mu-base mu-s-md mu-focus mu-menu-trigger">${icon("plus", "")}</button></div><div class="flex shrink-0 flex-row items-center justify-end gap-1"><button type="button" data-cancel="" class="mu-button mu-button-ghost mu-base mu-s-md mu-focus"><span class="mu-button-label">${t("common.cancel")}</span></button><button type="button" data-action="save" aria-keyshortcuts="Meta+Enter Control+Enter" class="mu-button mu-button-primary mu-base mu-s-md mu-focus"><span class="mu-button-label">${t("common.update")}</span></button></div></div>`;
  const body = document.createElement("div");
  body.className = "w-full";
  body.dataset.slot = "memo-body";
  body.append(composer);
  article.style.minHeight = `${article.offsetHeight}px`;
  article.replaceChildren(body);
  const key = `memos-lite-draft:edit:${uid}`;
  const restore = () => {
    session.onChange = undefined;
    localStorage.removeItem(key);
    session.destroy();
    article.style.minHeight = "";
    article.replaceChildren(...saved);
  };
  const session: Session = new Session(
    composer,
    (html) => {
      restore();
      fresh.delete(uid);
      const next = replaceCard(card, html);
      void refreshChrome();
      const blurs = (el: Element) => !!$("[data-action=blur]", el);
      if (next && blurs(card) !== blurs(next) && next.nextElementSibling?.matches("[data-memo-comments-section]")) void reload();
    },
    restore,
  );
  session.uid = uid;
  session.rev = src.rev;
  session.createdTs = src.createdTs;
  session.updatedTs = src.updatedTs;
  session.attachments = src.attachments;
  session.relations = src.relations;
  sessions.set(composer, session);
  const draft: { rev: number; content: string } | null = JSON.parse(localStorage.getItem(key) ?? "null");
  session.mount(draft?.content ?? src.content);
  if (draft && draft.rev !== src.rev) {
    session.rev = draft.rev;
    askAboutDraft(session, src);
  }
  session.onChange = (content) => {
    if (content.trimEnd() === src.content.trimEnd()) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify({ rev: session.rev, content }));
  };
  const button = $<HTMLButtonElement>("[data-timestamp]", composer)!;
  const showStamp = () => (button.textContent = stamp(new Date((session.createdTs ?? 0) * 1000)));
  showStamp();
  button.addEventListener("click", () => import("./timestamp").then((m) => m.openTimestamp(button, session, showStamp)));
  composer.addEventListener("click", (e) => {
    const target = e.target as HTMLElement;
    if (target.closest("[data-cancel]")) restore();
    else if (target.closest("[data-action=save]")) void session.save();
  });
  if (pref("focus") && !card.closest("[data-comments]")) session.toggleFocus();
}

/** Offers the choice between an unsaved edit and the memo, which was saved again since that edit began. */
function askAboutDraft(session: Session, memo: { rev: number; content: string }) {
  const button = (choice: string, variant: string, label: string) =>
    `<button type="button" data-draft="${choice}" class="mu-button ${variant} mu-base mu-s-sm mu-focus"><span class="mu-button-label">${label}</span></button>`;
  const row = $("[data-time-row]", session.el)!;
  row.insertAdjacentHTML(
    "afterend",
    `<div role="status" class="flex w-full flex-wrap items-center gap-2 rounded-mu-md bg-mu-warning-soft px-3 py-2"><span class="min-w-0 flex-1 mu-caption text-mu-text">${t("offline.draft-changed")}</span>${button("keep", "mu-button-ghost", t("offline.keep-draft"))}${button("current", "mu-button-neutral", t("offline.use-current"))}</div>`,
  );
  const bar = row.nextElementSibling!;
  bar.addEventListener("click", (e) => {
    const choice = (e.target as HTMLElement).closest<HTMLElement>("[data-draft]")?.dataset.draft;
    if (!choice) return;
    bar.remove();
    session.rev = memo.rev;
    if (choice === "current") session.editor.setMarkdown(memo.content);
    session.changed();
    session.editor.focus();
  });
}

const menuItem = (action: string, iconName: string, label: string, extra = "") =>
  `<div role="menuitem" tabindex="-1" class="mu-menu-item mu-s-sm mu-caption${extra}" data-insert="${action}"><span class="mu-option-icon" aria-hidden="true">${icon(iconName, "")}</span><span class="mu-menu-label">${label}</span></div>`;

function pickFiles(accept: string): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.multiple = true;
    input.accept = accept;
    input.addEventListener("change", () => resolve([...(input.files ?? [])]));
    input.click();
  });
}

/** The composer's ＋ menu: files, inline images, drawing, audio, links to memos, focus and Markdown modes. */
export async function openInsertMenu(trigger: HTMLElement) {
  const composer = trigger.closest<HTMLElement>("[data-composer]")!;
  const session = await activate(composer);
  const popup = document.createElement("div");
  popup.className = "mu-menu-popup mu-popup mu-popup-motion mu-base mu-s-sm";
  popup.setAttribute("role", "menu");
  const source = session.editor.mode === "source";
  popup.innerHTML =
    menuItem("attachment", "paperclip", t("editor.insert-menu.add-attachment")) +
    menuItem("image", "image", t("editor.insert-menu.insert-image")) +
    menuItem("draw", "palette", t("editor.insert-menu.drawing")) +
    menuItem("record", "mic", t("editor.audio-recorder.trigger")) +
    menuItem("link", "link", t("editor.insert-menu.link-memo")) +
    '<div role="separator" class="mu-menu-separator"></div>' +
    (session.focused ? "" : menuItem("focus", "maximize-2", t("editor.focus-mode"))) +
    `<div ${source ? "data-checked" : "data-unchecked"}="" role="menuitemcheckbox" aria-checked="${source}" tabindex="-1" class="mu-menu-item mu-s-sm mu-caption mu-menu-checkbox-item" data-insert="source"><span class="mu-option-icon" aria-hidden="true">${icon("code-xml", "")}</span><span class="mu-menu-label">${t("editor.markdown-mode")}</span><span class="mu-menu-indicator">${source ? icon("check", "") : ""}</span></div>`;
  popup.addEventListener("click", async (e) => {
    const item = (e.target as HTMLElement).closest<HTMLElement>("[data-insert]");
    if (!item) return;
    closeAll();
    switch (item.dataset.insert) {
      case "attachment":
        return session.addFiles(await pickFiles(""));
      case "image":
        return session.handleFiles(await pickFiles("image/*"), {});
      case "draw":
        return import("./draw").then((m) => m.openDrawing(session, t));
      case "record":
        return import("./record").then((m) => m.openRecorder(session, t));
      case "link":
        return import("./link-memo").then((m) => m.openLinkMemo(session, t));
      case "focus":
        return session.chooseFocus();
      case "source":
        return session.toggleSource();
    }
  });
  openPopup(trigger, popup, "bottom", "start");
}
