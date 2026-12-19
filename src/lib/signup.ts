/**
 * A salon signing itself up (/signup), in two steps:
 *
 *   1. An email and a password (createPendingSignup). That makes only a
 *      login, with no salon and the address not confirmed: a "pending
 *      signup" (isPendingSignup in tenant-roles.ts). It can sign in, but
 *      only to the code screen (/confirm-email); every API route refuses it
 *      (requireTenant). A 6-digit code is emailed (signup-code.ts).
 *   2. The code (confirmSignup). Only then is the salon made, on the 14-day
 *      free trial (src/lib/plan.ts) from that moment, and the owner taken
 *      through onboarding, which asks the salon's name and theirs first.
 *
 * So nothing is made for an address nobody has proved is theirs, and a
 * script that signs up a thousand made-up addresses makes a thousand rows
 * that are cleared after PENDING_DAYS (purgeStalePendingSignups), not a
 * thousand salons. Also guarded by an address-based limit and a field only
 * bots fill (the route), and Kikai is emailed once a salon is made.
 */

import { randomInt } from "node:crypto";
import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { hasOwnSubdomain } from "@/lib/booking-host";
import { isLeftoverLogin, normaliseEmail } from "@/lib/invitations";
import { hashPassword, validatePassword } from "@/lib/password";
import { isLang } from "@/lib/i18n";
import { trialEnd } from "@/lib/plan";
import { isPendingSignup } from "@/lib/tenant-roles";
import { sendEmail, type Email, escapeHtml } from "@/lib/email";
import { DEFAULT_LANG, type Lang } from "@/lib/i18n";
import { translate } from "@/lib/i18n/server";
import {
  CODE_MINUTES,
  MAX_ATTEMPTS,
  RESEND_AFTER_SECONDS,
  cleanSignupCode,
  hashSignupCode,
  matchesSignupCode,
  newSignupCode,
} from "@/lib/signup-code";

/** How long a sign-up whose code was never typed in is kept. */
export const PENDING_DAYS = 7;
/** Codes one sign-up can be sent in an hour, the first included. */
const CODES_PER_HOUR = 5;
const PURPOSE = "signup";

/** "Polished Nails & Co." → "polished-nails-co". */
export function slugFrom(name: string): string {
  return name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "d")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48)
    .replace(/-+$/g, "");
}

/** The address freeSlug starts from for a name: "mai-nails", or "salon-1st-class" when it must start with a letter. */
export function slugBase(name: string): string {
  const base = slugFrom(name);
  return !base || !/^[a-z]/.test(base) ? `salon-${base}`.replace(/-+$/, "") : base;
}

/** Whether `slug` is one freeSlug could have made from `name`: its base, or the base with a number. */
export function slugMadeFrom(slug: string, name: string): boolean {
  const base = slugBase(name);
  return slug === base || (slug.startsWith(`${base}-`) && /^\d+$/.test(slug.slice(base.length + 1)));
}

/** A slug for the salon nobody has, that can be its own web address: "mai-nails", else "mai-nails-2", … */
export async function freeSlug(name: string, db: Pick<typeof prisma, "organization"> = prisma): Promise<string> {
  const base = slugBase(name);
  for (let n = 1; n < 50; n++) {
    const slug = n === 1 ? base : `${base}-${n}`;
    if (!hasOwnSubdomain(slug)) continue;
    const taken = await db.organization.findUnique({ where: { slug }, select: { id: true } });
    if (!taken) return slug;
  }
  return `${base}-${Date.now().toString(36)}`;
}

/**
 * The salon's settings to start with: an empty price list, to fill from a
 * photo of its own or add to group by group. No name yet: onboarding asks.
 */
function starterSettings() {
  return {
    businessName: "",
    diaryEnabled: true,
    menu: { treatments: [], extras: [] } as unknown as Prisma.InputJsonValue,
    services: [] as unknown as Prisma.InputJsonValue,
  };
}

/**
 * The web address a salon has before it is named: "salon-" and eight digits.
 * It is one slugMadeFrom counts as made from the empty name, so naming the
 * salon in onboarding moves it to one made from the name.
 */
async function placeholderSlug(db: Pick<typeof prisma, "organization">): Promise<string> {
  for (;;) {
    const slug = `salon-${randomInt(10_000_000, 100_000_000)}`;
    if (!(await db.organization.findUnique({ where: { slug }, select: { id: true } }))) return slug;
  }
}

export type SignupFail = {
  ok: false;
  status: number;
  error: string;
  code: "email" | "weak" | "taken" | "send" | "wait" | "tooMany" | "wrong" | "gone" | "done";
  /** "wrong": guesses left on this code. "wait": seconds until another can be sent. */
  left?: number;
};

interface SignUpInput {
  email: unknown;
  password: unknown;
  language?: unknown;
  now?: Date;
}

/** What is wrong with the form, before anything is made: null when it can go ahead. */
export function signUpProblem(input: SignUpInput): SignupFail | null {
  if (!normaliseEmail(input.email)) return { ok: false, status: 400, error: "That email address does not look right.", code: "email" };
  const weak = validatePassword(typeof input.password === "string" ? input.password : "");
  if (weak) return { ok: false, status: 400, error: weak, code: "weak" };
  return null;
}

const TAKEN: SignupFail = { ok: false, status: 409, error: "That email already has a login. Sign in instead.", code: "taken" };
const GONE: SignupFail = { ok: false, status: 410, error: "That code has expired. Send a new one.", code: "gone" };
const DONE: SignupFail = { ok: false, status: 409, error: "Your email is already confirmed.", code: "done" };

/**
 * Step 1: the login, waiting for its code, and the code sent. An address
 * with a login already is refused, unless that login is one with nothing to
 * sign in to (a sign-up never confirmed, or left by a deleted salon), which
 * this replaces: so a person who typed the wrong password, or lost the
 * email, simply signs up again.
 */
export async function createPendingSignup(
  input: SignUpInput
): Promise<{ ok: true; userId: string; email: string } | SignupFail> {
  const problem = signUpProblem(input);
  if (problem) return problem;
  const now = input.now ?? new Date();
  const email = normaliseEmail(input.email)!;
  const passwordHash = await hashPassword(input.password as string);
  const language = isLang(input.language) ? input.language : null;

  // Two sign-ups for one address at once: the second is tried again, and
  // replaces the first.
  let made: { id: string } | SignupFail;
  for (let attempt = 0; ; attempt++) {
    try {
      made = await prisma.$transaction(async (tx) => {
        const taken = await tx.user.findUnique({ where: { email }, select: { id: true, organizationId: true, role: true } });
        if (taken && !isLeftoverLogin(taken)) return TAKEN;
        if (taken) await tx.user.delete({ where: { id: taken.id } });
        return tx.user.create({
          data: { email, role: "admin", organizationId: null, passwordHash, language },
          select: { id: true },
        });
      });
      break;
    } catch (e) {
      if (!retryable(e, attempt)) throw e;
    }
  }
  if ("ok" in made) return made;
  const sent = await sendSignupCode(made.id, now);
  // The login stays: "Send again" on the code screen tries once more.
  if (!sent.ok && sent.code === "send") return sent;
  return { ok: true, userId: made.id, email };
}

/** Where a sign-up stands, for the code screen. Null for a login that is not a pending sign-up. */
export async function pendingSignup(
  userId: string,
  now: Date = new Date()
): Promise<{ email: string; resendIn: number } | null> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { email: true, organizationId: true, role: true, emailVerified: true },
  });
  if (!user || !isPendingSignup(user)) return null;
  const last = await prisma.authToken.findFirst({
    where: { userId, purpose: PURPOSE },
    orderBy: { createdAt: "desc" },
    select: { createdAt: true },
  });
  return { email: user.email, resendIn: resendIn(last?.createdAt ?? null, now) };
}

function resendIn(lastSent: Date | null, now: Date): number {
  if (!lastSent) return 0;
  return Math.max(0, Math.ceil((lastSent.getTime() + RESEND_AFTER_SECONDS * 1000 - now.getTime()) / 1000));
}

/**
 * A new code, emailed; any code sent before stops working. At most one a
 * minute and CODES_PER_HOUR an hour, so the form cannot be used to fill
 * someone's inbox.
 */
export async function sendSignupCode(userId: string, now: Date = new Date()): Promise<{ ok: true } | SignupFail> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { email: true, organizationId: true, role: true, emailVerified: true, language: true },
  });
  if (!user || !isPendingSignup(user)) return DONE;
  const recent = await prisma.authToken.findMany({
    where: { userId, purpose: PURPOSE, createdAt: { gt: new Date(now.getTime() - 60 * 60 * 1000) } },
    orderBy: { createdAt: "desc" },
    select: { createdAt: true },
  });
  const wait = resendIn(recent[0]?.createdAt ?? null, now);
  if (wait > 0) return { ok: false, status: 429, error: "Wait a moment before sending another code.", code: "wait", left: wait };
  if (recent.length >= CODES_PER_HOUR) {
    return { ok: false, status: 429, error: "Too many codes sent. Wait a while and try again.", code: "tooMany" };
  }

  const code = newSignupCode();
  await prisma.$transaction([
    prisma.authToken.updateMany({ where: { userId, purpose: PURPOSE, usedAt: null }, data: { usedAt: now } }),
    prisma.authToken.create({
      data: {
        userId,
        purpose: PURPOSE,
        tokenHash: hashSignupCode(code),
        expiresAt: new Date(now.getTime() + CODE_MINUTES * 60 * 1000),
      },
    }),
  ]);
  const lang = isLang(user.language) ? user.language : DEFAULT_LANG;
  const sent = await sendEmail(codeEmail({ to: user.email, code, lang }));
  return sent.ok ? { ok: true } : { ok: false, status: 502, error: "The email could not be sent. Try again.", code: "send" };
}

/**
 * Step 2: the code typed in. Right, and the salon is made, the login
 * confirmed and moved into it, all at once. Wrong, and it says how many
 * guesses are left on this code; the last wrong one ends it.
 */
export async function confirmSignup(
  userId: string,
  rawCode: unknown,
  now: Date = new Date()
): Promise<{ ok: true; organizationId: string; email: string } | SignupFail> {
  const code = cleanSignupCode(rawCode);
  const row = await prisma.authToken.findFirst({
    where: { userId, purpose: PURPOSE, usedAt: null },
    orderBy: { createdAt: "desc" },
    select: { id: true, tokenHash: true, expiresAt: true, attempts: true },
  });
  if (!row || row.expiresAt.getTime() <= now.getTime() || row.attempts >= MAX_ATTEMPTS) {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { organizationId: true, role: true, emailVerified: true },
    });
    return user && !isPendingSignup(user) ? DONE : GONE;
  }
  if (!code || !matchesSignupCode(code, row.tokenHash)) {
    // Counted with a condition, so guesses sent all at once still count one each.
    const counted = await prisma.authToken.updateMany({
      where: { id: row.id, usedAt: null, attempts: { lt: MAX_ATTEMPTS } },
      data: { attempts: { increment: 1 } },
    });
    if (counted.count !== 1) return GONE;
    const left = MAX_ATTEMPTS - row.attempts - 1;
    if (left <= 0) {
      await prisma.authToken.updateMany({ where: { id: row.id, usedAt: null }, data: { usedAt: now } });
      return { ...GONE, error: "That code was wrong too many times. Send a new one." };
    }
    return { ok: false, status: 400, error: "That code isn't right. Check the email and try again.", code: "wrong", left };
  }

  for (let attempt = 0; ; attempt++) {
    try {
      return await prisma.$transaction(async (tx) => {
        const claimed = await tx.authToken.updateMany({
          where: { id: row.id, usedAt: null, attempts: { lt: MAX_ATTEMPTS } },
          data: { usedAt: now },
        });
        if (claimed.count !== 1) return GONE;
        const user = await tx.user.findUnique({
          where: { id: userId },
          select: { email: true, organizationId: true, role: true, emailVerified: true },
        });
        if (!user || !isPendingSignup(user)) return DONE;
        const organizationId = await makeSalon(tx, now);
        await tx.user.update({ where: { id: userId }, data: { emailVerified: now, organizationId } });
        return { ok: true as const, organizationId, email: user.email };
      });
    } catch (e) {
      if (!retryable(e, attempt)) throw e;
    }
  }
}

/**
 * Two salons given the same placeholder address at once, or two sign-ups for
 * one address: tried again, a couple of times.
 */
function retryable(e: unknown, attempt: number): boolean {
  return e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002" && attempt < 2;
}

/** The salon a confirmed sign-up gets: unnamed, on the free trial from now, onboarding next. */
async function makeSalon(tx: Pick<typeof prisma, "organization">, now: Date): Promise<string> {
  const org = await tx.organization.create({
    data: {
      name: "",
      slug: await placeholderSlug(tx),
      needsOnboarding: true,
      onboardingStep: "salon",
      billingStatus: "trialing",
      trialEndsAt: trialEnd(now),
      lastActiveAt: now,
      settings: { create: starterSettings() },
    },
    select: { id: true },
  });
  return org.id;
}

/**
 * Signing up with Google (src/lib/google-sign-in.ts): Google has checked the
 * address, so there is no code. The salon is made at once, and the owner's
 * name starts as the one on their Google account (onboarding asks again, with
 * it filled in). A login waiting for its code is confirmed by this too; one
 * left by a deleted salon is replaced. A real login is never touched: null.
 */
export async function signUpWithGoogle(input: {
  email: string;
  name?: string | null;
  language?: unknown;
  now?: Date;
}): Promise<{ userId: string; organizationId: string } | null> {
  const now = input.now ?? new Date();
  const name = (input.name ?? "").trim().slice(0, 100) || null;
  for (let attempt = 0; ; attempt++) {
    try {
      return await prisma.$transaction(async (tx) => {
        const taken = await tx.user.findUnique({
          where: { email: input.email },
          select: { id: true, name: true, organizationId: true, role: true, emailVerified: true },
        });
        if (taken && isPendingSignup(taken)) {
          const organizationId = await makeSalon(tx, now);
          await tx.user.update({
            where: { id: taken.id },
            data: { emailVerified: now, organizationId, name: taken.name || name },
          });
          return { userId: taken.id, organizationId };
        }
        if (taken && !isLeftoverLogin(taken)) return null;
        if (taken) await tx.user.delete({ where: { id: taken.id } });
        const organizationId = await makeSalon(tx, now);
        const user = await tx.user.create({
          data: {
            email: input.email,
            name,
            role: "admin",
            organizationId,
            passwordHash: null,
            emailVerified: now,
            language: isLang(input.language) ? input.language : null,
          },
          select: { id: true },
        });
        return { userId: user.id, organizationId };
      });
    } catch (e) {
      if (!retryable(e, attempt)) throw e;
    }
  }
}

/** "Change email": the login waiting for its code goes, so the address can be signed up again, or another. */
export async function cancelPendingSignup(userId: string): Promise<boolean> {
  const gone = await prisma.user.deleteMany({
    where: { id: userId, organizationId: null, role: "admin", emailVerified: null },
  });
  return gone.count > 0;
}

/** Sign-ups whose code was never typed in, PENDING_DAYS on: removed, codes and all. */
export async function purgeStalePendingSignups(now: Date = new Date()): Promise<number> {
  const gone = await prisma.user.deleteMany({
    where: {
      organizationId: null,
      role: "admin",
      emailVerified: null,
      createdAt: { lt: new Date(now.getTime() - PENDING_DAYS * 24 * 60 * 60 * 1000) },
    },
  });
  return gone.count;
}

/** The email with the code: the code big, nothing to click, in the person's language. */
export function codeEmail(input: { to: string; code: string; lang: Lang }): Email {
  const { to, code, lang } = input;
  const subject = translate(lang, "mail.code.subject", { code });
  const heading = translate(lang, "mail.code.heading");
  const line = translate(lang, "mail.code.line", { minutes: CODE_MINUTES });
  const footer = translate(lang, "mail.code.footer");
  const html = `<!doctype html><html lang="${escapeHtml(lang)}"><body style="margin:0;padding:0;background:#f4f4ef">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f4ef;padding:32px 16px">
<tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;background:#ffffff;border-radius:16px;padding:32px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif">
<tr><td>
<p style="margin:0 0 24px;font-size:18px;font-weight:600;color:#5b6635">Kikai</p>
<h1 style="margin:0 0 16px;font-size:22px;line-height:1.3;color:#2a2e22">${escapeHtml(heading)}</h1>
<p style="margin:0 0 16px;font-size:15px;line-height:1.5;color:#2a2e22">${escapeHtml(line)}</p>
<p style="margin:24px 0;font-size:34px;font-weight:700;letter-spacing:8px;color:#2a2e22;font-family:ui-monospace,Menlo,Consolas,monospace">${escapeHtml(code)}</p>
<p style="margin:0;font-size:13px;line-height:1.5;color:#6b7066">${escapeHtml(footer)}</p>
</td></tr></table>
</td></tr></table>
</body></html>`;
  const text = [heading, "", line, "", code, "", footer].join("\n");
  return { to, subject, text, html };
}
