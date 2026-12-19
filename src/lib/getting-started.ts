/**
 * The Getting started card on the diary: what is left of a new salon's first
 * steps, after onboarding's finished screen has gone. Each step is worked out
 * from the salon as it is (the page live, logins given, a line asked for), so
 * it ticks itself when done however it was done. Two steps only the person can
 * tell (Kikai on their phone, the booking link copied) are kept on their login,
 * with whether they hid the card: `User.gettingStarted`.
 *
 * The owner gets every step; staff (members), who cannot change Settings, get
 * what is theirs to do. The card goes for good once every step is ticked.
 */
import { prisma } from "@/lib/prisma";
import { bookingOrigin, salonDomain, salonOrigin } from "@/lib/booking-host";
import type { TenantContext } from "@/lib/tenant";

export const STEP_KEYS = ["booking", "phone", "team", "line", "share"] as const;
export type StepKey = (typeof STEP_KEYS)[number];

export interface GettingStartedStep {
  key: StepKey;
  done: boolean;
}

export interface GettingStarted {
  steps: GettingStartedStep[];
  hidden: boolean;
  /** The salon's public page, when it has an address. */
  url: string | null;
  live: boolean;
}

/** What a login keeps of its own card. */
export interface CardPrefs {
  hiddenAt?: string;
  phoneAt?: string;
  linkCopiedAt?: string;
  /** Steps seen done: they stay ticked (a page switched off later is a choice, not a step left). */
  doneSteps?: StepKey[];
  /** Everything was done once, or "don't show again" from the bell: no card or bell line from then on. */
  goneAt?: string;
}

export function readPrefs(raw: unknown): CardPrefs {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const r = raw as Record<string, unknown>;
  const out: CardPrefs = {};
  for (const k of ["hiddenAt", "phoneAt", "linkCopiedAt", "goneAt"] as const) if (typeof r[k] === "string") out[k] = r[k] as string;
  if (Array.isArray(r.doneSteps)) out.doneSteps = r.doneSteps.filter((k): k is StepKey => STEP_KEYS.includes(k as StepKey));
  return out;
}

/** The salon's page: its own address, the booking address, or null for /s/<slug> on this app (the browser adds the origin). */
export function pageUrl(slug: string | null): string | null {
  if (!slug) return null;
  const own = salonOrigin(slug, salonDomain());
  if (own) return own;
  const origin = bookingOrigin();
  return origin ? `${origin}/${slug}` : `/s/${slug}`;
}

/** Which steps this person has, and which are done. Pure: the counts come in. */
export function stepsFor(input: {
  owner: boolean;
  live: boolean;
  hasPage: boolean;
  prefs: CardPrefs;
  teamSize: number;
  otherLogins: number;
  lineAsked: boolean;
}): GettingStartedStep[] {
  const { owner, live, hasPage, prefs, teamSize, otherLogins, lineAsked } = input;
  const seen = new Set(prefs.doneSteps ?? []);
  const steps: GettingStartedStep[] = [];
  const add = (key: StepKey, done: boolean) => steps.push({ key, done: done || seen.has(key) });
  if (owner && hasPage) add("booking", live);
  add("phone", Boolean(prefs.phoneAt));
  // Logins for the team: only when there is a team besides the owner.
  if (owner && teamSize > 1) add("team", otherLogins > 0);
  if (owner) add("line", lineAsked);
  // Staff share the page once it is live (they cannot put it live).
  if (!owner && hasPage && live) add("share", Boolean(prefs.linkCopiedAt));
  return steps;
}

export async function gettingStartedFor(ctx: TenantContext): Promise<GettingStarted | null> {
  const [user, org] = await Promise.all([
    prisma.user.findUnique({ where: { id: ctx.userId }, select: { gettingStarted: true } }),
    prisma.organization.findUnique({
      where: { id: ctx.organizationId },
      select: {
        slug: true,
        needsOnboarding: true,
        addons: true,
        addonRequests: true,
        settings: { select: { onlineBookingEnabled: true, voiceEnabled: true } },
      },
    }),
  ]);
  // Not set up yet: onboarding is where they are. Kikai's own staff never see it.
  if (!org || org.needsOnboarding || ctx.isSuperAdmin) return null;
  const prefs = readPrefs(user?.gettingStarted);
  if (prefs.goneAt) return null;
  const owner = ctx.role === "admin";
  const [teamSize, logins, invites] = owner
    ? await Promise.all([
        prisma.technician.count({ where: { organizationId: ctx.organizationId, archivedAt: null } }),
        // A staff login, or one asked for: what Settings → Team logins gives
        // (a second owner, or Kikai's own invitation to the owner, is not the team).
        prisma.user.count({ where: { organizationId: ctx.organizationId, role: "member" } }),
        prisma.invitation.count({
          where: { organizationId: ctx.organizationId, role: "member", acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } },
        }),
      ])
    : [0, 0, 0];
  const live = Boolean(org.settings?.onlineBookingEnabled);
  const url = pageUrl(org.slug);
  const steps = stepsFor({
    owner,
    live,
    hasPage: Boolean(url),
    prefs,
    teamSize,
    otherLogins: logins + invites,
    lineAsked: Boolean(org.settings?.voiceEnabled) || org.addons.includes("receptionist") || org.addonRequests.includes("receptionist"),
  });
  const { keep, gone } = latch(steps, prefs, { owner, live, hasPage: Boolean(url), teamSize, logins });
  if (keep.length || gone) await patchPrefs(ctx.userId, { addDone: keep, keepFirst: gone ? { goneAt: new Date().toISOString() } : {} });
  return { steps, hidden: Boolean(prefs.hiddenAt), url, live };
}

/**
 * What to keep of what is done now: steps newly done stay ticked (`keep`),
 * and the card goes for good (`gone`) once every step is done and none can
 * still appear. Not kept: a team step done only by an invitation not yet
 * taken up (it can lapse).
 */
export function latch(
  steps: GettingStartedStep[],
  prefs: CardPrefs,
  at: { owner: boolean; live: boolean; hasPage: boolean; teamSize: number; logins: number }
): { keep: StepKey[]; gone: boolean } {
  const lasting = (s: GettingStartedStep) => s.done && (s.key !== "team" || at.logins > 0 || prefs.doneSteps?.includes("team"));
  const keep = steps.filter((s) => lasting(s) && !prefs.doneSteps?.includes(s.key)).map((s) => s.key);
  // Every step there can be is here: an owner's page and team, a member's share step.
  const complete = at.owner ? at.hasPage && at.teamSize > 1 : at.hasPage && at.live;
  return { keep, gone: complete && steps.every(lasting) };
}

/**
 * Change a login's card in one statement, merged into what is stored, so two
 * changes at once (a hide and a tick, two tabs) both stay: `set` overwrites,
 * `keepFirst` only fills what is not there yet, `remove` drops keys, and
 * `addDone` joins the kept steps.
 */
export async function patchPrefs(
  userId: string,
  change: { set?: CardPrefs; keepFirst?: CardPrefs; remove?: (keyof CardPrefs)[]; addDone?: StepKey[] }
): Promise<void> {
  const set = JSON.stringify(change.set ?? {});
  const keepFirst = JSON.stringify(change.keepFirst ?? {});
  const remove = change.remove ?? [];
  const addDone = JSON.stringify(change.addDone ?? []);
  await prisma.$executeRaw`
    UPDATE ca_users SET "gettingStarted" = jsonb_set(
      ((${keepFirst}::jsonb || CASE WHEN jsonb_typeof("gettingStarted") = 'object' THEN "gettingStarted" ELSE '{}'::jsonb END) || ${set}::jsonb) - ${remove}::text[],
      '{doneSteps}',
      COALESCE(
        (SELECT jsonb_agg(DISTINCT e) FROM jsonb_array_elements(
          CASE WHEN jsonb_typeof("gettingStarted"->'doneSteps') = 'array' THEN "gettingStarted"->'doneSteps' ELSE '[]'::jsonb END
          || ${addDone}::jsonb) e),
        '[]'::jsonb
      )
    )
    WHERE id = ${userId}`;
}
