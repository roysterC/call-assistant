import { CONFIRM_EMAIL_HEADER } from "@/lib/tenant-roles";

/**
 * Wrapper around fetch() that auto-propagates the ?asOrg query param
 * so that super-admins viewing a different org (via the sidebar switcher)
 * scope every dashboard API call to that org instead of their own.
 *
 * Only modifies internal same-origin "/api/..." paths in the browser. SSR,
 * external URLs, and non-/api paths pass through unchanged.
 *
 * A 401 means the session is gone — expired, signed out elsewhere, the
 * password changed, the login removed — so the page goes to /login and comes
 * back here afterwards, instead of sitting there with every panel failing.
 * A login that signed up and has not typed in its code is refused by every
 * route (requireTenant), saying so in a header: the page goes to the code
 * screen.
 */
export function apiFetch(
  input: string,
  init?: RequestInit
): Promise<Response> {
  if (typeof window === "undefined" || !input.startsWith("/api/")) {
    return fetch(input, init);
  }
  return fetch(withAsOrg(input), init).then((res) => {
    if (res.status === 401) toLogin();
    else if (res.status === 403 && res.headers.get(CONFIRM_EMAIL_HEADER)) toConfirmEmail();
    return res;
  });
}

/** An /api path with the super-admin's ?asOrg kept on it: for links and images, which do not go through apiFetch. */
export function withAsOrg(input: string): string {
  const asOrg = new URLSearchParams(window.location.search).get("asOrg");
  if (!asOrg) return input;

  // Don't double-append if the caller already set it
  if (/[?&]asOrg=/.test(input)) return input;

  const sep = input.includes("?") ? "&" : "?";
  return `${input}${sep}asOrg=${encodeURIComponent(asOrg)}`;
}

let leaving = false;

/** To /login, and back here after: for requests that don't go through apiFetch (an upload's XHR). */
export function toLogin() {
  const { pathname, search } = window.location;
  if (leaving || pathname.startsWith("/login")) return;
  leaving = true;
  const back = encodeURIComponent(pathname + search);
  window.location.href = `/login?callbackUrl=${back}&error=SessionRequired`;
}

/** To the code screen: signed up, code not typed in yet. */
function toConfirmEmail() {
  if (leaving || window.location.pathname.startsWith("/confirm-email")) return;
  leaving = true;
  window.location.href = "/confirm-email";
}
