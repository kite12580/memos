import { highlight } from "./popup";

export interface ListNav {
  highlight(item: HTMLElement | undefined, scroll?: boolean): void;
  current(): HTMLElement | undefined;
}

/**
 * A list whose `input` keeps focus while its `items` highlight under the pointer and with
 * the `steps` keys. Enter calls `pick` with the highlighted item.
 */
export function listNav(
  list: HTMLElement,
  input: HTMLElement,
  items: () => HTMLElement[],
  pick: (item: HTMLElement | undefined) => void,
  { signal, steps = { ArrowDown: 1, ArrowUp: -1 } }: { signal?: AbortSignal; steps?: Partial<Record<string, number>> } = {},
): ListNav {
  let current: HTMLElement | undefined;
  const nav: ListNav = {
    highlight(item, scroll = true) {
      current = item;
      highlight(list, item);
      if (scroll) item?.scrollIntoView({ block: "nearest" });
    },
    current: () => (current?.isConnected ? current : undefined),
  };
  list.addEventListener("pointerover", (e) => nav.highlight(items().find((i) => i.contains(e.target as Node)), false), { signal });
  input.addEventListener(
    "keydown",
    (e) => {
      if (e.isComposing) return;
      const step = steps[e.key];
      const all = items();
      if (step && all.length) {
        const at = all.indexOf(nav.current()!);
        nav.highlight(all[at < 0 ? 0 : Math.min(all.length - 1, Math.max(0, at + step))]);
      } else if (e.key === "Enter") {
        const item = nav.current();
        pick(item);
        if (!item) return;
      } else return;
      e.preventDefault();
      e.stopPropagation();
    },
    { signal },
  );
  return nav;
}
