import { $, strings } from "./dom";
import { closeLayer, openDialog } from "./popup";
import { toastError } from "./toast";

/** Asks before deleting, then runs `remove` and reports what it throws. */
export function confirmDelete(title: string, description: string, remove: () => Promise<unknown>) {
  openDialog("tpl-confirm", (root) => {
    $("[data-slot=title]", root)!.textContent = title;
    const text = $("[data-slot=description]", root)!;
    if (description) text.textContent = description;
    else text.remove();
    $("[data-slot=ok]", root)!.textContent = strings.delete;
    $("[data-action=dialog-ok]", root)!.addEventListener("click", () => {
      closeLayer(root);
      remove().catch(toastError);
    });
  });
}
