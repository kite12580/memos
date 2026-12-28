// The calendar page: fits each day's preview to the cell size as memos'
// layoutForCellSize does, the year of months to pick from, arrow-key moves between days, the
// open day's panel beside the grid, and on phones the chosen day's memos under it.

import { initClamps } from "../lib/cards";
import { $, $$, base, fromHTML, go, request } from "../lib/dom";
import { closeAll, enter, isOpenFor, openPopup } from "../lib/popup";
import { formatTimes } from "../lib/time";
import { toastError } from "../lib/toast";

const ui = () => import("../ui");

export default function init(signal: AbortSignal) {
  const LINE_HEIGHT = 18;
  const IMAGE_SIZE = 36;
  const IMAGE_GAP = 4;
  const HEADER_HEIGHT = 48;
  const HORIZONTAL_PADDING = 24;
  const PREVIEW_MIN_CELL_WIDTH = 100;
  const SLIM_MIN_CELL_WIDTH = 64;

  const root = $("[data-page=calendar]")!;
  const cells = $("[data-cells]", root)!;
  const qs = root.dataset.query ?? "";

  function layoutFor(width: number, height: number) {
    const compact = width < SLIM_MIN_CELL_WIDTH;
    const slim = !compact && width < PREVIEW_MIN_CELL_WIDTH;
    const available = Math.max(0, height - HEADER_HEIGHT);
    const showImages = !compact && available >= IMAGE_SIZE;
    const rows = compact ? 0 : Math.floor(available / LINE_HEIGHT);
    const rowsWithImages = showImages ? Math.max(0, Math.floor((available - IMAGE_SIZE - IMAGE_GAP) / LINE_HEIGHT)) : 0;
    return {
      rows,
      rowsWithImages,
      textLines: Math.min(slim ? 2 : 3, rows),
      textLinesWithImages: Math.min(slim ? 1 : 2, rowsWithImages),
      imageCount: !showImages ? 0 : slim ? 1 : Math.min(3, Math.max(1, Math.floor((width - HORIZONTAL_PADDING + IMAGE_GAP) / (IMAGE_SIZE + IMAGE_GAP)))),
      slim,
      mark: compact || (!showImages && available < LINE_HEIGHT),
    };
  }

  /** One line per memo; when they do not all fit, or a blurred tag hides some, the last line counts the rest. */
  function planRows(excerpts: number, hidden: number, lines: number) {
    if (lines <= 0 || excerpts === 0) return { shown: 0, more: 0 };
    if (excerpts + (hidden > 0 ? 1 : 0) <= lines) return { shown: excerpts, more: hidden };
    if (lines === 1) return { shown: 1, more: 0 };
    return { shown: lines - 1, more: excerpts - (lines - 1) + hidden };
  }

  const dayName = new Intl.DateTimeFormat(document.documentElement.lang || "en", { weekday: "long", month: "long", day: "numeric" });
  let last = "";

  function fit() {
    const weeks = Math.ceil(cells.children.length / 7);
    const md = matchMedia("(min-width: 48rem)").matches;
    const l = layoutFor(cells.clientWidth / 7, md ? cells.clientHeight / weeks : 0);
    const key = JSON.stringify(l);
    if (key === last) return;
    last = key;
    cells.parentElement!.toggleAttribute("data-slim", l.slim);
    for (const cell of cells.children as HTMLCollectionOf<HTMLElement>) {
      const date = cell.dataset.calendarDate!;
      cell.setAttribute("aria-label", cell.getAttribute("aria-label")!.replace(date, dayName.format(new Date(`${date}T00:00:00`))));
      cell.classList.toggle("sm:px-2", l.slim);
      cell.classList.toggle("py-2", !l.mark);
      cell.classList.toggle("py-1.5", l.mark);
      const mark = $("[data-mark]", cell);
      if (mark) {
        mark.classList.remove("md:hidden");
        mark.hidden = !l.mark;
      }
      const preview = $("[data-preview]", cell);
      if (!preview) continue;
      preview.classList.remove("max-md:hidden");
      const images = $$("img", preview);
      images.forEach((img, i) => (img.hidden = i >= l.imageCount));
      const strip = images[0]?.parentElement;
      const showImages = l.imageCount > 0 && images.length > 0;
      if (strip) strip.hidden = !showImages;
      const list = $("[data-rows]", preview);
      let shown = 0;
      if (list) {
        const rows = $$("[data-row]", list);
        const lone = $("[data-lone]", list);
        const lines = showImages ? l.textLinesWithImages : l.textLines;
        const plan = lone
          ? { shown: lines > 0 ? 1 : 0, more: 0 }
          : planRows(Number(list.dataset.rows), Number(list.dataset.hidden), showImages ? l.rowsWithImages : l.rows);
        shown = Math.min(plan.shown, rows.length);
        const more = plan.more + plan.shown - shown;
        rows.forEach((row, i) => (row.hidden = i >= shown));
        lone?.style.setProperty("-webkit-line-clamp", String(lines));
        const rest = $("[data-more-memos]", list)!;
        rest.hidden = more === 0;
        rest.textContent = root.dataset.more!.replace("{{count}}", String(more));
        list.hidden = shown === 0;
      }
      preview.hidden = !showImages && shown === 0;
    }
  }

  const resized = new ResizeObserver(fit);
  resized.observe(cells);
  signal.addEventListener("abort", () => resized.disconnect());

  const monthName = new Intl.DateTimeFormat(document.documentElement.lang || "en", { month: "long", year: "numeric" });

  async function openPicker(trigger: HTMLElement) {
    const popup = document.createElement("div");
    popup.setAttribute("role", "dialog");
    popup.setAttribute("aria-label", root.dataset.pick!);
    popup.className = "mu-popover-popup mu-popup mu-popup-motion mu-base mu-s-md w-[30rem] max-w-[calc(100vw-1.5rem)] max-h-(--available-height) overflow-auto overscroll-contain p-0";
    let wanted = "";
    const show = async (year: string) => {
      wanted = year;
      const html = await (await request(`/f/calendar-year?y=${year}&shown=${root.dataset.month}${qs.replace("?", "&")}`)).text();
      if (wanted !== year) return false;
      const focused = $("[data-go-year]:focus", popup)?.getAttribute("aria-label");
      popup.replaceChildren(fromHTML(html));
      formatTimes(popup);
      for (const month of $$("[data-month]", popup)) {
        const key = month.dataset.month!;
        month.setAttribute("aria-label", month.getAttribute("aria-label")!.replace(key, monthName.format(new Date(`${key}-01T00:00:00`))));
      }
      if (focused) $$("[data-go-year]", popup).find((b) => b.getAttribute("aria-label") === focused)?.focus();
      return true;
    };
    popup.addEventListener("click", (e) => {
      const year = (e.target as HTMLElement).closest<HTMLElement>("[data-go-year]")?.dataset.goYear;
      if (year) show(year).catch(toastError);
    });
    popup.addEventListener("keydown", (e) => {
      const links = $$<HTMLElement>("[data-month]", popup);
      const at = links.indexOf(e.target as HTMLElement);
      if (at < 0 || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      const step = document.documentElement.dir === "rtl" ? -1 : 1;
      const columns = getComputedStyle(links[0].parentElement!).gridTemplateColumns.split(" ").length;
      const next = { ArrowRight: at + step, ArrowLeft: at - step, ArrowUp: at - columns, ArrowDown: at + columns, Home: 0, End: links.length - 1 }[e.key];
      if (next === undefined) return;
      e.preventDefault();
      links[next]?.focus();
    });
    try {
      if (await show(root.dataset.month!.slice(0, 4))) openPopup(trigger, popup, "bottom", "start");
    } catch (e) {
      toastError(e);
    }
  }

  const trigger = $("[data-month-picker]", root)!;
  trigger.addEventListener("click", () => (isOpenFor(trigger) ? closeAll() : void openPicker(trigger)));

  const KEY_DELTAS: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };

  cells.addEventListener("keydown", (e) => {
    const days = [...cells.children] as HTMLElement[];
    const at = days.indexOf(e.target as HTMLElement);
    if (at < 0) return;
    let next = -1;
    if (e.key in KEY_DELTAS) {
      const rtl = document.documentElement.dir === "rtl" && (e.key === "ArrowLeft" || e.key === "ArrowRight");
      next = at + KEY_DELTAS[e.key] * (rtl ? -1 : 1);
    } else if (e.key === "Home" || e.key === "End") {
      const month = root.dataset.month!;
      const inMonth = days.filter((d) => d.dataset.calendarDate!.startsWith(month));
      next = days.indexOf(e.key === "Home" ? inMonth[0] : inMonth[inMonth.length - 1]);
    }
    if (next < 0 || next >= days.length) return;
    e.preventDefault();
    days[next].focus();
  });

  const OPEN_BADGE = "inline-flex h-[22px] min-w-[22px] items-center justify-center rounded-mu-md px-[5px] bg-mu-text/10 text-mu-text";
  const OPEN_TODAY_HALO = "-m-[3px] inline-flex rounded-[9px] bg-mu-text/10 p-[3px]";
  const phone = matchMedia("(max-width: 47.98rem)");
  const lang = document.documentElement.lang || "en";

  function select(cell: HTMLElement | null) {
    const today = $("[data-today]", root)!;
    const pressed = cell?.dataset.calendarDate === root.dataset.today;
    today.setAttribute("aria-pressed", String(pressed));
    today.toggleAttribute("data-pressed", pressed);
    for (const day of cells.children as HTMLCollectionOf<HTMLElement>) {
      const open = day === cell;
      const numeral = $("[data-numeral]", day)!;
      numeral.dataset.class ??= numeral.className;
      const today = numeral.dataset.class.includes("bg-mu-primary");
      const halo = numeral.parentElement!.matches("[data-halo]") ? numeral.parentElement! : null;
      numeral.className = open && !today ? `mu-caption tabular-nums ${OPEN_BADGE}` : numeral.dataset.class;
      if (open && today && !halo) {
        const wrap = document.createElement("span");
        wrap.className = OPEN_TODAY_HALO;
        wrap.dataset.halo = "";
        numeral.replaceWith(wrap);
        wrap.append(numeral);
      } else if (!(open && today) && halo) halo.replaceWith(numeral);
      if (open) day.setAttribute("aria-current", "page");
      else day.removeAttribute("aria-current");
      if (cell) day.tabIndex = open ? 0 : -1;
    }
  }

  let shown = "";

  async function showDay(cell: HTMLElement) {
    const date = cell.dataset.calendarDate!;
    if (date === shown) return;
    shown = date;
    select(cell);
    const label = new Date(`${date}T00:00:00`).toLocaleDateString(lang, { weekday: "long", month: "long", day: "numeric" });
    let section = $<HTMLElement>("[data-day-memos]", root);
    if (!section) {
      section = document.createElement("section");
      section.className = "mt-4 flex w-full flex-col md:hidden";
      section.dataset.dayMemos = "";
      section.innerHTML = '<header class="mb-3 border-b border-mu-line/70 pb-3"><h2 class="truncate mu-title text-mu-text"></h2></header><div></div>';
      root.append(section);
    }
    section.setAttribute("aria-label", label);
    $("h2", section)!.textContent = label;
    try {
      const day = fromHTML(await (await request(`/f/day?d=${date}${qs.replace("?", "&")}`)).text());
      if (date !== shown) return;
      const holder = section.lastElementChild as HTMLElement;
      holder.dataset.dayCards = "";
      holder.replaceChildren(...$("[data-day-cards]", day)!.childNodes);
      formatTimes(holder);
      initClamps(holder);
      document.dispatchEvent(new CustomEvent("memos:cards"));
    } catch (e) {
      toastError(e);
    }
  }

  const PANEL_GAP = "xl:pe-[calc(var(--memo-panel-width)+12px)]";
  const panel = () => $<HTMLElement>("[data-day-panel]");
  const cellFor = (date: string) => $<HTMLElement>(`[data-calendar-date="${date}"]`, cells);
  let opening = "";

  async function openPanel(date: string, push: boolean) {
    const cell = cellFor(date);
    if (!cell || !date.startsWith(root.dataset.month!)) return go(`${base}/calendar/${date}${qs}`);
    if (push) history.pushState(null, "", `${base}/calendar/${date}${qs}`);
    opening = date;
    select(cell);
    try {
      const next = fromHTML(await (await request(`/f/day?d=${date}${qs.replace("?", "&")}`)).text()).firstElementChild as HTMLElement;
      if (opening !== date) return;
      const old = panel();
      if (old) old.replaceWith(next);
      else {
        root.parentElement!.after(next);
        enter(next);
        $("[data-day-cards]", next)!.focus({ preventScroll: true });
      }
      root.classList.add(PANEL_GAP);
      void ui().then((u) => {
        u.initResize();
        u.fitPanel();
      });
      formatTimes(next);
      initClamps(next);
      document.dispatchEvent(new CustomEvent("memos:cards"));
    } catch (e) {
      toastError(e);
    }
  }

  function closePanel(push: boolean) {
    if (push) history.pushState(null, "", `${base}/calendar/${root.dataset.month}${qs}`);
    opening = "";
    select(null);
    root.classList.remove(PANEL_GAP);
    const el = panel();
    if (!el) return;
    if (el.contains(document.activeElement)) cellFor(el.dataset.dayPanel!)?.focus({ preventScroll: true });
    el.removeAttribute("data-day-panel");
    el.setAttribute("data-ending-style", "");
    setTimeout(() => el.remove(), 200);
  }

  cells.addEventListener("click", (e) => {
    const cell = (e.target as HTMLElement).closest<HTMLElement>("[data-calendar-date]");
    if (!cell || e.metaKey || e.ctrlKey || e.shiftKey || e.button) return;
    e.preventDefault();
    if (phone.matches) return void showDay(cell);
    if (cell.dataset.calendarDate !== panel()?.dataset.dayPanel) void openPanel(cell.dataset.calendarDate!, true);
  });

  $("[data-today]", root)?.addEventListener("click", (e) => {
    const today = cellFor(root.dataset.today!);
    if (!today || root.dataset.month !== root.dataset.current) return;
    e.preventDefault();
    if (phone.matches) void showDay(today);
    else if (panel()?.dataset.dayPanel === root.dataset.today) closePanel(true);
    else void openPanel(root.dataset.today!, true);
  });

  document.addEventListener("click", (e) => {
    const target = e.target as HTMLElement;
    if (target.closest("[data-close-day]")) {
      e.preventDefault();
      return closePanel(true);
    }
    const compose = target.closest<HTMLElement>("[data-day-compose]");
    if (!compose) return;
    const holder = compose.nextElementSibling as HTMLElement;
    compose.hidden = true;
    holder.hidden = false;
    void import("../editor/index").then((m) => m.activate($("[data-composer]", holder)!));
  }, { signal });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !e.defaultPrevented && panel() && !$(".mu-positioner, .mu-dialog-viewport")) closePanel(true);
  }, { signal });

  document.addEventListener(
    "memos:pop",
    (e) => {
      const path = location.pathname.slice(base.length);
      const day = /^\/calendar\/(\d{4}-\d{2}-\d{2})$/.exec(path)?.[1];
      const month = day?.slice(0, 7) ?? /^\/calendar\/(\d{4}-\d{2})$/.exec(path)?.[1] ?? (path === "/calendar" ? root.dataset.current : "");
      if (month !== root.dataset.month || phone.matches) return;
      e.preventDefault();
      if (day) void openPanel(day, false);
      else closePanel(false);
    },
    { signal },
  );

  document.addEventListener(
    "memos:calendar",
    () => {
      last = "";
      fit();
    },
    { signal },
  );

  if (phone.matches) void showDay($<HTMLElement>('[tabindex="0"]', cells)!);
  else if (panel()) {
    $("[data-day-cards]", panel()!)!.focus({ preventScroll: true });
    void ui().then((u) => u.fitPanel());
  }
  addEventListener("resize", () => panel() && void ui().then((u) => u.fitPanel()), { signal });
}
