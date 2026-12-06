/**
 * Tab from the last control comes back to the first, and Shift+Tab from the
 * first to the last. Base UI's own focus guards let a forward Tab past the
 * end out to the page behind, so a sheet or dialog keeps it in itself: its
 * popup's onKeyDown calls this.
 */

/** What Tab can reach inside, in order. */
const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function keepTabInside(e: React.KeyboardEvent<HTMLElement>) {
  if (e.key !== "Tab") return;
  // From a popup portaled out of this one (a select's menu, a dialog over a
  // sheet): React still bubbles it here, but it is that popup's own Tab.
  if (!(e.target instanceof Node) || !e.currentTarget.contains(e.target)) return;
  const all = [...e.currentTarget.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
    (el) => (el.offsetParent !== null || el === document.activeElement) && !el.closest("[inert], fieldset:disabled")
  );
  if (all.length === 0) return;
  const first = all[0];
  const last = all[all.length - 1];
  const at = document.activeElement;
  if (!e.shiftKey && (at === last || !e.currentTarget.contains(at))) {
    e.preventDefault();
    first.focus();
  } else if (e.shiftKey && (at === first || at === e.currentTarget)) {
    e.preventDefault();
    last.focus();
  }
}
