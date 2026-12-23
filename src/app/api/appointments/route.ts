import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { byTechnician, technicianIdFor } from "@/lib/technicians";
import { unseenBookingIds } from "@/lib/booking-notices";
import { clientForBooking } from "@/lib/client-link";
import { clientForNumber } from "@/lib/client-identity";
import {
  requireTenant,
  isErrorResponse,
} from "@/lib/tenant";
import { getBookingProvider, getSalonConfig } from "@/lib/booking";
import { canCreateBooking } from "@/lib/booking/types";
import {
  matchService,
  matchStylist,
  servicesPicked,
  type SalonService,
} from "@/lib/salon-config";
import { bookAppointment } from "@/lib/booking/diary";
import { normalisePhone } from "@/lib/phone";
import { textRecipient } from "@/lib/client-link";
import { cancellationBody, sendSms } from "@/lib/sms";
import { describeAppointmentWhen } from "@/lib/business-hours";
import { depositOnCancel, depositOnNoShow, depositRestored, type DepositFate } from "@/lib/deposits/after";
import { spendCredit } from "@/lib/deposits/credit";
import { closeUnpaid } from "@/lib/deposits/payments";
import { PAYMENT_SUMMARY_SELECT } from "@/lib/deposits/summary";
import { refuseIfRestricted } from "@/lib/plan-access";

const VALID_STATUSES = ["booked", "cancelled", "completed", "no_show"];

/**
 * The salon's appointments.
 *
 * On the salon's own diary (the default) these rows ARE the diary. On a
 * Google diary they are our record of what was booked there, so the dashboard
 * can show bookings without calling Google on every page load.
 */
export async function GET(req: NextRequest) {
  const ctx = await requireTenant(req, { members: true });
  if (isErrorResponse(ctx)) return ctx;

  try {
    const { searchParams } = new URL(req.url);
    const status = searchParams.get("status") || "booked";
    const scope = searchParams.get("scope") || "upcoming";

    const where: Record<string, unknown> = {
      organizationId: ctx.organizationId,
    };
    if (status !== "all") where.status = status;
    // One technician's: by her id when Settings sends it (asking before
    // removing someone who still has bookings coming up, even under a name
    // changed but not yet saved), else by name.
    const stylist = searchParams.get("stylist")?.trim();
    const technician = searchParams.get("technician")?.trim();
    if (technician) {
      const own = await prisma.technician.findFirst({
        where: { id: technician, organizationId: ctx.organizationId },
        select: { id: true, name: true },
      });
      if (own) Object.assign(where, byTechnician(own.id, own.name));
    } else if (stylist) {
      Object.assign(where, byTechnician(await technicianIdFor(prisma, ctx.organizationId, stylist), stylist));
    }

    // An explicit window wins over the scope shortcut: the day view asks for
    // one day and wants everything in it, including what has already been and
    // gone this morning.
    const from = searchParams.get("from");
    const to = searchParams.get("to");

    if (from || to) {
      const range: Record<string, Date> = {};
      if (from) {
        const d = new Date(from);
        if (Number.isNaN(d.getTime())) {
          return NextResponse.json({ error: "from is not a date" }, { status: 400 });
        }
        range.gte = d;
      }
      if (to) {
        const d = new Date(to);
        if (Number.isNaN(d.getTime())) {
          return NextResponse.json({ error: "to is not a date" }, { status: 400 });
        }
        range.lt = d;
      }
      where.startsAt = range;
    } else if (scope === "upcoming") {
      // Default to what still matters: appointments yet to happen. A salon
      // opening at nine wants this morning's bookings, not last month's.
      where.startsAt = { gte: new Date() };
    } else if (scope === "past") {
      where.startsAt = { lt: new Date() };
    }

    const appointments = await prisma.appointment.findMany({
      where,
      include: {
        lead: { include: { contactLead: { select: { id: true, name: true, phone: true } } } },
        // Photos the client sent when booking by message (chat-photos.ts): ids only.
        photos: { select: { id: true }, orderBy: { createdAt: "asc" } },
        // Any deposit asked for (src/lib/deposits/summary.ts).
        payments: { select: PAYMENT_SUMMARY_SELECT, orderBy: { createdAt: "desc" } },
      },
      orderBy: { startsAt: scope === "past" ? "desc" : "asc" },
      take: 200,
    });
    // Booked by the receptionist and not yet opened by this person: the diary
    // gives them their own colour until they are.
    const unseen = await unseenBookingIds(ctx.userId, appointments.map((a) => a.id));

    return NextResponse.json({ appointments: appointments.map((a) => ({ ...a, unseen: unseen.has(a.id) })) });
  } catch (error) {
    console.error("[APPOINTMENTS API] GET error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest) {
  const ctx = await requireTenant(req, { members: true });
  if (isErrorResponse(ctx)) return ctx;

  try {
    const body = await req.json();
    const { id, status, notes, amountMinor } = body;
    // Cancelling: text the client to say so (the desk ticks it).
    const notifyClient = body.notifyClient === true;

    if (!id) {
      return NextResponse.json({ error: "id is required" }, { status: 400 });
    }

    if (status !== undefined && !VALID_STATUSES.includes(status)) {
      return NextResponse.json(
        { error: `status must be one of: ${VALID_STATUSES.join(", ")}` },
        { status: 400 }
      );
    }

    // What the desk chose for a deposit already paid, as it cancels
    // (src/lib/deposits/after.ts). Left out, the client gets it back.
    if (body.deposit !== undefined && !["refund", "keep"].includes(body.deposit)) {
      return NextResponse.json({ error: 'deposit must be "refund" or "keep"' }, { status: 400 });
    }

    // Verify ownership before touching anything.
    const existing = await prisma.appointment.findUnique({
      where: { id },
      select: {
        organizationId: true,
        stylistName: true,
        technicianId: true,
        status: true,
        startsAt: true,
        endsAt: true,
        serviceText: true,
        lead: { include: { contactLead: { select: { name: true, phone: true } } } },
      },
    });
    if (!existing || existing.organizationId !== ctx.organizationId) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }

    // Undoing a cancellation puts the booking back in the diary, where its
    // time may have gone to someone else since.
    if (status === "booked" && existing.status === "cancelled") {
      // Back in the diary is a booking made: not while the plan is paused.
      const paused = await refuseIfRestricted(ctx.organizationId, ctx);
      if (paused) return paused;
      const taken = await prisma.appointment.findFirst({
        where: {
          organizationId: ctx.organizationId,
          id: { not: id },
          status: { in: ["booked", "completed"] },
          ...byTechnician(existing.technicianId, existing.stylistName),
          startsAt: { lt: existing.endsAt },
          endsAt: { gt: existing.startsAt },
        },
        select: { serviceText: true, lead: { select: { name: true } } },
      });
      if (taken) {
        return NextResponse.json(
          {
            error: `That time has been booked since (${taken.lead.name ?? "another client"}, ${taken.serviceText}). Book them again at another time instead.`,
          },
          { status: 409 }
        );
      }
    }

    const data: Record<string, unknown> = {};
    if (status !== undefined) data.status = status;
    if (notes !== undefined) data.notes = notes;

    // What was taken, in pence. Explicit null clears it — someone correcting
    // a mistyped figure has to be able to empty the field, and an empty
    // field is not the same fact as zero pounds.
    if (amountMinor !== undefined) {
      if (amountMinor === null) {
        data.amountMinor = null;
      } else {
        const n = Number(amountMinor);
        if (!Number.isFinite(n) || n < 0) {
          return NextResponse.json(
            { error: "amountMinor must be a non-negative number of pence" },
            { status: 400 }
          );
        }
        data.amountMinor = Math.round(n);
      }
    }

    if (Object.keys(data).length === 0) {
      return NextResponse.json(
        { error: "at least one of status, notes, amountMinor is required" },
        { status: 400 }
      );
    }

    const appointment = await prisma.appointment.update({ where: { id }, data });
    // Its deposit follows: given back or kept, no longer asked for if it is
    // still unpaid, or back towards the visit when a cancellation or no-show
    // is undone.
    let deposit: DepositFate | null = null;
    if (status !== undefined && status !== existing.status) {
      if (status === "cancelled") deposit = await depositOnCancel({ id, startsAt: existing.startsAt }, "salon", body.deposit ?? null);
      else if (status === "no_show") await depositOnNoShow(id);
      else {
        await depositRestored(id);
        if (status === "completed") await closeUnpaid(id, "waived");
      }
    }

    // The client told it is cancelled, on their own number or the one they
    // are reached through.
    let textSent = false;
    let textError: string | null = null;
    if (status === "cancelled" && existing.status !== "cancelled" && notifyClient) {
      const to = textRecipient(existing.lead);
      if (!to) {
        textError = "There is no number to text.";
      } else {
        const [cfg, settings] = await Promise.all([
          getSalonConfig(ctx.organizationId),
          prisma.organizationSettings.findUnique({
            where: { organizationId: ctx.organizationId },
            select: { businessName: true, contactPhone: true },
          }),
        ]);
        const sms = await sendSms(
          ctx.organizationId,
          to.to,
          cancellationBody({
            clientName: to.greet,
            forName: to.forName,
            serviceName: existing.serviceText,
            stylistName: existing.stylistName,
            whenText: describeAppointmentWhen(existing.startsAt, cfg.timeZone),
            deposit,
            businessName: settings?.businessName ?? "the salon",
            contactPhone: settings?.contactPhone ?? null,
          })
        );
        textSent = sms.ok;
        textError = sms.ok ? null : sms.reason;
      }
    }

    // Deliberately does NOT remove the event from the stylist's calendar.
    // Google is the diary and staff work in it directly; a dashboard status
    // change silently deleting an event out from under them would be worse
    // than the two records disagreeing. Cancelling in Google is the real
    // cancellation — this flag is our record of it.
    const payments = await prisma.payment.findMany({
      where: { appointmentId: id },
      select: PAYMENT_SUMMARY_SELECT,
      orderBy: { createdAt: "desc" },
    });
    return NextResponse.json({ appointment: { ...appointment, payments }, textSent, textError });
  } catch (error) {
    console.error("[APPOINTMENTS API] PATCH error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

/**
 * Create a booking from the diary screen.
 *
 * Goes through `bookAppointment`, the same step the voice agent books with, so
 * a desk booking occupies the diary exactly as a phone booking does and the
 * agent will not offer the slot to the next caller. On the salon's own diary
 * that step is the appointment row; on a Google diary it writes the calendar
 * event first and records it here after.
 */
export async function POST(req: NextRequest) {
  const ctx = await requireTenant(req, { members: true });
  if (isErrorResponse(ctx)) return ctx;
  // A paused plan keeps its bookings but makes no new ones (src/lib/plan.ts).
  const paused = await refuseIfRestricted(ctx.organizationId, ctx);
  if (paused) return paused;

  try {
    const body = await req.json();
    const {
      startsAt,
      stylistName,
      serviceText,
      serviceNames,
      leadId,
      clientName,
      clientPhone,
      durationMinutes: durationOverride,
      clientType = "unknown",
      notes,
    } = body ?? {};

    const pickedNames: string[] = Array.isArray(serviceNames)
      ? serviceNames.filter(
          (n: unknown): n is string => typeof n === "string" && n.trim() !== ""
        )
      : [];

    if (!startsAt || !stylistName || (!serviceText && pickedNames.length === 0)) {
      return NextResponse.json(
        { error: "startsAt, stylistName and a service are required" },
        { status: 400 }
      );
    }

    const start = new Date(startsAt);
    if (Number.isNaN(start.getTime())) {
      return NextResponse.json({ error: "startsAt is not a date" }, { status: 400 });
    }

    const cfg = await getSalonConfig(ctx.organizationId);

    const stylist = matchStylist(stylistName, cfg.stylists);
    if (!stylist) {
      return NextResponse.json(
        { error: `No one on the team matches "${stylistName}"` },
        { status: 400 }
      );
    }

    // Duration comes from the service catalogue, as it does on the phone, so
    // a desk booking blocks the same amount of chair time. An override is
    // allowed because the person at the desk can see the client's hair and
    // the catalogue cannot.
    let service: SalonService | null;
    if (pickedNames.length > 0) {
      const picked = servicesPicked(pickedNames, cfg.services);
      if (!picked.ok) {
        return NextResponse.json(
          { error: `"${picked.missing}" is not on the service list.` },
          { status: 400 }
        );
      }
      service = picked.service;
    } else {
      service = matchService(serviceText, cfg.services);
    }
    const durationMinutes =
      Number(durationOverride) > 0
        ? Math.round(Number(durationOverride))
        : service?.durationMinutes;

    if (!durationMinutes) {
      return NextResponse.json(
        { error: `Unknown service "${serviceText}" and no durationMinutes given` },
        { status: 400 }
      );
    }

    // A client picked from the client list arrives by id. The legacy fields
    // below (name and number typed into the booking form) are kept for the
    // walk-in with no details and for any older caller of this endpoint.
    let lead;
    let phone: string | null = null;
    if (leadId) {
      lead = await prisma.lead.findFirst({
        where: { id: String(leadId), organizationId: ctx.organizationId, anonymisedAt: null },
      });
      if (!lead) {
        return NextResponse.json(
          { error: "That client was not found." },
          { status: 404 }
        );
      }
      phone = lead.phone;
    } else {
      // A number that will not parse is sent back rather than quietly dropped:
      // the desk can retype it, and a booking with a mangled number is worse
      // than one with none, because nobody can ring the client about it.
      if (clientPhone) {
        const parsed = normalisePhone(String(clientPhone));
        if (!parsed.ok) {
          return NextResponse.json(
            { error: `That number does not look right: ${parsed.reason}` },
            { status: 400 }
          );
        }
        phone = parsed.e164;
      }

      // A walk-in may give no number at all, and `Lead.phone` is nullable for
      // exactly that reason. A name on someone else's number (a child on a
      // parent's) gets a record of its own, reached through that number,
      // rather than renaming the parent (src/lib/client-link.ts).
      lead = phone && clientName
        ? (await clientForBooking(ctx.organizationId, phone, String(clientName), "manual")).lead
        : phone
        ? await clientForNumber(ctx.organizationId, phone, { source: "manual" })
        : await prisma.lead.create({
            data: {
              organizationId: ctx.organizationId,
              name: clientName || null,
              source: "manual",
            },
          });
    }

    const provider = await getBookingProvider(ctx.organizationId);
    if (!canCreateBooking(provider)) {
      // Half-configured salon: no team, no service durations or no opening
      // hours (or, on a Google diary, no credentials or calendars). Saying so
      // beats writing a record of a booking that no diary is holding.
      return NextResponse.json(
        { error: "This organisation is not set up to take bookings yet." },
        { status: 409 }
      );
    }

    const booked = await bookAppointment(
      provider,
      {
        organizationId: ctx.organizationId,
        startsAt: start.toISOString(),
        durationMinutes,
        serviceName: service?.name ?? String(serviceText),
        stylistName: stylist.name,
        clientName: lead.name || "Walk-in",
        clientPhone: phone ?? "",
        clientEmail: lead.email,
        notes,
        leadId: lead.id,
        // A booking taken at the desk is never refused for clashing. The
        // salon can see the diary in front of them; overbooking is their
        // call to make.
        allowOverlap: true,
      },
      {
        organizationId: ctx.organizationId,
        leadId: lead.id,
        serviceText: service?.name ?? String(serviceText),
        durationMinutes,
        stylistName: stylist.name,
        clientType: String(clientType),
        // A patch test on the client's record counts as having had one.
        patchTestRequired:
          Boolean(service?.requiresPatchTest) && clientType !== "returning" && !lead.patchTestAt,
        notes: notes || null,
        source: "manual",
      }
    );

    if (!booked.ok) {
      // Clashes do not reach here (allowOverlap), so anything left is a real
      // failure to write — say so rather than recording a booking the diary
      // is not holding.
      return NextResponse.json(
        { error: `Could not write to the diary: ${booked.reason}` },
        { status: 502 }
      );
    }
    const { appointment } = booked;
    // A deposit kept as credit from their last visit goes on this one.
    await spendCredit(appointment.id);

    return NextResponse.json({ appointment }, { status: 201 });
  } catch (error) {
    console.error("[APPOINTMENTS API] POST error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
