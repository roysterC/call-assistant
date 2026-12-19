/**
 * Signing in with Google, the parts the pages share with the server
 * (src/lib/google-sign-in.ts): safe to import in the browser.
 */

/** Set by the page that sends someone to Google; read once they are back. */
export const GOOGLE_INTENT_COOKIE = "kk_google";

/** Where the person started, which says what Google sign-in may make. */
export type GoogleIntent = {
  from: "signup" | "login" | "invite";
  /** The invitation's token, from its page. */
  invite?: string;
  /** The language the page was in: a new login starts in it. */
  language?: string;
};

/** Why a Google sign-in was refused, said on the page it started from (?google=). */
export type GoogleFail =
  /** Google has not checked the address (or gave none). */
  | "unverified"
  /** From the login page, an address with no login. */
  | "noAccount"
  /** An invitation sent to another address. */
  | "inviteEmail"
  /** An invitation that cannot be used (used, expired, withdrawn, paused…). */
  | "invite"
  /** A login that may not sign in (its salon gone, or a withdrawn role). */
  | "cantSignIn";
