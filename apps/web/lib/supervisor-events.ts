export const SUPERVISOR_DATA_CHANGED_EVENT = "supervisor:data-changed";

/** Beri tahu shell/layout bahwa data tugas berubah, tanpa perlu reload halaman penuh. */
export function notifySupervisorDataChanged() {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(SUPERVISOR_DATA_CHANGED_EVENT));
  }
}
