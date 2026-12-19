/**
 * The sign-up code's limits (src/lib/signup-code.ts), on their own so the
 * code screen can show them without loading the server's crypto.
 */

export const CODE_LENGTH = 6;
/** How long a code works. */
export const CODE_MINUTES = 15;
/** Wrong guesses one code allows; the last ends it. */
export const MAX_ATTEMPTS = 5;
/** How long before "Send again" works: the screen counts it down. */
export const RESEND_AFTER_SECONDS = 60;
