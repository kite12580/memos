// The settings page: the language picker, the account and server dialogs and the tag rules editor. Section
// switching runs inline in the page so the right section shows at once.

import { $, $$, post, reload } from "../lib/dom";
import { type ListNav, listNav } from "../lib/list-nav";
import { closeAll, closeFor, isOpenFor, openDialog, openPopup, openTemplate } from "../lib/popup";
import { toastError } from "../lib/toast";

export default function init(_signal: AbortSignal) {
  const root = $("[data-page=settings]")!;

  async function setPref(key: string, value: string) {
    try {
      await post("/prefs", { key, value });
      location.reload();
    } catch (e) {
      toastError(e);
    }
  }

  function initLanguage() {
    const group = $("[data-language]", root)!;
    const input = $<HTMLInputElement>("input", group)!;
    const template = group.parentElement!.querySelector<HTMLTemplateElement>("template[data-languages]")!;
    const current = input.value;
    let popup: HTMLElement | null = null;
    let nav: ListNav | null = null;
    const options = () => $$("[role=option]", popup!).filter((o) => !o.hidden);
    const fold = (s: string) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
    const named = (code: string, lang: string) => {
      try {
        return new Intl.DisplayNames([lang], { type: "language" }).of(code) ?? "";
      } catch {
        return "";
      }
    };
    const labels = (o: HTMLElement) =>
      (o.dataset.search ??= fold([o.textContent, named(o.dataset.lang!, "en"), named(o.dataset.lang!, document.documentElement.lang)].join("\n")));
    const filter = () => {
      const q = fold(input.value.trim());
      const all = q && input.value !== current;
      for (const o of $$("[role=option]", popup!)) o.hidden = !!all && !labels(o).includes(q);
      const empty = popup!.firstElementChild!;
      empty.replaceChildren();
      if (!options().length) {
        const link = document.createElement("a");
        link.className = "mu-link mu-focus";
        link.href = group.dataset.feedback!;
        link.target = "_blank";
        link.rel = "noreferrer";
        link.textContent = group.dataset.feedbackLabel!;
        empty.append(link);
      }
      nav!.highlight(options().find((o) => o.hasAttribute("data-selected") || all));
    };
    const open = () => {
      if (popup) return;
      popup = document.createElement("div");
      popup.className = "mu-combobox-popup mu-popup mu-popup-motion mu-base mu-s-md";
      popup.setAttribute("role", "presentation");
      popup.innerHTML = `<div role="status" aria-live="polite" class="mu-combobox-empty mu-body"></div><div role="listbox" tabindex="-1" class="mu-combobox-list"></div>`;
      popup.lastElementChild!.setAttribute("aria-label", input.getAttribute("aria-label")!);
      popup.lastElementChild!.append(template.content.cloneNode(true));
      popup.addEventListener("pointerdown", (e) => e.preventDefault());
      popup.addEventListener("click", (e) => {
        const option = (e.target as HTMLElement).closest<HTMLElement>("[data-lang]");
        if (option) void setPref("lang", option.dataset.lang!);
      });
      const closed = new AbortController();
      nav = listNav(popup.lastElementChild as HTMLElement, input, options, (o) => o && void setPref("lang", o.dataset.lang!), { signal: closed.signal });
      const positioner = openPopup(group, popup, "bottom", "start", () => {
        closed.abort();
        popup = null;
        input.value = current;
        input.setAttribute("aria-expanded", "false");
        group.removeAttribute("data-popup-open");
      });
      positioner.style.setProperty("--anchor-width", `${group.offsetWidth}px`);
      input.setAttribute("aria-expanded", "true");
      input.focus();
      input.select();
      filter();
    };
    group.addEventListener("click", () => popup || open());
    input.addEventListener("input", () => (popup ? filter() : open()));
    input.addEventListener("keydown", (e) => {
      if (!popup && (e.key === "ArrowDown" || e.key === "Enter")) open();
    });
    input.addEventListener("blur", () => setTimeout(() => document.activeElement !== input && popup && closeAll(), 0));
  }

  async function saveRule(json: Record<string, unknown>) {
    try {
      await post("/tags", json);
      closeAll();
      reload();
    } catch (e) {
      toastError(e);
    }
  }

  function initTags() {
    const section = $("[data-tags]", root)!;
    const childOf = (tag: string, rule: string) => {
      if (tag === rule) return true;
      if (!/[.*+?^${}()|[\]\\]/.test(rule)) return tag.startsWith(`${rule}/`);
      try {
        return new RegExp(`^(?:${rule})$`).test(tag);
      } catch {
        return false;
      }
    };

    const editRule = (mode: string, editing?: HTMLElement) => (dialog: HTMLElement) => {
      const blur = mode === "blur";
      for (const el of $$("[data-mode]", dialog)) el.hidden = el.dataset.mode !== mode;
      $(editing ? "[data-new-rule]" : "[data-old-rule]", dialog)!.hidden = true;
      const field = $("[data-name-field]", dialog)!;
      const hint = $("[data-name-hint]", field)!;
      const input = $<HTMLInputElement>("input", field)!;
      const submit = $<HTMLButtonElement>("[type=submit]", dialog)!;
      const custom = $<HTMLInputElement>("input[type=color]", dialog)!;
      const preview = $("[data-preview]", dialog)!;
      const original = editing?.dataset.color ?? "";
      const taken = $$(blur ? "[data-blur-rule]" : "[data-color-rule]", section);
      const has = (tag: string) => taken.some((r) => r.dataset.label === `#${tag}`);
      let color = original;
      if (editing) {
        field.hidden = true;
        input.removeAttribute("role");
        input.disabled = true;
      }

      const name = () => input.value.trim().replace(/^#/, "");
      const update = () => {
        const tag = name();
        const label = editing?.dataset.label ?? (tag && `#${tag}`);
        const source = blur && tag ? taken.find((r) => childOf(tag, r.dataset.blurRule!)) : undefined;
        const duplicate = !editing && has(tag);
        hint.textContent = duplicate
          ? section.dataset.exists!
          : source
            ? section.dataset.inherited!.replace("{{rule}}", source.dataset.label!)
            : blur
              ? section.dataset.hint!
              : "";
        hint.hidden = !hint.textContent;
        submit.disabled = !label || duplicate || !!source || (!blur && color === original);
        submit.toggleAttribute("data-disabled", submit.disabled);
        preview.hidden = !label;
        preview.title = label;
        preview.style.setProperty("--mu-badge-color", color);
        if (!color) preview.style.removeProperty("--mu-badge-color");
        $("span span", preview)!.textContent = label;
        for (const button of $$("[data-color]", dialog)) {
          const on = button.dataset.color === color;
          button.setAttribute("aria-pressed", String(on));
          const check = color ? $(".text-white", button) : null;
          if (check || button.dataset.color) $("svg", button)!.toggleAttribute("hidden", !on);
        }
        if (color) custom.value = color;
      };

      const list = document.createElement("div");
      list.setAttribute("role", "listbox");
      list.className = "mu-combobox-list";
      list.append($<HTMLTemplateElement>("[data-names]", field)!.content.cloneNode(true));
      const options = $$("[role=option]", list).filter((o) => (has(o.dataset.tag!) ? o.remove() : true));
      let popup: HTMLElement | null = null;
      let nav: ListNav | null = null;
      const LIMIT = 50;
      const filter = () => {
        const q = name().toLowerCase();
        let shown = 0;
        for (const o of options) o.hidden = !o.dataset.tag!.toLowerCase().includes(q) || ++shown > LIMIT;
        nav?.highlight(undefined);
        return shown;
      };
      const pick = (option?: HTMLElement) => {
        if (!option) return;
        input.value = option.dataset.tag!;
        closeFor(input);
        update();
      };
      const suggest = () => {
        if (!filter()) return closeFor(input);
        if (popup) return;
        popup = document.createElement("div");
        popup.className = "mu-combobox-popup mu-popup mu-popup-motion mu-base mu-s-md";
        popup.append(list);
        const closed = new AbortController();
        popup.addEventListener("pointerdown", (e) => e.preventDefault(), { signal: closed.signal });
        nav = listNav(list, input, () => options.filter((o) => !o.hidden), pick, { signal: closed.signal });
        openPopup(input, popup, "bottom", "start", () => {
          closed.abort();
          popup = nav = null;
        }, input.parentElement!).style.setProperty("--anchor-width", `${input.parentElement!.offsetWidth}px`);
        input.focus();
      };
      list.addEventListener("click", (e) => pick((e.target as HTMLElement).closest<HTMLElement>("[role=option]") ?? undefined));
      input.addEventListener("input", () => {
        update();
        suggest();
      });
      input.addEventListener("click", suggest);
      input.addEventListener("keydown", (e) => !popup && e.key === "ArrowDown" && suggest());

      dialog.addEventListener("click", (e) => {
        const button = (e.target as HTMLElement).closest<HTMLElement>("button[data-color]");
        if (!button) return;
        color = button.dataset.color!;
        update();
      });
      custom.addEventListener("input", () => {
        color = custom.value;
        update();
      });
      $("form", dialog)!.addEventListener("submit", (e) => {
        e.preventDefault();
        if (submit.disabled) return;
        const rule = editing ? { rule: editing.dataset.colorRule } : { tag: name() };
        void saveRule({ ...rule, ...(blur ? { blur: true } : { color }) });
      });
      update();
    };

    section.addEventListener("click", (e) => {
      const button = (e.target as HTMLElement).closest<HTMLElement>("button");
      if (!button) return;
      const row = button.closest<HTMLElement>("li");
      if (button.dataset.addRule) openDialog("tpl-tag-rule", editRule(button.dataset.addRule));
      else if (row?.dataset.colorRule) openDialog("tpl-tag-rule", editRule("color", row));
      else if (row && isOpenFor(button)) closeAll();
      else if (row)
        openTemplate(button, "tpl-rule-menu", "bottom", "end", (menu) => {
          $("[data-rule-label]", menu)!.textContent = row.dataset.label!;
          $("[data-remove-blur]", menu)!.addEventListener("click", () => void saveRule({ rule: row.dataset.blurRule, blur: false }));
        });
    });
  }

  function setFieldError(field: HTMLElement, message?: string) {
    field.toggleAttribute("data-invalid", !!message);
    $("[data-field-error]", field)?.remove();
    if (!message) return;
    const error = document.createElement("div");
    error.className = "mu-field-error mu-caption";
    error.dataset.fieldError = "";
    error.textContent = message;
    field.append(error);
  }

  async function saveProfile(button: HTMLButtonElement, body: Record<string, string>) {
    button.disabled = true;
    button.setAttribute("data-disabled", "");
    try {
      await post("/profile", body);
      sessionStorage.setItem("toast", root.dataset.saved!);
      reload();
    } catch (e) {
      toastError(e);
      button.disabled = false;
      button.removeAttribute("data-disabled");
    }
  }

  const MAX_AVATAR = 2 * 1024 * 1024;
  const AVATAR_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"];

  /** The picked image as a data URL, re-encoded as PNG when the server would not take its type. */
  async function avatarURL(file: File): Promise<string> {
    let blob: Blob = file;
    if (!AVATAR_TYPES.includes(file.type)) {
      const bitmap = await createImageBitmap(file);
      const canvas = document.createElement("canvas");
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      canvas.getContext("2d")!.drawImage(bitmap, 0, 0);
      blob = await new Promise<Blob>((ok, fail) => canvas.toBlob((b) => (b ? ok(b) : fail(new Error())), "image/png"));
    }
    if (blob.size > MAX_AVATAR) throw new RangeError();
    return new Promise((ok, fail) => {
      const reader = new FileReader();
      reader.onload = () => ok(reader.result as string);
      reader.onerror = () => fail(reader.error);
      reader.readAsDataURL(blob);
    });
  }

  function editAccount(dialog: HTMLElement) {
    const field = $("[data-avatar-field]", dialog)!;
    const label = $("label", field)!;
    const file = $<HTMLInputElement>("input[type=file]", field)!;
    const clear = $<HTMLButtonElement>("[data-clear-avatar]", field)!;
    const blank = $<HTMLTemplateElement>("template[data-blank-avatar]", field)!;
    let avatar: string | undefined;
    const show = (src: string) => {
      const picture = src ? document.createElement("div") : (blank.content.firstElementChild!.cloneNode(true) as HTMLElement);
      if (src) {
        picture.className = "flex shrink-0 items-center justify-center overflow-hidden rounded-full border border-mu-line w-10 h-10";
        picture.innerHTML = '<img class="size-full object-cover" alt="">';
        picture.querySelector("img")!.src = src;
      }
      label.firstElementChild!.replaceWith(picture);
      clear.hidden = !src;
    };
    file.addEventListener("change", async () => {
      const picked = file.files?.[0];
      file.value = "";
      if (!picked) return;
      if (picked.size > MAX_AVATAR) return setFieldError(field, field.dataset.tooLarge);
      try {
        avatar = await avatarURL(picked);
        setFieldError(field);
        show(avatar);
      } catch (e) {
        setFieldError(field, e instanceof RangeError ? field.dataset.tooLarge : field.dataset.unreadable);
      }
    });
    clear.addEventListener("click", () => {
      avatar = "";
      setFieldError(field);
      show("");
    });
    const nickname = $<HTMLInputElement>("input[name=nickname]", dialog)!;
    $<HTMLButtonElement>("[data-save]", dialog)!.addEventListener("click", (e) =>
      saveProfile(e.currentTarget as HTMLButtonElement, { nickname: nickname.value, ...(avatar === undefined ? {} : { avatar }) }),
    );
  }

  function customizeServer(dialog: HTMLElement) {
    const input = (name: string) => $<HTMLInputElement | HTMLTextAreaElement>(`[name=${name}]`, dialog)!;
    const title = input("title");
    title.addEventListener("input", () => setFieldError($("[data-title-field]", dialog)!));
    $("[data-restore]", dialog)!.addEventListener("click", () => {
      title.value = "Memos";
      input("logo").value = "";
      input("description").value = "";
    });
    $<HTMLButtonElement>("[data-save]", dialog)!.addEventListener("click", (e) => {
      if (!title.value.trim()) return setFieldError($("[data-title-field]", dialog)!, "Title cannot be empty.");
      void saveProfile(e.currentTarget as HTMLButtonElement, {
        title: title.value,
        logo: input("logo").value,
        description: input("description").value,
      });
    });
  }

  initLanguage();
  initTags();
  $("[data-edit-account]", root)!.addEventListener("click", () => openDialog("tpl-account", editAccount));
  $("[data-edit-profile]", root)!.addEventListener("click", () => openDialog("tpl-customize", customizeServer));
  $("[data-refresh]", root)?.addEventListener("click", () => reload());
}
