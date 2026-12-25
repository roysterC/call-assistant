/**
 * Telling everyone a booking stands: the salon (a pop-up, the diary's "new"
 * colour, a push) and the client (the confirmation text). Said as soon as it
 * is booked, or, when a deposit was asked for, once it is paid
 * (src/lib/deposits/payments.ts).
 */

import { prisma } from "@/lib/prisma";
import { noticeNewBooking } from "@/lib/booking-notices";
import { describeAppointmentWhen, parseTimezone } from "@/lib/business-hours";
import { textRecipient } from "@/lib/client-link";
import { confirmationBody, sendSms, type SmsResult } from "@/lib/sms";

/** Everything a text about a booking needs. */
export const BOOKING_FOR_TEXTS = {
  organization: { select: { settings: { select: { businessName: true, contactPhone: true, timezone: true } } } },
  lead: { select: { name: true, phone: true, contactLead: { select: { name: true, phone: true } } } },
} as const;

export function loadBookingForTexts(appointmentId: string) {
  return prisma.appointment.findUnique({ where: { id: appointmentId }, include: BOOKING_FOR_TEXTS });
}
export type BookingForTexts = NonNullable<Awaited<ReturnType<typeof loadBookingForTexts>>>;

/** What every text about this booking says of it. */
export function textFacts(a: BookingForTexts) {
  const s = a.organization.settings;
  return {
    serviceName: a.serviceText,
    stylistName: a.stylistName,
    whenText: describeAppointmentWhen(a.startsAt, parseTimezone(s?.timezone)),
    businessName: s?.businessName ?? "the salon",
    contactPhone: s?.contactPhone ?? null,
    bookingNumber: a.bookingNumber,
  };
}

/** Text the client about their booking, on their number or the one they are reached through. */
export async function textAboutBooking(
  a: BookingForTexts,
  body: (to: ReturnType<typeof textFacts> & { clientName: string | null; forName: string | null }) => string
): Promise<SmsResult> {
  const to = textRecipient(a.lead);
  if (!to) return { ok: false, configured: true, reason: "No number on the booking." };
  return sendSms(a.organizationId, to.to, body({ ...textFacts(a), clientName: to.greet, forName: to.forName }));
}

/** Tell the salon a client's booking is in the diary. Never throws, and need not be waited for. */
export function tellSalon(a: BookingForTexts): Promise<void> {
  return noticeNewBooking(
    a.organizationId,
    {
      id: a.id,
      bookingNumber: a.bookingNumber,
      clientName: a.lead.name ?? "A client",
      serviceText: a.serviceText,
      stylistName: a.stylistName,
      startsAt: a.startsAt,
    },
    parseTimezone(a.organization.settings?.timezone)
  );
}

/** Send the confirmation text, and note on the booking how it went. */
export async function textConfirmation(a: BookingForTexts, paidMinor: number | null = null): Promise<SmsResult> {
  const sms = await textAboutBooking(a, (i) => confirmationBody({ ...i, depositPaidMinor: paidMinor }));
  await prisma.appointment.update({
    where: { id: a.id },
    data: sms.ok ? { confirmationSentAt: new Date(), confirmationError: null } : { confirmationError: sms.reason },
  });
  if (!sms.ok) console.warn(`[SMS] Confirmation not sent for appointment ${a.id}: ${sms.reason}`);
  return sms;
}
