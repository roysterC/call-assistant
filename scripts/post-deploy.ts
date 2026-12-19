/**
 * Data backfills that follow a schema push. Run by the deploy after the
 * service restarts; safe to run any number of times.
 *
 * After the restart rather than before: until then the old build is still
 * serving, and anything it writes in the meantime (a lead with only a `name`,
 * an appointment with no number) would be written after a backfill that ran
 * earlier and so be missed. Once the new build is live every write fills these
 * itself, so this only ever has the stragglers to do.
 *
 * Usage: npx tsx scripts/post-deploy.ts
 */

import { config as loadEnv } from "dotenv";
loadEnv({ path: ".env.local" });
loadEnv({ path: ".env" });

import { PrismaClient } from "../src/generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { splitName } from "../src/lib/client-name";
import { cleanUpSocialPlaceholders } from "../src/lib/social-placeholders";
import { backfillTechnicians } from "../src/lib/technicians";
import { backfillServices } from "../src/lib/services-backfill";
import { ADDONS } from "../src/lib/plan";

const BATCH = 500;

async function splitLeadNames(prisma: PrismaClient): Promise<number> {
  let done = 0;
  for (;;) {
    const leads = await prisma.lead.findMany({
      where: { name: { not: null }, firstName: null, lastName: null },
      select: { id: true, name: true },
      take: BATCH,
    });
    if (leads.length === 0) return done;
    for (const lead of leads) {
      const parts = splitName(lead.name);
      // A name of only whitespace splits to nothing; mark it with an empty
      // first name so the next pass does not pick the same row up forever.
      await prisma.lead.update({
        where: { id: lead.id },
        data: {
          firstName: parts.firstName ?? "",
          lastName: parts.lastName,
        },
      });
    }
    done += leads.length;
  }
}

/**
 * Number appointments written before numbering existed, oldest first, from
 * the same counter live bookings use — so a booking taken while this runs
 * still cannot collide with one numbered here.
 */
async function numberAppointments(prisma: PrismaClient): Promise<number> {
  let done = 0;
  for (;;) {
    const rows = await prisma.appointment.findMany({
      where: { bookingNumber: null },
      orderBy: { createdAt: "asc" },
      select: { id: true, organizationId: true },
      take: BATCH,
    });
    if (rows.length === 0) return done;
    for (const row of rows) {
      await prisma.$transaction(async (tx) => {
        const org = await tx.organization.update({
          where: { id: row.organizationId },
          data: { nextBookingNumber: { increment: 1 } },
          select: { nextBookingNumber: true },
        });
        await tx.appointment.update({
          where: { id: row.id },
          data: { bookingNumber: org.nextBookingNumber - 1 },
        });
      });
    }
    done += rows.length;
  }
}

/**
 * Logins made from an invite link that Kikai copied were marked as having a
 * confirmed email, though nothing proved the address (it could be made up).
 * Unmarked once; each person can then confirm theirs from Account. Only where
 * the mark is exactly the moment the invite was used, so an address confirmed
 * since, by a reset or the confirm link, is left alone.
 */
const UNVERIFY_LINK_INVITES = "unverify-link-invite-logins-2026-11";

async function unverifyLinkInviteLogins(prisma: PrismaClient): Promise<string> {
  if (await prisma.dataMigration.findUnique({ where: { id: UNVERIFY_LINK_INVITES } })) return "done before, left alone";
  const invites = await prisma.invitation.findMany({
    where: { delivery: "link", acceptedAt: { not: null } },
    select: { email: true, acceptedAt: true },
  });
  let n = 0;
  for (const inv of invites) {
    const r = await prisma.user.updateMany({
      where: { email: inv.email, emailVerified: inv.acceptedAt },
      data: { emailVerified: null },
    });
    n += r.count;
  }
  await prisma.dataMigration.create({ data: { id: UNVERIFY_LINK_INVITES } });
  return `${n} unmarked`;
}

/**
 * The AI add-ons are not ready for salons yet: each is priced at 0, which
 * keeps it out of Plan & billing (forSale, src/lib/plan.ts) until Kikai sets
 * a real price in Admin. And the personal assistant, now an add-on of its
 * own, is put on the plan of every billed salon that already had an AI
 * add-on, since its voice came with those before. Once only, so prices set
 * in Admin afterwards are kept.
 */
const AI_ADDONS_NOT_YET = "ai-addons-at-zero-and-assistant-2026-12";

async function aiAddonsNotYet(prisma: PrismaClient): Promise<string> {
  if (await prisma.dataMigration.findUnique({ where: { id: AI_ADDONS_NOT_YET } })) return "done before, left alone";
  for (const key of ADDONS) {
    const was = await prisma.billingPrice.findUnique({ where: { key } });
    if (!was) await prisma.billingPrice.create({ data: { key, pence: 0 } });
    else if (was.pence !== 0) await prisma.billingPrice.update({ where: { key }, data: { pence: 0, stripePriceId: null } });
  }
  const salons = await prisma.organization.findMany({
    where: { billingStatus: { not: "free" }, NOT: { addons: { has: "assistant" } } },
    select: { id: true, addons: true },
  });
  let given = 0;
  for (const o of salons) {
    if (!o.addons.some((a) => (ADDONS as readonly string[]).includes(a))) continue;
    await prisma.organization.update({ where: { id: o.id }, data: { addons: { push: "assistant" } } });
    given++;
  }
  await prisma.dataMigration.create({ data: { id: AI_ADDONS_NOT_YET } });
  return `${ADDONS.length} add-ons at £0, the assistant given to ${given} salons`;
}

async function main() {
  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }),
  });
  try {
    const names = await splitLeadNames(prisma);
    console.log(`  ✓ Client names split: ${names}`);
    const numbers = await numberAppointments(prisma);
    console.log(`  ✓ Appointments numbered: ${numbers}`);
    // The diary became a switch of its own; a salon that has it through the
    // phone or booking by message keeps it if those are switched off.
    const diaries = await prisma.organizationSettings.updateMany({
      where: { diaryEnabled: false, OR: [{ voiceEnabled: true }, { chatBookingEnabled: true }] },
      data: { diaryEnabled: true },
    });
    console.log(`  ✓ Diaries switched on for salons that had one through the phone or messages: ${diaries.count}`);
    console.log(`  ✓ Logins from copied invite links, email no longer counted as confirmed: ${await unverifyLinkInviteLogins(prisma)}`);
    console.log(`  ✓ AI add-ons held back: ${await aiAddonsNotYet(prisma)}`);
    // Nail technicians by id: every salon's team given ids, and every booking,
    // block, callback and rebook text pointed at its technician. Every deploy,
    // for anything the old build wrote while this one was on its way. Reported,
    // not fatal: until a row is linked, matching falls back to its name.
    try {
      const techs = await backfillTechnicians(prisma);
      console.log(`  ✓ Nail technicians by id: ${techs.salons} salons, ${techs.linked} rows linked${techs.failed.length ? `, NOT done for ${techs.failed.join(", ")}` : ""}`);
    } catch (err) {
      console.error("  ! Nail technicians NOT linked by id:", err instanceof Error ? err.message : err);
    }
    // Services into their own tables: each salon's price list moved once,
    // and every booking given its services by id. Every deploy, for bookings
    // the old build wrote while this one was on its way. Reported, not fatal:
    // until a salon is moved its services are read from its settings.
    try {
      const svc = await backfillServices(prisma);
      console.log(
        `  ✓ Services into tables: ${svc.moved} of ${svc.salons} salons moved, ${svc.linked} bookings linked${svc.failed.length ? `, NOT done for ${svc.failed.join(", ")}` : ""}`
      );
    } catch (err) {
      console.error("  ! Services NOT moved into tables:", err instanceof Error ? err.message : err);
    }
    // The made-up clients Instagram and Messenger messages used to make:
    // folded into the real client, or removed. Every deploy, for any the old
    // build made while this one was on its way. Reported, not fatal.
    try {
      const social = await cleanUpSocialPlaceholders(prisma, { apply: true });
      console.log(
        `  ✓ Instagram/Messenger placeholder clients: ${social.merged} merged, ${social.removed} removed, ${social.kept} kept`
      );
    } catch (err) {
      console.error("  ! Instagram/Messenger placeholder clients NOT cleared:", err instanceof Error ? err.message : err);
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
