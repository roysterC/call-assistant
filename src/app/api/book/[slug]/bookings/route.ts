import { after, NextRequest, NextResponse } from "next/server";
import { alreadyBooked, bookOnline, loadOnlineSalon } from "@/lib/online-booking";
import { normalisePhone } from "@/lib/phone";
import { clientIpFromHeaders, rateLimit, UNKNOWN_CLIENT } from "@/lib/rate-limit";

/**
 * Book a time chosen on the online booking page into the salon's diary.
 *
 * Through the phone receptionist's own booking path (bookOnline), so the
 * same rules, the same locked write and the same confirmation text. Public by
 * design, so tries are rate-limited by address and by number, the bookings
 * made are limited too (online-booking/limits.ts), and the form carries a
 * field no person fills in to catch form-filling bots.
 */
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  const ip = clientIpFromHeaders(req.headers);
  // A handful of tries a minute: enough for "that time has gone, try the
  // next", not enough to fill a diary. A booking with a deposit takes two:
  // told what it is, then agreeing to it.
  if (!rateLimit("book-write", ip, { tokens: 10, refillPerSecond: 1 / 20 }).allowed) {
    return NextResponse.json({ error: "Too many bookings from here. Please wait a few minutes." }, { status: 429 });
  }

  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== "object") {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }
  // The hidden field: a person never sees it, a bot fills everything.
  if (typeof body.company === "string" && body.company.trim()) {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }

  const { slug } = await params;
  const online = await loadOnlineSalon(slug, { photos: false });
  if (!online) return NextResponse.json({ error: "Not found" }, { status: 404 });

  try {
    const asked = {
      service: body.service,
      start: body.start,
      stylist: body.stylist,
      name: body.name,
      phone: body.phone,
      newClient: body.newClient,
      notes: body.notes,
      acceptDeposit: body.acceptDeposit,
      key: body.key,
    };
    // Before the limit on the number: pressing Confirm again because the
    // first answer never came is not another booking.
    const before = await alreadyBooked(online, asked);

    // A booking with a deposit takes two: the terms, then the booking.
    const phone = normalisePhone(typeof body.phone === "string" ? body.phone : "");
    if (!before && phone.ok && !rateLimit("book-write-phone", phone.e164, { tokens: 7, refillPerSecond: 1 / 300 }).allowed) {
      return NextResponse.json({ error: "Too many bookings on this number. Please ring the salon." }, { status: 429 });
    }

    const result =
      before ??
      (await bookOnline(online, asked, new Date(), {
        network: ip === UNKNOWN_CLIENT ? null : ip,
        later: after,
      }));
    if (!result.ok) {
      const { status, ...rest } = result;
      return NextResponse.json(rest, { status });
    }
    return NextResponse.json(result, { status: 201 });
  } catch (err) {
    console.error("[ONLINE BOOKING] Booking failed:", err);
    const call = online.salon.phone ? ` Please ring the salon on ${online.salon.phone}.` : "";
    return NextResponse.json(
      { ok: false, code: "failed", error: `Sorry, something went wrong and we could not confirm your booking.${call}` },
      { status: 500 }
    );
  }
}
