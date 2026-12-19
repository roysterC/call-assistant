/**
 * Onboarding: a salon's owner setting it up themselves, after confirming
 * their email at sign-up (src/lib/signup.ts) or accepting their invite
 * (src/lib/invitations.ts). Steps, in order, each saved as it is left so
 * closing the tab loses nothing:
 *
 *   salon    the salon's name and the owner's: only when either is missing,
 *            as it is for a salon that signed itself up (an invited owner's
 *            salon was named by Kikai, and they gave their name accepting)
 *   hours    opening hours, and the number texts tell clients to ring
 *   services what it offers, how long each takes, and prices
 *   details  how clients reach the salon: the number booking texts give.
 *            Optional; its own step so each step fits one phone screen.
 *   about    address, parking, policies: for the receptionist and chats.
 *            Optional, and only when the salon has either.
 *   ready    a last look (the salon's name is changed here), then Finish,
 *            which puts the owner on the team (signing in as themselves)
 *
 * The team was a step; it is not now. Everyone added to a team has an
 * email and gets a login (src/lib/team-access.ts), which is more than a
 * first visit should ask: the diary's Getting started card asks for the
 * rest of the team instead ("Add your team", or "It's just me"). "team"
 * stays a known step so a salon that stopped there picks up where it can.
 *
 * Plain code, no database, so the page and the API share the rules.
 */

import { bookingReadiness } from "@/lib/booking/readiness";
import type { DayHours } from "@/lib/business-hours";
import type { SalonService, Stylist } from "@/lib/salon-config";

export const ONBOARDING_STEPS = ["salon", "hours", "services", "team", "details", "about", "ready"] as const;
export type OnboardingStep = (typeof ONBOARDING_STEPS)[number];

/**
 * The steps this salon goes through: "salon" only when a name is missing
 * (decided once, when the page opens, so naming it does not renumber the
 * steps), "about" only when something answers customers.
 */
export function stepsFor(answersCustomers: boolean, askNames = false): OnboardingStep[] {
  return ONBOARDING_STEPS.filter((s) => s !== "team" && (s !== "salon" || askNames) && (s !== "about" || answersCustomers));
}

/**
 * The first open day whose hours close before they open (0 = Sunday), or
 * null. Such a day is not stored (business-hours.ts drops it), so it is
 * stopped here, where the owner can fix it, rather than lost on the way.
 */
export function wrongWayDay(hours: readonly DayHours[]): number | null {
  const mins = (hhmm: string) => {
    const [h, m] = hhmm.split(":").map(Number);
    return h * 60 + m;
  };
  // Monday first, as the week is shown.
  const order = [1, 2, 3, 4, 5, 6, 0];
  for (const day of order) {
    const d = hours.find((x) => x.day === day);
    if (d && !d.closed && (!d.open || !d.close || mins(d.open) >= mins(d.close))) return day;
  }
  return null;
}

export interface OnboardingDraft {
  businessName: string;
  businessHours: DayHours[];
  services: SalonService[];
  teamMembers: Stylist[];
  /** The owner's own name, where the salon step asks for it. */
  ownerName?: string;
}

/** Why a step cannot be left yet: the page says it in the reader's language (onb.err.*). */
type StepProblem = "name" | "ownerName" | "openDay" | "hoursOrder" | "service" | "duration" | "team" | "notReady";

/** What stops the step being left, or null. */
export function stepProblem(step: OnboardingStep, d: OnboardingDraft): StepProblem | null {
  switch (step) {
    case "salon":
      if (!d.businessName.trim()) return "name";
      return d.ownerName === undefined || d.ownerName.trim() ? null : "ownerName";
    case "hours":
      if (!d.businessHours.some((h) => !h.closed)) return "openDay";
      return wrongWayDay(d.businessHours) === null ? null : "hoursOrder";
    case "services": {
      const named = d.services.filter((s) => s.name.trim());
      if (named.length === 0) return "service";
      if (named.some((s) => !(s.durationMinutes > 0))) return "duration";
      return null;
    }
    case "team":
      return d.teamMembers.some((m) => m.name.trim()) ? null : "team";
    case "details":
    case "about":
      return null;
    case "ready": {
      if (!d.businessName.trim()) return "name";
      // Nobody on the team yet: Finish puts the owner on it, doing everything.
      const team = d.teamMembers.length ? d.teamMembers : [{ name: "owner", workingDays: [], services: [] }];
      return bookingReadiness({ services: d.services, teamMembers: team, businessHours: d.businessHours }).ready
        ? null
        : "notReady";
    }
  }
}

/** The first step still to do: where someone coming back picks up. */
export function resumeAt(steps: readonly OnboardingStep[], d: OnboardingDraft): OnboardingStep {
  return steps.find((s) => s !== "about" && s !== "details" && stepProblem(s, d) !== null) ?? "ready";
}

/**
 * The hours most open days keep (what setting up's one pair of times shows
 * and sets), or nine till half five when no day is open yet.
 */
export function usualHours(value: readonly DayHours[]): { open: string; close: string } {
  const count = new Map<string, number>();
  for (const d of value) {
    if (d.closed || !d.open || !d.close) continue;
    const key = `${d.open}-${d.close}`;
    count.set(key, (count.get(key) ?? 0) + 1);
  }
  const top = [...count.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
  if (!top) return { open: "09:00", close: "17:30" };
  const [open, close] = top.split("-");
  return { open, close };
}
