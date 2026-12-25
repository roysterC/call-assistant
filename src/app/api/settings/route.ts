import { NextRequest, NextResponse, after } from "next/server";
import { prisma } from "@/lib/prisma";
import { isStaleTeamList, loadTeam, syncTeam } from "@/lib/technicians";
import { syncSalonServices } from "@/lib/services-backfill";
import {
  catalogueForEditor,
  servicesInTables,
  saveCatalogue,
  saveTeamServices,
  withServiceLinks,
  type IdMap,
} from "@/lib/services";
import { parseCatalogue, servicesOf, type Catalogue } from "@/lib/catalogue";
import { requireTenant, isErrorResponse } from "@/lib/tenant";
import {
  openWeekdays,
  parseBusinessHours,
  parseTimezone,
  type BusinessHours,
} from "@/lib/business-hours";
import {
  constrainWorkingDays,
  parseStylists,
  type Stylist,
} from "@/lib/salon-config";
import { getSalonConfig, selectProvider } from "@/lib/booking";
import { featureFlags, resolveStartPage } from "@/lib/navigation";
import { loadPlan, refuseIfRestricted } from "@/lib/plan-access";
import { contactNumberForTexts } from "@/lib/phone";
import { parseSmsSender } from "@/lib/sms-sender";
import { smsStatus } from "@/lib/sms";
import { parseSalonFaq } from "@/lib/salon-knowledge";
import { checkSiteChat } from "@/lib/salon-chat";
import { bookingOrigin, salonDomain, salonOrigin } from "@/lib/booking-host";
import { wrongWayDay } from "@/lib/onboarding";
import type { DayHours } from "@/lib/business-hours";

const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
import { afterTeamChange } from "@/lib/stripe-billing";
import { accessProblem, applyAccess, endAccess, inviteTeam, teamEmailProblem, type InviteOutcome } from "@/lib/team-access";
import { linkOrigin } from "@/lib/app-origin";
import { DEFAULT_STAFF_KIND, staffKindOf } from "@/lib/staff-word";
import {
  parseBrandColor,
  parseDaysAhead,
  parseSiteText,
  SITE_ABOUT_MAX,
  SITE_ADDRESS_MAX,
} from "@/lib/online-booking/catalogue";
import { DEPOSIT_DEFAULTS, parseDepositSettings, type DepositSettings } from "@/lib/deposits/rules";
import { depositsAvailable } from "@/lib/deposits/available";
import { refreshSalonPages } from "@/lib/online-booking/page-cache";

const DEFAULT_SETTINGS = {
  businessName: "Our Business",
  teamMembers: [],
};

// Fields only super-admins can change. Non-super-admins attempting to set
// these have them silently stripped from the update payload.
const SUPER_ADMIN_ONLY_FIELDS = [
  "whatsappSystemPrompt",
  "whatsappEnabled",
  "chatBookingEnabled",
  "diaryEnabled",
  "chatbotEnabled",
  "voiceEnabled",
  "calComApiKey",
  "calComEventTypeId",
  // Social channels — per-org tokens and system prompts stay behind the
  // super-admin gate, never mutable by regular tenants, and the
  // salon's own Meta app (meta-credentials.ts).
  "instagramEnabled",
  "instagramSystemPrompt",
  "instagramBusinessId",
  "instagramUsername",
  "instagramAccessToken",
  "facebookEnabled",
  "facebookSystemPrompt",
  "facebookPageId",
  "facebookPageAccessToken",
  "metaAppSecret",
  "instagramAppSecret",
  "metaVerifyToken",
  "whatsappAccessToken",
  // Who the salon's texts come from (src/lib/sms-sender.ts). Set by Kikai: a
  // sender name has to be one the text service accepts.
  "smsSender",
] as const;

// Every column a tenant may write, by name.
//
// This route used to spread the request body straight into a Prisma update
// with only the id/org fields stripped. That was survivable while settings
// were inert text; it is not now that `businessHours` and `services` decide
// what the voice agent will book, and `voiceSystemPrompt` becomes prompt text.
// Anything not named here is dropped.
const WRITABLE_FIELDS = [
  "businessName",
  // Printed in every confirmation and reminder text. Missing from this list
  // for months, so the Settings field looked saved and was silently dropped,
  // and every text went out without a number to call.
  "contactPhone",
  // What the salon calls its team (src/lib/staff-word.ts).
  "staffWord",
  "teamMembers",
  "businessHours",
  "timezone",
  // The price list is `catalogue`, saved onto its own tables (PUT, below).
  "voiceSystemPrompt",
  // The salon's FAQ, read by the receptionist and the chat bots.
  "salonFaq",
  // Rebooking texts: the salon's own choice (src/lib/rebook.ts).
  "rebookTextsEnabled",
  // Online booking and the salon's own website (src/lib/online-booking):
  // the salon's own choice, like rebooking texts.
  "onlineBookingEnabled",
  // The page itself (page-up.ts): up without online booking, showing Call.
  "websiteEnabled",
  "siteAbout",
  "siteAddress",
  "siteBrandColor",
  "onlineMaxDaysAhead",
  "onlineStylistChoice",
  // The salon's chat on its page (src/lib/salon-chat.ts): checked in PUT.
  "siteChatSiteId",
  // Deposits (src/lib/deposits/rules.ts): the salon's own choice.
  ...(Object.keys(DEPOSIT_DEFAULTS) as (keyof DepositSettings)[]),
  // And the ones only a super-admin may set, above.
  ...SUPER_ADMIN_ONLY_FIELDS,
] as const;

/**
 * Normalise the JSON columns through the same parsers the booking code reads
 * them with, so a malformed value is rejected at the door rather than
 * surfacing at midnight as an agent that cannot check the diary.
 */
function sanitiseSettingsPayload(
  data: Record<string, unknown>
): Record<string, unknown> {
  const out: Record<string, unknown> = {};

  for (const field of WRITABLE_FIELDS) {
    if (!(field in data)) continue;
    out[field] = data[field];
  }

  if ("businessHours" in out) out.businessHours = parseBusinessHours(out.businessHours);
  if ("timezone" in out) out.timezone = parseTimezone(out.timezone);
  // teamMembers carries stylist calendar ids and working days now, so it goes
  // through the same treatment rather than being stored as arbitrary JSON.
  if ("teamMembers" in out) out.teamMembers = parseStylists(out.teamMembers);
  if ("salonFaq" in out) out.salonFaq = parseSalonFaq(out.salonFaq);
  // One of the list (staff-word.ts); "team member", the default, is stored as nothing.
  if ("staffWord" in out) {
    const kind = staffKindOf(out.staffWord);
    out.staffWord = kind === DEFAULT_STAFF_KIND ? null : kind;
  }
  if ("rebookTextsEnabled" in out) out.rebookTextsEnabled = out.rebookTextsEnabled === true;
  if ("onlineBookingEnabled" in out) out.onlineBookingEnabled = out.onlineBookingEnabled === true;
  if ("websiteEnabled" in out) {
    out.websiteEnabled = out.websiteEnabled === true;
    // No page, no booking from it: off takes both down.
    if (!out.websiteEnabled) out.onlineBookingEnabled = false;
  }
  if ("onlineStylistChoice" in out) out.onlineStylistChoice = out.onlineStylistChoice !== false;
  if ("siteAbout" in out) out.siteAbout = parseSiteText(out.siteAbout, SITE_ABOUT_MAX);
  if ("siteAddress" in out) out.siteAddress = parseSiteText(out.siteAddress, SITE_ADDRESS_MAX);
  if ("siteBrandColor" in out) out.siteBrandColor = parseBrandColor(out.siteBrandColor);
  if ("onlineMaxDaysAhead" in out) out.onlineMaxDaysAhead = parseDaysAhead(out.onlineMaxDaysAhead);
  const deposits = parseDepositSettings(out);
  for (const k of Object.keys(DEPOSIT_DEFAULTS) as (keyof DepositSettings)[]) if (k in out) out[k] = deposits[k];
  // As in ig.me/m/<username>: letters, digits, dots and underscores, no @.
  if ("instagramUsername" in out) {
    const u = typeof out.instagramUsername === "string" ? out.instagramUsername.trim().replace(/^@/, "") : "";
    out.instagramUsername = /^[A-Za-z0-9._]{1,30}$/.test(u) ? u : null;
  }

  return out;
}

/**
 * The salon's keys and tokens are set by a super-admin and read only by the
 * server. Anyone else is told whether one is set, never what it is.
 */
const SECRET_FIELDS = [
  "calComApiKey",
  "instagramAccessToken",
  "facebookPageAccessToken",
  "metaAppSecret",
  "instagramAppSecret",
  "metaVerifyToken",
  "whatsappAccessToken",
] as const;

function withoutSecrets<T extends Record<string, unknown>>(settings: T): T {
  const out: Record<string, unknown> = { ...settings };
  for (const f of SECRET_FIELDS) out[f] = settings[f] ? "set" : null;
  return out as T;
}

type Db = typeof prisma;

/**
 * The settings as the screens read them: keys masked for anyone but Kikai,
 * the price list from its tables (`catalogue`, and `services` made from it),
 * and the team from its records, with who does which service by id.
 */
async function forClient<T extends Record<string, unknown>>(db: Db, organizationId: string, settings: T, superAdmin: boolean) {
  const catalogue: Catalogue = await catalogueForEditor(db, organizationId);
  const services = servicesOf(catalogue);
  const saved = await loadTeam(db, organizationId);
  const team = saved ? await withServiceLinks(db, organizationId, saved, services) : settings.teamMembers;
  return { ...(superAdmin ? settings : withoutSecrets(settings)), teamMembers: team, catalogue, services };
}

/**
 * Move a salon's price list onto the tables if it is not there yet. Checked
 * first without a lock: every page reads settings, and nearly every salon's
 * list is there already.
 */
async function servicesOnTables(organizationId: string) {
  if (await servicesInTables(prisma, organizationId)) return;
  await prisma.$transaction((tx) => syncSalonServices(tx, organizationId), { timeout: 30_000, maxWait: 10_000 });
}


export async function GET(req: NextRequest) {
  const ctx = await requireTenant(req, { members: true });
  if (isErrorResponse(ctx)) return ctx;

  try {
    let settings = await prisma.organizationSettings.findUnique({
      where: { organizationId: ctx.organizationId },
    });

    if (!settings) {
      const org = await prisma.organization.findUnique({
        where: { id: ctx.organizationId },
        select: { name: true },
      });
      settings = await prisma.organizationSettings.create({
        data: {
          organizationId: ctx.organizationId,
          businessName: org?.name || DEFAULT_SETTINGS.businessName,
          teamMembers: DEFAULT_SETTINGS.teamMembers,
          // An empty price list, on its tables from the start.
          servicesMigratedAt: new Date(),
        },
      });
    }

    // The price list on its tables, for this page and everything after it.
    await servicesOnTables(ctx.organizationId);

    // Where this login opens, resolved here so the sidebar and the root
    // route agree without each re-deriving the diary's state.
    const cfg = await getSalonConfig(ctx.organizationId);
    // What the salon's plan lets it use now (src/lib/plan.ts).
    const plan = await loadPlan(ctx.organizationId);
    const startPage = resolveStartPage({
      flags: featureFlags(settings, plan?.addonActive),
      diaryTakesBookings: selectProvider(cfg).capabilities.createBooking,
    });

    // The name the sidebar heads with: this organisation's, including the one
    // a super-admin is viewing as, so it never shows another name first.
    const org = await prisma.organization.findUnique({
      where: { id: ctx.organizationId },
      select: { name: true, slug: true, needsOnboarding: true },
    });

    return NextResponse.json({
      // The team as its records have it: the saved list is only a copy.
      settings: await forClient(prisma, ctx.organizationId, settings, ctx.isSuperAdmin),
      // Onboarding first (src/app/(crm)/onboarding), until the owner finishes it.
      // Never for a super-admin, who sets salons up from Admin instead.
      startPage: org?.needsOnboarding && !ctx.isSuperAdmin ? "/onboarding" : startPage,
      needsOnboarding: Boolean(org?.needsOnboarding) && !ctx.isSuperAdmin,
      plan,
      organizationName: org?.name ?? null,
      // The salon's web address, /s/<slug> (src/lib/online-booking).
      organizationSlug: org?.slug ?? null,
      // Where salons' pages are given out (BOOKING_URL), or null for /s/<slug>
      // on the app's own address (src/lib/booking-host.ts).
      bookingOrigin: bookingOrigin(),
      // The salon's own address, https://<slug>.getkikai.com, when salons get
      // one (SALON_DOMAIN) and its slug can be one.
      salonSite: org?.slug ? salonOrigin(org.slug, salonDomain()) : null,
      // Whether the salon's texts can go, and from whom (sms-sender.ts).
      texts: await smsStatus(ctx.organizationId),
      // Whether this server can take deposits (Settings › Deposits).
      depositsAvailable: depositsAvailable(),
    });
  } catch (error) {
    console.error("[SETTINGS API] GET error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

/** The first name given to two entries of a team list, or null. */
function duplicateTechnicianName(raw: unknown): string | null {
  if (!Array.isArray(raw)) return null;
  const seen = new Set<string>();
  for (const e of raw) {
    const name = e && typeof e === "object" ? String((e as { name?: unknown }).name ?? "").trim() : "";
    if (!name) continue;
    if (seen.has(name.toLowerCase())) return name;
    seen.add(name.toLowerCase());
  }
  return null;
}

export async function PUT(req: NextRequest) {
  const ctx = await requireTenant(req);
  if (isErrorResponse(ctx)) return ctx;
  // The salon's setup (its team among it) waits while the plan is paused;
  // Plan & billing has its own routes (src/lib/plan.ts).
  const paused = await refuseIfRestricted(ctx.organizationId, ctx);
  if (paused) return paused;

  try {
    const raw = await req.json();

    if (!raw || typeof raw !== "object") {
      return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
    }

    // A day that closes before it opens: refused with the day, not dropped
    // (parseBusinessHours leaves it out, which would close the salon that
    // day without a word). `code` lets a screen say it in its own language.
    const hoursRaw = (raw as Record<string, unknown>).businessHours;
    if (Array.isArray(hoursRaw)) {
      const day = wrongWayDay(
        hoursRaw.filter((h): h is DayHours => !!h && typeof h === "object" && Number.isInteger((h as DayHours).day))
      );
      if (day !== null) {
        return NextResponse.json(
          { error: `${DAY_NAMES[day]} closes before it opens. Check its hours.`, code: "hoursOrder", day },
          { status: 400 }
        );
      }
    }

    // Two technicians with one name: refused, not quietly merged into one
    // (parseStylists keeps the first), which would lose the second's settings
    // and leave nothing able to tell their bookings apart.
    const sameName = duplicateTechnicianName((raw as Record<string, unknown>).teamMembers);
    if (sameName) {
      return NextResponse.json(
        { error: `Two people on the team are called "${sameName}". Give one of them a different name.` },
        { status: 400 }
      );
    }

    // The price list as it was kept before its tables, from a page opened
    // before they were: saving it would undo whatever was changed since.
    if ("menu" in raw || "services" in raw || "onlineHiddenServices" in raw) {
      return NextResponse.json(
        { error: "The price list has changed since this page was opened. Reload the page and make the change again.", code: "stale" },
        { status: 409 }
      );
    }

    // The price list: refused with what is wrong, for the editor to point at.
    let catalogue: Catalogue | null = null;
    if ("catalogue" in raw) {
      const parsed = parseCatalogue((raw as Record<string, unknown>).catalogue);
      if (!parsed.ok) {
        const p = parsed.problem;
        const error =
          p.code === "duplicateService" ? `Two services are called "${p.name}". Give one of them a different name.`
          : p.code === "duplicateCategory" ? `Two categories are called "${p.name}". Give one of them a different name.`
          : "That price list is too long to save.";
        return NextResponse.json({ error, ...p }, { status: 400 });
      }
      catalogue = parsed.catalogue;
    }

    // Allowlist first — anything not explicitly writable is dropped, which
    // also covers the row id and org link.
    const data = sanitiseSettingsPayload(raw as Record<string, unknown>);

    // A team list from a page opened before technicians had ids: saving it
    // would make a renamed technician someone new, her bookings left behind.
    const seenRaw = (raw as Record<string, unknown>).teamSeen;
    const teamSeen = Array.isArray(seenRaw) ? seenRaw.filter((x): x is string => typeof x === "string") : undefined;
    if ("teamMembers" in data && (await isStaleTeamList(prisma, ctx.organizationId, data.teamMembers as Stylist[], teamSeen))) {
      return NextResponse.json(
        { error: "The team has changed since this page was opened. Reload the page and make the change again." },
        { status: 409 }
      );
    }

    // Everyone new on the team has an email: their invitation goes to it
    // (src/lib/team-access.ts). Said with who, for the page to point at.
    if ("teamMembers" in data) {
      const problem = teamEmailProblem(data.teamMembers as Stylist[]);
      if (problem) {
        const error =
          problem.code === "teamEmail" ? `Add ${problem.name || "their"} email, so they can be sent their login.`
          : problem.code === "teamEmailBad" ? `${problem.name || "Their"} email address doesn't look right.`
          : `Two people on the team have the same email. ${problem.name} needs their own.`;
        return NextResponse.json({ error, code: problem.code, name: problem.name }, { status: 400 });
      }
    }

    // Somebody always keeps owner access: an owner moves to Staff only once
    // someone else is an Owner.
    if ("teamMembers" in data && (await accessProblem(prisma, ctx.organizationId, data.teamMembers as Stylist[]))) {
      return NextResponse.json(
        { error: "Someone has to stay an Owner. Make someone else an Owner first.", code: "lastOwner" },
        { status: 400 }
      );
    }

    // Refused rather than stored as typed: a number nobody can ring is worse
    // in a text than no number, and the screen can say what is wrong.
    if ("contactPhone" in data) {
      const contact = contactNumberForTexts(data.contactPhone);
      if (!contact.ok) {
        return NextResponse.json(
          { error: `That contact number does not look right: ${contact.reason}`, code: "contactPhone" },
          { status: 400 }
        );
      }
      data.contactPhone = contact.value;
    }

    // A sender name the networks accept, or a number; refused with why, as
    // the contact number is, rather than stored and failing every text.
    if ("smsSender" in data) {
      const sender = parseSmsSender(data.smsSender);
      if (!sender.ok) {
        return NextResponse.json({ error: `That text sender does not look right: ${sender.reason}` }, { status: 400 });
      }
      data.smsSender = sender.value;
    }

    // Only one of this salon's own chats, from Websites.
    if ("siteChatSiteId" in data) {
      const chat = await checkSiteChat(ctx.organizationId, data.siteChatSiteId);
      if (chat === "invalid") {
        return NextResponse.json({ error: "That chat isn't one of this salon's." }, { status: 400 });
      }
      data.siteChatSiteId = chat;
    }

    // Strip super-admin-only fields unless the caller is a super-admin.
    if (ctx.role !== "superAdmin") {
      for (const f of SUPER_ADMIN_ONLY_FIELDS) {
        if (f in data) delete data[f];
      }
    }

    // A stylist cannot work on a day the salon is shut. Enforced on the way
    // in rather than only in the editor, because closing a day has to prune
    // it from everyone who had it — otherwise the team description keeps
    // offering callers a day that no longer exists.
    if ("teamMembers" in data || "businessHours" in data) {
      let hours = ("businessHours" in data
        ? (data.businessHours as BusinessHours)
        : null) as BusinessHours | null;
      let stylists = ("teamMembers" in data
        ? (data.teamMembers as Stylist[])
        : null) as Stylist[] | null;

      if (!hours || !stylists) {
        const current = await prisma.organizationSettings.findUnique({
          where: { organizationId: ctx.organizationId },
          select: { businessHours: true, teamMembers: true },
        });
        hours = hours ?? parseBusinessHours(current?.businessHours);
        if (!stylists) {
          await servicesOnTables(ctx.organizationId);
          const saved = await loadTeam(prisma, ctx.organizationId);
          // Who does which service with it, so saving the hours leaves that as it is.
          stylists = saved
            ? await withServiceLinks(prisma, ctx.organizationId, saved, servicesOf(await catalogueForEditor(prisma, ctx.organizationId)))
            : parseStylists(current?.teamMembers);
        }
      }

      data.teamMembers = constrainWorkingDays(stylists, openWeekdays(hours));
    }

    // The team and its Technician rows in one write: each entry gets its
    // permanent id, a rename is written onto her bookings, blocks, callbacks
    // and rebook texts, and anyone taken off is archived with her history
    // (src/lib/technicians.ts).
    // A rename rewrites every row of hers, so a long-serving technician's
    // can take longer than the default five seconds.
    const touchesServices = Boolean(catalogue) || "teamMembers" in data;
    const settings = await prisma.$transaction(async (tx) => {
      // The price list on its tables first: this save is made onto them.
      if (touchesServices) await syncSalonServices(tx, ctx.organizationId);
      let ids: IdMap = new Map();
      if (catalogue) {
        const saved = await saveCatalogue(tx, ctx.organizationId, catalogue);
        ids = saved.ids;
        data.servicesMigratedAt = new Date();
      }
      if ("teamMembers" in data) {
        const { team, archived } = await syncTeam(tx, ctx.organizationId, data.teamMembers as Stylist[]);
        // Who does which service, by id: a new service's temporary id is its real one now.
        data.teamMembers = await saveTeamServices(tx, ctx.organizationId, team, ids);
        // Taken off the team: their invitation and their login go too.
        await endAccess(tx, ctx.organizationId, archived);
        // Owner or Staff, as set on each person.
        await applyAccess(tx, ctx.organizationId, team);
      }
      const saved = await tx.organizationSettings.upsert({
        where: { organizationId: ctx.organizationId },
        update: data,
        create: {
          organizationId: ctx.organizationId,
          businessName:
            (data.businessName as string | undefined) ||
            DEFAULT_SETTINGS.businessName,
          ...data,
        },
      });
      return saved;
    }, { timeout: 30_000, maxWait: 10_000 });

    // Someone added to or taken off the team changes the bill (src/lib/plan.ts).
    if ("teamMembers" in data) after(() => afterTeamChange(ctx.organizationId));

    // Anyone new (or at a new address) is emailed their invitation now. Not
    // while the plan is paused: nothing new then (src/lib/plan.ts).
    let invites: InviteOutcome[] = [];
    if ("teamMembers" in data && !(await refuseIfRestricted(ctx.organizationId, ctx))) {
      const lang = (raw as Record<string, unknown>).inviteLanguage;
      invites = await inviteTeam({
        organizationId: ctx.organizationId,
        team: data.teamMembers as Stylist[],
        origin: linkOrigin(new URL(req.url).origin),
        createdById: ctx.isSuperAdmin ? null : ctx.userId,
        language: lang,
      });
    }

    // The same masking as GET: an owner saving their hours must not get the
    // salon's keys back in the response.
    // Its website shows most of this: name, hours, services, team, options.
    await refreshSalonPages(ctx.organizationId);
    return NextResponse.json({
      settings: await forClient(prisma, ctx.organizationId, settings, ctx.isSuperAdmin),
      ...(invites.length ? { invites } : {}),
    });
  } catch (error) {
    console.error("[SETTINGS API] PUT error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
