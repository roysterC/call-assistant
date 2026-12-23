/**
 * One client, for the Clients page: who they are, their bookings, their
 * notes and their patch test; and changing any of those at the desk,
 * including their name, number and email.
 *
 * Changing how a client is reached:
 *
 * A client reached through someone else's number (a child booked on a
 * parent's phone) can be given a number of their own, after which their
 * texts go to it; and, once they have one, unlinked from the parent's, so a
 * call from that number no longer manages their bookings. Unlinking a client
 * with no number of their own is refused: nobody could then text them or
 * find their bookings by phone.
 *
 * Deleting a client is for the owner only.
 */

import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireTenant, isErrorResponse } from "@/lib/tenant";
import { getSalonConfig } from "@/lib/booking";
import { parsePatchTestDate, patchTestDay } from "@/lib/patch-test";
import { summariseVisits, summaryJson } from "@/lib/client-summary";
import { readCouldNotBook } from "@/lib/callback-notes";
import { joinName } from "@/lib/client-name";
import { checkClientEmail, checkClientPhone } from "@/lib/client-details";
import { removeCardsOf } from "@/lib/deposits/cards";
import { deleteClient } from "@/lib/client-delete";

/** A trimmed string, "" as nothing; undefined when the field was not sent. */
function field(value: unknown): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value !== "string") return undefined;
  return value.trim() || null;
}

/** Long enough for years of a regular's notes; short enough to refuse a paste of a file. */
const NOTES_MAX = 10_000;

/** How many bookings the page shows, newest first. */
const HISTORY_MAX = 100;

export async function GET(req: NextRequest, { params }: Params) {
  const ctx = await requireTenant(req, { members: true });
  if (isErrorResponse(ctx)) return ctx;

  try {
    const { id } = await params;
    // A deleted client is gone as far as anyone opening them is concerned.
    const client = await prisma.lead.findFirst({
      where: { id, organizationId: ctx.organizationId, anonymisedAt: null },
      select: {
        id: true,
        name: true,
        firstName: true,
        lastName: true,
        phone: true,
        email: true,
        notes: true,
        patchTestAt: true,
        createdAt: true,
        source: true,
        contactLead: { select: { id: true, name: true, phone: true } },
        dependents: { select: { id: true, name: true } },
        // Possibly this client, made from details they typed (client-identity.ts).
        possibleDuplicateOf: { select: { id: true, name: true, phone: true, email: true } },
      },
    });
    if (!client) return NextResponse.json({ error: "Not found" }, { status: 404 });

    const [appointments, cfg] = await Promise.all([
      prisma.appointment.findMany({
        where: { organizationId: ctx.organizationId, leadId: id },
        orderBy: { startsAt: "desc" },
        take: HISTORY_MAX,
        select: {
          id: true,
          bookingNumber: true,
          startsAt: true,
          endsAt: true,
          serviceText: true,
          stylistName: true,
          status: true,
          amountMinor: true,
          patchTestRequired: true,
          confirmationSentAt: true,
          confirmationError: true,
        },
      }),
      getSalonConfig(ctx.organizationId),
    ]);

    // For the profile: their visits summed up, the rebooking text they were
    // last sent, the messages they left, and their chats.
    const [rebookText, callbacks, wa, social] = await Promise.all([
      prisma.rebookText.findFirst({
        where: { organizationId: ctx.organizationId, leadId: id, sendError: null },
        orderBy: { sentAt: "desc" },
        select: { sentAt: true, service: true, openedAt: true },
      }),
      prisma.callback.findMany({
        where: { organizationId: ctx.organizationId, leadId: id },
        orderBy: { createdAt: "desc" },
        take: 20,
        select: { id: true, createdAt: true, notes: true, status: true, outcome: true, handledBy: true, channel: true },
      }),
      prisma.whatsAppConversation.findMany({
        where: { organizationId: ctx.organizationId, leadId: id },
        select: { id: true, lastMessageAt: true, createdAt: true },
      }),
      prisma.socialConversation.findMany({
        where: { organizationId: ctx.organizationId, leadId: id },
        select: { id: true, channel: true, lastMessageAt: true, createdAt: true },
      }),
    ]);
    const chats = [...wa.map((w) => ({ ...w, channel: "whatsapp" })), ...social].sort(
      (a, b) => b.lastMessageAt.getTime() - a.lastMessageAt.getTime()
    );

    return NextResponse.json({
      client: { ...client, patchTestAt: patchTestDay(client.patchTestAt) },
      appointments,
      timeZone: cfg.timeZone,
      // Something on the price list needs a patch test (the profile shows the card then).
      patchTests: cfg.services.some((s) => s.requiresPatchTest),
      summary: summaryJson(summariseVisits(appointments, new Date(), cfg.services, cfg.timeZone)),
      rebookText,
      callbacks: callbacks.map((c) => {
        const cnb = readCouldNotBook(c.notes);
        return { ...c, notes: cnb ? cnb.rest ?? `${cnb.service ?? ""}`.trim() : c.notes, couldNotBook: Boolean(cnb) };
      }),
      chats,
    });
  } catch (error) {
    console.error("[CLIENTS API] GET one error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

type Params = { params: Promise<{ id: string }> };

export async function PATCH(req: NextRequest, { params }: Params) {
  const ctx = await requireTenant(req, { members: true });
  if (isErrorResponse(ctx)) return ctx;

  try {
    const { id } = await params;
    const body = (await req.json().catch(() => ({}))) ?? {};

    const client = await prisma.lead.findFirst({
      where: { id, organizationId: ctx.organizationId, anonymisedAt: null },
      select: {
        id: true,
        phone: true,
        contactLeadId: true,
        firstName: true,
        lastName: true,
        _count: { select: { dependents: true } },
      },
    });
    if (!client) return NextResponse.json({ error: "Not found" }, { status: 404 });

    const data: {
      firstName?: string;
      lastName?: string | null;
      name?: string | null;
      email?: string | null;
      phone?: string | null;
      contactLeadId?: null;
      notes?: string | null;
      patchTestAt?: Date | null;
    } = {};

    // The name, in its two halves as the desk enters it.
    const firstName = field(body.firstName);
    const lastName = field(body.lastName);
    if (firstName !== undefined || lastName !== undefined) {
      const first = firstName === undefined ? client.firstName : firstName;
      const last = lastName === undefined ? client.lastName : lastName;
      if (!first) return NextResponse.json({ error: "A first name is needed." }, { status: 400 });
      data.firstName = first;
      data.lastName = last;
      data.name = joinName(first, last);
    }

    const email = field(body.email);
    if (email !== undefined) {
      const checked = await checkClientEmail(ctx.organizationId, id, email);
      if (!checked.ok) return NextResponse.json({ error: checked.message }, { status: checked.status });
      data.email = checked.value;
    }

    // Taking a number away. Not while someone else books through it (a child
    // on a parent's phone): nobody could text them or find their bookings.
    if (body.phone === null || (typeof body.phone === "string" && !body.phone.trim())) {
      if (client.phone && client._count.dependents > 0) {
        return NextResponse.json(
          { error: "Someone else books through this number. Give them their own number first." },
          { status: 400 }
        );
      }
      data.phone = null;
    }

    if (body.notes !== undefined) {
      if (body.notes !== null && typeof body.notes !== "string") {
        return NextResponse.json({ error: "Notes must be text." }, { status: 400 });
      }
      const notes = body.notes?.trim() || null;
      if (notes && notes.length > NOTES_MAX) {
        return NextResponse.json({ error: "Those notes are too long." }, { status: 400 });
      }
      data.notes = notes;
    }

    if (body.patchTestAt !== undefined) {
      const parsed = parsePatchTestDate(body.patchTestAt);
      if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
      data.patchTestAt = parsed.value;
    }

    if (typeof body.phone === "string" && body.phone.trim()) {
      const checked = await checkClientPhone(ctx.organizationId, id, body.phone);
      if (!checked.ok) return NextResponse.json({ error: checked.message }, { status: checked.status });
      data.phone = checked.value;
    }

    if (body.unlink === true && client.contactLeadId) {
      if (!("phone" in data ? data.phone : client.phone)) {
        return NextResponse.json(
          { error: "Give them a number of their own before unlinking, or nobody can text them." },
          { status: 400 }
        );
      }
      data.contactLeadId = null;
    }

    if (Object.keys(data).length === 0) {
      return NextResponse.json({ error: "Nothing to change." }, { status: 400 });
    }

    const updated = await prisma.lead.update({
      where: { id },
      data,
      select: {
        id: true,
        name: true,
        firstName: true,
        lastName: true,
        phone: true,
        email: true,
        notes: true,
        patchTestAt: true,
        contactLead: { select: { id: true, name: true, phone: true } },
      },
    });
    return NextResponse.json({
      client: { ...updated, patchTestAt: patchTestDay(updated.patchTestAt) },
    });
  } catch (error) {
    console.error("[CLIENTS API] PATCH error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

/**
 * Delete a client: their details are wiped and their bookings kept, as
 * "Deleted client" (see lib/client-delete). The owner's call, not every
 * member of staff's: it cannot be undone.
 */
export async function DELETE(req: NextRequest, { params }: Params) {
  const ctx = await requireTenant(req);
  if (isErrorResponse(ctx)) return ctx;

  try {
    const { id } = await params;
    const result = await deleteClient(ctx.organizationId, id);
    // Stripe may still hold a card of theirs for a missed visit's fee.
    if (result.ok) await removeCardsOf({ organizationId: ctx.organizationId, leadId: id }).catch((e) => console.error("[CLIENTS API] Saved cards not removed:", e));
    if (!result.ok) return NextResponse.json({ error: result.message }, { status: result.status });
    return NextResponse.json({ deleted: true, bookingsKept: result.bookingsKept, callbacks: result.callbacks });
  } catch (error) {
    console.error("[CLIENTS API] DELETE error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
