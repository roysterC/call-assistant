import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { textRecipient } from "@/lib/client-link";
import { cronAuthorised } from "@/lib/cron-auth";
import { clientIp } from "@/lib/client-ip";
import {
  addCalendarDays,
  describeAppointmentWhen,
  parseTimezone,
  zonedDateString,
  zonedDayBounds,
} from "@/lib/business-hours";
import { reminderBody, sendSms, smsConfigured } from "@/lib/sms";

/**
 * Day-before appointment reminders.
 *
 * Driven by cron rather than a scheduler in the app, because the app has no
 * durable job runner and a reminder that only fires while a process happens
 * to be up is worse than none.
 *
 * Safe to run repeatedly: `reminderSentAt` is stamped before the text is
 * attempted, so an overlapping or retried run cannot message the same client
 * twice. The cost of that choice is that a send failing mid-flight leaves the
 * reminder unsent — recorded in `reminderError` for staff to see. Texting
 * someone twice is worse than not texting them, since a duplicate reads as
 * disorganised and invites a phone call.
 */

export async function POST(req: NextRequest) {
  if (!cronAuthorised(req)) {
    console.warn("[CRON] Rejected reminder run: bad or missing CRON_SECRET");
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  if (!smsConfigured()) {
    return NextResponse.json(
      { error: "Twilio is not configured", sent: 0 },
      { status: 503 }
    );
  }

  // `?date=YYYY-MM-DD` targets a specific day, for testing and for catching up
  // after a missed run.
  const explicitDate = new URL(req.url).searchParams.get("date");
  const dryRun = new URL(req.url).searchParams.get("dryRun") === "1";

  const orgs = await prisma.organizationSettings.findMany({
    // Every salon: the diary is the base plan everyone has (src/lib/plan.ts).
    where: { organization: { enabled: true } },
    select: {
      organizationId: true,
      businessName: true,
      contactPhone: true,
      timezone: true,
    },
  });

  const confirmedBefore = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const summary: Array<Record<string, unknown>> = [];
  let sent = 0;
  let failed = 0;
  let skipped = 0;

  for (const org of orgs) {
    const tz = parseTimezone(org.timezone);

    // "Tomorrow" is a local notion, and each organization may sit in its own
    // timezone, so the window is computed per org rather than once globally.
    const targetDate = explicitDate ?? addCalendarDays(zonedDateString(new Date(), tz), 1);
    const { start: from, end: to } = zonedDayBounds(targetDate, tz);

    const due = await prisma.appointment.findMany({
      where: {
        organizationId: org.organizationId,
        status: "booked",
        reminderSentAt: null,
        // Not confirmed until its deposit is paid (src/lib/deposits).
        payments: { none: { status: "awaiting" } },
        startsAt: { gte: from, lt: to },
        // Booked or moved in the last day: the confirmation is still fresh,
        // and a second text about the same booking is paid for twice.
        OR: [{ confirmationSentAt: null }, { confirmationSentAt: { lt: confirmedBefore } }],
      },
      include: { lead: { include: { contactLead: { select: { name: true, phone: true } } } } },
    });

    for (const appt of due) {
      // Their own number, or the one they are reached through (a child on a
      // parent's phone), whose owner the text then greets.
      const to = appt.lead ? textRecipient(appt.lead) : null;
      if (!to) {
        skipped++;
        continue;
      }

      if (dryRun) {
        summary.push({
          organizationId: org.organizationId,
          appointmentId: appt.id,
          to: to.to,
          when: describeAppointmentWhen(appt.startsAt, tz),
          wouldSend: true,
        });
        continue;
      }

      // Stamp first. A duplicate text is worse than a missed one.
      await prisma.appointment.update({
        where: { id: appt.id },
        data: { reminderSentAt: new Date(), reminderError: null },
      });

      const result = await sendSms(
        org.organizationId,
        to.to,
        reminderBody({
          clientName: to.greet,
          forName: to.forName,
          serviceName: appt.serviceText,
          stylistName: appt.stylistName,
          whenText: describeAppointmentWhen(appt.startsAt, tz),
          businessName: org.businessName,
          contactPhone: org.contactPhone,
          bookingNumber: appt.bookingNumber,
        })
      );

      if (result.ok) {
        sent++;
      } else {
        failed++;
        await prisma.appointment.update({
          where: { id: appt.id },
          data: { reminderError: result.reason },
        });
        console.warn(
          `[CRON] Reminder failed for appointment ${appt.id}: ${result.reason}`
        );
      }

      summary.push({
        appointmentId: appt.id,
        ok: result.ok,
        reason: result.ok ? undefined : result.reason,
      });
    }
  }

  console.log(
    `[CRON] Reminders — sent ${sent}, failed ${failed}, skipped ${skipped}${dryRun ? " (dry run)" : ""}`
  );

  return NextResponse.json({ dryRun, sent, failed, skipped, summary });
}

/**
 * Liveness check for the cron entry, so a broken schedule is visible, and
 * whether reminders can go: the details only for the deploy's check, run on
 * the box itself (curl to 127.0.0.1), or anyone with the cron secret. Anyone
 * else, through Caddy, gets "ok" and nothing about how the box is set up.
 */
export async function GET(req: Request) {
  if (!onTheBox(req) && !cronAuthorised(req)) return NextResponse.json({ status: "ok" });
  return NextResponse.json({
    status: "ok",
    smsConfigured: smsConfigured(),
    cronSecretSet: Boolean(process.env.CRON_SECRET),
  });
}

/**
 * Sent from this machine itself, not from outside: Caddy writes the address
 * it saw into X-Forwarded-For, and Next fills it in from the socket for a
 * request straight to the app's port, so only a request made on the box has
 * a loopback address there.
 */
function onTheBox(req: Request): boolean {
  const ip = clientIp(req.headers);
  return ip !== null && /^(127\.|::1$|::ffff:127\.)/.test(ip);
}
