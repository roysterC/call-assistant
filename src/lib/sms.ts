/**
 * Outbound SMS, via Twilio's REST API.
 *
 * Called directly rather than through the Twilio SDK: this needs one endpoint
 * with basic auth, and the SDK is a large dependency for a single POST.
 *
 * Credentials are agency-level in the environment, following the WhatsApp
 * precedent rather than the Meta one — the thing that genuinely has to differ
 * per tenant is the sender the customer sees, and that comes from a
 * `PhoneNumber` row.
 *
 * Nothing here throws. A text that fails to send must never take a booking
 * with it: the appointment is real, in the diary, and the client can be rung.
 * Failures are returned so the caller can record them and staff can see that
 * a message did not go.
 */

import { prisma } from "@/lib/prisma";
import { normalisePhone } from "@/lib/phone";
import { smsSize, toGsm } from "@/lib/sms-encoding";
import { textsStatus, type TextsStatus } from "@/lib/sms-sender";
import { formatMoneyShort } from "@/lib/money";

const TWILIO_API = "https://api.twilio.com/2010-04-01";

/** How long to wait for Twilio. It answers in well under a second; past this something is wrong. */
const SEND_TIMEOUT_MS = 8_000;

export type SmsResult =
  | { ok: true; sid: string; sender: string; segments: number }
  | { ok: false; reason: string; configured: boolean };

export function smsConfigured(): boolean {
  return Boolean(
    process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN
  );
}

/** Who a salon's texts come from, and whether they can go (sms-sender.ts). */
export async function smsStatus(organizationId: string): Promise<TextsStatus> {
  const [row, settings] = await Promise.all([
    prisma.phoneNumber.findFirst({
      where: { organizationId, channel: "sms", active: true },
      select: { number: true, smsSenderId: true },
    }),
    prisma.organizationSettings.findUnique({ where: { organizationId }, select: { smsSender: true } }),
  ]);
  return textsStatus({
    configured: smsConfigured(),
    smsNumber: row ? row.smsSenderId || row.number : null,
    salonSender: settings?.smsSender ?? null,
    defaultSender: process.env.TWILIO_DEFAULT_SENDER || null,
  });
}

/**
 * The sender a given organization's texts come from.
 *
 * A `PhoneNumber` row with channel "sms" wins; then the name set in Admin
 * (OrganizationSettings.smsSender); otherwise the shared default. An
 * alphanumeric sender ID ("SHOGO") is what we recommend: it is cheap and
 * needs no number, at the cost of being one-way. That is why every message
 * body carries the salon's landline.
 */
async function resolveSender(organizationId: string): Promise<string | null> {
  return (await smsStatus(organizationId)).sender;
}

type SmsRoute = { ok: true; to: string; sender: string } | Extract<SmsResult, { ok: false }>;

/** The number and sender a text would go with, or why it cannot go. */
async function smsRoute(organizationId: string, to: string): Promise<SmsRoute> {
  if (!smsConfigured()) {
    return { ok: false, configured: false, reason: "Twilio credentials are not set" };
  }

  const recipient = normalisePhone(to);
  if (!recipient.ok) {
    return { ok: false, configured: true, reason: recipient.reason };
  }
  if (!recipient.isMobile) {
    // Texting a landline silently succeeds at the API and never arrives.
    return {
      ok: false,
      configured: true,
      reason: "That number is not a mobile, so it cannot receive a text.",
    };
  }

  const sender = await resolveSender(organizationId);
  if (!sender) {
    return {
      ok: false,
      configured: false,
      // Read by textFailureKey (text-failure.ts): keep the wording.
      reason: "No SMS sender configured for this organization",
    };
  }
  return { ok: true, to: recipient.e164, sender };
}

/** Whether a text to this number can be sent at all: texts are set up, and it is a mobile. */
export async function canText(organizationId: string, to: string): Promise<boolean> {
  return (await smsRoute(organizationId, to)).ok;
}

export async function sendSms(
  organizationId: string,
  to: string,
  body: string
): Promise<SmsResult> {
  const route = await smsRoute(organizationId, to);
  if (!route.ok) return route;
  const { sender } = route;
  const accountSid = process.env.TWILIO_ACCOUNT_SID;
  const authToken = process.env.TWILIO_AUTH_TOKEN;

  // Plain characters only, where there is a plain equivalent: one curly
  // apostrophe or long dash would bill the whole text at 70 characters a
  // segment instead of 160. See sms-encoding.ts.
  const text = toGsm(body);
  const size = smsSize(text);

  try {
    const params = new URLSearchParams({
      To: route.to,
      From: sender,
      Body: text,
    });

    const res = await fetch(`${TWILIO_API}/Accounts/${accountSid}/Messages.json`, {
      method: "POST",
      headers: {
        Authorization: `Basic ${Buffer.from(`${accountSid}:${authToken}`).toString("base64")}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: params.toString(),
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    });

    const data = (await res.json()) as { sid?: string; message?: string };

    if (!res.ok || !data.sid) {
      const reason = data.message || `Twilio returned ${res.status}`;
      console.error("[SMS] send failed:", reason);
      return { ok: false, configured: true, reason };
    }

    console.log(
      `[SMS] sent ${data.sid}: ${size.segments} segment${size.segments === 1 ? "" : "s"} (${size.encoding}, ${size.length} chars)`
    );
    return { ok: true, sid: data.sid, sender, segments: size.segments };
  } catch (err) {
    const reason =
      err instanceof Error && err.name === "TimeoutError"
        ? // Read by textFailureKey (text-failure.ts): keep the wording.
          "The text service timed out"
        : err instanceof Error
          ? err.message
          : "SMS request failed";
    console.error("[SMS] send threw:", reason);
    return { ok: false, configured: true, reason };
  }
}

// -------------------------------------------------------------------------
// Message bodies
//
// Kept together so the two messages read like the same salon wrote them, and
// so the landline is impossible to leave out — the sender is one-way, and a
// confirmation nobody can reply to is a dead end without it.
// -------------------------------------------------------------------------

export interface AppointmentMessageInput {
  clientName: string | null;
  serviceName: string;
  stylistName: string;
  /** Already formatted for the salon's timezone, e.g. "Thursday at 2pm". */
  whenText: string;
  businessName: string;
  contactPhone: string | null;
  /**
   * The salon's number for the booking. Quoting it on the phone is enough to
   * move or cancel it, whoever is ringing, so it goes on every text that
   * describes a booking that still stands.
   */
  bookingNumber?: number | null;
  /**
   * Set when the text goes to the person a client is reached through (a
   * parent), and `clientName` is then theirs: "Hi Claire — Amy is booked in".
   */
  forName?: string | null;
}

/** "you're" or "Amy is", "your" or "Amy's", as the text is for them or about them. */
function subject(i: AppointmentMessageInput): { is: string; whose: string } {
  return i.forName ? { is: `${i.forName} is`, whose: `${i.forName}'s` } : { is: "you're", whose: "your" };
}

/**
 * The first wording that goes as one segment, or else the last (the
 * tightest). Each text tries the friendlier wording first and only falls back
 * to the clipped one when a long service name or date would tip it into a
 * second segment, which doubles what it costs.
 */
function oneSegment(...wordings: string[]): string {
  return wordings.find((w) => smsSize(toGsm(w)).segments === 1) ?? wordings[wordings.length - 1];
}

function greeting(i: AppointmentMessageInput): string {
  return i.clientName ? `Hi ${i.clientName}, ` : "";
}

/** "Booking no. 1042. " or, when room is short, "Ref 1042. ". */
function bookingRef(n: number | null | undefined, short = false): string {
  if (!n) return "";
  return short ? `Ref ${n}. ` : `Booking no. ${n}. `;
}

/**
 * "a cut and finish", "an Olaplex treatment", "full head highlights".
 *
 * Service names are whatever the salon typed, so the article has to be worked
 * out rather than hardcoded: plurals take none, and a vowel sound takes "an".
 * "a full head highlights" is the sort of thing that makes a confirmation read
 * like it came from a machine.
 */
function withArticle(serviceName: string): string {
  const name = serviceName.toLowerCase();
  // Plural — no article. Catches "highlights", "extensions", "curls".
  if (/s$/.test(name) && !/ss$/.test(name)) return name;
  return `${/^[aeiou]/.test(name) ? "an" : "a"} ${name}`;
}

/** How to change it, then who it is from. The sender is one-way, so the number matters. */
function signOff(i: AppointmentMessageInput, short = false): string {
  if (!i.contactPhone) return i.businessName;
  return short
    ? `To change, call ${i.contactPhone}. ${i.businessName}`
    : `Call us on ${i.contactPhone} if that doesn't suit. ${i.businessName}`;
}

export function confirmationBody(i: AppointmentMessageInput & { depositPaidMinor?: number | null }): string {
  const paid = i.depositPaidMinor ? `${formatMoneyShort(i.depositPaidMinor)} deposit paid. ` : "";
  const say = (short: boolean) =>
    `${greeting(i)}${subject(i).is} booked in ${i.whenText} for ${withArticle(i.serviceName)} ` +
    `with ${i.stylistName}. ${paid}${bookingRef(i.bookingNumber, short)}${signOff(i, short)}`;
  return oneSegment(say(false), say(true));
}

/** What a client still has to do, by when and where. */
export interface DepositAsk {
  /** "deposit" to pay, or "card" to save. */
  kind: string;
  amountMinor: number;
  byText: string;
  url: string;
}
const toDo = (d: DepositAsk) => (d.kind === "card" ? "save a card (nothing is taken now)" : `pay the ${formatMoneyShort(d.amountMinor)} deposit`);

/** The time is held, and the deposit makes it a booking: sent in place of the confirmation. */
export function depositAskBody(i: AppointmentMessageInput & DepositAsk): string {
  return (
    `${greeting(i)}${subject(i).whose} ${i.serviceName.toLowerCase()} ${i.whenText} with ${i.stylistName} is held. ` +
    `To confirm it, ${toDo(i)} by ${i.byText}: ${i.url} ${i.businessName}`
  );
}

/** The deposit was never paid, so the time is free again. */
export function depositReleasedBody(i: AppointmentMessageInput & { kind?: string }): string {
  const card = i.kind === "card";
  const say = (short: boolean) =>
    `${greeting(i)}${card ? "a card" : "the deposit"} for ${i.forName ? `${i.forName}'s` : "your"} ${i.serviceName.toLowerCase()} ${i.whenText} ` +
    `wasn't ${card ? "saved" : "paid"} in time, so ${short ? "it's not booked" : "the booking has not gone ahead"}. ${rebook(i, short)}`;
  return oneSegment(say(false), say(true));
}

/**
 * A deposit is on its way back. `late`: it was paid after its booking had
 * been let go, so the client also needs telling they are not booked in.
 */
export function depositRefundBody(i: AppointmentMessageInput & { amountMinor: number; late?: boolean; /** What a saved card was charged, not a deposit. */ fee?: boolean }): string {
  const amount = formatMoneyShort(i.amountMinor);
  const say = (short: boolean) =>
    i.late
      ? `${greeting(i)}your ${amount} deposit came after your time ${i.whenText} was let go, so you're not booked in. ` +
        `It's being refunded${short ? "" : ", in 5 to 10 days"}. ${rebook(i, short)}`
      : `${greeting(i)}your ${amount} ${i.fee ? "charge" : "deposit"} for ${i.whenText} is being refunded` +
        `${short ? "" : ". It can take 5 to 10 days to reach you"}. ${i.businessName}`;
  return oneSegment(say(false), say(true));
}

/** A card saved after its booking had been let go: nothing was taken, and they are not booked in. */
export function cardRemovedBody(i: AppointmentMessageInput): string {
  const say = (short: boolean) =>
    `${greeting(i)}your card came after your time ${i.whenText} was let go, so you're not booked in. ` +
    `Nothing was taken${short ? "" : ", and your card has been removed"}. ${rebook(i, short)}`;
  return oneSegment(say(false), say(true));
}

/** Their saved card has been charged for a late cancellation or a missed visit. */
export function feeChargedBody(i: AppointmentMessageInput & { amountMinor: number }): string {
  const say = (short: boolean) =>
    `${greeting(i)}${formatMoneyShort(i.amountMinor)} has been charged to your card for your visit ${i.whenText}, ` +
    `${short ? "as agreed" : "under the terms you agreed when you booked"}. ` +
    `${i.contactPhone ? `Any questions, call ${i.contactPhone}. ` : ""}${i.businessName}`;
  return oneSegment(say(false), say(true));
}

export function reminderBody(i: AppointmentMessageInput): string {
  const say = (short: boolean) =>
    `${greeting(i)}${short ? "reminder:" : "a reminder"} ${subject(i).is} booked in ${i.whenText} for ` +
    `${withArticle(i.serviceName)} with ${i.stylistName}. ` +
    `${bookingRef(i.bookingNumber, short)}${signOff(i, short)}`;
  return oneSegment(say(false), say(true));
}

/** How to book again, then who it is from. */
function rebook(i: AppointmentMessageInput, short: boolean): string {
  if (!i.contactPhone) return i.businessName;
  return short
    ? `To rebook, call ${i.contactPhone}. ${i.businessName}`
    : `Call us on ${i.contactPhone} to rebook. ${i.businessName}`;
}

/** What becomes of the deposit on a visit that is off (src/lib/deposits/after.ts). */
export interface DepositNews {
  as: "refunded" | "refund_due" | "kept" | "credit" | "fee_due" | "card_removed";
  amountMinor: number;
}

function depositNews(d: DepositNews | null | undefined, short: boolean): string {
  if (!d) return "";
  const amount = formatMoneyShort(d.amountMinor);
  switch (d.as) {
    case "refunded":
      return short ? `Your ${amount} deposit is being refunded. ` : `Your ${amount} deposit is being refunded, in 5 to 10 days. `;
    case "refund_due":
      return short ? `We'll refund your ${amount} deposit. ` : `The salon will give your ${amount} deposit back. `;
    case "kept":
      return short ? `The ${amount} deposit isn't refunded. ` : `As agreed when you booked, the ${amount} deposit isn't refunded. `;
    case "fee_due":
      return short ? `The salon can charge your card ${amount}. ` : `As agreed when you booked, the salon can charge your card ${amount}. `;
    case "card_removed":
      return short ? "" : "Nothing has been charged, and your card has been removed. ";
    case "credit":
      return `Your ${amount} deposit goes towards your next visit. `;
  }
}

export function cancellationBody(i: AppointmentMessageInput & { deposit?: DepositNews | null }): string {
  const say = (short: boolean) =>
    `${greeting(i)}${subject(i).whose} appointment ${i.whenText} for ${withArticle(i.serviceName)} ` +
    `has been cancelled. ${depositNews(i.deposit, short)}${rebook(i, short)}`;
  return oneSegment(say(false), say(true));
}

export function rescheduleBody(
  i: AppointmentMessageInput & {
    previousWhenText: string;
    /** Still to be paid: the booking is only held, so the text says how to keep it. */
    deposit?: DepositAsk | null;
  }
): string {
  if (i.deposit) {
    return (
      `${greeting(i)}${subject(i).whose} ${i.serviceName.toLowerCase()} has moved to ${i.whenText} with ${i.stylistName}. ` +
      `To keep it, ${toDo(i.deposit)} by ${i.deposit.byText}: ${i.deposit.url} ${i.businessName}`
    );
  }
  const say = (short: boolean) =>
    `${greeting(i)}${subject(i).whose} ${i.serviceName.toLowerCase()} has moved from ` +
    `${i.previousWhenText} to ${i.whenText} with ${i.stylistName}. ` +
    `${bookingRef(i.bookingNumber, short)}${signOff(i, short)}`;
  return oneSegment(say(false), say(true));
}
