// Loaded on demand so it stays out of the first page's script budget.
import type { ToastAction } from "./toast-view";

const view = () => import("./toast-view");

export const toast = (message: string, type?: "success" | "danger", action?: ToastAction) => void view().then((m) => m.toast(message, type, action));

export const toastError = (e: unknown) => void view().then((m) => m.toastError(e));
