/**
 * Booking provider resolution.
 *
 * The only place that decides which diary an organization is on. Everything
 * downstream asks the provider what it can do rather than checking settings
 * itself, so adding a provider does not mean auditing call sites.
 */

import { prisma } from "@/lib/prisma";
import { loadTeam } from "@/lib/technicians";
import { loadCatalogue, withServiceLinks } from "@/lib/services";
import {
  parseBusinessHours,
  parseTimezone,
  type BusinessHours,
} from "@/lib/business-hours";
import {
  parseServices,
  parseStylists,
  type SalonService,
  type Stylist,
} from "@/lib/salon-config";
import { createCalComProvider } from "./providers/calcom";
import {
  createGoogleProvider,
  googleCredentialsConfigured,
} from "./providers/google";
import { manualProvider } from "./providers/manual";
import { createNativeProvider } from "./providers/native";
import type { BookingProvider } from "./types";

export * from "./types";
export { computeBookableSlots, summariseSlotsForSpeech, earliestBookableStart } from "./availability";

type DiaryMode = "native" | "google";

export interface SalonConfig {
  /** Where the diary lives. See OrganizationSettings.diaryProvider. */
  diary: DiaryMode;
  timeZone: string;
  hours: BusinessHours;
  services: SalonService[];
  stylists: Stylist[];
  calComApiKey: string | null;
  calComEventTypeId: string | null;
  /** The salon's own word for one of its team (staff-word.ts); null for its trade's. */
  staffWord?: string | null;
}

/**
 * Read and validate an organization's diary configuration.
 *
 * Everything is parsed through the strict validators rather than trusted as
 * stored — `PUT /api/settings` accepts a broad payload, and these values feed
 * both booking arithmetic and generated prompt text.
 */
export async function getSalonConfig(
  organizationId: string
): Promise<SalonConfig> {
  const settings = await prisma.organizationSettings.findUnique({
    where: { organizationId },
    select: {
      businessHours: true,
      timezone: true,
      services: true,
      teamMembers: true,
      calComApiKey: true,
      calComEventTypeId: true,
      diaryProvider: true,
      staffWord: true,
    },
  });

  const diary: DiaryMode =
    settings?.diaryProvider === "google" ? "google" : "native";

  // The services from their tables (src/lib/services.ts), with ids; from the
  // settings for a salon whose list is not in the tables yet.
  const catalogue = await loadCatalogue(prisma, organizationId);
  const services = catalogue?.services ?? parseServices(settings?.services);
  const team = (await loadTeam(prisma, organizationId)) ?? parseStylists(settings?.teamMembers);

  return {
    diary,
    timeZone: parseTimezone(settings?.timezone),
    hours: parseBusinessHours(settings?.businessHours),
    services,
    // The team from its records (src/lib/technicians.ts), less anyone the
    // owner has marked as not taking bookings (a receptionist): nothing that
    // books, offers times or names the team sees her. On our own diary
    // everyone else can be booked; on Google, only those whose calendar is
    // shared with us. Who does which service is by id once the services are.
    stylists: (catalogue ? await withServiceLinks(prisma, organizationId, team, services) : team)
      .filter((s) => s.takesBookings !== false)
      .map((s) => ({
        ...s,
        bookable: diary === "native" || Boolean(s.googleCalendarId),
      })),
    calComApiKey: settings?.calComApiKey ?? null,
    calComEventTypeId: settings?.calComEventTypeId ?? null,
    staffWord: settings?.staffWord ?? null,
  };
}

/**
 * Pick a provider from what is actually configured.
 *
 * A salon's own diary needs a team, service durations and opening hours:
 * without durations we cannot know how much of the day to block, and a
 * half-configured salon must fall through to `manual` and take requests rather
 * than book at the wrong length. Google needs all that plus its credentials
 * and at least one stylist calendar, and is only used when the salon has been
 * set to it.
 *
 * `manual` is the fallback and it is honest, not degraded: it exposes no
 * availability method at all.
 */
export function selectProvider(cfg: SalonConfig): BookingProvider {
  const configured = cfg.services.length > 0 && cfg.hours.length > 0;

  if (cfg.diary === "native" && configured && cfg.stylists.length > 0) {
    return createNativeProvider({
      timeZone: cfg.timeZone,
      hours: cfg.hours,
      services: cfg.services,
      stylists: cfg.stylists,
    });
  }

  const hasBookableStylists = cfg.stylists.some((s) => s.googleCalendarId);

  if (
    cfg.diary === "google" &&
    googleCredentialsConfigured() &&
    hasBookableStylists &&
    cfg.services.length > 0 &&
    cfg.hours.length > 0
  ) {
    return createGoogleProvider({
      timeZone: cfg.timeZone,
      hours: cfg.hours,
      services: cfg.services,
      stylists: cfg.stylists,
    });
  }

  if (cfg.calComApiKey && cfg.calComEventTypeId) {
    return createCalComProvider({
      apiKey: cfg.calComApiKey,
      eventTypeId: cfg.calComEventTypeId,
      timeZone: cfg.timeZone,
    });
  }

  return manualProvider;
}

export async function getBookingProvider(
  organizationId: string
): Promise<BookingProvider> {
  return selectProvider(await getSalonConfig(organizationId));
}

/**
 * Why an organization is not on a booking provider it looks like it should be.
 *
 * Surfaced on the admin sync screen — "Google is configured but nothing is
 * bookable" is otherwise a silent state that only shows up as the agent
 * refusing to check availability at midnight.
 */
export function explainProviderSelection(cfg: SalonConfig): string[] {
  const notes: string[] = [];
  if (cfg.diary === "native") {
    if (cfg.stylists.length === 0) notes.push("No stylists are configured.");
    if (cfg.services.length === 0) {
      notes.push("No services configured, so appointment durations are unknown.");
    }
    if (cfg.hours.length === 0) notes.push("Opening hours are not configured.");
    return notes;
  }
  if (!googleCredentialsConfigured()) {
    notes.push(
      "GOOGLE_SERVICE_ACCOUNT_EMAIL / GOOGLE_PRIVATE_KEY are not set."
    );
  }
  if (!cfg.stylists.some((s) => s.googleCalendarId)) {
    notes.push("No stylist has a Google calendar id configured.");
  }
  if (cfg.services.length === 0) {
    notes.push("No services configured, so appointment durations are unknown.");
  }
  if (cfg.hours.length === 0) {
    notes.push("Opening hours are not configured.");
  }
  return notes;
}
