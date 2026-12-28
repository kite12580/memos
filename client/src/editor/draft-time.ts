// memos' DraftTime: when a memo being written was created, picked from a month and a clock.

import { icon } from "../lib/icon";
import { closeLayer, openPopup } from "../lib/popup";
import { $, $$ } from "../lib/dom";
import type { Session } from "./index";
import { t } from "./strings";

const lang = document.documentElement.lang || undefined;
const pad = (n: number) => String(n).padStart(2, "0");
const keyOf = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const dayOf = (key: string, step = 0) => {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(y, m - 1, d + step);
};
const monthOf = (key: string, step = 0) => {
  const [y, m] = key.split("-").map(Number);
  return new Date(y, m - 1 + step, 1);
};

/** "Now", the calendar day the memo is written in, or the time picked for it. */
export function draftTimeLabel(session: Session) {
  const ts = session.createdTs ?? session.dayTs();
  if (ts === undefined) {
    const now = new Intl.RelativeTimeFormat(lang, { numeric: "auto" }).format(0, "second");
    return now.charAt(0).toLocaleUpperCase(lang) + now.slice(1);
  }
  const time = new Date(ts * 1000);
  const dayOnly = session.createdTs === undefined;
  return time.toLocaleString(lang, {
    year: time.getFullYear() === new Date().getFullYear() ? undefined : "numeric",
    month: "short",
    day: "numeric",
    hour: dayOnly ? undefined : "numeric",
    minute: dayOnly ? undefined : "2-digit",
  });
}

export function openDraftTime(trigger: HTMLElement, session: Session) {
  const given = session.createdTs ?? session.dayTs();
  const initial = given === undefined ? new Date() : new Date(given * 1000);
  const today = keyOf(new Date());
  let selected = keyOf(initial);
  let month = selected.slice(0, 7);
  let changed = false;

  const monthName = new Intl.DateTimeFormat(lang, { month: "long", year: "numeric" });
  const dayName = new Intl.DateTimeFormat(lang, { weekday: "long", month: "long", day: "numeric" });
  const weekday = new Intl.DateTimeFormat(lang, { weekday: "narrow" });
  const step = (by: number, name: string, label: string) =>
    `<button type="button" data-step="${by}" aria-label="${label}" class="mu-button mu-button-ghost mu-button-icon mu-base mu-s-md mu-focus">${icon(name, "rtl:rotate-180")}</button>`;
  const action = (name: string, variant: string, label: string) =>
    `<button type="button" data-time="${name}" class="mu-button ${variant} mu-base mu-s-md mu-focus"><span class="mu-button-label">${label}</span></button>`;

  const popup = document.createElement("div");
  popup.setAttribute("role", "dialog");
  popup.setAttribute("aria-label", t("editor.set-time"));
  popup.className = "mu-popover-popup mu-popup mu-popup-motion mu-base mu-s-md w-[min(18.25rem,100vw-1.5rem)] p-3";
  popup.innerHTML = `<div class="flex flex-col gap-2 tabular-nums"><div class="mu-compact flex items-center ps-1.5"><span class="mu-label grow" aria-live="polite" data-month=""></span>${step(-1, "chevron-left", t("common.previous-month"))}${step(1, "chevron-right", t("common.next-month"))}</div><div class="grid grid-cols-7 justify-items-center gap-y-0.5" data-days=""></div><div class="mu-field-root border-t border-mu-line pt-2"><div class="flex items-center justify-between gap-2 ps-1.5"><label class="mu-field-label mu-label flex items-center gap-1.5" for="draft-time">${icon("clock-3", "mu-icon text-mu-text-secondary")}${t("editor.time")}</label><div class="w-30 shrink-0"><span class="mu-input-root mu-base mu-s-md"><input id="draft-time" type="time" class="mu-input [&::-webkit-calendar-picker-indicator]:hidden"></span></div></div><p class="mu-field-error mu-caption" data-error="" hidden>${t("editor.invalid-time")}</p></div><div class="flex flex-wrap items-center justify-between gap-1">${given === undefined ? action("today", "mu-button-ghost", t("common.today")) : action("reset", "mu-button-ghost", t("editor.reset-time"))}${action("set", "mu-button-primary", t("editor.set-time"))}</div></div>`;
  const input = $<HTMLInputElement>("input", popup)!;
  input.value = `${pad(session.createdTs === undefined ? new Date().getHours() : initial.getHours())}:${pad(session.createdTs === undefined ? new Date().getMinutes() : initial.getMinutes())}`;

  const picked = () => {
    const [hours, minutes] = input.value.split(":").map(Number);
    const date = dayOf(selected);
    date.setHours(hours, minutes, 0, 0);
    return date.getHours() === hours && date.getMinutes() === minutes ? date : undefined;
  };
  const draw = (focus = false) => {
    const first = monthOf(month);
    $("[data-month]", popup)!.textContent = monthName.format(first);
    const start = keyOf(new Date(first.getFullYear(), first.getMonth(), 1 - first.getDay()));
    const last = new Date(first.getFullYear(), first.getMonth() + 1, 0);
    const days = Array.from({ length: first.getDay() + last.getDate() + 6 - last.getDay() }, (_, i) => keyOf(dayOf(start, i)));
    const stop = days.includes(selected) ? selected : `${month}-01`;
    $("[data-days]", popup)!.innerHTML =
      days.slice(0, 7).map((d) => `<span aria-hidden="true" class="h-6 max-w-full truncate content-center mu-caption-xs text-mu-text-secondary">${weekday.format(dayOf(d))}</span>`).join("") +
      days
        .map((d) => {
          const on = d === selected;
          const tone = on ? "border-transparent bg-mu-primary text-mu-on-primary" : `hover:bg-mu-hover ${d === today ? "border-mu-edge" : "border-transparent"}${d.startsWith(month) ? "" : " text-mu-text-secondary"}`;
          return `<button type="button" data-day="${d}" aria-pressed="${on}"${d === today ? ' aria-current="date"' : ""} aria-label="${dayName.format(dayOf(d))}" tabindex="${d === stop ? 0 : -1}" class="mu-focus mu-body size-8 max-w-full rounded-mu-md border ${tone}">${Number(d.slice(8))}</button>`;
        })
        .join("");
    const valid = !!picked();
    $("[data-error]", popup)!.hidden = valid;
    input.closest(".mu-field-root")!.toggleAttribute("data-invalid", !valid);
    input.ariaInvalid = String(!valid);
    $<HTMLButtonElement>("[data-time=set]", popup)!.disabled = !changed || !valid;
    if (focus) $("[data-day][tabindex='0']", popup)!.focus();
  };
  const choose = (day: string, focus = true) => {
    selected = day;
    month = day.slice(0, 7);
    changed = true;
    draw(focus);
  };
  const commit = (date?: Date) => {
    session.createdTs = date && Math.floor(date.getTime() / 1000);
    session.drawTime();
    closeLayer(popup);
    session.editor.focus();
  };

  popup.addEventListener("click", (e) => {
    const button = (e.target as HTMLElement).closest<HTMLElement>("[data-step], [data-day], [data-time]");
    if (!button) return;
    const { step: by, day, time } = button.dataset;
    if (by) {
      month = keyOf(monthOf(month, Number(by))).slice(0, 7);
      draw();
    } else if (day) choose(day);
    else if (time === "today") choose(today);
    else commit(time === "set" ? picked() : undefined);
  });
  popup.addEventListener("keydown", (e) => {
    const day = (e.target as HTMLElement).dataset.day;
    const rtl = document.documentElement.dir === "rtl" ? -1 : 1;
    const by = { ArrowUp: -7, ArrowDown: 7, ArrowLeft: -rtl, ArrowRight: rtl }[e.key];
    if (!day || !by) return;
    e.preventDefault();
    e.stopPropagation();
    choose(keyOf(dayOf(day, by)));
  });
  input.addEventListener("input", () => {
    changed = true;
    draw();
  });
  input.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" || e.isComposing) return;
    e.preventDefault();
    const date = picked();
    if (date && changed) commit(date);
  });
  draw();
  openPopup(trigger, popup, "bottom", "start");
  for (const day of $$("[data-day][tabindex='0']", popup)) day.focus({ preventScroll: true });
}
