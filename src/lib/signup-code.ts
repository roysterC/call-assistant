/**
 * The 6-digit code a salon signing itself up types in to show the email
 * address is theirs (src/lib/signup.ts). Plain code, no database, so it can
 * be tested on its own.
 *
 * Six digits are only a million guesses, so what keeps it safe is not the
 * code but the limits around it: it lasts CODE_MINUTES, MAX_ATTEMPTS wrong
 * guesses end it, and a new one ends the last. It is stored salted and
 * hashed, so the stored value never shows the code and no two are alike
 * (the column is unique).
 */

import { createHash, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { CODE_LENGTH } from "@/lib/signup-limits";

export { CODE_LENGTH, CODE_MINUTES, MAX_ATTEMPTS, RESEND_AFTER_SECONDS } from "@/lib/signup-limits";

/** A new code: six digits, leading zeros kept. */
export function newSignupCode(): string {
  return String(randomInt(0, 10 ** CODE_LENGTH)).padStart(CODE_LENGTH, "0");
}

/** What is stored for a code: "<salt>.<sha256 of salt and code>". */
export function hashSignupCode(code: string, salt: string = randomBytes(12).toString("base64url")): string {
  return `${salt}.${digest(salt, code)}`;
}

/** Whether `code` is the one `stored` was made from. */
export function matchesSignupCode(code: string, stored: string): boolean {
  const dot = stored.indexOf(".");
  if (dot < 1) return false;
  const want = Buffer.from(stored.slice(dot + 1), "hex");
  const got = Buffer.from(digest(stored.slice(0, dot), code), "hex");
  return want.length === got.length && timingSafeEqual(want, got);
}

/** The digits of what was typed or pasted ("418 207", "418-207"), or null if it is not a whole code. */
export function cleanSignupCode(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const digits = raw.replace(/[\s-]/g, "");
  return new RegExp(`^\\d{${CODE_LENGTH}}$`).test(digits) ? digits : null;
}

function digest(salt: string, code: string): string {
  return createHash("sha256").update(`${salt}:${code}`).digest("hex");
}
