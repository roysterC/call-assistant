/**
 * Signing in with Google: which Kikai login a Google account is, deciding by
 * the address Google gives and has checked (never one it has not). There is
 * no separate link between the two: the address is the link, as it is for a
 * password login, so an owner who signed up with a password can also use
 * Google, and the other way round.
 *
 * Where the person started says what may be made (GOOGLE_INTENT_COOKIE, set
 * by the page just before it goes to Google):
 *
 *   - "signup": an address with no login gets a new salon, as a sign-up
 *     confirmed by its code would (signUpWithGoogle). No code: Google has
 *     checked the address.
 *   - "invite": the invitation is accepted, if it was sent to this address
 *     (acceptInvitation with googleEmail). Someone else's Google account
 *     cannot use a link passed on to them.
 *   - "login": nothing is made. An address with no login is told so.
 *
 * Whatever the start, an address that already has a login signs in to it,
 * and a sign-up waiting for its code is confirmed and gets its salon.
 */

import { prisma } from "@/lib/prisma";
import { acceptInvitation, isLeftoverLogin, looksLikeInviteToken, normaliseEmail } from "@/lib/invitations";
import { signUpWithGoogle } from "@/lib/signup";
import { isPendingSignup, isTenantRole } from "@/lib/tenant-roles";
import { GOOGLE_INTENT_COOKIE, type GoogleFail, type GoogleIntent } from "@/lib/google-intent";

export { GOOGLE_INTENT_COOKIE, type GoogleFail, type GoogleIntent };

export type GoogleOutcome =
  | { ok: true; userId: string; email: string; madeSalon?: string }
  | { ok: false; code: GoogleFail };

/** The cookie's value, read defensively: anything odd is a plain sign-in. */
export function readGoogleIntent(raw: string | undefined): GoogleIntent {
  try {
    const v = JSON.parse(decodeURIComponent(raw ?? "")) as Record<string, unknown>;
    const from = v.from === "signup" || v.from === "invite" ? v.from : "login";
    return {
      from,
      invite: from === "invite" && looksLikeInviteToken(v.invite) ? v.invite : undefined,
      language: typeof v.language === "string" ? v.language : undefined,
    };
  } catch {
    return { from: "login" };
  }
}

export async function googleSignIn(input: {
  email: unknown;
  /** Google's email_verified. */
  verified: unknown;
  name?: unknown;
  intent: GoogleIntent;
  now?: Date;
}): Promise<GoogleOutcome> {
  const now = input.now ?? new Date();
  const email = normaliseEmail(input.email);
  if (!email || input.verified !== true) return { ok: false, code: "unverified" };
  const name = typeof input.name === "string" ? input.name : null;
  const { intent } = input;

  if (intent.from === "invite") {
    if (!intent.invite) return { ok: false, code: "invite" };
    const r = await acceptInvitation({ token: intent.invite, googleEmail: email, name, language: intent.language, now });
    if (!r.ok && r.code === "googleEmail") return { ok: false, code: "inviteEmail" };
    // "taken": this address has a login already, so it signs in to it below.
    if (!r.ok && r.code !== "taken") return { ok: false, code: "invite" };
  }

  const user = await prisma.user.findUnique({
    where: { email },
    select: { id: true, organizationId: true, role: true, emailVerified: true },
  });

  if (user && isPendingSignup(user)) {
    const made = await signUpWithGoogle({ email, name, language: intent.language, now });
    return made ? { ok: true, userId: made.userId, email, madeSalon: made.organizationId } : { ok: false, code: "cantSignIn" };
  }

  if (user && !isLeftoverLogin(user)) {
    if (!isTenantRole(user.role || "member")) return { ok: false, code: "cantSignIn" };
    // Google has checked the address, so it counts as confirmed now.
    if (!user.emailVerified) await prisma.user.update({ where: { id: user.id }, data: { emailVerified: now } });
    return { ok: true, userId: user.id, email };
  }

  if (intent.from !== "signup") return { ok: false, code: user ? "cantSignIn" : "noAccount" };
  const made = await signUpWithGoogle({ email, name, language: intent.language, now });
  return made ? { ok: true, userId: made.userId, email, madeSalon: made.organizationId } : { ok: false, code: "cantSignIn" };
}

/** Where a refusal is said: the page the person started from. */
export function googleFailUrl(intent: GoogleIntent, code: GoogleFail): string {
  if (intent.from === "invite" && intent.invite) return `/invite/${intent.invite}?google=${code}`;
  return `/${intent.from === "signup" ? "signup" : "login"}?google=${code}`;
}
